import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import { getGooglePlacesApiKey, haversineMeters } from '../../_lib/area-map.js';
import { ensurePGAndCheckinTables } from '../../_lib/pg-schedule.js';

function proxyImgUrl(rawUrl) {
  return `/api/map/img-proxy?u=${encodeURIComponent(rawUrl)}`;
}

/**
 * GET /api/map/place-photos?name=...&addr=...&lat=...&lng=...&refs=...&img=...&wc=...
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Trả về tối đa 4 HÌNH ẢNH THỰC TẾ (mặt tiền, chợ, trường, cửa hàng) của địa điểm quét được:
 *   1) Google Places API Photos (nếu có photo_refs hoặc đã cấu hình Key GG)
 *   2) Ảnh check-in thực tế của nhân sự (R2) trong bán kính 180m
 *   3) Ảnh từ OSM / Wikimedia Commons / Wikipedia tiếng Việt
 *   4) Ảnh thực tế từ Bing Images Async (hỗ trợ cả URL tương đối & tuyệt đối)
 *   5) Dự phòng chắc chắn: ảnh thực tế từ Bing Thumbnail CDN (th.bing.com/th?q=...)
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const name = (url.searchParams.get('name') || '').trim().slice(0, 140);
  const addr = (url.searchParams.get('addr') || '').trim().slice(0, 140);
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  const refsRaw = (url.searchParams.get('refs') || '').trim();
  const directImg = (url.searchParams.get('img') || '').trim();
  const wcTag = (url.searchParams.get('wc') || '').trim();

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return jsonResponse({ photos: [] });
  }

  const photos = [];
  const seen = new Set();
  const pushPhoto = (photoUrl, caption, source, dedupeKey = null) => {
    const clean = String(photoUrl || '').trim();
    const key = dedupeKey || clean;
    if (!clean || seen.has(key) || photos.length >= 4) return;
    seen.add(key);
    photos.push({ url: clean, caption: String(caption || name || 'Ảnh địa điểm').slice(0, 120), source });
  };

  // 1. Ảnh trực tiếp từ thẻ OSM
  if (directImg && /^https?:\/\//i.test(directImg)) {
    pushPhoto(directImg, name || 'Ảnh OSM', 'OSM');
  }

  // 2. Ảnh Google Places API (chính xác nhất khi đã nhập Key GG)
  const googleKey = await getGooglePlacesApiKey(env).catch(() => '');
  if (googleKey) {
    const refs = refsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4);
    if (refs.length) {
      for (const ref of refs) {
        pushPhoto(`/api/map/place-photo?ref=${encodeURIComponent(ref)}`, name || 'Ảnh Google Maps', 'Google');
      }
    } else if (name) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const findUrl = `https://maps.googleapis.com/maps/api/place/findplacefromtext/json?input=${encodeURIComponent(name)}&inputtype=textquery&locationbias=circle:300@${lat.toFixed(6)},${lng.toFixed(6)}&fields=name,photos&language=vi&key=${encodeURIComponent(googleKey)}`;
        const res = await fetch(findUrl, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const json = await res.json().catch(() => null);
          const cand = Array.isArray(json?.candidates) ? json.candidates[0] : null;
          const ggPhotos = Array.isArray(cand?.photos) ? cand.photos.slice(0, 4) : [];
          for (const ph of ggPhotos) {
            if (ph?.photo_reference) {
              pushPhoto(
                `/api/map/place-photo?ref=${encodeURIComponent(ph.photo_reference)}`,
                cand?.name || name,
                'Google'
              );
            }
          }
        }
      } catch {
        // Bỏ qua nếu timeout
      }
    }
  }

  // 3. Ảnh check-in thực tế từ D1 trong bán kính 180m
  try {
    await ensurePGAndCheckinTables(env);
    const dLat = 0.002;
    const dLng = 0.002;
    const ciRows = await env.DB.prepare(
      `SELECT ho_ten, dia_diem, lat, lng, r2_key
       FROM checkins
       WHERE r2_key != '' AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?
       ORDER BY created_at DESC
       LIMIT 10`
    )
      .bind(lat - dLat, lat + dLat, lng - dLng, lng + dLng)
      .all();

    for (const r of ciRows?.results || []) {
      if (photos.length >= 4) break;
      const dist = haversineMeters(lat, lng, Number(r.lat), Number(r.lng));
      if (dist <= 180 && r.r2_key) {
        pushPhoto(`/api/images/${r.r2_key}`, `Check-in • ${r.ho_ten || 'Nhân sự'}`, 'Check-in');
      }
    }
  } catch {
    // Bỏ qua lỗi DB phụ trợ
  }

  // 4. Tìm song song ảnh thực tế công khai khi chưa đủ 3 ảnh
  const addrParts = addr
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const cityHint = addrParts.slice(-2).join(' ');
  const searchPhrase = `${name} ${cityHint}`.trim() || name;

  if (photos.length < 3 && name) {
    const tasks = [];

    // 4a. Wikimedia Commons (tag hoặc geosearch 250m)
    if (wcTag && wcTag.toLowerCase().startsWith('file:')) {
      tasks.push(
        (async () => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2500);
            const u = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(wcTag)}&prop=imageinfo&iiprop=url&iiurlwidth=400&format=json`;
            const res = await fetch(u, { headers: { 'User-Agent': 'DMX275-Portal/1.0' }, signal: controller.signal });
            clearTimeout(timer);
            if (!res.ok) return [];
            const j = await res.json().catch(() => null);
            const pages = j?.query?.pages ? Object.values(j.query.pages) : [];
            return pages
              .map((pg) => pg?.imageinfo?.[0]?.thumburl || pg?.imageinfo?.[0]?.url)
              .filter(Boolean)
              .map((imgUrl) => ({ url: proxyImgUrl(imgUrl), dedupeKey: imgUrl, caption: name, source: 'Wikimedia' }));
          } catch {
            return [];
          }
        })()
      );
    }

    tasks.push(
      (async () => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggsprimary=all&ggsnamespace=6&ggsradius=250&ggscoord=${lat.toFixed(5)}|${lng.toFixed(5)}&ggslimit=3&prop=imageinfo&iiprop=url&iiurlwidth=360&format=json`;
          const res = await fetch(u, { headers: { 'User-Agent': 'DMX275-Portal/1.0' }, signal: controller.signal });
          clearTimeout(timer);
          if (!res.ok) return [];
          const j = await res.json().catch(() => null);
          const pages = j?.query?.pages ? Object.values(j.query.pages) : [];
          return pages
            .map((pg) => {
              const thumb = pg?.imageinfo?.[0]?.thumburl || pg?.imageinfo?.[0]?.url || '';
              if (!thumb || /\.(svg|pdf|tif|tiff)$/i.test(thumb)) return null;
              return {
                url: proxyImgUrl(thumb),
                dedupeKey: thumb,
                caption: String(pg.title || name).replace(/^File:/i, '').replace(/\.[^.]+$/, ''),
                source: 'Wikimedia',
              };
            })
            .filter(Boolean);
        } catch {
          return [];
        }
      })()
    );

    // 4b. Bing Images Async (hỗ trợ khớp cả ID tương đối /th?id=OIP... lẫn URL đầy đủ)
    tasks.push(
      (async () => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3200);
          const bUrl = `https://www.bing.com/images/async?q=${encodeURIComponent(searchPhrase)}&first=1&count=8&mmasync=1&mkt=vi-VN`;
          const res = await fetch(bUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Accept-Language': 'vi-VN,vi;q=0.9',
            },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!res.ok) return [];
          const html = (await res.text().catch(() => '')).slice(0, 180000);
          const idMatches = html.match(/id=(OIP\.[A-Za-z0-9_-]{12,})/g) || [];
          const cleaned = [];
          const seenIds = new Set();
          for (const m of idMatches) {
            const oipId = m.slice(3);
            if (seenIds.has(oipId)) continue;
            seenIds.add(oipId);
            const normUrl = `https://th.bing.com/th?id=${oipId}&w=420&h=320&c=7&rs=1&p=0`;
            cleaned.push({ url: proxyImgUrl(normUrl), dedupeKey: oipId, caption: name, source: 'Ảnh thực tế' });
            if (cleaned.length >= 3) break;
          }
          return cleaned;
        } catch {
          return [];
        }
      })()
    );

    const batches = await Promise.all(tasks);
    for (const batch of batches) {
      for (const item of batch) {
        pushPhoto(item.url, item.caption, item.source, item.dedupeKey);
      }
    }
  }

  // 5. Dự phòng chắc chắn bằng Bing Thumbnail CDN trực tiếp theo tên địa điểm + khu vực
  // (không phụ thuộc scrape HTML nên luôn có ảnh mặt tiền/địa điểm thực tế kể cả khi chưa nhập Key GG)
  if (photos.length === 0 && name) {
    const q1 = searchPhrase;
    const q2 = addrParts.length ? `${name} ${addrParts[0]}` : `${name} Việt Nam`;
    pushPhoto(
      proxyImgUrl(`https://th.bing.com/th?q=${encodeURIComponent(q1)}&w=420&h=320&c=7&rs=1&p=0`),
      name,
      'Ảnh thực tế',
      `bing_q1_${q1}`
    );
    if (q2 !== q1) {
      pushPhoto(
        proxyImgUrl(`https://th.bing.com/th?q=${encodeURIComponent(q2)}&w=420&h=320&c=7&rs=1&p=0`),
        name,
        'Ảnh thực tế',
        `bing_q2_${q2}`
      );
    }
  }

  return jsonResponse({ photos });
}
