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
 *   3) Ảnh Google Maps công khai (lh5/lh3.googleusercontent.com/p/...) nếu trích được
 *   4) Ảnh thực tế từ OSM / Wikimedia Commons / Wikipedia VN
 *   5) Ảnh mặt tiền / địa điểm từ Bing Images (thumbnails tse*.mm.bing.net)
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

  // 2. Ảnh Google Places API (chính xác nhất khi có Key GG)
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

  // 4. Tìm song song ảnh thực tế công khai khi chưa đủ 3 ảnh (Google Maps public HTML + Wikimedia + Bing Images)
  if (photos.length < 3 && name) {
    const cleanAddrShort = addr
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(-2)
      .join(' ');
    const searchPhrase = `${name} ${cleanAddrShort}`.trim();

    const tasks = [];

    // 4a. Trích ảnh Google Maps công khai (lh5/lh3.googleusercontent.com/p/AF1Qip...)
    tasks.push(
      (async () => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3200);
          const gUrl = `https://www.google.com/maps/search/${encodeURIComponent(searchPhrase)}/@${lat.toFixed(5)},${lng.toFixed(5)},17z?hl=vi`;
          const res = await fetch(gUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
              'Accept-Language': 'vi-VN,vi;q=0.9',
            },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!res.ok) return [];
          const html = (await res.text().catch(() => '')).slice(0, 120000);
          const matches = html.match(/https:\/\/lh[3-6]\.googleusercontent\.com\/p\/[A-Za-z0-9_-]{20,}/g) || [];
          const uniq = Array.from(new Set(matches)).slice(0, 3);
          return uniq.map((u) => ({
            url: proxyImgUrl(`${u}=w480-h360-k-no`),
            dedupeKey: u,
            caption: name,
            source: 'Google Maps',
          }));
        } catch {
          return [];
        }
      })()
    );

    // 4b. Wikimedia Commons (tag wikimedia_commons hoặc geosearch 200m)
    if (wcTag && wcTag.toLowerCase().startsWith('file:')) {
      tasks.push(
        (async () => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2800);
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
          const timer = setTimeout(() => controller.abort(), 2800);
          const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggsprimary=all&ggsnamespace=6&ggsradius=200&ggscoord=${lat.toFixed(5)}|${lng.toFixed(5)}&ggslimit=3&prop=imageinfo&iiprop=url&iiurlwidth=360&format=json`;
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

    // 4c. Bing Image Search thumbnails thực tế (rất ổn định cho chợ, trường học, cửa hàng Việt Nam)
    tasks.push(
      (async () => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3200);
          const bUrl = `https://www.bing.com/images/search?q=${encodeURIComponent(searchPhrase)}&form=HDRSC2&first=1&mkt=vi-VN`;
          const res = await fetch(bUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Accept-Language': 'vi-VN,vi;q=0.9',
            },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!res.ok) return [];
          const html = (await res.text().catch(() => '')).slice(0, 160000);
          const thumbs = html.match(/https:\/\/tse[1-4]\.mm\.bing\.net\/th\?id=OIP\.[A-Za-z0-9_-]+[^"'&\s<]*/g) || [];
          const cleaned = [];
          const seenIds = new Set();
          for (const rawT of thumbs) {
            const idMatch = rawT.match(/id=(OIP\.[A-Za-z0-9_-]+)/);
            if (!idMatch || seenIds.has(idMatch[1])) continue;
            seenIds.add(idMatch[1]);
            const normUrl = `https://tse1.mm.bing.net/th?id=${idMatch[1]}&w=420&h=320&c=7&rs=1&p=0`;
            cleaned.push({ url: proxyImgUrl(normUrl), dedupeKey: idMatch[1], caption: name, source: 'Ảnh thực tế' });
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

  return jsonResponse({ photos });
}
