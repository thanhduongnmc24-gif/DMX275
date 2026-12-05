/* ============================================================================
 * DMX275 — Bản Đồ Khu Vực, Quét Đối Thủ & Quy Hoạch Khối Truyền Thông
 * (CHỈ Admin & Quản trị viên)
 * Sử dụng Leaflet (vendored local, Canvas renderer) + Google/OSM tiles + /api/map/*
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

  const ZONE_COLORS = [
    '#EF4444', '#84CC16', '#3B82F6', '#D97706', '#EAB308',
    '#06B6D4', '#EC4899', '#F97316', '#10B981', '#8B5CF6',
    '#6366F1', '#14B8A6',
  ];

  const ZONE_STATUS_LABELS = {
    chua_trien_khai: 'Chưa triển khai',
    dang_trien_khai: 'Đang triển khai',
    hoan_thanh: 'Hoàn thành',
  };

  const ROUTE_COLORS = ['#1659e8', '#dc2626', '#0d9488', '#d97706', '#7c3aed', '#db2777'];

  const amState = {
    loaded: false,
    scanning: false,
    basemap: localStorage.getItem('dmx275_am_basemap') || 'gg-road',
    mode: 'scan', // 'scan' | 'zones'
    pickCenterMode: false,
    showRoute: true,
    statusMode: false,
    expanded: false,
    ciFilter: 'ALL',
    detailCat: 'all',
    detailSearch: '',
    hasGoogleKey: false,
    controlsCollapsed: false,
    // Zone planning state
    zoneTool: 'view', // 'view' | 'draw'
    drawMethod: 'freehand', // 'freehand' | 'cell' | 'pan'
    selectedZoneId: '',
    drawZoneId: '',
    isDrawingStroke: false,
    freehandPts: [],
    zoneSubTab: 'blocks', // 'blocks' | 'pois' | 'staff'
    editingZoneColor: ZONE_COLORS[0],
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
      zones: [],
      zone_origin: { lat: 15.126256, lng: 108.80275 },
      zone_grid_m: 200,
    },
    checkins: [],
    flyerPlan: null,
  };

  let map = null;
  let canvasRenderer = null;
  let tileLayer = null;
  let centersLayer = null;
  let poisLayer = null;
  let routeLayer = null;
  let statusLayer = null;
  let zonesLayer = null;
  let drawLayer = null;
  let freehandLine = null;
  const poiMarkersById = new Map();

  // Photo cache & lazy-load queue for scanned places
  const placePhotosCache = new Map();
  let photoObserver = null;
  let activePhotoFetches = 0;
  const pendingPhotoQueue = [];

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

  function haversineM(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function compassDirectionVi(fromLat, fromLng, toLat, toLng) {
    const dLat = toLat - fromLat;
    const dLng = (toLng - fromLng) * Math.cos((fromLat * Math.PI) / 180);
    if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return 'Trung tâm';
    const deg = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
    const dirs = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];
    return dirs[Math.round(deg / 45) % 8];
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

  function getZoneOrigin() {
    const ws = amState.workspace;
    if (ws.zone_origin && Number.isFinite(Number(ws.zone_origin.lat)) && Number.isFinite(Number(ws.zone_origin.lng))) {
      return { lat: Number(ws.zone_origin.lat), lng: Number(ws.zone_origin.lng) };
    }
    const c = getActiveCenters()[0];
    return { lat: Number(c.lat), lng: Number(c.lng) };
  }

  function getZoneGridMeters() {
    return Math.round(Math.max(100, Math.min(800, Number(amState.workspace.zone_grid_m || 200))));
  }

  /* ==========================================================================
   * TOÁN LƯỚI Ô VUÔNG KHÔNG CHỒNG LẤN (CHO QUY HOẠCH KHỐI KHU VỰC)
   * ========================================================================== */
  function gridStepDeg(originLat, gridMeters) {
    const dLat = gridMeters / 111320;
    const cosLat = Math.max(0.15, Math.cos((originLat * Math.PI) / 180));
    const dLng = gridMeters / (111320 * cosLat);
    return { dLat, dLng };
  }

  function latLngToCell(lat, lng, origin, gridMeters) {
    const { dLat, dLng } = gridStepDeg(origin.lat, gridMeters);
    const gy = Math.floor((lat - origin.lat) / dLat + 0.5);
    const gx = Math.floor((lng - origin.lng) / dLng + 0.5);
    return [gx, gy];
  }

  function cellCenterLatLng(gx, gy, origin, gridMeters) {
    const { dLat, dLng } = gridStepDeg(origin.lat, gridMeters);
    return [origin.lat + gy * dLat, origin.lng + gx * dLng];
  }

  function cellBoundsLatLng(gx, gy, origin, gridMeters) {
    const { dLat, dLng } = gridStepDeg(origin.lat, gridMeters);
    const latC = origin.lat + gy * dLat;
    const lngC = origin.lng + gx * dLng;
    return [
      [latC - dLat / 2, lngC - dLng / 2],
      [latC + dLat / 2, lngC + dLng / 2],
    ];
  }

  function pointInPolygon(lat, lng, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i][0];
      const xi = poly[i][1];
      const yj = poly[j][0];
      const xj = poly[j][1];
      const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function buildCellToZoneMap() {
    const mapObj = new Map();
    const zones = amState.workspace.zones || [];
    for (const z of zones) {
      for (const pair of z.cells || []) {
        mapObj.set(`${pair[0]},${pair[1]}`, z);
      }
    }
    return mapObj;
  }

  function isCellInsideScanCircle(gx, gy, origin, gridMeters) {
    const [la, lo] = cellCenterLatLng(gx, gy, origin, gridMeters);
    const radius = Number(amState.workspace.radius || 2000);
    const centers = getActiveCenters();
    return centers.some((c) => haversineM(Number(c.lat), Number(c.lng), la, lo) <= radius + gridMeters * 0.2);
  }

  function findZoneForPlace(place, cellMap, origin, gridMeters) {
    if (!place || !cellMap.size) return null;
    const [gx, gy] = latLngToCell(Number(place.lat), Number(place.lng), origin, gridMeters);
    return cellMap.get(`${gx},${gy}`) || null;
  }

  function computeZoneStats(zone, places, origin, gridMeters) {
    const cells = Array.isArray(zone.cells) ? zone.cells : [];
    const cellSet = new Set(cells.map((c) => `${c[0]},${c[1]}`));
    const insidePlaces = [];
    const catCounts = { doi_thu: 0, cho: 0, truong_hoc: 0, he_thong_mwg: 0, khac: 0 };

    for (const p of places || []) {
      const [gx, gy] = latLngToCell(Number(p.lat), Number(p.lng), origin, gridMeters);
      if (cellSet.has(`${gx},${gy}`)) {
        insidePlaces.push(p);
        if (Object.prototype.hasOwnProperty.call(catCounts, p.loai)) {
          catCounts[p.loai] += 1;
        }
      }
    }

    const keyPois = insidePlaces.filter((p) => p.loai === 'cho' || p.loai === 'truong_hoc' || p.loai === 'doi_thu');
    let sumLat = 0;
    let sumLng = 0;
    let bestAnchor = null;
    if (cells.length) {
      for (const [gx, gy] of cells) {
        const [la, lo] = cellCenterLatLng(gx, gy, origin, gridMeters);
        sumLat += la;
        sumLng += lo;
      }
      const avgLat = sumLat / cells.length;
      const avgLng = sumLng / cells.length;
      // Chọn ô gần trọng tâm nhất để đặt badge số luôn nằm trong khối
      let minD = Infinity;
      for (const [gx, gy] of cells) {
        const [la, lo] = cellCenterLatLng(gx, gy, origin, gridMeters);
        const d = (la - avgLat) ** 2 + (lo - avgLng) ** 2;
        if (d < minD) {
          minD = d;
          bestAnchor = [la, lo];
        }
      }
    }

    const center = getActiveCenters()[0];
    const distM = bestAnchor ? Math.round(haversineM(Number(center.lat), Number(center.lng), bestAnchor[0], bestAnchor[1])) : 0;
    const dir = bestAnchor ? compassDirectionVi(Number(center.lat), Number(center.lng), bestAnchor[0], bestAnchor[1]) : 'Chưa vẽ';
    const areaKm2 = (cells.length * gridMeters * gridMeters) / 1_000_000;

    return {
      insidePlaces,
      keyPois,
      catCounts,
      anchor: bestAnchor,
      distM,
      dir,
      areaKm2,
    };
  }

  function autoDivideZones(numZones = 10, gridMeters = 200) {
    const center = getActiveCenters()[0];
    const origin = { lat: Number(center.lat), lng: Number(center.lng) };
    const radius = Number(amState.workspace.radius || 2000);
    const maxStep = Math.ceil(radius / gridMeters) + 1;

    // 1. Tạo danh sách toàn bộ ô lưới nằm trong vòng bán kính
    const allCells = [];
    for (let gx = -maxStep; gx <= maxStep; gx++) {
      for (let gy = -maxStep; gy <= maxStep; gy++) {
        const [la, lo] = cellCenterLatLng(gx, gy, origin, gridMeters);
        if (haversineM(origin.lat, origin.lng, la, lo) <= radius + gridMeters * 0.25) {
          allCells.push({ gx, gy, la, lo });
        }
      }
    }

    if (!allCells.length) {
      showToast('Bán kính quá nhỏ để chia ô lưới.');
      return;
    }

    const k = Math.max(2, Math.min(numZones, allCells.length, 16));

    // 2. Khởi tạo tâm cụm đều (1 tâm lõi gần siêu thị + k-1 tâm phân bổ theo vòng góc)
    const centroids = [];
    if (k >= 5) {
      centroids.push({ x: 0, y: 0 });
      const ringCount = k - 1;
      const ringR = (radius / gridMeters) * 0.62;
      for (let i = 0; i < ringCount; i++) {
        const ang = (2 * Math.PI * i) / ringCount - Math.PI / 2;
        centroids.push({ x: Math.cos(ang) * ringR, y: Math.sin(ang) * ringR });
      }
    } else {
      const ringR = (radius / gridMeters) * 0.52;
      for (let i = 0; i < k; i++) {
        const ang = (2 * Math.PI * i) / k - Math.PI / 2;
        centroids.push({ x: Math.cos(ang) * ringR, y: Math.sin(ang) * ringR });
      }
    }

    // 3. K-means nhẹ trên tọa độ ô (10 vòng lặp -> khối gọn, liên thông, không chồng lấn)
    const assignments = new Array(allCells.length).fill(0);
    for (let iter = 0; iter < 10; iter++) {
      for (let i = 0; i < allCells.length; i++) {
        const c = allCells[i];
        let best = 0;
        let bestD = Infinity;
        for (let j = 0; j < centroids.length; j++) {
          const dx = c.gx - centroids[j].x;
          const dy = c.gy - centroids[j].y;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            best = j;
          }
        }
        assignments[i] = best;
      }

      const sums = centroids.map(() => ({ x: 0, y: 0, n: 0 }));
      for (let i = 0; i < allCells.length; i++) {
        const a = assignments[i];
        sums[a].x += allCells[i].gx;
        sums[a].y += allCells[i].gy;
        sums[a].n += 1;
      }
      for (let j = 0; j < centroids.length; j++) {
        if (sums[j].n > 0) {
          centroids[j].x = sums[j].x / sums[j].n;
          centroids[j].y = sums[j].y / sums[j].n;
        }
      }
    }

    // 4. Gom các ô vào từng khối & tự đặt tên theo cứ điểm nổi bật
    const buckets = Array.from({ length: k }, () => []);
    for (let i = 0; i < allCells.length; i++) {
      buckets[assignments[i]].push([allCells[i].gx, allCells[i].gy]);
    }

    const places = amState.workspace.places || [];
    const rawZones = buckets
      .filter((cells) => cells.length > 0)
      .map((cells, idx) => {
        const tempZone = { cells };
        const st = computeZoneStats(tempZone, places, origin, gridMeters);
        const topPoi =
          st.insidePlaces.find((p) => p.loai === 'cho') ||
          st.insidePlaces.find((p) => p.loai === 'truong_hoc') ||
          st.insidePlaces.find((p) => p.loai === 'doi_thu') ||
          st.insidePlaces[0];
        const autoName = topPoi
          ? `Khu ${topPoi.ten.slice(0, 34)}`
          : `Khối ${idx + 1} · Hướng ${st.dir}`;
        const score = st.catCounts.cho * 4 + st.catCounts.truong_hoc * 3 + st.catCounts.doi_thu * 2 + st.insidePlaces.length * 0.5;
        return {
          id: `zone_${Date.now()}_${idx + 1}`,
          so: idx + 1,
          ten: autoName,
          mau: ZONE_COLORS[idx % ZONE_COLORS.length],
          uu_tien: 'B',
          phu_trach: '',
          trang_thai: 'chua_trien_khai',
          ngay_ke_hoach: '',
          khung_gio: 'Sáng 07:00–09:00',
          so_to_roi: 0,
          ghi_chu: '',
          cells,
          _score: score,
        };
      });

    // Sắp xếp theo độ nóng để gán mức ưu tiên A / B / C tự động
    const ranked = rawZones.slice().sort((a, b) => b._score - a._score);
    const aCut = Math.max(1, Math.round(ranked.length * 0.3));
    const bCut = Math.max(aCut + 1, Math.round(ranked.length * 0.7));
    ranked.forEach((z, rankIdx) => {
      z.uu_tien = rankIdx < aCut ? 'A' : rankIdx < bCut ? 'B' : 'C';
    });

    const finalZones = rawZones.map(({ _score, ...z }, idx) => ({ ...z, so: idx + 1 }));
    amState.workspace.zones = finalZones;
    amState.workspace.zone_origin = origin;
    amState.workspace.zone_grid_m = gridMeters;
    amState.selectedZoneId = finalZones[0]?.id || '';
    amState.drawZoneId = finalZones[0]?.id || '';

    renderAll();
    persistWorkspacePatch({
      zones: finalZones,
      zone_origin: origin,
      zone_grid_m: gridMeters,
    });
    showToast(`Đã chia tự động thành ${finalZones.length} khối truyền thông không chồng lấn!`);
  }

  /* ==========================================================================
   * KHỞI TẠO BẢN ĐỒ LEAFLET (CANVAS RENDERER CHỐNG ĐƠ) & BASEMAP SWITCHER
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
    if ($('am-basemap-select')) $('am-basemap-select').value = kind;
    if (!map) return;
    if (tileLayer) map.removeLayer(tileLayer);
    tileLayer = createTileLayer(kind);
    tileLayer.addTo(map);
  }

  function setPickCenterMode(enabled) {
    amState.pickCenterMode = Boolean(enabled);
    $('btn-am-pick-center')?.classList.toggle('active', amState.pickCenterMode);
    $('am-map-canvas')?.classList.toggle('pick-mode', amState.pickCenterMode);
    if (amState.pickCenterMode) {
      amState.zoneTool = 'view';
      updateZoneDrawUi();
      setStatus('🎯 Chạm vào bất kỳ vị trí nào trên bản đồ để đặt tâm quét mới (hoặc kéo trực tiếp ghim 🏪).', 'warn');
    }
    updateMapHint();
  }

  function updateMapHint() {
    const hint = $('am-map-hint');
    if (!hint) return;
    if (amState.pickCenterMode) {
      hint.textContent = '🎯 Đang chọn tâm: Chạm vào điểm muốn đặt tâm siêu thị trên bản đồ.';
    } else if (amState.mode === 'zones' && amState.zoneTool === 'draw') {
      if (amState.drawMethod === 'freehand') {
        hint.textContent = '✍️ Dùng ngón tay (hoặc chuột) khoanh trực tiếp trên bản đồ -> thả ra để tạo vùng khối ngay.';
      } else if (amState.drawMethod === 'pan') {
        hint.textContent = '✋ Kéo di chuyển bản đồ đến khu vực muốn vẽ rồi bấm lại “✍️ Khoanh tay”.';
      } else {
        hint.textContent = '⬜ Chạm trực tiếp từng ô trên bản đồ để thêm/bỏ ô vào khối đang chọn (không chồng lấn).';
      }
    } else if (amState.mode === 'zones') {
      hint.textContent = 'Chạm vào khối màu để chọn • Kéo ghim 🏪 hoặc bấm “🎯 Đổi tâm” để dời tâm siêu thị.';
    } else if (amState.statusMode) {
      hint.textContent = 'Chế độ Trạng thái phát: Hiển thị các tuyến tờ rơi & ghim check-in GPS thực tế (chạm ghim để xem ảnh).';
    } else {
      hint.textContent = 'Kéo thả ghim 🏪 hoặc bấm “🎯 Đổi tâm” để dời điểm quét • Chạm vào ghim địa điểm để xem chi tiết';
    }
  }

  async function moveCenterTo(lat, lng, labelText = '') {
    const cleanLat = Number(Number(lat).toFixed(6));
    const cleanLng = Number(Number(lng).toFixed(6));
    const ten = labelText || `Điểm quét (${cleanLat.toFixed(4)}, ${cleanLng.toFixed(4)})`;
    amState.workspace.center = { lat: cleanLat, lng: cleanLng, ten };
    amState.workspace.selected_store_ids = [];
    renderStoresChips();
    renderCentersLayer();
    setStatus(`📍 Đã chuyển tâm quét đến: ${ten} (${cleanLat.toFixed(5)}, ${cleanLng.toFixed(5)}). Bấm “🔍 Quét khu vực” để quét.`, 'ok');
    await persistWorkspacePatch({
      center: amState.workspace.center,
      selected_store_ids: [],
    });
  }

  function ensureMapInit() {
    if (map || typeof window.L === 'undefined') return;
    const container = $('am-map-canvas');
    if (!container) return;

    const c = amState.workspace.center || { lat: 15.126256, lng: 108.80275 };
    canvasRenderer = L.canvas({ padding: 0.5 });
    map = L.map(container, {
      center: [Number(c.lat), Number(c.lng)],
      zoom: 14,
      zoomControl: true,
      preferCanvas: true,
    });

    tileLayer = createTileLayer(amState.basemap);
    tileLayer.addTo(map);

    zonesLayer = L.layerGroup().addTo(map);
    drawLayer = L.layerGroup().addTo(map);
    centersLayer = L.layerGroup().addTo(map);
    poisLayer = L.layerGroup().addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    statusLayer = L.layerGroup().addTo(map);

    map.on('click', async (ev) => {
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));

      // 1. Chế độ chọn tâm quét mới
      if (amState.pickCenterMode) {
        setPickCenterMode(false);
        await moveCenterTo(lat, lng);
        return;
      }

      // 2. Chế độ chấm ô lưới
      if (amState.mode === 'zones' && amState.zoneTool === 'draw' && amState.drawMethod === 'cell') {
        handleZoneMapClick(lat, lng);
        return;
      }
    });

    // Vẽ khoanh vùng bằng tay (Pointer Events hỗ trợ mượt cả cảm ứng iPhone lẫn chuột máy tính)
    const activePointers = new Set();
    let lastClientX = 0;
    let lastClientY = 0;

    const getLatLngFromPointer = (ev) => {
      const rect = container.getBoundingClientRect();
      const pt = L.point(ev.clientX - rect.left, ev.clientY - rect.top);
      return map.containerPointToLatLng(pt);
    };

    container.addEventListener('pointerdown', (ev) => {
      activePointers.add(ev.pointerId);
      if (amState.mode !== 'zones' || amState.zoneTool !== 'draw' || amState.drawMethod !== 'freehand') return;
      if (activePointers.size > 1 || (ev.pointerType === 'mouse' && ev.button !== 0)) {
        // Nếu người dùng dùng 2 ngón phóng to/thu nhỏ -> hủy nét vẽ đang dở
        amState.isDrawingStroke = false;
        amState.freehandPts = [];
        drawLayer.clearLayers();
        freehandLine = null;
        return;
      }
      if (ev.target.closest('.leaflet-control')) return;
      ev.preventDefault();
      try { container.setPointerCapture(ev.pointerId); } catch {}

      const ll = getLatLngFromPointer(ev);
      amState.isDrawingStroke = true;
      amState.freehandPts = [[ll.lat, ll.lng]];
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;

      drawLayer.clearLayers();
      const activeZ = (amState.workspace.zones || []).find((z) => z.id === amState.drawZoneId);
      freehandLine = L.polyline(amState.freehandPts, {
        color: activeZ?.mau || '#facc15',
        weight: 4,
        opacity: 0.95,
        dashArray: '6 4',
        renderer: canvasRenderer,
        interactive: false,
      }).addTo(drawLayer);
    });

    container.addEventListener('pointermove', (ev) => {
      if (!amState.isDrawingStroke || activePointers.size > 1) return;
      ev.preventDefault();
      const dx = ev.clientX - lastClientX;
      const dy = ev.clientY - lastClientY;
      if (dx * dx + dy * dy < 36) return; // Lọc điểm cách tối thiểu 6px cho mượt
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      const ll = getLatLngFromPointer(ev);
      amState.freehandPts.push([ll.lat, ll.lng]);
      if (freehandLine) {
        freehandLine.setLatLngs(amState.freehandPts);
      }
    });

    const finishFreehandStroke = async (ev) => {
      activePointers.delete(ev.pointerId);
      if (!amState.isDrawingStroke) return;
      amState.isDrawingStroke = false;
      try { container.releasePointerCapture(ev.pointerId); } catch {}
      const pts = amState.freehandPts.slice();
      amState.freehandPts = [];
      drawLayer.clearLayers();
      freehandLine = null;
      if (pts.length >= 2) {
        await applyFreehandStrokeToActiveZone(pts);
      }
    };

    container.addEventListener('pointerup', finishFreehandStroke);
    container.addEventListener('pointercancel', (ev) => {
      activePointers.delete(ev.pointerId);
      amState.isDrawingStroke = false;
      amState.freehandPts = [];
      drawLayer.clearLayers();
      freehandLine = null;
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
        amState.controlsCollapsed = Boolean(amState.workspace.scanned_at);
        if (!amState.selectedZoneId && amState.workspace.zones?.length) {
          amState.selectedZoneId = amState.workspace.zones[0].id;
          amState.drawZoneId = amState.workspace.zones[0].id;
        }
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
   * CHUYỂN CHẾ ĐỘ: TỔNG QUAN & QUÉT | QUY HOẠCH KHỐI
   * ========================================================================== */
  function applyModeUi() {
    const isZones = amState.mode === 'zones';
    document.querySelectorAll('#am-mode-tabs .am-mode-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === amState.mode);
    });

    $('btn-am-toggle-route')?.classList.toggle('hidden', isZones);
    $('btn-am-toggle-status')?.classList.toggle('hidden', isZones);
    $('am-zone-tool-switch')?.classList.toggle('hidden', !isZones);

    $('am-legend-poi')?.classList.toggle('hidden', isZones);
    $('am-legend-zones')?.classList.toggle('hidden', !isZones);

    $('am-kpi-grid')?.classList.toggle('hidden', isZones);
    $('am-zones-panel')?.classList.toggle('hidden', !isZones);
    if (isZones) {
      $('am-status-panel')?.classList.add('hidden');
      $('am-route-card')?.classList.add('hidden');
    } else {
      amState.zoneTool = 'view';
      amState.freehandPts = [];
      renderRouteCard();
      renderStatusPanel();
    }

    updateZoneDrawUi();
    updateMapHint();
  }

  function updateZoneDrawUi() {
    const isDrawing = amState.mode === 'zones' && amState.zoneTool === 'draw';
    document.querySelectorAll('#am-zone-tool-switch .ops-seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.ztool === amState.zoneTool);
    });
    $('am-zone-draw-bar')?.classList.toggle('hidden', !isDrawing);

    document.querySelectorAll('#am-draw-method-switch .ops-seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.dmethod === amState.drawMethod);
    });
    const isFreehand = isDrawing && amState.drawMethod === 'freehand';
    $('am-map-canvas')?.classList.toggle('freehand-mode', isFreehand);
    if (map) {
      if (isFreehand) {
        map.dragging.disable();
      } else {
        map.dragging.enable();
      }
    }

    const sel = $('am-draw-zone-select');
    if (sel) {
      const zones = amState.workspace.zones || [];
      sel.innerHTML = zones.length
        ? zones.map((z) => `<option value="${escapeHtml(z.id)}">${z.so}. ${escapeHtml(z.ten)}</option>`).join('')
        : '<option value="">(Chưa có khối)</option>';
      if (amState.drawZoneId && zones.some((z) => z.id === amState.drawZoneId)) {
        sel.value = amState.drawZoneId;
      } else if (zones.length) {
        amState.drawZoneId = zones[0].id;
        sel.value = amState.drawZoneId;
      }
    }
    updateMapHint();
  }

  /* ==========================================================================
   * RENDER TOÀN BỘ GIAO DIỆN & TỪNG LAYER BẢN ĐỒ ĐỘC LẬP (KHÔNG ĐƠ)
   * ========================================================================== */
  function renderControlsVisibility() {
    const ws = amState.workspace;
    const card = $('am-controls-card');
    const bar = $('am-compact-bar');
    if (card) card.classList.toggle('hidden', amState.controlsCollapsed);
    if (bar) bar.classList.toggle('hidden', !amState.controlsCollapsed);

    const c = getActiveCenters()[0] || ws.center || {};
    const counts = ws.counts || { all: 0, doi_thu: 0 };
    if ($('am-compact-title')) {
      $('am-compact-title').textContent = `🏪 ${c.ten || 'Siêu thị'}`;
    }
    if ($('am-compact-sub')) {
      const coordStr = Number.isFinite(Number(c.lat)) ? `${Number(c.lat).toFixed(4)}, ${Number(c.lng).toFixed(4)}` : '';
      const scanPart = ws.scanned_at
        ? `${counts.all || 0} điểm (${counts.doi_thu || 0} đối thủ) • BK ${formatDist(ws.radius || 2000)}`
        : `BK ${formatDist(ws.radius || 2000)} • Chưa quét`;
      $('am-compact-sub').textContent = coordStr ? `${coordStr} • ${scanPart}` : scanPart;
    }
  }

  function renderAll() {
    const ws = amState.workspace;
    renderControlsVisibility();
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

    const zoneCount = Array.isArray(ws.zones) ? ws.zones.length : 0;
    if ($('am-zone-tab-cnt')) $('am-zone-tab-cnt').textContent = String(zoneCount);

    if (ws.scanned_at) {
      const srcStr = ws.sources?.length ? ws.sources.join(' + ') : 'OpenStreetMap';
      const who = ws.updated_by_name ? ` • ${ws.updated_by_name}` : '';
      setStatus(
        `✅ Quét gần nhất: ${counts.all} điểm (${counts.doi_thu} đối thủ, ${counts.truong_hoc} trường, ${counts.cho} chợ) • Nguồn: ${srcStr} • ${formatDate(ws.scanned_at)}${who}`,
        'ok'
      );
    } else {
      setStatus(
        `📍 Tâm hiện tại: ${ws.center?.ten || 'Siêu thị'} • Bán kính ${formatDist(ws.radius || 2000)}. Dán link Maps hoặc kéo ghim 🏪 để chỉnh tâm.`,
        'neutral'
      );
    }

    applyModeUi();
    renderStoresChips();
    renderMapLayers();
    if (amState.mode === 'zones') {
      renderZonesPanel();
    } else {
      renderRouteCard();
      renderStatusPanel();
    }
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
      wrap.innerHTML = '<span class="muted" style="font-size:0.8rem">Chưa có siêu thị lưu sẵn. Dán link Maps hoặc tìm địa chỉ rồi bấm “＋ Lưu ST”.</span>';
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
        renderCentersLayer();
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
        renderCentersLayer();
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

  function renderCentersLayer() {
    if (!map || !centersLayer) return;
    centersLayer.clearLayers();

    const ws = amState.workspace;
    const radius = Number(ws.radius || 2000);
    const centers = getActiveCenters();
    const isSingle = centers.length === 1;

    for (const c of centers) {
      const circle = L.circle([Number(c.lat), Number(c.lng)], {
        radius,
        color: '#1659e8',
        weight: 2,
        dashArray: '6 6',
        fillColor: '#1659e8',
        fillOpacity: amState.mode === 'zones' ? 0.03 : 0.08,
        renderer: canvasRenderer,
        interactive: false,
      }).addTo(centersLayer);

      const centerIcon = L.divIcon({
        className: '',
        html: '<div class="am-pin-center" title="Kéo để dời vị trí tâm quét">🏪</div>',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      const marker = L.marker([Number(c.lat), Number(c.lng)], {
        icon: centerIcon,
        zIndexOffset: 600,
        draggable: isSingle,
      })
        .bindPopup(
          `<div class="am-popup"><div class="am-popup-title">🏪 ${escapeHtml(c.ten || 'Tâm quét')}</div>` +
            `<div class="am-popup-meta">Tọa độ: ${Number(c.lat).toFixed(5)}, ${Number(c.lng).toFixed(5)}<br/>Bán kính quét: ${escapeHtml(formatDist(radius))}` +
            (isSingle ? '<br/><em>Mẹo: Kéo thả ghim 🏪 này để dời điểm quét</em>' : '') +
            `</div></div>`
        )
        .addTo(centersLayer);

      if (isSingle) {
        marker.on('drag', (ev) => {
          circle.setLatLng(ev.target.getLatLng());
        });
        marker.on('dragend', async (ev) => {
          const pos = ev.target.getLatLng();
          await moveCenterTo(pos.lat, pos.lng);
        });
      }
    }
  }

  function renderZonesLayer() {
    if (!map || !zonesLayer) return;
    zonesLayer.clearLayers();
    drawLayer.clearLayers();

    if (amState.mode !== 'zones') return;

    const zones = amState.workspace.zones || [];
    const origin = getZoneOrigin();
    const gridMeters = getZoneGridMeters();
    const places = amState.workspace.places || [];
    const { dLat, dLng } = gridStepDeg(origin.lat, gridMeters);

    zones.forEach((z) => {
      const cells = Array.isArray(z.cells) ? z.cells : [];
      if (!cells.length) return;
      const isSelected = z.id === amState.selectedZoneId;
      const cellSet = new Set(cells.map((c) => `${c[0]},${c[1]}`));

      // Vẽ từng ô màu mờ trên Canvas (không có đường viền trong để nhìn gọn như ảnh mẫu)
      const borderSegments = [];
      for (const [gx, gy] of cells) {
        const latC = origin.lat + gy * dLat;
        const lngC = origin.lng + gx * dLng;
        const sLat = latC - dLat / 2;
        const nLat = latC + dLat / 2;
        const wLng = lngC - dLng / 2;
        const eLng = lngC + dLng / 2;

        const rect = L.rectangle(
          [
            [sLat, wLng],
            [nLat, eLng],
          ],
          {
            stroke: false,
            fillColor: z.mau,
            fillOpacity: isSelected ? 0.42 : 0.25,
            renderer: canvasRenderer,
            interactive: amState.zoneTool === 'view',
          }
        );

        if (amState.zoneTool === 'view') {
          rect.on('click', () => selectZone(z.id, false));
        }
        rect.addTo(zonesLayer);

        // Chỉ vẽ cạnh ngoài (outer contour) nơi tiếp giáp ô không thuộc cùng khối
        if (!cellSet.has(`${gx},${gy + 1}`)) borderSegments.push([[nLat, wLng], [nLat, eLng]]);
        if (!cellSet.has(`${gx},${gy - 1}`)) borderSegments.push([[sLat, wLng], [sLat, eLng]]);
        if (!cellSet.has(`${gx - 1},${gy}`)) borderSegments.push([[sLat, wLng], [nLat, wLng]]);
        if (!cellSet.has(`${gx + 1},${gy}`)) borderSegments.push([[sLat, eLng], [nLat, eLng]]);
      }

      if (borderSegments.length) {
        L.polyline(borderSegments, {
          color: isSelected ? '#facc15' : z.mau,
          weight: isSelected ? 3.2 : 2,
          opacity: 0.95,
          renderer: canvasRenderer,
          interactive: false,
        }).addTo(zonesLayer);
      }

      // Badge số khối ngay trọng tâm
      const st = computeZoneStats(z, places, origin, gridMeters);
      if (st.anchor) {
        const icon = L.divIcon({
          className: '',
          html: `<div class="am-pin-zone${isSelected ? ' selected' : ''}" style="background:${escapeHtml(z.mau)}">${z.so}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        const badge = L.marker(st.anchor, {
          icon,
          zIndexOffset: isSelected ? 520 : 420,
          interactive: amState.zoneTool === 'view',
        });
        if (amState.zoneTool === 'view') {
          badge.on('click', () => selectZone(z.id, false));
        }
        badge.addTo(zonesLayer);
      }
    });

    // Vẽ chấm nhỏ cho các cứ điểm (chợ, trường, đối thủ) khi đang ở chế độ Quy hoạch
    for (const p of places) {
      if (p.loai === 'he_thong_mwg') continue;
      const meta = CAT_META[p.loai] || CAT_META.khac;
      L.circleMarker([Number(p.lat), Number(p.lng)], {
        radius: p.loai === 'cho' || p.loai === 'truong_hoc' ? 5 : 4,
        color: '#ffffff',
        weight: 1.5,
        fillColor: meta.color,
        fillOpacity: 0.92,
        renderer: canvasRenderer,
        interactive: amState.zoneTool === 'view',
      })
        .bindPopup(() => makePlacePopupNode(p))
        .addTo(zonesLayer);
    }


  }

  function renderMapLayers() {
    if (!map) return;
    renderCentersLayer();
    poisLayer.clearLayers();
    routeLayer.clearLayers();
    statusLayer.clearLayers();
    zonesLayer.clearLayers();
    drawLayer.clearLayers();
    poiMarkersById.clear();

    if (amState.mode === 'zones') {
      renderZonesLayer();
      return;
    }

    const ws = amState.workspace;

    // 1. Chế độ TRẠNG THÁI PHÁT TỜ RƠI (tuyến + check-in GPS thực tế)
    if (amState.statusMode) {
      updateMapHint();
      const cacTuyen = Array.isArray(amState.flyerPlan?.cacTuyen) ? amState.flyerPlan.cacTuyen : [];
      cacTuyen.forEach((t, idx) => {
        const coords =
          Array.isArray(t.toaDoDuongThucTe) && t.toaDoDuongThucTe.length >= 2
            ? t.toaDoDuongThucTe
            : Array.isArray(t.cacToaDo)
              ? t.cacToaDo
              : [];
        if (coords.length >= 2) {
          L.polyline(coords, {
            color: ROUTE_COLORS[idx % ROUTE_COLORS.length],
            weight: 4,
            opacity: 0.85,
            renderer: canvasRenderer,
          })
            .bindPopup(`<div class="am-popup"><div class="am-popup-title">🛣️ ${escapeHtml(t.ten || `Tuyến ${idx + 1}`)}</div></div>`)
            .addTo(statusLayer);
        }
      });

      if (!cacTuyen.length && ws.route?.toa_do_duong_di?.length >= 2) {
        L.polyline(ws.route.toa_do_duong_di, { color: '#1659e8', weight: 4, opacity: 0.75, renderer: canvasRenderer }).addTo(statusLayer);
      }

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

    updateMapHint();

    // 2. Chế độ POI chuẩn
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

    // 3. Tuyến Phát Tờ Rơi Tối Ưu
    const route = ws.route;
    if (amState.showRoute && route && Array.isArray(route.toa_do_duong_di) && route.toa_do_duong_di.length >= 2) {
      L.polyline(route.toa_do_duong_di, {
        color: '#0f172a',
        weight: 6,
        opacity: 0.4,
        renderer: canvasRenderer,
      }).addTo(routeLayer);
      L.polyline(route.toa_do_duong_di, {
        color: '#1659e8',
        weight: 3.5,
        opacity: 0.95,
        dashArray: route.la_duong_thuc_te ? null : '8 6',
        renderer: canvasRenderer,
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
   * QUY HOẠCH KHỐI KHU VỰC: VẼ, CHỌN, SỬA TÊN & LÊN KẾ HOẠCH
   * ========================================================================== */
  function selectZone(zoneId, panToZone = true) {
    amState.selectedZoneId = zoneId;
    renderZonesLayer();
    renderZonesPanel();
    if (panToZone && map) {
      const z = (amState.workspace.zones || []).find((x) => x.id === zoneId);
      if (z && z.cells?.length) {
        const st = computeZoneStats(z, amState.workspace.places, getZoneOrigin(), getZoneGridMeters());
        if (st.anchor) {
          map.panTo(st.anchor, { animate: true });
        }
      }
    }
  }

  async function handleZoneMapClick(lat, lng) {
    const zones = amState.workspace.zones || [];
    let target = zones.find((z) => z.id === amState.drawZoneId);
    if (!target) {
      showToast('Hãy tạo ít nhất 1 khối trước khi vẽ.');
      return;
    }



    // Chế độ chấm ô lưới (1 ô chỉ thuộc tối đa 1 khối)
    const origin = getZoneOrigin();
    const gridMeters = getZoneGridMeters();
    const [gx, gy] = latLngToCell(lat, lng, origin, gridMeters);
    if (!isCellInsideScanCircle(gx, gy, origin, gridMeters)) {
      showToast('Chỉ được vẽ khối ở bên trong vòng tròn bán kính quét.');
      return;
    }
    const key = `${gx},${gy}`;

    const alreadyInTarget = (target.cells || []).some((c) => c[0] === gx && c[1] === gy);
    if (alreadyInTarget) {
      target.cells = target.cells.filter((c) => !(c[0] === gx && c[1] === gy));
    } else {
      // Gỡ ô này khỏi các khối khác nếu có -> đảm bảo không bao giờ chồng lấn
      zones.forEach((z) => {
        if (z.id !== target.id && Array.isArray(z.cells)) {
          z.cells = z.cells.filter((c) => `${c[0]},${c[1]}` !== key);
        }
      });
      if (!Array.isArray(target.cells)) target.cells = [];
      target.cells.push([gx, gy]);
    }

    amState.selectedZoneId = target.id;
    renderZonesLayer();
    renderZonesPanel();
    await persistWorkspacePatch({
      zones: amState.workspace.zones,
      zone_origin: origin,
      zone_grid_m: gridMeters,
    });
  }

  async function applyFreehandStrokeToActiveZone(strokePts) {
    if (!Array.isArray(strokePts) || strokePts.length < 2) return;
    const zones = amState.workspace.zones || [];
    const target = zones.find((z) => z.id === amState.drawZoneId);
    if (!target) return;

    const origin = getZoneOrigin();
    const gridMeters = getZoneGridMeters();
    const addedKeys = new Set();
    const addedCells = [];
    const addCell = (gx, gy) => {
      const k = `${gx},${gy}`;
      if (addedKeys.has(k)) return;
      if (!isCellInsideScanCircle(gx, gy, origin, gridMeters)) return;
      addedKeys.add(k);
      addedCells.push([gx, gy]);
    };

    // 1. Lấy tất cả các ô mà nét vạch đi qua (kể cả khi người dùng chỉ quẹt 1 dải đường)
    for (let i = 0; i < strokePts.length; i++) {
      const [la, lo] = strokePts[i];
      const [gx, gy] = latLngToCell(la, lo, origin, gridMeters);
      addCell(gx, gy);
      if (i > 0) {
        const [pLa, pLo] = strokePts[i - 1];
        const steps = Math.max(1, Math.ceil(haversineM(pLa, pLo, la, lo) / (gridMeters * 0.45)));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const [igx, igy] = latLngToCell(pLa + (la - pLa) * t, pLo + (lo - pLo) * t, origin, gridMeters);
          addCell(igx, igy);
        }
      }
    }

    // 2. Nếu nét khoanh có từ 3 điểm trở lên -> tự khép kín thành vùng và lấy toàn bộ ô bên trong
    if (strokePts.length >= 3) {
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const [la, lo] of strokePts) {
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
        if (lo < minLng) minLng = lo;
        if (lo > maxLng) maxLng = lo;
      }
      const [gx0, gy0] = latLngToCell(minLat, minLng, origin, gridMeters);
      const [gx1, gy1] = latLngToCell(maxLat, maxLng, origin, gridMeters);
      for (let gx = Math.min(gx0, gx1); gx <= Math.max(gx0, gx1); gx++) {
        for (let gy = Math.min(gy0, gy1); gy <= Math.max(gy0, gy1); gy++) {
          const [la, lo] = cellCenterLatLng(gx, gy, origin, gridMeters);
          if (pointInPolygon(la, lo, strokePts)) {
            addCell(gx, gy);
          }
        }
      }
    }

    if (!addedCells.length) {
      showToast('Vui lòng khoanh ở bên trong vòng tròn bán kính quét.');
      return;
    }

    // 3. Gỡ ô trùng khỏi các khối khác để đảm bảo không bao giờ chồng lấn
    zones.forEach((z) => {
      if (z.id !== target.id && Array.isArray(z.cells)) {
        z.cells = z.cells.filter((c) => !addedKeys.has(`${c[0]},${c[1]}`));
      }
    });

    const existingKeys = new Set((target.cells || []).map((c) => `${c[0]},${c[1]}`));
    if (!Array.isArray(target.cells)) target.cells = [];
    for (const pair of addedCells) {
      const k = `${pair[0]},${pair[1]}`;
      if (!existingKeys.has(k)) {
        target.cells.push(pair);
        existingKeys.add(k);
      }
    }

    amState.selectedZoneId = target.id;
    renderZonesLayer();
    renderZonesPanel();
    await persistWorkspacePatch({
      zones: amState.workspace.zones,
      zone_origin: origin,
      zone_grid_m: gridMeters,
    });
    showToast(`Đã khoanh thêm ${addedCells.length} ô vào "${target.ten}".`);
  }

  function openZoneModal(zoneId) {
    const z = (amState.workspace.zones || []).find((x) => x.id === zoneId);
    if (!z) return;

    $('am-z-id').value = z.id;
    $('am-zone-modal-title').textContent = `✏️ Khối #${z.so} — Sửa tên & Lên kế hoạch`;
    $('am-z-name').value = z.ten || '';
    $('am-z-priority').value = z.uu_tien || 'B';
    $('am-z-status').value = z.trang_thai || 'chua_trien_khai';
    $('am-z-staff').value = z.phu_trach || '';
    $('am-z-date').value = z.ngay_ke_hoach || '';
    $('am-z-shift').value = z.khung_gio || '';
    $('am-z-flyers').value = z.so_to_roi ? String(z.so_to_roi) : '';
    $('am-z-notes').value = z.ghi_chu || '';
    amState.editingZoneColor = z.mau || ZONE_COLORS[0];

    const swBox = $('am-z-color-swatches');
    if (swBox) {
      swBox.innerHTML = '';
      ZONE_COLORS.forEach((hex) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `am-z-swatch${hex.toLowerCase() === amState.editingZoneColor.toLowerCase() ? ' active' : ''}`;
        b.style.background = hex;
        b.addEventListener('click', () => {
          amState.editingZoneColor = hex;
          swBox.querySelectorAll('.am-z-swatch').forEach((x) => x.classList.toggle('active', x === b));
        });
        swBox.appendChild(b);
      });
    }

    $('am-zone-modal')?.classList.remove('hidden');
  }

  function renderZonesPanel() {
    const ws = amState.workspace;
    const zones = Array.isArray(ws.zones) ? ws.zones : [];
    const places = Array.isArray(ws.places) ? ws.places : [];
    const origin = getZoneOrigin();
    const gridMeters = getZoneGridMeters();

    if ($('am-zone-grid-note')) {
      $('am-zone-grid-note').textContent = `Khu vực chia theo lưới ô ~${gridMeters}m: một ô chỉ thuộc một khối nên các khối không đè lên nhau. Ranh giới để định hướng truyền thông – không phải ranh giới hành chính.`;
    }

    const statsById = new Map();
    let totalKeyPois = 0;
    let totalAreaKm2 = 0;
    let assignedCount = 0;
    const staffMap = new Map();

    zones.forEach((z) => {
      const st = computeZoneStats(z, places, origin, gridMeters);
      statsById.set(z.id, st);
      totalKeyPois += st.keyPois.length;
      totalAreaKm2 += st.areaKm2;
      if (z.phu_trach && z.phu_trach.trim()) {
        assignedCount += 1;
        z.phu_trach
          .split(/[,;\/]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((person) => {
            if (!staffMap.has(person)) staffMap.set(person, []);
            staffMap.get(person).push({ zone: z, stats: st });
          });
      }
    });

    if ($('am-zkpi-blocks')) $('am-zkpi-blocks').textContent = String(zones.length);
    if ($('am-zkpi-pois')) $('am-zkpi-pois').textContent = String(totalKeyPois);
    if ($('am-zkpi-area')) $('am-zkpi-area').textContent = `${totalAreaKm2.toFixed(1)} km²`;
    if ($('am-zkpi-staff')) $('am-zkpi-staff').textContent = `${assignedCount}/${zones.length}`;

    if ($('am-zsub-blocks')) $('am-zsub-blocks').textContent = String(zones.length);
    if ($('am-zsub-pois')) $('am-zsub-pois').textContent = String(totalKeyPois);
    if ($('am-zsub-staff')) $('am-zsub-staff').textContent = String(staffMap.size);

    // Quick 2-col selector cards (giống ảnh mẫu)
    const qGrid = $('am-zone-quick-grid');
    if (qGrid) {
      if (!zones.length) {
        qGrid.innerHTML =
          '<div class="empty-state" style="grid-column:1/-1">Chưa có khối khu vực nào. Bấm <strong>“🪄 Chia lại khối”</strong> để tự động chia khu vực quanh siêu thị hoặc <strong>“✏️ Vẽ khối mới”</strong> để tự khoanh vùng.</div>';
      } else {
        qGrid.innerHTML = '';
        zones.forEach((z) => {
          const st = statsById.get(z.id);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `am-zone-quick-card${z.id === amState.selectedZoneId ? ' active' : ''}`;
          const staffStr = z.phu_trach ? ` · ${escapeHtml(z.phu_trach)}` : '';
          btn.innerHTML =
            `<span class="am-zone-num" style="background:${escapeHtml(z.mau)}">${z.so}</span>` +
            `<div class="am-zone-quick-info">` +
              `<div class="am-zone-quick-name">${escapeHtml(z.ten)}</div>` +
              `<div class="am-zone-quick-meta">Ưu tiên ${escapeHtml(z.uu_tien)} · ${st.keyPois.length} cứ điểm${staffStr}</div>` +
            `</div>`;
          btn.addEventListener('click', () => selectZone(z.id, true));
          qGrid.appendChild(btn);
        });
      }
    }

    // Sub-tabs active state
    document.querySelectorAll('#am-zone-subtabs .am-zone-subtab').forEach((b) => {
      b.classList.toggle('active', b.dataset.zsub === amState.zoneSubTab);
    });

    const subBox = $('am-zone-subcontent');
    if (!subBox) return;

    if (!zones.length) {
      subBox.innerHTML = '';
      return;
    }

    if (amState.zoneSubTab === 'blocks') {
      const grid = document.createElement('div');
      grid.className = 'am-zone-detail-grid';
      zones.forEach((z) => {
        const st = statsById.get(z.id);
        const card = document.createElement('div');
        card.className = `am-zone-detail-card${z.id === amState.selectedZoneId ? ' active' : ''}`;
        const statusLabel = ZONE_STATUS_LABELS[z.trang_thai] || 'Chưa triển khai';
        const planParts = [];
        if (z.ngay_ke_hoach) planParts.push(`📅 ${z.ngay_ke_hoach}`);
        if (z.khung_gio) planParts.push(`🕒 ${z.khung_gio}`);
        if (z.so_to_roi) planParts.push(`📄 ${z.so_to_roi} tờ rơi`);
        if (z.phu_trach) planParts.push(`👤 ${z.phu_trach}`);

        card.innerHTML =
          `<div class="am-zone-detail-head">` +
            `<span class="am-zone-num" style="background:${escapeHtml(z.mau)}">${z.so}</span>` +
            `<span class="am-zone-pri pri-${escapeHtml(z.uu_tien)}">${escapeHtml(z.uu_tien)}</span>` +
            `<div style="min-width:0;flex:1">` +
              `<div class="am-place-title">${escapeHtml(z.ten)}</div>` +
              `<div class="am-place-sub" style="margin-top:2px">${escapeHtml(formatDist(st.distM))} · hướng ${escapeHtml(st.dir)} · ${st.areaKm2.toFixed(2)} km²</div>` +
            `</div>` +
            `<button type="button" class="btn btn-ghost btn-sm" data-edit-zone="${escapeHtml(z.id)}" title="Đổi tên & Lên kế hoạch">✏️</button>` +
          `</div>` +
          `<div class="am-zone-tags">` +
            `<span class="am-zone-tag st-${escapeHtml(z.trang_thai)}">${escapeHtml(statusLabel)}</span>` +
            (st.catCounts.cho ? `<span class="am-zone-tag">Chợ: ${st.catCounts.cho}</span>` : '') +
            (st.catCounts.truong_hoc ? `<span class="am-zone-tag">Trường: ${st.catCounts.truong_hoc}</span>` : '') +
            (st.catCounts.doi_thu ? `<span class="am-zone-tag">Đối thủ: ${st.catCounts.doi_thu}</span>` : '') +
            `<span class="am-zone-tag">${st.insidePlaces.length} điểm trong khối</span>` +
          `</div>` +
          (planParts.length || z.ghi_chu
            ? `<div class="am-zone-plan-box">` +
                (planParts.length ? `<div>${escapeHtml(planParts.join(' • '))}</div>` : '') +
                (z.ghi_chu ? `<div style="margin-top:3px">📝 ${escapeHtml(z.ghi_chu)}</div>` : '') +
              `</div>`
            : '');

        card.addEventListener('click', (ev) => {
          if (ev.target.closest('button')) return;
          selectZone(z.id, true);
        });
        card.querySelector('button[data-edit-zone]')?.addEventListener('click', () => openZoneModal(z.id));
        grid.appendChild(card);
      });
      subBox.innerHTML = '';
      subBox.appendChild(grid);
      return;
    }

    if (amState.zoneSubTab === 'pois') {
      subBox.innerHTML = '';
      let any = false;
      zones.forEach((z) => {
        const st = statsById.get(z.id);
        if (!st.keyPois.length) return;
        any = true;
        const sec = document.createElement('div');
        sec.className = 'admin-card';
        sec.style.marginBottom = '10px';
        sec.innerHTML =
          `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">` +
            `<span class="am-zone-num" style="background:${escapeHtml(z.mau)}">${z.so}</span>` +
            `<strong>${escapeHtml(z.ten)}</strong>` +
            `<span class="muted" style="margin-left:auto;font-size:0.78rem">${st.keyPois.length} cứ điểm</span>` +
          `</div>`;
        const listDiv = document.createElement('div');
        listDiv.style.display = 'flex';
        listDiv.style.flexDirection = 'column';
        listDiv.style.gap = '6px';
        st.keyPois.forEach((p) => {
          const m = CAT_META[p.loai] || CAT_META.khac;
          const item = document.createElement('div');
          item.className = 'am-stop-row';
          item.innerHTML =
            `<span class="am-cat-pill" style="background:${m.color}">${escapeHtml(m.label)}</span>` +
            `<div class="am-stop-info"><div class="am-stop-name">${escapeHtml(p.ten)}</div>` +
            `<div class="am-stop-meta">${escapeHtml(formatDist(p.khoang_cach_m))}${p.dia_chi ? ` • ${escapeHtml(p.dia_chi)}` : ''}</div></div>`;
          item.addEventListener('click', () => focusPlaceOnMap(p));
          listDiv.appendChild(item);
        });
        sec.appendChild(listDiv);
        subBox.appendChild(sec);
      });
      if (!any) {
        subBox.innerHTML = '<div class="empty-state">Chưa có cứ điểm (Chợ, Trường học, Đối thủ) nào nằm trong các khối. Hãy bấm “🔍 Quét khu vực” trước.</div>';
      }
      return;
    }

    // Tab Người phụ trách
    subBox.innerHTML = '';
    if (!staffMap.size) {
      subBox.innerHTML = '<div class="empty-state">Chưa phân công người phụ trách cho khối nào. Bấm biểu tượng ✏️ trên từng khối để gán NV/PG phụ trách.</div>';
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'am-zone-detail-grid';
    staffMap.forEach((entries, person) => {
      const card = document.createElement('div');
      card.className = 'am-zone-detail-card';
      const totalFlyers = entries.reduce((s, e) => s + Number(e.zone.so_to_roi || 0), 0);
      const totalPois = entries.reduce((s, e) => s + e.stats.keyPois.length, 0);
      card.innerHTML =
        `<div class="am-place-title">👤 ${escapeHtml(person)}</div>` +
        `<div class="am-place-sub">Phụ trách ${entries.length} khối • ${totalPois} cứ điểm${totalFlyers ? ` • ${totalFlyers} tờ rơi` : ''}</div>` +
        `<div class="am-zone-tags">${entries
          .map(
            (e) =>
              `<span class="am-zone-mini-pill" style="background:${escapeHtml(e.zone.mau)}">${e.zone.so}. ${escapeHtml(e.zone.ten)}</span>`
          )
          .join('')}</div>`;
      grid.appendChild(card);
    });
    subBox.appendChild(grid);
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
    if (amState.mode === 'zones') {
      card.classList.add('hidden');
      return;
    }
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
      const hasLatLng =
        Number.isFinite(Number(ci.lat)) &&
        Number.isFinite(Number(ci.lng)) &&
        (Math.abs(Number(ci.lat)) > 0.001 || Math.abs(Number(ci.lng)) > 0.001);
      if (!hasLatLng) return false;
      if (amState.ciFilter === 'PG' && ci.nhom !== 'PG') return false;
      if (amState.ciFilter === 'NV' && ci.nhom !== 'NV') return false;
      return true;
    });
  }

  function renderStatusPanel() {
    const panel = $('am-status-panel');
    if (!panel) return;
    const show = amState.mode === 'scan' && amState.statusMode;
    panel.classList.toggle('hidden', !show);
    if (!show) return;

    const allGps = (amState.checkins || []).filter(
      (ci) =>
        Number.isFinite(Number(ci.lat)) &&
        Number.isFinite(Number(ci.lng)) &&
        (Math.abs(Number(ci.lat)) > 0.001 || Math.abs(Number(ci.lng)) > 0.001)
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
          `<button type="button" class="btn btn-ghost btn-sm" data-focus="1">📍 Xem trên bản đồ</button>` +
          (ci.image_url ? `<button type="button" class="btn btn-primary btn-sm" data-photo="1">📷 Xem ảnh</button>` : '') +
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
    if (amState.mode === 'zones') {
      map.setView([Number(place.lat), Number(place.lng)], 17);
      $('am-map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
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
      amState.controlsCollapsed = true;
      renderAll();
      fitMapToActiveCenters();
      setTimeout(() => map && map.invalidateSize(), 120);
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
   * ẢNH ĐỊA ĐIỂM (VỆ TINH TỨC THÌ + TẢI LƯỜI ẢNH THỰC TẾ QUA /api/map/place-photos)
   * ========================================================================== */
  function renderPhotoStripInto(container, place, realPhotos = [], isLoading = false) {
    if (!container) return;
    if (isLoading) {
      container.classList.remove('hidden');
      container.innerHTML = '<span class="am-place-photos-loading">📷 Đang tải ảnh thực tế...</span>';
      return;
    }

    const list = (Array.isArray(realPhotos) ? realPhotos : []).map((ph) => ({
      url: ph.url,
      caption: ph.caption || place.ten,
      tag: ph.source || 'Ảnh',
    }));

    if (!list.length) {
      container.innerHTML = '';
      container.classList.add('hidden');
      return;
    }

    container.classList.remove('hidden');
    container.innerHTML = '';
    list.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'am-place-thumb';
      btn.title = item.caption;
      btn.innerHTML =
        `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.caption)}" loading="lazy" />` +
        `<span class="am-place-thumb-tag">${escapeHtml(item.tag)}</span>`;
      const img = btn.querySelector('img');
      img.addEventListener('error', () => {
        btn.remove();
        if (!container.querySelector('.am-place-thumb')) {
          container.classList.add('hidden');
        }
      });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openLightbox(
          list.map((x, i) => ({ url: x.url, filename: `${place.ten}-${i + 1}.jpg` })),
          idx
        );
      });
      container.appendChild(btn);
    });
  }

  function pumpPhotoQueue() {
    while (activePhotoFetches < 3 && pendingPhotoQueue.length > 0) {
      const job = pendingPhotoQueue.shift();
      if (!job || !job.container.isConnected) continue;
      const cacheKey = String(job.place.id);
      if (placePhotosCache.has(cacheKey)) {
        renderPhotoStripInto(job.container, job.place, placePhotosCache.get(cacheKey));
        continue;
      }
      activePhotoFetches += 1;
      const qs = new URLSearchParams({
        name: job.place.ten || '',
        addr: job.place.dia_chi || '',
        lat: String(job.place.lat),
        lng: String(job.place.lng),
      });
      if (Array.isArray(job.place.photo_refs) && job.place.photo_refs.length) {
        qs.set('refs', job.place.photo_refs.join(','));
      }
      if (job.place.image_url) qs.set('img', job.place.image_url);
      if (job.place.wikimedia_commons) qs.set('wc', job.place.wikimedia_commons);

      apiFetch(`/api/map/place-photos?${qs.toString()}`)
        .then((res) => {
          const photos = Array.isArray(res?.photos) ? res.photos : [];
          placePhotosCache.set(cacheKey, photos);
          if (job.container.isConnected) {
            renderPhotoStripInto(job.container, job.place, photos, false);
          }
        })
        .catch(() => {
          placePhotosCache.set(cacheKey, []);
          if (job.container.isConnected) {
            renderPhotoStripInto(job.container, job.place, [], false);
          }
        })
        .finally(() => {
          activePhotoFetches -= 1;
          pumpPhotoQueue();
        });
    }
  }

  /* ==========================================================================
   * MODAL DANH SÁCH CHI TIẾT ĐỊA ĐIỂM (ĐÃ SỬA LỖI HIỂN THỊ + THÊM ẢNH)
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
    $('am-detail-modal')?.classList.remove('hidden');
    renderDetailModalList();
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
    if (photoObserver) {
      photoObserver.disconnect();
      photoObserver = null;
    }
    pendingPhotoQueue.length = 0;

    if (!list.length) {
      box.innerHTML = '<div class="empty-state">Không có địa điểm nào trong mục này.</div>';
      return;
    }

    const cellMap = buildCellToZoneMap();
    const origin = getZoneOrigin();
    const gridMeters = getZoneGridMeters();

    if (typeof IntersectionObserver !== 'undefined') {
      photoObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const el = entry.target;
            photoObserver?.unobserve(el);
            const place = el._amPlace;
            if (!place) return;
            pendingPhotoQueue.push({ container: el, place });
            pumpPhotoQueue();
          });
        },
        { root: box, rootMargin: '120px' }
      );
    }

    box.innerHTML = '';
    const frag = document.createDocumentFragment();
    list.forEach((p, idx) => {
      const m = CAT_META[p.loai] || CAT_META.khac;
      const gUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.ten} ${p.lat},${p.lng}`)}`;
      const zone = findZoneForPlace(p, cellMap, origin, gridMeters);

      const row = document.createElement('div');
      row.className = 'am-place-row';
      row.innerHTML =
        `<div class="am-place-body">` +
          `<div class="am-place-main">` +
            `<div class="am-place-title">${idx + 1}. ${escapeHtml(p.ten)}</div>` +
            `<div class="am-place-meta-line">` +
              `<span class="am-cat-pill" style="background:${m.color}">${escapeHtml(m.label)}</span>` +
              (zone ? `<span class="am-zone-mini-pill" style="background:${escapeHtml(zone.mau)}">Khối ${zone.so}</span>` : '') +
              `<span class="am-place-sub" style="margin:0">Cách ${escapeHtml(formatDist(p.khoang_cach_m))} • ${escapeHtml(p.nguon || 'OSM')}</span>` +
            `</div>` +
            (p.dia_chi ? `<div class="am-place-addr">📍 ${escapeHtml(p.dia_chi)}</div>` : '') +
          `</div>` +
        `</div>` +
        `<div class="am-place-photos"></div>` +
        `<div class="am-place-actions">` +
          `<button type="button" class="btn btn-ghost btn-sm" data-focus="1">📍 Bản đồ</button>` +
          `<a class="btn btn-ghost btn-sm" href="${escapeHtml(gUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Ảnh &amp; Map ↗</a>` +
          (p.loai === 'doi_thu'
            ? `<button type="button" class="btn btn-danger-outline btn-sm" data-ex="1" style="margin-left:auto">🚫 Loại</button>`
            : '') +
        `</div>`;

      const photoStrip = row.querySelector('.am-place-photos');
      const cached = placePhotosCache.get(String(p.id));
      if (cached) {
        renderPhotoStripInto(photoStrip, p, cached, false);
      } else {
        renderPhotoStripInto(photoStrip, p, [], true);
        if (idx < 8 || !photoObserver) {
          pendingPhotoQueue.push({ container: photoStrip, place: p });
        } else {
          photoStrip._amPlace = p;
          photoObserver.observe(photoStrip);
        }
      }

      row.querySelector('button[data-focus]')?.addEventListener('click', () => focusPlaceOnMap(p));
      row.querySelector('button[data-ex]')?.addEventListener('click', () => excludeSingleCompetitor(p));
      frag.appendChild(row);
    });
    box.appendChild(frag);
    pumpPhotoQueue();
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
            `<div class="am-place-actions"><button type="button" class="btn btn-ghost btn-sm">Khôi phục</button></div>`;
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
   * TÌM VỊ TRÍ / DÁN LINK GOOGLE MAPS (CHỐNG ĐƠ + TỰ CHỌN KHI DÁN LINK)
   * ========================================================================== */
  function parseClientDirectCoords(raw) {
    let txt = String(raw || '').trim();
    if (!txt) return null;
    try {
      txt = decodeURIComponent(txt);
    } catch {}
    const patterns = [
      /!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/,
      /!2d(-?\d{1,3}\.\d{3,})!3d(-?\d{1,2}\.\d{3,})/,
      /[?&](?:q|query|ll|sll|center|coordinate|destination)=(?:loc:)?(-?\d{1,2}\.\d{3,})[,\s+]+(-?\d{1,3}\.\d{3,})/,
      /@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/,
      /(?:^|\s)(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})(?:\s|$)/,
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = txt.match(patterns[i]);
      if (m) {
        const lat = Number(i === 1 ? m[2] : m[1]);
        const lng = Number(i === 1 ? m[1] : m[2]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          let name = '';
          const pm = txt.match(/\/maps\/place\/([^\/@?#]+)/i);
          if (pm && pm[1]) name = pm[1].replace(/\+/g, ' ').trim();
          return { lat, lng, name };
        }
      }
    }
    return null;
  }

  async function applySearchResult(r) {
    const resultsBox = $('am-search-results');
    if (resultsBox) resultsBox.classList.add('hidden');
    await moveCenterTo(r.lat, r.lng, r.short_name);
    fitMapToActiveCenters();
  }

  async function handleGeocodeSearch(autoSelectFirst = false) {
    const q = ($('am-search-input')?.value || '').trim();
    if (!q) {
      showToast('Nhập tên siêu thị, địa chỉ, tọa độ hoặc dán link Google Maps.');
      return;
    }

    const resultsBox = $('am-search-results');

    // Xử lý tức thì trên trình duyệt nếu đã có sẵn tọa độ trong link/chuỗi -> 0ms không đơ!
    const instant = parseClientDirectCoords(q);
    if (instant) {
      const firstLine = q.split(/\r?\n/)[0].trim();
      const textHint = firstLine && !/^https?:\/\//i.test(firstLine) && !parseClientDirectCoords(firstLine) ? firstLine.slice(0, 120) : '';
      const label = instant.name || textHint || `Vị trí (${instant.lat.toFixed(5)}, ${instant.lng.toFixed(5)})`;
      await applySearchResult({ lat: instant.lat, lng: instant.lng, short_name: label });
      showToast(`Đã nhận vị trí: ${label}`);
      return;
    }

    const btn = $('btn-am-search');
    const prevTxt = btn ? btn.textContent : 'Tìm';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳...';
    }
    setStatus('⏳ Đang phân tích địa chỉ / giải mã link Google Maps...', 'warn');

    try {
      const c = getActiveCenters()[0];
      const qs = new URLSearchParams({ q });
      if (c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))) {
        qs.set('lat', String(c.lat));
        qs.set('lng', String(c.lng));
      }
      const data = await apiFetch(`/api/map/geocode?${qs.toString()}`);
      const results = data.results || [];
      if (!results.length) {
        if (resultsBox) {
          resultsBox.innerHTML = `<div style="padding:10px" class="muted">${escapeHtml(
            data.warning || 'Không tìm thấy địa chỉ khớp. Thử dán link Google Maps siêu thị hoặc tọa độ (VD: 15.126, 108.802).'
          )}</div>`;
          resultsBox.classList.remove('hidden');
        }
        setStatus('⚠️ Không tìm thấy địa chỉ. Hãy thử dán link Google Maps trực tiếp.', 'warn');
        return;
      }

      // Nếu dán link Maps hoặc chỉ có 1 kết quả trực tiếp -> tự động di chuyển tâm ngay!
      if (data.direct || (autoSelectFirst && results.length === 1)) {
        await applySearchResult(results[0]);
        showToast(`Đã nhận vị trí: ${results[0].short_name}`);
        return;
      }

      if (resultsBox) {
        resultsBox.innerHTML = '';
        results.forEach((r) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'am-search-item';
          item.innerHTML = `<strong>📍 ${escapeHtml(r.short_name)}</strong><span>${escapeHtml(r.display_name)}</span>`;
          item.addEventListener('click', () => applySearchResult(r));
          resultsBox.appendChild(item);
        });
        resultsBox.classList.remove('hidden');
      }
      setStatus(`Tìm thấy ${results.length} vị trí. Chạm kết quả để đặt tâm siêu thị.`, 'ok');
    } catch (err) {
      setStatus(`⚠️ Lỗi tìm vị trí: ${err.message}`, 'warn');
      showToast(err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevTxt;
      }
    }
  }

  /* ==========================================================================
   * SỰ KIỆN GIAO DIỆN
   * ========================================================================== */
  $('btn-am-search')?.addEventListener('click', () => handleGeocodeSearch(false));
  $('am-search-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleGeocodeSearch(false);
    }
  });

  // Tự động nhận diện khi người dùng dán link Google Maps hoặc tọa độ vào ô tìm kiếm
  $('am-search-input')?.addEventListener('paste', () => {
    setTimeout(() => {
      const val = ($('am-search-input')?.value || '').trim();
      if (/maps\.app\.goo\.gl|goo\.gl\/maps|google\.com\/maps|maps\.apple\.com/i.test(val) || parseClientDirectCoords(val)) {
        handleGeocodeSearch(true);
      }
    }, 30);
  });

  $('btn-am-paste-link')?.addEventListener('click', async () => {
    const inp = $('am-search-input');
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const txt = (await navigator.clipboard.readText()).trim();
        if (txt) {
          if (inp) inp.value = txt;
          await handleGeocodeSearch(true);
          return;
        }
      }
    } catch {
      // iOS Safari đôi khi chặn readText -> fallback prompt
    }
    const pasted = prompt('Dán link chia sẻ vị trí Google Maps hoặc tọa độ (VD: https://maps.app.goo.gl/...):');
    if (pasted && pasted.trim()) {
      if (inp) inp.value = pasted.trim();
      await handleGeocodeSearch(true);
    } else if (inp) {
      inp.focus();
    }
  });

  $('btn-am-pick-center')?.addEventListener('click', () => {
    setPickCenterMode(!amState.pickCenterMode);
  });

  // Chuyển tab Tổng quan & Quét <-> Quy hoạch khối
  document.querySelectorAll('#am-mode-tabs .am-mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      amState.mode = btn.dataset.mode || 'scan';
      setPickCenterMode(false);
      renderAll();
      setTimeout(() => map && map.invalidateSize(), 80);
    });
  });

  async function createNewZoneAndDraw(askName = true) {
    const zones = (amState.workspace.zones || []).slice();
    const nextNum = zones.length + 1;
    const defaultName = `Khối ${nextNum}`;
    let finalName = defaultName;
    if (askName) {
      const entered = prompt('Đặt tên cho khối khu vực mới:', defaultName);
      if (!entered || !entered.trim()) return false;
      finalName = entered.trim().slice(0, 120);
    }

    const newZone = {
      id: `zone_${Date.now()}`,
      so: nextNum,
      ten: finalName,
      mau: ZONE_COLORS[(nextNum - 1) % ZONE_COLORS.length],
      uu_tien: 'B',
      phu_trach: '',
      trang_thai: 'chua_trien_khai',
      ngay_ke_hoach: '',
      khung_gio: 'Sáng 07:00–09:00',
      so_to_roi: 0,
      ghi_chu: '',
      cells: [],
    };
    zones.push(newZone);
    amState.workspace.zones = zones;
    if (!zones.some((z) => z.cells?.length)) {
      const c = getActiveCenters()[0];
      amState.workspace.zone_origin = { lat: Number(c.lat), lng: Number(c.lng) };
    }
    amState.selectedZoneId = newZone.id;
    amState.drawZoneId = newZone.id;
    amState.zoneTool = 'draw';
    amState.freehandPts = [];
    setPickCenterMode(false);

    renderAll();
    await persistWorkspacePatch({
      zones: amState.workspace.zones,
      zone_origin: getZoneOrigin(),
      zone_grid_m: getZoneGridMeters(),
    });
    showToast(`Đang vẽ "${newZone.ten}": dùng tay khoanh trực tiếp trên bản đồ để tạo vùng khối!`);
    return true;
  }

  // Thanh chuyển Xem/chọn <-> Vẽ khối (nếu chưa có khối nào -> tự tạo Khối 1 và bật vẽ ngay!)
  document.querySelectorAll('#am-zone-tool-switch .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tool = btn.dataset.ztool || 'view';
      if (tool === 'draw' && !(amState.workspace.zones || []).length) {
        amState.drawMethod = 'freehand';
        await createNewZoneAndDraw(false);
        return;
      }
      amState.zoneTool = tool;
      amState.freehandPts = [];
      setPickCenterMode(false);
      updateZoneDrawUi();
      renderZonesLayer();
    });
  });

  $('btn-am-draw-add-zone')?.addEventListener('click', async () => {
    await createNewZoneAndDraw(true);
  });

  document.querySelectorAll('#am-draw-method-switch .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      amState.drawMethod = btn.dataset.dmethod || 'cell';
      amState.freehandPts = [];
      updateZoneDrawUi();
      renderZonesLayer();
    });
  });

  $('am-draw-zone-select')?.addEventListener('change', (e) => {
    amState.drawZoneId = e.target.value;
    amState.selectedZoneId = e.target.value;
    renderZonesLayer();
  });

  $('btn-am-open-controls')?.addEventListener('click', () => {
    amState.controlsCollapsed = false;
    renderControlsVisibility();
    setTimeout(() => map && map.invalidateSize(), 100);
  });

  $('btn-am-hide-controls')?.addEventListener('click', () => {
    amState.controlsCollapsed = true;
    renderControlsVisibility();
    setTimeout(() => map && map.invalidateSize(), 100);
  });

  $('btn-am-quick-rescan')?.addEventListener('click', runAreaScan);
  $('btn-am-zone-draw-done')?.addEventListener('click', () => {
    amState.zoneTool = 'view';
    amState.freehandPts = [];
    updateZoneDrawUi();
    renderZonesLayer();
  });

  // Sub-tabs Quy hoạch: Khối / Cứ điểm / Người phụ trách
  document.querySelectorAll('#am-zone-subtabs .am-zone-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      amState.zoneSubTab = btn.dataset.zsub || 'blocks';
      renderZonesPanel();
    });
  });

  // Nút Chia lại khối -> mở modal chọn số khối & kích thước ô
  $('btn-am-auto-zones')?.addEventListener('click', () => {
    const r = Number(amState.workspace.radius || 2000);
    if ($('am-az-grid')) {
      $('am-az-grid').value = r <= 1500 ? '150' : r <= 4000 ? '200' : r <= 8000 ? '300' : '500';
    }
    $('am-auto-zones-modal')?.classList.remove('hidden');
  });

  $('btn-am-az-confirm')?.addEventListener('click', () => {
    const cnt = Number($('am-az-count')?.value || 10);
    const gridM = Number($('am-az-grid')?.value || 200);
    $('am-auto-zones-modal')?.classList.add('hidden');
    autoDivideZones(cnt, gridM);
  });

  // Nút Vẽ khối mới
  $('btn-am-new-zone')?.addEventListener('click', async () => {
    amState.drawMethod = 'freehand';
    const ok = await createNewZoneAndDraw(true);
    if (ok) $('am-map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Copy kế hoạch các khối
  $('btn-am-copy-zones')?.addEventListener('click', () => {
    const zones = amState.workspace.zones || [];
    if (!zones.length) {
      showToast('Chưa có khối nào để sao chép.');
      return;
    }
    const origin = getZoneOrigin();
    const gridMeters = getZoneGridMeters();
    const places = amState.workspace.places || [];
    const lines = [
      `🚩 KẾ HOẠCH QUY HOẠCH KHU VỰC (${zones.length} khối — ${amState.workspace.center?.ten || 'Siêu thị'})`,
      ...zones.map((z) => {
        const st = computeZoneStats(z, places, origin, gridMeters);
        const statusTxt = ZONE_STATUS_LABELS[z.trang_thai] || 'Chưa triển khai';
        const parts = [
          `Ưu tiên ${z.uu_tien}`,
          `${st.keyPois.length} cứ điểm (Chợ:${st.catCounts.cho}, Trường:${st.catCounts.truong_hoc}, Đối thủ:${st.catCounts.doi_thu})`,
          z.phu_trach ? `Phụ trách: ${z.phu_trach}` : 'Chưa gán NV',
          statusTxt,
        ];
        if (z.ngay_ke_hoach) parts.push(`Ngày: ${z.ngay_ke_hoach}`);
        if (z.so_to_roi) parts.push(`${z.so_to_roi} tờ rơi`);
        return `${z.so}. ${z.ten} — ${parts.join(' | ')}${z.ghi_chu ? `\n   Ghi chú: ${z.ghi_chu}` : ''}`;
      }),
    ];
    copyTextToClipboard(lines.join('\n'));
  });

  // Lưu sửa khối & kế hoạch
  $('btn-am-z-save')?.addEventListener('click', async () => {
    const id = $('am-z-id')?.value;
    const z = (amState.workspace.zones || []).find((x) => x.id === id);
    if (!z) return;
    z.ten = ($('am-z-name')?.value || '').trim().slice(0, 120) || z.ten;
    z.uu_tien = $('am-z-priority')?.value || 'B';
    z.trang_thai = $('am-z-status')?.value || 'chua_trien_khai';
    z.mau = amState.editingZoneColor || z.mau;
    z.phu_trach = ($('am-z-staff')?.value || '').trim().slice(0, 160);
    z.ngay_ke_hoach = ($('am-z-date')?.value || '').trim().slice(0, 20);
    z.khung_gio = ($('am-z-shift')?.value || '').trim().slice(0, 60);
    z.so_to_roi = Math.max(0, Math.round(Number($('am-z-flyers')?.value || 0) || 0));
    z.ghi_chu = ($('am-z-notes')?.value || '').trim().slice(0, 400);

    $('am-zone-modal')?.classList.add('hidden');
    renderAll();
    await persistWorkspacePatch({ zones: amState.workspace.zones });
    showToast(`Đã lưu kế hoạch cho "${z.ten}".`);
  });

  $('btn-am-z-redraw')?.addEventListener('click', () => {
    const id = $('am-z-id')?.value;
    if (!id) return;
    $('am-zone-modal')?.classList.add('hidden');
    amState.selectedZoneId = id;
    amState.drawZoneId = id;
    amState.zoneTool = 'draw';
    amState.freehandPts = [];
    updateZoneDrawUi();
    renderZonesLayer();
    $('am-map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('btn-am-z-delete')?.addEventListener('click', async () => {
    const id = $('am-z-id')?.value;
    const z = (amState.workspace.zones || []).find((x) => x.id === id);
    if (!z || !confirm(`Xóa khối "${z.ten}"?`)) return;
    const nextZones = (amState.workspace.zones || [])
      .filter((x) => x.id !== id)
      .map((x, idx) => ({ ...x, so: idx + 1 }));
    amState.workspace.zones = nextZones;
    amState.selectedZoneId = nextZones[0]?.id || '';
    amState.drawZoneId = nextZones[0]?.id || '';
    $('am-zone-modal')?.classList.add('hidden');
    renderAll();
    await persistWorkspacePatch({ zones: nextZones });
    showToast(`Đã xóa khối "${z.ten}".`);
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
        await moveCenterTo(lat, lng, `Vị trí của tôi (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        fitMapToActiveCenters();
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
    renderCentersLayer();
    await persistWorkspacePatch({ saved_stores: stores, center: amState.workspace.center });
    showToast(`Đã lưu siêu thị "${newStore.ten}".`);
  });

  document.querySelectorAll('#am-radius-chips .ops-chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const r = Number(chip.dataset.radius || 2000);
      amState.workspace.radius = r;
      if ($('am-radius-input')) $('am-radius-input').value = String(r);
      document.querySelectorAll('#am-radius-chips .ops-chip').forEach((b) => b.classList.toggle('active', b === chip));
      renderCentersLayer();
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
    renderCentersLayer();
    await persistWorkspacePatch({ radius: r });
  });

  $('btn-am-scan')?.addEventListener('click', runAreaScan);
  $('btn-am-reload')?.addEventListener('click', () => openAreaMap(true));

  $('am-basemap-select')?.addEventListener('change', (e) => {
    applyBasemap(e.target.value || 'gg-road');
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
