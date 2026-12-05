import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import { getGooglePlacesApiKey, haversineMeters } from '../../_lib/area-map.js';
import { ensurePGAndCheckinTables } from '../../_lib/pg-schedule.js';

/**
 * GET /api/map/place-photos?name=...&lat=...&lng=...&refs=...&img=...&wc=...
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Trả về tối đa 4 hình ảnh thực tế cho địa điểm quét được từ:
 *   1) Google Places Photos (nếu có photo_refs hoặc đã cấu hình Google Places API Key)
 *   2) Ảnh từ thẻ OSM / Wikimedia Commons
 *   3) Ảnh check-in GPS thực tế từ nhân sự (R2) trong bán kính 180m
 *   4) Ảnh công khai từ Wikimedia Commons Geosearch / Wikipedia tiếng Việt
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const name = (url.searchParams.get('name') || '').trim().slice(0, 140);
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
  const pushPhoto = (photoUrl, caption, source) => {
    const clean = String(photoUrl || '').trim();
    if (!clean || seen.has(clean) || photos.length >= 4) return;
    seen.add(clean);
    photos.push({ url: clean, caption: String(caption || name || 'Hình ảnh địa điểm').slice(0, 120), source });
  };

  // 1. Ảnh trực tiếp từ OSM tag
  if (directImg && /^https?:\/\//i.test(directImg)) {
    pushPhoto(directImg, name || 'Ảnh OSM', 'OSM');
  }

  // 2. Ảnh Google Places (nếu có API key trên server)
  const googleKey = await getGooglePlacesApiKey(env).catch(() => '');
  if (googleKey) {
    const refs = refsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (refs.length) {
      for (const ref of refs) {
        pushPhoto(`/api/map/place-photo?ref=${encodeURIComponent(ref)}`, name || 'Ảnh Google Maps', 'Google');
      }
    } else if (name) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const findUrl = `https://maps.googleapis.com/maps/api/place/findplacefromtext/json?input=${encodeURIComponent(name)}&inputtype=textquery&locationbias=circle:250@${lat.toFixed(6)},${lng.toFixed(6)}&fields=name,photos&language=vi&key=${encodeURIComponent(googleKey)}`;
        const res = await fetch(findUrl, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const json = await res.json().catch(() => null);
          const cand = Array.isArray(json?.candidates) ? json.candidates[0] : null;
          const ggPhotos = Array.isArray(cand?.photos) ? cand.photos.slice(0, 3) : [];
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
       LIMIT 12`
    )
      .bind(lat - dLat, lat + dLat, lng - dLng, lng + dLng)
      .all();

    for (const r of ciRows?.results || []) {
      if (photos.length >= 4) break;
      const dist = haversineMeters(lat, lng, Number(r.lat), Number(r.lng));
      if (dist <= 180 && r.r2_key) {
        pushPhoto(`/api/images/${r.r2_key}`, `Check-in thực tế • ${r.ho_ten || 'Nhân sự'}`, 'Check-in');
      }
    }
  } catch {
    // Bỏ qua lỗi DB phụ trợ
  }

  // 4. Ảnh công khai từ Wikimedia Commons (Geosearch 200m hoặc tag wikimedia_commons)
  if (photos.length < 3) {
    const tasks = [];

    if (wcTag && wcTag.toLowerCase().startsWith('file:')) {
      tasks.push(
        (async () => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3000);
            const u = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(wcTag)}&prop=imageinfo&iiprop=url&iiurlwidth=400&format=json`;
            const res = await fetch(u, { headers: { 'User-Agent': 'DMX275-Portal/1.0' }, signal: controller.signal });
            clearTimeout(timer);
            if (!res.ok) return [];
            const j = await res.json().catch(() => null);
            const pages = j?.query?.pages ? Object.values(j.query.pages) : [];
            return pages
              .map((pg) => pg?.imageinfo?.[0]?.thumburl || pg?.imageinfo?.[0]?.url)
              .filter(Boolean)
              .map((imgUrl) => ({ url: imgUrl, caption: name, source: 'Wikimedia' }));
          } catch {
            return [];
          }
        })()
      );
    }

    // Wikimedia Commons geosearch trong bán kính 200m
    tasks.push(
      (async () => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3000);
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
              return { url: thumb, caption: String(pg.title || name).replace(/^File:/i, '').replace(/\.[^.]+$/, ''), source: 'Wikimedia' };
            })
            .filter(Boolean);
        } catch {
          return [];
        }
      })()
    );

    // Wikipedia tiếng Việt tìm theo tên địa điểm (trường học, chợ, siêu thị lớn)
    if (name && name.length >= 4) {
      tasks.push(
        (async () => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3000);
            const u = `https://vi.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(name)}&gsrlimit=2&prop=pageimages&piprop=thumbnail&pithumbsize=360&format=json`;
            const res = await fetch(u, { headers: { 'User-Agent': 'DMX275-Portal/1.0' }, signal: controller.signal });
            clearTimeout(timer);
            if (!res.ok) return [];
            const j = await res.json().catch(() => null);
            const pages = j?.query?.pages ? Object.values(j.query.pages) : [];
            return pages
              .map((pg) => {
                const thumb = pg?.thumbnail?.source || '';
                if (!thumb || /\.(svg)$/i.test(thumb)) return null;
                return { url: thumb, caption: pg.title || name, source: 'Wikipedia' };
              })
              .filter(Boolean);
          } catch {
            return [];
          }
        })()
      );
    }

    const batches = await Promise.all(tasks);
    for (const batch of batches) {
      for (const item of batch) {
        pushPhoto(item.url, item.caption, item.source);
      }
    }
  }

  return jsonResponse({ photos });
}
