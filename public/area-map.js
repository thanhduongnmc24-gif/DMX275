/* ============================================================================
 * DMX275 — Bản Đồ Khu Vực & Quét Đối Thủ (CHỈ Admin & Quản trị viên)
 * Sử dụng Leaflet (vendored local) + Google Maps / OSM tiles + Backend /api/map/*
 * ============================================================================ */
(function () {
  const core = window.DMX275Core;
  if (!core) return;
  const { state, $, escapeHtml, formatDate, showToast, apiFetch, openLightbox, copyTextToClipboard, normSearchStr } = core;

  const CAT_META = {
    all: { label: 'Tất cả', color: '#1659e8', code: '•' },
    doi_thu: { label: 'Đối thủ', color: '#DC2626', code: 'Đ' },
    he_thong_mwg: { label: 'ĐMX/TGDĐ', color: '#0D9488', code: 'X' },
    truong_hoc: { label: 'Trường học', color: '#2563EB', code: 'T' },
    cho: { label: 'Chợ', color: '#D97706', code: 'C' },
    khac: { label: 'Khác', color: '#7C3AED', code: 'K' },
  };

  const ROUTE_COLORS = ['#1659e8', '#dc2626', '#0d9488', '#d97706', '#7c3aed', '#db2777'];

  const amState = {
    loaded: false,
    scanning: false,
    basemap: localStorage.getItem('dmx275_am_basemap') || 'gg-road',
    showRoute: true,
    statusMode: false,
    expanded: false,
    ciFilter: 'ALL',
    detailCat: 'all',
    detailSearch: '',
    hasGoogleKey: false,
    workspace: {
      center: { lat: 15.126256, lng: 108.80275, ten: 'ĐMX 275 Quang Trung (Quảng Ngãi)' },
      radius: 2000,
      saved_stores: [],
      selected_store_ids: [],
      exclude_keywords: ['điện cơ'],
      excluded_places: [],
      places: [],
      counts: { all: 0, doi_thu: 0, he_thong_mwg: 0, truong_hoc: 0, cho: 0, khac: 0 },
      route: null,
      sources: [],
      scanned_at: 0,
    },
    checkins: [],
    flyerPlan: null,
  };

  let map = null;
  let tileLayer = null;
  let centersLayer = null;
  let poisLayer = null;
  let routeLayer = null;
  let statusLayer = null;
  const poiMarkersById = new Map();

  function canAccessMap() {
    return Boolean(state.user && (state.user.role === 'admin' || state.user.role === 'manager'));
  }

  function formatDist(m) {
    const num = Number(m || 0);
    if (num >= 1000) return `${(num / 1000).toFixed(2)} km`;
    return `${Math.max(1, Math.round(num))}m`;
  }

  function formatMinutes(mins) {
    const p = Math.max(1, Math.round(Number(mins || 0)));
    if (p >= 60) {
      const h = Math.floor(p / 60);
      const r = p % 60;
      return r ? `${h} giờ ${r} phút` : `${h} giờ`;
    }
    return `${p} phút`;
  }

  function setStatus(text, tone = 'neutral') {
    const el = $('am-status-bar');
    if (!el) return;
    el.className = `ops-pill ${tone}`;
    el.textContent = text;
  }

  function getActiveCenters() {
    const ws = amState.workspace;
    const selectedIds = Array.isArray(ws.selected_store_ids) ? ws.selected_store_ids : [];
    const stores = Array.isArray(ws.saved_stores) ? ws.saved_stores : [];
    const picked = stores.filter((s) => selectedIds.includes(s.id));
    if (picked.length > 0) return picked;
    if (ws.center && Number.isFinite(Number(ws.center.lat)) && Number.isFinite(Number(ws.center.lng))) {
      return [ws.center];
    }
    return [{ lat: 15.126256, lng: 108.80275, ten: 'ĐMX 275 Quang Trung' }];
  }

  /* ==========================================================================
   * KHỞI TẠO BẢN ĐỒ LEAFLET & BASEMAP SWITCHER
   * ========================================================================== */
  function createTileLayer(kind) {
    if (kind === 'gg-sat') {
      return L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&hl=vi&x={x}&y={y}&z={z}', {
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 20,
        attribution: 'Google Vệ tinh',
      });
    }
    if (kind === 'osm') {
      return L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        subdomains: ['a', 'b', 'c'],
        maxZoom: 19,
        attribution: '© OpenStreetMap',
      });
    }
    return L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=vi&x={x}&y={y}&z={z}', {
      subdomains: ['0', '1', '2', '3'],
      maxZoom: 20,
      attribution: 'Google Maps',
    });
  }

  function applyBasemap(kind) {
    amState.basemap = kind;
    try {
      localStorage.setItem('dmx275_am_basemap', kind);
    } catch {}
    document.querySelectorAll('#am-basemap-switch .ops-seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.basemap === kind);
    });
    if (!map) return;
    if (tileLayer) map.removeLayer(tileLayer);
    tileLayer = createTileLayer(kind);
    tileLayer.addTo(map);
  }

  function ensureMapInit() {
    if (map || typeof window.L === 'undefined') return;
    const container = $('am-map-canvas');
    if (!container) return;

    const c = amState.workspace.center || { lat: 15.126256, lng: 108.80275 };
    map = L.map(container, {
      center: [Number(c.lat), Number(c.lng)],
      zoom: 14,
      zoomControl: true,
    });

    tileLayer = createTileLayer(amState.basemap);
    tileLayer.addTo(map);

    centersLayer = L.layerGroup().addTo(map);
    poisLayer = L.layerGroup().addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    statusLayer = L.layerGroup().addTo(map);

    map.on('click', async (ev) => {
      if (amState.statusMode) return;
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));
      amState.workspace.center = {
        lat,
        lng,
        ten: `Điểm ghim (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      };
      amState.workspace.selected_store_ids = [];
      renderStoresChips();
      renderMapLayers();
      setStatus(`📍 Đã đặt tâm mới tại ${lat.toFixed(5)}, ${lng.toFixed(5)}. Bấm “🔍 Quét khu vực” để quét.`, 'warn');
      await persistWorkspacePatch({
        center: amState.workspace.center,
        selected_store_ids: [],
      });
    });

    applyBasemap(amState.basemap);
  }

  /* ==========================================================================
   * TẢI & ĐỒNG BỘ TRẠNG THÁI VỚI SERVER D1
   * ========================================================================== */
  async function openAreaMap(forceReload = false) {
    if (!canAccessMap()) return;
    ensureMapInit();

    if (!amState.loaded || forceReload) {
      setStatus('⏳ Đang tải dữ liệu bản đồ khu vực...', 'neutral');
      try {
        const data = await apiFetch('/api/map/state');
        if (data.workspace) amState.workspace = data.workspace;
        amState.hasGoogleKey = Boolean(data.has_google_key);
        amState.checkins = Array.isArray(data.checkins) ? data.checkins : [];
        amState.flyerPlan = data.flyer_plan || null;
        amState.loaded = true;
        renderAll();
        fitMapToActiveCenters();
      } catch (err) {
        setStatus(`⚠️ ${err.message}`, 'warn');
        showToast(err.message);
      }
    } else {
      renderAll();
    }

    setTimeout(() => {
      if (map) map.invalidateSize();
    }, 120);
  }

  async function persistWorkspacePatch(patch) {
    try {
      const res = await apiFetch('/api/map/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.workspace) amState.workspace = res.workspace;
      if (typeof res.has_google_key === 'boolean') amState.hasGoogleKey = res.has_google_key;
      return res;
    } catch (err) {
      showToast(err.message);
      return null;
    }
  }

  function fitMapToActiveCenters() {
    if (!map) return;
    const centers = getActiveCenters();
    if (centers.length === 1) {
      const r = Number(amState.workspace.radius || 2000);
      const zoom = r <= 600 ? 16 : r <= 1200 ? 15 : r <= 2500 ? 14 : r <= 5000 ? 13 : 12;
      map.setView([Number(centers[0].lat), Number(centers[0].lng)], zoom);
    } else if (centers.length > 1) {
      const bounds = L.latLngBounds(centers.map((c) => [Number(c.lat), Number(c.lng)]));
      map.fitBounds(bounds.pad(0.25));
    }
  }

  /* ==========================================================================
   * RENDER TOÀN BỘ GIAO DIỆN & BẢN ĐỒ
   * ========================================================================== */
  function renderAll() {
    const ws = amState.workspace;
    if ($('am-radius-input')) $('am-radius-input').value = String(ws.radius || 2000);
    document.querySelectorAll('#am-radius-chips .ops-chip').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.radius) === Number(ws.radius || 2000));
    });

    const exCount = (ws.exclude_keywords?.length || 0) + (ws.excluded_places?.length || 0);
    if ($('am-ex-count')) $('am-ex-count').textContent = String(exCount);

    const ggBtn = $('btn-am-ggkey');
    if (ggBtn) {
      ggBtn.textContent = amState.hasGoogleKey ? '🔑 Key GG ✓' : '🔑 Key GG';
    }

    const counts = ws.counts || { all: 0, doi_thu: 0, he_thong_mwg: 0, truong_hoc: 0, cho: 0, khac: 0 };
    for (const key of ['all', 'doi_thu', 'he_thong_mwg', 'truong_hoc', 'cho', 'khac']) {
      const el = $(`am-cnt-${key}`);
      if (el) el.textContent = String(counts[key] || 0);
    }

    if (ws.scanned_at) {
      const srcStr = ws.sources?.length ? ws.sources.join(' + ') : 'OpenStreetMap';
      const who = ws.updated_by_name ? ` • ${ws.updated_by_name}` : '';
      setStatus(
        `✅ Quét gần nhất: ${counts.all} điểm (${counts.doi_thu} đối thủ, ${counts.truong_hoc} trường, ${counts.cho} chợ) • Nguồn: ${srcStr} • ${formatDate(ws.scanned_at)}${who}`,
        'ok'
      );
    } else {
      setStatus(
        `📍 Tâm hiện tại: ${ws.center?.ten || 'Siêu thị'} • Bán kính ${formatDist(ws.radius || 2000)}. Bấm “🔍 Quét khu vực” để bắt đầu.`,
        'neutral'
      );
    }

    renderStoresChips();
    renderMapLayers();
    renderRouteCard();
    renderStatusPanel();
  }

  function renderStoresChips() {
    const wrap = $('am-stores-list');
    const hint = $('am-selected-hint');
    if (!wrap) return;
    const stores = amState.workspace.saved_stores || [];
    const selected = new Set(amState.workspace.selected_store_ids || []);

    if (hint) {
      if (selected.size > 0) {
        hint.textContent = `Đang chọn quét ${selected.size} siêu thị`;
      } else {
        hint.textContent = `Đang dùng tâm: ${amState.workspace.center?.ten || 'Điểm ghim'}`;
      }
    }

    if (!stores.length) {
      wrap.innerHTML = '<span class="muted" style="font-size:0.8rem">Chưa có siêu thị lưu sẵn. Tìm địa chỉ rồi bấm “＋ Lưu ST”.</span>';
      return;
    }

    wrap.innerHTML = '';
    stores.forEach((st) => {
      const isSelected = selected.has(st.id);
      const chip = document.createElement('div');
      chip.className = `am-store-chip${isSelected ? ' active' : ''}`;

      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${isSelected ? '✓ ' : '🏪 '}${st.ten}`;
      chip.appendChild(nameSpan);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'am-store-chip-del';
      delBtn.title = 'Xóa siêu thị khỏi danh sách lưu';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (!confirm(`Xóa "${st.ten}" khỏi danh sách siêu thị đã lưu?`)) return;
        const nextStores = stores.filter((x) => x.id !== st.id);
        const nextSel = (amState.workspace.selected_store_ids || []).filter((id) => id !== st.id);
        amState.workspace.saved_stores = nextStores;
        amState.workspace.selected_store_ids = nextSel;
        renderStoresChips();
        renderMapLayers();
        await persistWorkspacePatch({ saved_stores: nextStores, selected_store_ids: nextSel });
      });
      chip.appendChild(delBtn);

      chip.addEventListener('click', async () => {
        const curSel = new Set(amState.workspace.selected_store_ids || []);
        if (curSel.has(st.id)) {
          curSel.delete(st.id);
        } else {
          if (curSel.size >= 5) {
            showToast('Chỉ chọn tối đa 5 siêu thị quét cùng lúc.');
            return;
          }
          curSel.add(st.id);
          amState.workspace.center = { lat: st.lat, lng: st.lng, ten: st.ten };
        }
        amState.workspace.selected_store_ids = Array.from(curSel);
        renderStoresChips();
        renderMapLayers();
        fitMapToActiveCenters();
        await persistWorkspacePatch({
          center: amState.workspace.center,
          selected_store_ids: amState.workspace.selected_store_ids,
        });
      });

      wrap.appendChild(chip);
    });
  }

  function makePlacePopupNode(place) {
    const meta = CAT_META[place.loai] || CAT_META.khac;
    const div = document.createElement('div');
    div.className = 'am-popup';
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.ten} ${place.lat},${place.lng}`)}`;
    div.innerHTML =
      `<div class="am-popup-title">${escapeHtml(place.ten)}</div>` +
      `<div class="am-popup-meta">` +
        `<span class="am-cat-pill" style="background:${meta.color}">${escapeHtml(meta.label)}</span>` +
        `<span>${escapeHtml(formatDist(place.khoang_cach_m))} • ${escapeHtml(place.nguon || 'OSM')}</span>` +
        (place.dia_chi ? `<div style="margin-top:3px">📍 ${escapeHtml(place.dia_chi)}</div>` : '') +
      `</div>` +
      `<div class="am-popup-actions">` +
        `<a class="am-popup-btn" href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Google Maps ↗</a>` +
        (place.loai === 'doi_thu'
          ? `<button type="button" class="am-popup-btn danger" data-ex-place="1">🚫 Loại trừ</button>`
          : '') +
      `</div>`;

    const exBtn = div.querySelector('button[data-ex-place]');
    if (exBtn) {
      exBtn.addEventListener('click', () => excludeSingleCompetitor(place));
    }
    return div;
  }

  function renderMapLayers() {
    if (!map) return;
    centersLayer.clearLayers();
    poisLayer.clearLayers();
    routeLayer.clearLayers();
    statusLayer.clearLayers();
    poiMarkersById.clear();

    const ws = amState.workspace;
    const radius = Number(ws.radius || 2000);
    const centers = getActiveCenters();

    // 1. Vẽ vòng bán kính & ghim tâm siêu thị
    for (const c of centers) {
      L.circle([Number(c.lat), Number(c.lng)], {
        radius,
        color: '#1659e8',
        weight: 2,
        dashArray: '6 6',
        fillColor: '#1659e8',
        fillOpacity: 0.08,
      }).addTo(centersLayer);

      const centerIcon = L.divIcon({
        className: '',
        html: '<div class="am-pin-center">🏪</div>',
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      L.marker([Number(c.lat), Number(c.lng)], { icon: centerIcon, zIndexOffset: 500 })
        .bindPopup(
          `<div class="am-popup"><div class="am-popup-title">🏪 ${escapeHtml(c.ten || 'Tâm quét')}</div>` +
            `<div class="am-popup-meta">Tọa độ: ${Number(c.lat).toFixed(5)}, ${Number(c.lng).toFixed(5)}<br/>Bán kính quét: ${escapeHtml(formatDist(radius))}</div></div>`
        )
        .addTo(centersLayer);
    }

    // 2. Chế độ TRẠNG THÁI PHÁT TỜ RƠI (hiển thị tuyến + check-in GPS thực tế)
    if (amState.statusMode) {
      const hint = $('am-map-hint');
      if (hint) hint.textContent = 'Chế độ Trạng thái phát: Hiển thị các tuyến tờ rơi & ghim check-in GPS thực tế (chạm ghim để xem ảnh).';

      // Vẽ tuyến phân công từ flyer_plan nếu có
      const cacTuyen = Array.isArray(amState.flyerPlan?.cacTuyen) ? amState.flyerPlan.cacTuyen : [];
      cacTuyen.forEach((t, idx) => {
        const coords = Array.isArray(t.toaDoDuongThucTe) && t.toaDoDuongThucTe.length >= 2
          ? t.toaDoDuongThucTe
          : Array.isArray(t.cacToaDo) ? t.cacToaDo : [];
        if (coords.length >= 2) {
          L.polyline(coords, {
            color: ROUTE_COLORS[idx % ROUTE_COLORS.length],
            weight: 4,
            opacity: 0.85,
          })
            .bindPopup(`<div class="am-popup"><div class="am-popup-title">🛣️ ${escapeHtml(t.ten || `Tuyến ${idx + 1}`)}</div></div>`)
            .addTo(statusLayer);
        }
      });

      // Nếu chưa có flyer_plan, vẽ tuyến tối ưu hiện tại
      if (!cacTuyen.length && ws.route?.toa_do_duong_di?.length >= 2) {
        L.polyline(ws.route.toa_do_duong_di, { color: '#1659e8', weight: 4, opacity: 0.75 }).addTo(statusLayer);
      }

      // Vẽ các điểm Check-in GPS thực tế
      const visibleCheckins = getFilteredCheckins();
      visibleCheckins.forEach((ci) => {
        const isNV = ci.nhom === 'NV';
        const shortName = String(ci.ho_ten || 'Check-in').trim().split(' ').slice(-2).join(' ');
        const ciIcon = L.divIcon({
          className: '',
          html: `<div class="am-pin-ci${isNV ? ' nv' : ''}">✓ ${escapeHtml(shortName)}</div>`,
          iconSize: [96, 22],
          iconAnchor: [48, 11],
        });

        const pop = document.createElement('div');
        pop.className = 'am-popup';
        pop.innerHTML =
          `<div class="am-popup-title">${escapeHtml(ci.ho_ten)} (${escapeHtml(ci.nhom)})</div>` +
          `<div class="am-popup-meta">🕒 ${escapeHtml(formatDate(ci.created_at))}<br/>🛣️ ${escapeHtml(ci.tuyen || '')}` +
          (ci.dia_diem ? `<br/>📍 ${escapeHtml(ci.dia_diem)}` : '') +
          (ci.ghi_chu ? `<br/>💬 ${escapeHtml(ci.ghi_chu)}` : '') +
          `</div>` +
          `<div class="am-popup-actions">` +
            (ci.image_url ? `<button type="button" class="am-popup-btn" data-open-img="1">📷 Xem ảnh</button>` : '') +
            `<a class="am-popup-btn" href="https://www.google.com/maps?q=${Number(ci.lat).toFixed(6)},${Number(ci.lng).toFixed(6)}" target="_blank" rel="noopener noreferrer">🗺️ Map ↗</a>` +
          `</div>`;
        const imgBtn = pop.querySelector('button[data-open-img]');
        if (imgBtn) {
          imgBtn.addEventListener('click', () => {
            openLightbox([{ url: ci.image_url, filename: `checkin-${ci.id}.jpg` }], 0);
          });
        }
        L.marker([Number(ci.lat), Number(ci.lng)], { icon: ciIcon, zIndexOffset: 400 })
          .bindPopup(pop)
          .addTo(statusLayer);
      });
      return;
    }

    const hint = $('am-map-hint');
    if (hint) hint.textContent = 'Chạm vào bản đồ để đặt tâm quét mới • Chạm vào ghim để xem chi tiết & loại trừ đối thủ';

    // 3. Chế độ POI chuẩn: vẽ tất cả địa điểm quét được
    const places = Array.isArray(ws.places) ? ws.places : [];
    for (const p of places) {
      const meta = CAT_META[p.loai] || CAT_META.khac;
      const icon = L.divIcon({
        className: '',
        html: `<div class="am-pin" style="background:${meta.color}">${meta.code}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      const marker = L.marker([Number(p.lat), Number(p.lng)], { icon })
        .bindPopup(() => makePlacePopupNode(p))
        .addTo(poisLayer);
      poiMarkersById.set(String(p.id), marker);
    }

    // 4. Vẽ Tuyến Phát Tờ Rơi Tối Ưu (khi đang bật)
    const route = ws.route;
    if (amState.showRoute && route && Array.isArray(route.toa_do_duong_di) && route.toa_do_duong_di.length >= 2) {
      L.polyline(route.toa_do_duong_di, {
        color: '#0f172a',
        weight: 6,
        opacity: 0.4,
      }).addTo(routeLayer);
      L.polyline(route.toa_do_duong_di, {
        color: '#1659e8',
        weight: 3.5,
        opacity: 0.95,
        dashArray: route.la_duong_thuc_te ? null : '8 6',
      }).addTo(routeLayer);

      const stops = Array.isArray(route.cac_diem_dung) ? route.cac_diem_dung : [];
      stops.forEach((s, idx) => {
        const stopIcon = L.divIcon({
          className: '',
          html: `<div class="am-pin-stop">${s.stt_tuyen || idx + 1}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        L.marker([Number(s.lat), Number(s.lng)], { icon: stopIcon, zIndexOffset: 350 })
          .bindPopup(() => makePlacePopupNode(s))
          .addTo(routeLayer);
      });
    }
  }

  /* ==========================================================================
   * KHỐI TUYẾN PHÁT TỜ RƠI TỐI ƯU
   * ========================================================================== */
  function buildGoogleMapsRouteUrl(route) {
    if (!route || !Array.isArray(route.cac_diem_dung) || !route.cac_diem_dung.length) return '#';
    const origin = `${Number(route.diem_xuat_phat.lat).toFixed(6)},${Number(route.diem_xuat_phat.lng).toFixed(6)}`;
    const stops = route.cac_diem_dung;
    const destStop = stops[stops.length - 1];
    const dest = `${Number(destStop.lat).toFixed(6)},${Number(destStop.lng).toFixed(6)}`;
    const wp = stops
      .slice(0, -1)
      .slice(0, 9)
      .map((s) => `${Number(s.lat).toFixed(6)},${Number(s.lng).toFixed(6)}`)
      .join('|');
    const qs = new URLSearchParams({
      api: '1',
      origin,
      destination: dest,
      travelmode: 'driving',
    });
    if (wp) qs.set('waypoints', wp);
    return `https://www.google.com/maps/dir/?${qs.toString()}`;
  }

  function renderRouteCard() {
    const card = $('am-route-card');
    if (!card) return;
    const route = amState.workspace.route;
    if (!route || !Array.isArray(route.cac_diem_dung) || !route.cac_diem_dung.length) {
      card.classList.add('hidden');
      return;
    }

    card.classList.remove('hidden');
    const stops = route.cac_diem_dung;
    const gmapsLink = $('btn-am-gmaps-route');
    if (gmapsLink) gmapsLink.href = buildGoogleMapsRouteUrl(route);

    const metaEl = $('am-route-meta');
    if (metaEl) {
      metaEl.textContent = `${route.la_duong_thuc_te ? 'Bám sát đường đi thực tế (OSRM)' : 'Ước lượng đường đi'} • Khung giờ vàng: Sáng 07:00–09:00 & Chiều 16:30–18:30`;
    }

    const statsEl = $('am-route-stats');
    if (statsEl) {
      statsEl.innerHTML =
        `<div class="am-route-stat"><span>Điểm dừng nóng</span><strong>${stops.length} điểm</strong></div>` +
        `<div class="am-route-stat"><span>Tổng quãng đường</span><strong>${escapeHtml(formatDist(route.tong_quang_duong_m))}</strong></div>` +
        `<div class="am-route-stat"><span>Đi xe máy</span><strong>~${escapeHtml(formatMinutes(route.thoi_gian_xe_may_phut))}</strong></div>` +
        `<div class="am-route-stat"><span>Đi bộ phát</span><strong>~${escapeHtml(formatMinutes(route.thoi_gian_di_bo_phut))}</strong></div>`;
    }

    const listEl = $('am-route-stops-list');
    if (listEl) {
      listEl.innerHTML = '';
      stops.forEach((s, idx) => {
        const meta = CAT_META[s.loai] || CAT_META.khac;
        const legDist = Array.isArray(route.khoang_cach_chang_m) ? route.khoang_cach_chang_m[idx] : s.khoang_cach_m;
        const row = document.createElement('div');
        row.className = 'am-stop-row';
        row.innerHTML =
          `<span class="am-stop-num">${s.stt_tuyen || idx + 1}</span>` +
          `<div class="am-stop-info">` +
            `<div class="am-stop-name">${escapeHtml(s.ten)}</div>` +
            `<div class="am-stop-meta">` +
              `<span class="am-cat-pill" style="background:${meta.color}">${escapeHtml(meta.label)}</span>` +
              `Chặng ${escapeHtml(formatDist(legDist))}${s.dia_chi ? ` • ${escapeHtml(s.dia_chi)}` : ''}` +
            `</div>` +
          `</div>`;
        row.addEventListener('click', () => focusPlaceOnMap(s));
        listEl.appendChild(row);
      });
    }
  }

  /* ==========================================================================
   * CHẾ ĐỘ TRẠNG THÁI PHÁT (CHECK-IN GPS THỰC TẾ)
   * ========================================================================== */
  function getFilteredCheckins() {
    return (amState.checkins || []).filter((ci) => {
      const hasLatLng = Number.isFinite(Number(ci.lat)) && Number.isFinite(Number(ci.lng)) && (Math.abs(Number(ci.lat)) > 0.001 || Math.abs(Number(ci.lng)) > 0.001);
      if (!hasLatLng) return false;
      if (amState.ciFilter === 'PG' && ci.nhom !== 'PG') return false;
      if (amState.ciFilter === 'NV' && ci.nhom !== 'NV') return false;
      return true;
    });
  }

  function renderStatusPanel() {
    const panel = $('am-status-panel');
    if (!panel) return;
    panel.classList.toggle('hidden', !amState.statusMode);
    if (!amState.statusMode) return;

    const allGps = (amState.checkins || []).filter(
      (ci) => Number.isFinite(Number(ci.lat)) && Number.isFinite(Number(ci.lng)) && (Math.abs(Number(ci.lat)) > 0.001 || Math.abs(Number(ci.lng)) > 0.001)
    );
    const pgCount = allGps.filter((x) => x.nhom === 'PG').length;
    const nvCount = allGps.filter((x) => x.nhom === 'NV').length;
    if ($('am-status-summary')) {
      $('am-status-summary').textContent = `Có ${allGps.length} lượt Check-in có tọa độ GPS (${pgCount} PG • ${nvCount} NV). Chạm từng dòng để phóng tới vị trí trên bản đồ.`;
    }

    const listEl = $('am-ci-list');
    if (!listEl) return;
    const filtered = getFilteredCheckins();
    if (!filtered.length) {
      listEl.innerHTML = '<div class="empty-state">Chưa có lượt check-in nào có tọa độ GPS trong bộ lọc này.</div>';
      return;
    }

    listEl.innerHTML = '';
    filtered.forEach((ci) => {
      const row = document.createElement('div');
      row.className = 'am-place-row';
      row.innerHTML =
        `<div class="am-place-main">` +
          `<div class="am-place-title">${escapeHtml(ci.ho_ten)} <span class="tag">${escapeHtml(ci.nhom)}</span></div>` +
          `<div class="am-place-sub">🕒 ${escapeHtml(formatDate(ci.created_at))} • 🛣️ ${escapeHtml(ci.tuyen || '')}${ci.dia_diem ? ` • 📍 ${escapeHtml(ci.dia_diem)}` : ''}</div>` +
        `</div>` +
        `<div class="am-place-actions">` +
          `<button type="button" class="btn btn-ghost btn-sm" data-focus="1">📍 Xem</button>` +
          (ci.image_url ? `<button type="button" class="btn btn-primary btn-sm" data-photo="1">📷 Ảnh</button>` : '') +
        `</div>`;
      row.querySelector('button[data-focus]')?.addEventListener('click', () => {
        if (map) {
          map.setView([Number(ci.lat), Number(ci.lng)], 16);
          $('am-map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      row.querySelector('button[data-photo]')?.addEventListener('click', () => {
        openLightbox([{ url: ci.image_url, filename: `checkin-${ci.id}.jpg` }], 0);
      });
      listEl.appendChild(row);
    });
  }

  function focusPlaceOnMap(place) {
    if (!map || !place) return;
    $('am-detail-modal')?.classList.add('hidden');
    if (amState.statusMode) {
      amState.statusMode = false;
      $('btn-am-toggle-status')?.classList.remove('active');
      renderStatusPanel();
      renderMapLayers();
    }
    map.setView([Number(place.lat), Number(place.lng)], 17);
    const marker = poiMarkersById.get(String(place.id));
    if (marker) {
      setTimeout(() => marker.openPopup(), 220);
    }
    $('am-map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ==========================================================================
   * QUÉT KHU VỰC & LOẠI TRỪ ĐỐI THỦ
   * ========================================================================== */
  async function runAreaScan() {
    if (amState.scanning) return;
    const radiusVal = Math.round(Math.max(100, Math.min(15000, Number($('am-radius-input')?.value || 2000))));
    if ($('am-radius-input')) $('am-radius-input').value = String(radiusVal);
    amState.workspace.radius = radiusVal;

    const centers = getActiveCenters();
    amState.scanning = true;
    const btn = $('btn-am-scan');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang quét...';
    }
    setStatus(`⏳ Đang quét ${centers.length} tâm siêu thị trong bán kính ${formatDist(radiusVal)}...`, 'warn');

    try {
      const res = await apiFetch('/api/map/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          centers,
          radius: radiusVal,
          exclude_keywords: amState.workspace.exclude_keywords,
          excluded_places: amState.workspace.excluded_places,
        }),
      });
      if (res.workspace) amState.workspace = res.workspace;
      renderAll();
      fitMapToActiveCenters();
      if (Array.isArray(res.warnings) && res.warnings.length) {
        showToast(res.warnings[0]);
      } else {
        showToast(`Đã quét xong ${res.counts?.all || 0} địa điểm (${res.counts?.doi_thu || 0} đối thủ)!`);
      }
    } catch (err) {
      setStatus(`⚠️ Quét thất bại: ${err.message}`, 'warn');
      showToast(err.message);
    } finally {
      amState.scanning = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔍 Quét khu vực';
      }
    }
  }

  async function excludeSingleCompetitor(place) {
    if (!place) return;
    if (!confirm(`Loại trừ "${place.ten}" khỏi danh sách Đối thủ? (Có thể khôi phục lại trong mục 🚫 Loại trừ)`)) return;
    const nextList = (amState.workspace.excluded_places || []).slice();
    if (!nextList.some((x) => x.id === place.id)) {
      nextList.push({
        id: place.id,
        ten: place.ten,
        dia_chi: place.dia_chi || '',
        lat: place.lat,
        lng: place.lng,
      });
    }
    const res = await persistWorkspacePatch({ excluded_places: nextList });
    if (res) {
      renderAll();
      renderDetailModalList();
      renderExclusionsModal();
      showToast(`Đã loại trừ "${place.ten}" khỏi danh sách Đối thủ.`);
    }
  }

  /* ==========================================================================
   * MODAL DANH SÁCH CHI TIẾT ĐỊA ĐIỂM + XUẤT CSV
   * ========================================================================== */
  function getFilteredDetailPlaces() {
    const all = amState.workspace.places || [];
    const byCat = amState.detailCat === 'all' ? all : all.filter((p) => p.loai === amState.detailCat);
    const q = normSearchStr(amState.detailSearch.trim());
    if (!q) return byCat;
    return byCat.filter((p) => normSearchStr(`${p.ten} ${p.dia_chi} ${p.nguon}`).includes(q));
  }

  function openDetailModal(cat = 'all') {
    amState.detailCat = cat;
    amState.detailSearch = '';
    if ($('am-detail-search')) $('am-detail-search').value = '';
    renderDetailModalList();
    $('am-detail-modal')?.classList.remove('hidden');
  }

  function renderDetailModalList() {
    document.querySelectorAll('#am-detail-cat-chips .ops-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dcat === amState.detailCat);
    });
    const meta = CAT_META[amState.detailCat] || CAT_META.all;
    if ($('am-detail-title')) $('am-detail-title').textContent = `Danh sách: ${meta.label}`;

    const list = getFilteredDetailPlaces();
    if ($('am-detail-count-foot')) $('am-detail-count-foot').textContent = `${list.length} địa điểm`;

    const box = $('am-detail-list');
    if (!box) return;
    if (!list.length) {
      box.innerHTML = '<div class="empty-state">Không có địa điểm nào trong mục này.</div>';
      return;
    }

    box.innerHTML = '';
    list.forEach((p, idx) => {
      const m = CAT_META[p.loai] || CAT_META.khac;
      const gUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.ten} ${p.lat},${p.lng}`)}`;
      const row = document.createElement('div');
      row.className = 'am-place-row';
      row.innerHTML =
        `<div class="am-place-main">` +
          `<div class="am-place-title">${idx + 1}. ${escapeHtml(p.ten)}</div>` +
          `<div class="am-place-sub">` +
            `<span class="am-cat-pill" style="background:${m.color}">${escapeHtml(m.label)}</span>` +
            `Cách ${escapeHtml(formatDist(p.khoang_cach_m))} • ${escapeHtml(p.nguon || 'OSM')}` +
            (p.dia_chi ? ` • ${escapeHtml(p.dia_chi)}` : '') +
          `</div>` +
        `</div>` +
        `<div class="am-place-actions">` +
          `<button type="button" class="btn btn-ghost btn-sm" data-focus="1">📍 Bản đồ</button>` +
          `<a class="btn btn-ghost btn-sm" href="${escapeHtml(gUrl)}" target="_blank" rel="noopener noreferrer">Map ↗</a>` +
          (p.loai === 'doi_thu'
            ? `<button type="button" class="btn btn-danger-outline btn-sm" data-ex="1">Loại</button>`
            : '') +
        `</div>`;
      row.querySelector('button[data-focus]')?.addEventListener('click', () => focusPlaceOnMap(p));
      row.querySelector('button[data-ex]')?.addEventListener('click', () => excludeSingleCompetitor(p));
      box.appendChild(row);
    });
  }

  function exportDetailCsv() {
    const list = getFilteredDetailPlaces();
    if (!list.length) {
      showToast('Không có dữ liệu để xuất.');
      return;
    }
    const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['STT', 'Tên địa điểm', 'Phân loại', 'Khoảng cách (m)', 'Địa chỉ', 'Nguồn', 'Vĩ độ', 'Kinh độ'].map(csvCell).join(','),
      ...list.map((p, i) =>
        [
          i + 1,
          p.ten,
          CAT_META[p.loai]?.label || p.loai,
          p.khoang_cach_m,
          p.dia_chi || '',
          p.nguon || 'OSM',
          p.lat,
          p.lng,
        ]
          .map(csvCell)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dmx275-ban-do-${amState.detailCat}-${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Đã xuất ${list.length} địa điểm ra file CSV.`);
  }

  /* ==========================================================================
   * MODAL QUẢN LÝ LOẠI TRỪ ĐỐI THỦ
   * ========================================================================== */
  function renderExclusionsModal() {
    const kwBox = $('am-ex-kw-list');
    const plBox = $('am-ex-places-list');
    const kws = amState.workspace.exclude_keywords || [];
    const places = amState.workspace.excluded_places || [];

    if (kwBox) {
      kwBox.innerHTML = '';
      if (!kws.length) {
        kwBox.innerHTML = '<span class="muted">Chưa có từ khóa loại trừ nào.</span>';
      } else {
        kws.forEach((kw) => {
          const chip = document.createElement('span');
          chip.className = 'am-ex-chip';
          chip.innerHTML = `<span>${escapeHtml(kw)}</span><button type="button" title="Xóa từ khóa">×</button>`;
          chip.querySelector('button').addEventListener('click', async () => {
            const next = kws.filter((x) => x !== kw);
            await persistWorkspacePatch({ exclude_keywords: next });
            renderAll();
            renderExclusionsModal();
          });
          kwBox.appendChild(chip);
        });
      }
    }

    if (plBox) {
      plBox.innerHTML = '';
      if (!places.length) {
        plBox.innerHTML = '<div class="muted" style="font-size:0.84rem">Chưa có đối thủ nào bị loại trừ riêng lẻ.</div>';
      } else {
        places.forEach((p) => {
          const row = document.createElement('div');
          row.className = 'am-place-row';
          row.innerHTML =
            `<div class="am-place-main">` +
              `<div class="am-place-title">${escapeHtml(p.ten)}</div>` +
              (p.dia_chi ? `<div class="am-place-sub">${escapeHtml(p.dia_chi)}</div>` : '') +
            `</div>` +
            `<button type="button" class="btn btn-ghost btn-sm">Khôi phục</button>`;
          row.querySelector('button').addEventListener('click', async () => {
            const next = places.filter((x) => x.id !== p.id);
            await persistWorkspacePatch({ excluded_places: next });
            renderAll();
            renderExclusionsModal();
            showToast(`Đã khôi phục "${p.ten}". Quét lại khu vực để hiển thị lại trên bản đồ.`);
          });
          plBox.appendChild(row);
        });
      }
    }
  }

  /* ==========================================================================
   * MODAL CHỈ DẪN TỪNG BƯỚC OSRM
   * ========================================================================== */
  function openDirectionsModal() {
    const route = amState.workspace.route;
    if (!route || !Array.isArray(route.chi_dan) || !route.chi_dan.length) {
      showToast('Chưa có chỉ dẫn tuyến. Hãy quét khu vực trước.');
      return;
    }
    if ($('am-directions-summary')) {
      $('am-directions-summary').textContent =
        `🛣️ ${route.cac_diem_dung.length} điểm nóng • ${formatDist(route.tong_quang_duong_m)} • Xe máy ~${formatMinutes(route.thoi_gian_xe_may_phut)} • Đi bộ ~${formatMinutes(route.thoi_gian_di_bo_phut)}`;
    }
    const listEl = $('am-directions-list');
    if (listEl) {
      listEl.innerHTML = route.chi_dan
        .map(
          (st) => `
          <div class="am-dir-step${st.la_diem_dung ? ' is-stop' : ''}">
            <div class="am-dir-action">${escapeHtml(st.hanh_dong)}</div>
            <div>${escapeHtml(st.noi_dung)}</div>
          </div>
        `
        )
        .join('');
    }
    $('am-directions-modal')?.classList.remove('hidden');
  }

  /* ==========================================================================
   * SỰ KIỆN GIAO DIỆN
   * ========================================================================== */
  async function handleGeocodeSearch() {
    const q = ($('am-search-input')?.value || '').trim();
    if (!q) {
      showToast('Nhập tên siêu thị, địa chỉ hoặc tọa độ cần tìm.');
      return;
    }
    const btn = $('btn-am-search');
    const resultsBox = $('am-search-results');
    if (btn) btn.disabled = true;
    try {
      const data = await apiFetch(`/api/map/geocode?q=${encodeURIComponent(q)}`);
      const results = data.results || [];
      if (!results.length) {
        resultsBox.innerHTML = '<div style="padding:10px" class="muted">Không tìm thấy địa chỉ khớp. Thử thêm tên tỉnh/thành hoặc dán tọa độ.</div>';
        resultsBox.classList.remove('hidden');
        return;
      }
      resultsBox.innerHTML = '';
      results.forEach((r) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'am-search-item';
        item.innerHTML = `<strong>📍 ${escapeHtml(r.short_name)}</strong><span>${escapeHtml(r.display_name)}</span>`;
        item.addEventListener('click', async () => {
          resultsBox.classList.add('hidden');
          amState.workspace.center = { lat: r.lat, lng: r.lng, ten: r.short_name };
          amState.workspace.selected_store_ids = [];
          renderStoresChips();
          renderMapLayers();
          fitMapToActiveCenters();
          setStatus(`📍 Đã chuyển tâm đến: ${r.short_name}. Bấm “🔍 Quét khu vực” để quét.`, 'ok');
          await persistWorkspacePatch({
            center: amState.workspace.center,
            selected_store_ids: [],
          });
        });
        resultsBox.appendChild(item);
      });
      resultsBox.classList.remove('hidden');
    } catch (err) {
      showToast(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  $('btn-am-search')?.addEventListener('click', handleGeocodeSearch);
  $('am-search-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleGeocodeSearch();
    }
  });

  $('btn-am-gps')?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      showToast('Trình duyệt không hỗ trợ định vị GPS.');
      return;
    }
    const btn = $('btn-am-gps');
    btn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        btn.disabled = false;
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        amState.workspace.center = { lat, lng, ten: `Vị trí của tôi (${lat.toFixed(4)}, ${lng.toFixed(4)})` };
        amState.workspace.selected_store_ids = [];
        renderStoresChips();
        renderMapLayers();
        fitMapToActiveCenters();
        setStatus(`📍 Đã định vị GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}.`, 'ok');
        await persistWorkspacePatch({ center: amState.workspace.center, selected_store_ids: [] });
      },
      (err) => {
        btn.disabled = false;
        showToast(`Không lấy được GPS (${err.message}).`);
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });

  $('btn-am-save-store')?.addEventListener('click', async () => {
    const c = amState.workspace.center;
    if (!c) return;
    const defaultName = c.ten || `Siêu thị (${c.lat.toFixed(4)}, ${c.lng.toFixed(4)})`;
    const name = prompt('Đặt tên cho siêu thị tại tâm hiện tại:', defaultName);
    if (!name || !name.trim()) return;
    const stores = (amState.workspace.saved_stores || []).slice();
    const newStore = {
      id: `store_${Date.now()}`,
      ten: name.trim().slice(0, 120),
      lat: Number(c.lat),
      lng: Number(c.lng),
    };
    stores.push(newStore);
    amState.workspace.saved_stores = stores;
    amState.workspace.center = { ...c, ten: newStore.ten };
    renderStoresChips();
    renderMapLayers();
    await persistWorkspacePatch({ saved_stores: stores, center: amState.workspace.center });
    showToast(`Đã lưu siêu thị "${newStore.ten}".`);
  });

  document.querySelectorAll('#am-radius-chips .ops-chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const r = Number(chip.dataset.radius || 2000);
      amState.workspace.radius = r;
      if ($('am-radius-input')) $('am-radius-input').value = String(r);
      document.querySelectorAll('#am-radius-chips .ops-chip').forEach((b) => b.classList.toggle('active', b === chip));
      renderMapLayers();
      fitMapToActiveCenters();
      await persistWorkspacePatch({ radius: r });
    });
  });

  $('am-radius-input')?.addEventListener('change', async (e) => {
    const r = Math.round(Math.max(100, Math.min(15000, Number(e.target.value || 2000))));
    e.target.value = String(r);
    amState.workspace.radius = r;
    document.querySelectorAll('#am-radius-chips .ops-chip').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.radius) === r)
    );
    renderMapLayers();
    await persistWorkspacePatch({ radius: r });
  });

  $('btn-am-scan')?.addEventListener('click', runAreaScan);
  $('btn-am-reload')?.addEventListener('click', () => openAreaMap(true));

  document.querySelectorAll('#am-basemap-switch .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyBasemap(btn.dataset.basemap));
  });

  $('btn-am-toggle-route')?.addEventListener('click', () => {
    amState.showRoute = !amState.showRoute;
    const btn = $('btn-am-toggle-route');
    if (btn) {
      btn.classList.toggle('active', amState.showRoute);
      btn.textContent = amState.showRoute ? '🛣️ Tuyến: Bật' : '🛣️ Tuyến: Tắt';
    }
    renderMapLayers();
  });

  $('btn-am-toggle-status')?.addEventListener('click', async () => {
    amState.statusMode = !amState.statusMode;
    const btn = $('btn-am-toggle-status');
    if (btn) btn.classList.toggle('active', amState.statusMode);
    if (amState.statusMode) {
      // Nạp mới danh sách check-in khi bật chế độ Trạng thái phát
      try {
        const data = await apiFetch('/api/map/state');
        amState.checkins = Array.isArray(data.checkins) ? data.checkins : [];
        amState.flyerPlan = data.flyer_plan || null;
      } catch {}
    }
    renderStatusPanel();
    renderMapLayers();
  });

  $('btn-am-expand')?.addEventListener('click', () => {
    amState.expanded = !amState.expanded;
    const card = $('am-map-card');
    const btn = $('btn-am-expand');
    card?.classList.toggle('am-expanded', amState.expanded);
    if (btn) btn.textContent = amState.expanded ? '✕ Thu gọn' : '⛶ Mở rộng';
    setTimeout(() => {
      if (map) map.invalidateSize();
    }, 120);
  });

  document.querySelectorAll('#am-kpi-grid .am-kpi-card').forEach((btn) => {
    btn.addEventListener('click', () => openDetailModal(btn.dataset.cat || 'all'));
  });

  document.querySelectorAll('#am-detail-cat-chips .ops-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      amState.detailCat = btn.dataset.dcat || 'all';
      renderDetailModalList();
    });
  });

  $('am-detail-search')?.addEventListener('input', (e) => {
    amState.detailSearch = e.target.value || '';
    renderDetailModalList();
  });

  $('btn-am-export-csv')?.addEventListener('click', exportDetailCsv);
  $('btn-am-copy-list')?.addEventListener('click', () => {
    const list = getFilteredDetailPlaces();
    if (!list.length) {
      showToast('Danh sách đang trống.');
      return;
    }
    const header = `BÁO CÁO QUÉT KHU VỰC (${CAT_META[amState.detailCat]?.label || 'Tất cả'} — ${list.length} điểm)\n`;
    const lines = list.map(
      (p, i) => `${i + 1}. ${p.ten} [${CAT_META[p.loai]?.label || p.loai}] • ${formatDist(p.khoang_cach_m)}${p.dia_chi ? ` — ${p.dia_chi}` : ''}`
    );
    copyTextToClipboard(header + lines.join('\n'));
  });

  $('btn-am-exclusions')?.addEventListener('click', () => {
    renderExclusionsModal();
    $('am-exclusions-modal')?.classList.remove('hidden');
  });

  $('btn-am-add-kw')?.addEventListener('click', async () => {
    const inp = $('am-ex-kw-input');
    const kw = (inp?.value || '').trim();
    if (!kw) return;
    const cur = (amState.workspace.exclude_keywords || []).slice();
    if (!cur.some((x) => normSearchStr(x) === normSearchStr(kw))) {
      cur.push(kw);
      await persistWorkspacePatch({ exclude_keywords: cur });
      inp.value = '';
      renderAll();
      renderExclusionsModal();
      showToast(`Đã thêm từ khóa loại trừ "${kw}".`);
    }
  });

  $('btn-am-reset-kw')?.addEventListener('click', async () => {
    await persistWorkspacePatch({ exclude_keywords: ['điện cơ'] });
    renderAll();
    renderExclusionsModal();
    showToast('Đã đặt lại từ khóa mặc định ("điện cơ").');
  });

  $('btn-am-clear-ex-places')?.addEventListener('click', async () => {
    if (!confirm('Khôi phục tất cả đối thủ đã loại trừ riêng lẻ?')) return;
    await persistWorkspacePatch({ excluded_places: [] });
    renderAll();
    renderExclusionsModal();
    showToast('Đã khôi phục tất cả đối thủ đã loại. Hãy quét lại khu vực để nạp đủ.');
  });

  $('btn-am-directions')?.addEventListener('click', openDirectionsModal);

  $('btn-am-copy-route')?.addEventListener('click', () => {
    const route = amState.workspace.route;
    if (!route) return;
    const lines = [
      `🛣️ TUYẾN PHÁT TỜ RƠI TỐI ƯU (${route.cac_diem_dung.length} điểm • ${formatDist(route.tong_quang_duong_m)})`,
      `⏱️ Xe máy: ~${formatMinutes(route.thoi_gian_xe_may_phut)} | Đi bộ: ~${formatMinutes(route.thoi_gian_di_bo_phut)}`,
      `🚩 Xuất phát: ${route.diem_xuat_phat?.ten || 'Siêu thị'}`,
      ...route.cac_diem_dung.map(
        (s, i) => `${i + 1}. ${s.ten} (${CAT_META[s.loai]?.label || s.loai}) — ${s.dia_chi || formatDist(s.khoang_cach_m)}`
      ),
      `🗺️ Google Maps: ${buildGoogleMapsRouteUrl(route)}`,
    ];
    copyTextToClipboard(lines.join('\n'));
  });

  $('btn-am-copy-directions')?.addEventListener('click', () => {
    const route = amState.workspace.route;
    if (!route || !route.chi_dan) return;
    const text = route.chi_dan.map((s) => `${s.hanh_dong}: ${s.noi_dung}`).join('\n');
    copyTextToClipboard(text);
  });

  $('btn-am-recalc-route')?.addEventListener('click', async () => {
    const btn = $('btn-am-recalc-route');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/map/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          center: getActiveCenters()[0],
          radius: amState.workspace.radius,
        }),
      });
      if (res.workspace) amState.workspace = res.workspace;
      renderAll();
      showToast('Đã tính lại tuyến phát tờ rơi tối ưu.');
    } catch (err) {
      showToast(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.querySelectorAll('#am-ci-filter .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      amState.ciFilter = btn.dataset.cifilter || 'ALL';
      document.querySelectorAll('#am-ci-filter .ops-seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderStatusPanel();
      renderMapLayers();
    });
  });

  $('btn-am-ggkey')?.addEventListener('click', () => {
    const st = $('am-ggkey-status');
    if (st) {
      st.className = `ops-pill ${amState.hasGoogleKey ? 'ok' : 'neutral'}`;
      st.textContent = amState.hasGoogleKey
        ? '✅ Đã cấu hình Google Places API Key trên máy chủ.'
        : 'Chưa cấu hình Key Google (hiện đang quét miễn phí bằng OpenStreetMap).';
    }
    if ($('am-ggkey-input')) $('am-ggkey-input').value = '';
    $('am-ggkey-modal')?.classList.remove('hidden');
  });

  $('btn-am-save-ggkey')?.addEventListener('click', async () => {
    const val = ($('am-ggkey-input')?.value || '').trim();
    if (!val) {
      showToast('Nhập Google Places API Key trước khi lưu.');
      return;
    }
    const res = await persistWorkspacePatch({ google_places_api_key: val });
    if (res) {
      $('am-ggkey-modal')?.classList.add('hidden');
      renderAll();
      showToast('Đã lưu Google Places API Key bảo mật trên server.');
    }
  });

  $('btn-am-clear-ggkey')?.addEventListener('click', async () => {
    if (!confirm('Xóa Google Places API Key đã lưu trên máy chủ?')) return;
    const res = await persistWorkspacePatch({ google_places_api_key: '' });
    if (res) {
      $('am-ggkey-modal')?.classList.add('hidden');
      renderAll();
      showToast('Đã xóa Google Places API Key.');
    }
  });

  window.DMX275AreaMap = {
    openAreaMap,
  };

  if (canAccessMap() && window.location.hash === '#area-map') {
    openAreaMap();
  }
})();
