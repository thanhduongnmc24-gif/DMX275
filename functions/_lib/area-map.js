// Bộ động cơ Quét Bản Đồ Khu Vực (Đối thủ, ĐMX/TGDĐ, Trường học, Chợ, Khác)
// & Tối ưu Tuyến Phát Tờ Rơi (TSP + 2-opt + OSRM Turn-by-Turn) cho DMX275.

export const DEFAULT_CENTER = {
  lat: 15.126256,
  lng: 108.80275,
  ten: 'ĐMX 275 Quang Trung (Quảng Ngãi)',
};

export const DEFAULT_RADIUS_METERS = 2000;
export const DEFAULT_EXCLUDE_KEYWORDS = ['điện cơ'];

export const PLACE_CATEGORIES = {
  doi_thu: { key: 'doi_thu', label: 'Đối thủ', shortLabel: 'Đối thủ', color: '#DC2626', priority: 7.0 },
  he_thong_mwg: { key: 'he_thong_mwg', label: 'ĐMX/TGDĐ', shortLabel: 'ĐMX', color: '#0D9488', priority: 0.0 },
  truong_hoc: { key: 'truong_hoc', label: 'Trường học', shortLabel: 'Trường', color: '#2563EB', priority: 9.0 },
  cho: { key: 'cho', label: 'Chợ', shortLabel: 'Chợ', color: '#D97706', priority: 10.0 },
  khac: { key: 'khac', label: 'Khác', shortLabel: 'Khác', color: '#7C3AED', priority: 4.0 },
};

const NON_COMMERCIAL_EXCLUDES = [
  'cong an', 'uy ban', 'ubnd', 'buu dien', 'bai giu xe', 'chua ', 'nha tho', 'ben xe',
];

const FOOD_DRINK_KEYWORDS = [
  'nha hang', 'quan an', 'quan nhau', 'quan com', 'com tam', 'com ga', 'com binh dan',
  'bun bo', 'bun cha', 'bun rieu', 'bun dau', 'bun thit', 'pho bo', 'pho ga', 'mi quang',
  'hu tieu', 'banh mi', 'banh xeo', 'banh canh', 'banh cuon', 'banh beo', 'banh trang',
  'hai san', 'thit cho', 'thit de', 'thit trau', 'vit quay', 'ga ran',
  'dac san', 'am thuc', 'buffet', 'tra sua', 'ca phe', 'cafe', 'coffee', 'bia hoi',
  'quan bia', 'karaoke', 'bakery', 'tiem banh', 'an vat', 'be thui', 'chao long',
  'chao vit', 'chao ech', 'quan oc', 'bo ne', 'bo kho', 'pizza', 'burger',
  'kfc', 'lotteria', 'jollibee', 'highlands', 'phuc long', 'trung nguyen', 'quán ',
];

const FOOD_WHOLE_WORDS = ['quan', 'pho', 'bun', 'com', 'bar', 'pub', 'oc', 'lau', 'nuong'];

const RETAIL_FASHION_PET_KEYWORDS = [
  'quan ao', 'thoi trang', 'fashion', 'boutique', 'giay dep', 'tui xach', 'my pham',
  'cosmetic', 'thu cung', 'pet shop', 'petshop', 'thu y', 'grooming',
  'shop ', 'cua hang thoi trang', 'ao dai', 'me va be', 'do choi tre em', 'nha sach',
  'hoa tuoi', 'tiem vang', 'salon', 'cat toc', 'tham my', 'massage', 'nail',
  'nha thuoc', 'pharmacy', 'long chau', 'an khang', 'pharmacity', 'phong kham', 'nha khoa',
  'tap hoa', 'bach hoa xanh', 'winmart', 'vinmart', 'circle k', 'gs25', '7-eleven',
  'coopfood', 'satrafoods', 'familymart', 'ministop', 'sieu thi mini',
  'khach san', 'nha nghi', 'homestay', 'hotel', 'motel', 'resort', 'bida', 'billiards',
];

const RETAIL_WHOLE_WORDS = ['pet', 'spa'];

const VEHICLE_KEYWORDS = [
  'o to', 'oto', 'garage', 'gara', 'rua xe', 'sua xe', 'xe may', 'xe dap',
  'phu tung', 'lop xe', 'vo xe', 'cham soc xe', 'cay xang', 'tram xang',
  'petrolimex', 'pvoil', 'showroom', 'dai ly xe', 'hyundai', 'toyota', 'honda',
  'mazda', 'vinfast', 'mitsubishi', 'suzuki', 'yamaha', 'chevrolet',
  'mercedes', 'isuzu', 'thaco', 'mua ban xe', 'noi that xe',
];

const VEHICLE_WHOLE_WORDS = ['ford', 'bmw', 'kia'];

const COMPETITOR_KEYWORDS = [
  'dien may', 'sieu thi dien may', 'nguyen kim', 'mediamart', 'pico', 'dien may cho lon',
  'fpt shop', 'cellphones', 'viettel store', 'hoang ha mobile', 'di dong viet',
  'bach long', 'phong vu', 'gearvn', 'hacom', 'minh tuan mobile', '24hstore', 'hc center',
  'dien lanh', 'may lanh', 'dieu hoa', 'tu lanh', 'may giat', 'tu dong', 'may nuoc nong',
  'dien thoai', 'di dong', 'smartphone', 'iphone', 'mobile', 'laptop', 'may tinh',
  'vi tinh', 'tin hoc', 'phu kien dien thoai', 'sua chua dien thoai', 'ep kinh',
  'gia dung', 'do gia dung', 'dien gia dung', 'dien tu', 'thiet bi dien', 'do dien',
  'may loc nuoc', 'bep tu', 'bep dien', 'quat dien', 'noi com', 'tivi', 'am thanh',
  'lock&lock', 'elmich', 'sunhouse', 'kangaroo', 'karofi', 'daikin', 'panasonic',
  'samsung', 'toshiba', 'sharp', 'aqua', 'casper', 'nagakawa', 'midea', 'electrolux',
  'sony', 'lg electronics', 'bosch',
];

const SCHOOL_KEYWORDS = [
  'tieu hoc', 'thcs', 'thpt', 'mam non', 'mau giao', 'nha tre',
  'dai hoc', 'cao dang', 'trung cap', 'hoc vien', 'school', 'kindergarten',
  'university', 'college', 'academy', 'anh ngu', 'ngoai ngu',
];

export function normalizeVi(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasWholeWord(text, word) {
  const s = String(text || '');
  const w = String(word || '').trim();
  if (!s || !w) return false;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}($|[^\\p{L}\\p{N}])`, 'iu');
  return re.test(s);
}

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistanceVi(meters) {
  const m = Number(meters || 0);
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.max(1, Math.round(m))}m`;
}

export function isExcludedByKeywords(name, address, excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS) {
  const kws = Array.isArray(excludeKeywords) ? excludeKeywords : [];
  if (!kws.length) return false;
  const hay = normalizeVi(`${name || ''} ${address || ''}`);
  if (!hay) return false;
  return kws.some((kw) => {
    const clean = normalizeVi(kw);
    return clean && hay.includes(clean);
  });
}

export function isExcludedPlace(place, excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS, excludedPlaces = []) {
  if (!place || place.loai !== 'doi_thu') return false;
  if (isExcludedByKeywords(place.ten, place.dia_chi, excludeKeywords)) return true;

  const list = Array.isArray(excludedPlaces) ? excludedPlaces : [];
  if (!list.length) return false;

  const targetName = normalizeVi(place.ten);
  for (const ex of list) {
    if (!ex) continue;
    if (ex.id && place.id && String(ex.id) === String(place.id)) return true;
    const exName = normalizeVi(ex.ten);
    if (exName && targetName && exName === targetName) {
      if (Number.isFinite(Number(ex.lat)) && Number.isFinite(Number(ex.lng))) {
        const dist = haversineMeters(Number(place.lat), Number(place.lng), Number(ex.lat), Number(ex.lng));
        if (dist <= 160) return true;
      } else {
        return true;
      }
    }
  }
  return false;
}

/**
 * Phân loại địa điểm chuẩn thị trường Việt Nam (đồng bộ 100% logic iOS DMX-V2).
 */
export function classifyPlace(
  ten,
  diaChi = '',
  hintCategory = null,
  strictOsmTag = false,
  excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS
) {
  const tenGoc = String(ten || '').toLowerCase().trim();
  const t = normalizeVi(ten);
  if (!t) return null;

  // 1. Hệ thống Điện Máy Xanh / Thế Giới Di Động / TopZone
  const isMWG =
    t.includes('dien may xanh') ||
    t.includes('the gioi di dong') ||
    t.includes('topzone') ||
    hasWholeWord(t, 'dmx') ||
    hasWholeWord(t, 'tgdd');
  if (isMWG) return 'he_thong_mwg';

  // 2. Loại trừ cơ quan hành chính / ATM / bãi giữ xe
  if (NON_COMMERCIAL_EXCLUDES.some((k) => t.includes(k)) || hasWholeWord(t, 'atm')) {
    return null;
  }

  // 3. Đối thủ điện máy / điện lạnh / gia dụng / điện thoại (kiểm tra trước Khác để không bị rơi vào "shop")
  if (COMPETITOR_KEYWORDS.some((k) => t.includes(k))) {
    if (isExcludedByKeywords(ten, diaChi, excludeKeywords)) return null;
    return 'doi_thu';
  }

  // 4. Nhận diện TRƯỜNG HỌC (đặt trước Khác; giữ dấu "trường" để không nhầm tên đường "Trương Quang Trọng")
  const hasAccentedTruong = hasWholeWord(tenGoc, 'trường');
  if (hasAccentedTruong || SCHOOL_KEYWORDS.some((k) => t.includes(k)) || (strictOsmTag && hintCategory === 'truong_hoc')) {
    return 'truong_hoc';
  }

  // 5. Nhóm KHÁC (ăn uống, cafe, thời trang, thú cưng, siêu thị mini, xe cộ...)
  // Đặt trước Chợ để không bao giờ nhầm "Thịt Chó" thành "Chợ"
  const isFood =
    FOOD_DRINK_KEYWORDS.some((k) => t.includes(k) || tenGoc.includes(k)) ||
    FOOD_WHOLE_WORDS.some((w) => hasWholeWord(t, w));
  const isOtherRetail =
    RETAIL_FASHION_PET_KEYWORDS.some((k) => t.includes(k)) ||
    RETAIL_WHOLE_WORDS.some((w) => hasWholeWord(t, w)) ||
    VEHICLE_KEYWORDS.some((k) => t.includes(k)) ||
    VEHICLE_WHOLE_WORDS.some((w) => hasWholeWord(t, w));
  if (isFood || isOtherRetail) {
    return 'khac';
  }

  // 6. Nhận diện CHỢ (giữ dấu tiếng Việt "chợ" hoặc tag marketplace OSM)
  const isDienMayChoLon = t.includes('dien may cho lon') || t.includes('sieu thi dien may');
  if (!isDienMayChoLon) {
    const hasAccentedCho = hasWholeWord(tenGoc, 'chợ');
    const isOsmMarket = strictOsmTag && hintCategory === 'cho';
    if ((hasAccentedCho || isOsmMarket) && !t.includes('dien may') && !t.includes('sieu thi') && !t.includes('mini')) {
      return 'cho';
    }
  }

  // 7. Fallback theo tag OSM hoặc truy vấn nhóm Khác
  if (strictOsmTag && hintCategory === 'doi_thu') {
    if (isExcludedByKeywords(ten, diaChi, excludeKeywords)) return null;
    return 'doi_thu';
  }
  if (hintCategory === 'khac') return 'khac';

  return null;
}

export function countByCategory(places) {
  const counts = {
    all: 0,
    doi_thu: 0,
    he_thong_mwg: 0,
    truong_hoc: 0,
    cho: 0,
    khac: 0,
  };
  for (const p of places || []) {
    counts.all += 1;
    if (Object.prototype.hasOwnProperty.call(counts, p.loai)) {
      counts[p.loai] += 1;
    }
  }
  return counts;
}

/**
 * Hợp nhất & loại trùng thông minh trên 1 hoặc nhiều tâm siêu thị.
 */
export function mergeAndDedupePlaces(
  items,
  centers,
  radiusMeters,
  excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS,
  excludedPlaces = []
) {
  const validCenters = (Array.isArray(centers) ? centers : []).filter(
    (c) => c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))
  );
  if (!validCenters.length) return [];

  const sourcePriority = (src) => {
    if (src === 'Google') return 4;
    if (src === 'Apple') return 3;
    if (src === 'OSM') return 2;
    return 1;
  };

  const normalized = [];
  for (const raw of items || []) {
    if (!raw || !raw.ten) continue;
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (isExcludedPlace(raw, excludeKeywords, excludedPlaces)) continue;

    let minDist = Infinity;
    for (const c of validCenters) {
      const d = haversineMeters(Number(c.lat), Number(c.lng), lat, lng);
      if (d < minDist) minDist = d;
    }
    if (minDist > radiusMeters) continue;

    const itemObj = {
      id: String(raw.id || `poi_${Math.round(lat * 100000)}_${Math.round(lng * 100000)}`),
      ten: String(raw.ten).trim(),
      dia_chi: String(raw.dia_chi || '').trim(),
      loai: raw.loai,
      lat,
      lng,
      khoang_cach_m: Math.round(minDist),
      nguon: String(raw.nguon || 'OSM'),
    };
    if (raw.place_id) itemObj.place_id = String(raw.place_id).slice(0, 140);
    if (Array.isArray(raw.photo_refs) && raw.photo_refs.length) {
      itemObj.photo_refs = raw.photo_refs.map((r) => String(r || '').trim()).filter(Boolean).slice(0, 3);
    }
    if (raw.image_url && /^https?:\/\//i.test(String(raw.image_url))) {
      itemObj.image_url = String(raw.image_url).trim().slice(0, 300);
    }
    if (raw.wikimedia_commons) {
      itemObj.wikimedia_commons = String(raw.wikimedia_commons).trim().slice(0, 180);
    }
    normalized.push(itemObj);
  }

  normalized.sort((a, b) => {
    const pa = sourcePriority(a.nguon);
    const pb = sourcePriority(b.nguon);
    if (pa !== pb) return pb - pa;
    return a.khoang_cach_m - b.khoang_cach_m;
  });

  const result = [];
  for (const item of normalized) {
    const nameKey = normalizeVi(item.ten);
    const isDup = result.some((existing) => {
      if (existing.loai !== item.loai) return false;
      const dist = haversineMeters(item.lat, item.lng, existing.lat, existing.lng);
      if (dist < 55) return true;
      const exKey = normalizeVi(existing.ten);
      if (dist < 180 && (nameKey === exKey || nameKey.includes(exKey) || exKey.includes(nameKey))) {
        return true;
      }
      return false;
    });
    if (!isDup) result.push(item);
  }

  result.sort((a, b) => a.khoang_cach_m - b.khoang_cach_m);
  return result;
}

/* ============================================================================
 * TỐI ƯU TUYẾN ĐƯỜNG PHÁT TỜ RƠI (4 GÓC PHẦN TƯ + TSP + 2-OPT + OSRM)
 * ============================================================================ */

function calcMotorbikeMinutes(meters, osrmSeconds = null) {
  const byDist = Math.ceil(meters / 400);
  if (Number.isFinite(osrmSeconds) && osrmSeconds > 0) {
    const byOsrm = Math.ceil((osrmSeconds / 60) * 1.15);
    return Math.max(2, Math.round(Math.max(byDist * 0.85, byOsrm)));
  }
  return Math.max(2, byDist);
}

function calcWalkingMinutes(meters) {
  return Math.max(3, Math.ceil(meters / 75));
}

function optimizeOrderTSP(start, points) {
  if (points.length <= 1) return points.slice();
  const remaining = points.slice();
  const route = [];
  let cur = { lat: start.lat, lng: start.lng };

  while (remaining.length) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineMeters(cur.lat, cur.lng, remaining[i].lat, remaining[i].lng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const picked = remaining.splice(bestIdx, 1)[0];
    route.push(picked);
    cur = { lat: picked.lat, lng: picked.lng };
  }

  const totalLen = (arr) => {
    if (!arr.length) return 0;
    let s = haversineMeters(start.lat, start.lng, arr[0].lat, arr[0].lng);
    for (let i = 0; i < arr.length - 1; i++) {
      s += haversineMeters(arr[i].lat, arr[i].lng, arr[i + 1].lat, arr[i + 1].lng);
    }
    return s;
  };

  let improved = true;
  let iter = 0;
  while (improved && iter < 30 && route.length >= 3) {
    improved = false;
    iter += 1;
    let bestLen = totalLen(route);
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const cand = route.slice(0, i).concat(route.slice(i, j + 1).reverse(), route.slice(j + 1));
        const len = totalLen(cand);
        if (len + 1 < bestLen) {
          for (let k = 0; k < route.length; k++) route[k] = cand[k];
          bestLen = len;
          improved = true;
        }
      }
    }
  }
  return route;
}

export function selectOptimalFlyerStops(center, places, radiusMeters = DEFAULT_RADIUS_METERS) {
  const inRadius = (places || []).filter((p) => Number(p.khoang_cach_m || 0) <= radiusMeters + 25);
  const priorityList = inRadius.filter(
    (p) => p.loai === 'cho' || p.loai === 'truong_hoc' || p.loai === 'doi_thu'
  );
  const candidates = priorityList.length ? priorityList : inRadius.filter((p) => p.loai !== 'he_thong_mwg');
  if (!candidates.length) return [];

  const scored = candidates.map((item, idx) => {
    let score = PLACE_CATEGORIES[item.loai]?.priority ?? 4.0;
    let nearby = 0;
    for (let j = 0; j < candidates.length; j++) {
      if (j === idx) continue;
      if (haversineMeters(item.lat, item.lng, candidates[j].lat, candidates[j].lng) <= 300) {
        nearby += 1;
      }
    }
    score += Math.min(nearby, 6) * 1.4;
    score += Math.max(0, 2.0 - Number(item.khoang_cach_m || 0) / 1500);
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const minSpacing = Math.max(180, radiusMeters * 0.14);
  const quadrants = [[], [], [], []];
  for (const { item } of scored) {
    const dLat = item.lat - center.lat;
    const dLng = item.lng - center.lng;
    const q = dLat >= 0 && dLng >= 0 ? 0 : dLat < 0 && dLng >= 0 ? 1 : dLat < 0 && dLng < 0 ? 2 : 3;
    quadrants[q].push(item);
  }

  const chosen = [];
  const tryAdd = (cand, minDist) => {
    if (chosen.some((x) => x.id === cand.id)) return false;
    const tooClose = chosen.some((x) => haversineMeters(cand.lat, cand.lng, x.lat, x.lng) < minDist);
    if (!tooClose) {
      chosen.push(cand);
      return true;
    }
    return false;
  };

  // Vòng 1: Lấy 1 điểm vòng ngoài (>= 45% bán kính) ở mỗi góc phần tư
  for (let q = 0; q < 4; q++) {
    const outer = quadrants[q].find((x) => Number(x.khoang_cach_m || 0) >= radiusMeters * 0.45);
    if (outer) tryAdd(outer, minSpacing);
  }

  // Vòng 2: Bổ sung đều 4 hướng đến tối đa 11 điểm nóng
  let round = 0;
  while (chosen.length < 11 && round < 8) {
    let addedAny = false;
    for (let q = 0; q < 4; q++) {
      if (chosen.length >= 11) break;
      for (const cand of quadrants[q]) {
        if (tryAdd(cand, minSpacing)) {
          addedAny = true;
          break;
        }
      }
    }
    if (!addedAny) break;
    round += 1;
  }

  // Vòng 3: Nới khoảng cách tối thiểu xuống 120m nếu mật độ thưa
  if (chosen.length < 6) {
    for (const { item } of scored) {
      if (chosen.length >= 11) break;
      tryAdd(item, 120);
    }
  }
  if (!chosen.length && candidates.length) chosen.push(candidates[0]);

  const ordered = optimizeOrderTSP(center, chosen);
  return ordered.map((d, i) => ({
    ...d,
    stt_tuyen: i + 1,
  }));
}

function translateModifierDir(modifier) {
  switch (modifier) {
    case 'left': return ' hướng trái';
    case 'right': return ' hướng phải';
    case 'slight left': return ' chếch trái';
    case 'slight right': return ' chếch phải';
    default: return '';
  }
}

function translateTurn(modifier, fallback = 'Đi thẳng') {
  switch (modifier) {
    case 'right': return ['➡️ Rẽ phải', 'Rẽ phải'];
    case 'slight right': return ['↗️ Chếch phải', 'Đi chếch sang phải'];
    case 'sharp right': return ['↪️ Ngoặt phải', 'Rẽ ngoặt sang phải'];
    case 'left': return ['⬅️ Rẽ trái', 'Rẽ trái'];
    case 'slight left': return ['↖️ Chếch trái', 'Đi chếch sang trái'];
    case 'sharp left': return ['↩️ Ngoặt trái', 'Rẽ ngoặt sang trái'];
    case 'uturn': return ['🔄 Quay đầu', 'Quay đầu lại'];
    case 'straight': return ['⬆️ Đi thẳng', 'Đi thẳng'];
    default: return [`⬆️ ${fallback}`, fallback];
  }
}

export function formatOsrmInstructions(legs, startName, stops) {
  const stepsOut = [
    {
      stt: 1,
      hanh_dong: '🚩 Xuất phát',
      noi_dung: `Bắt đầu từ ${startName || 'Siêu thị (Tâm quét)'}`,
      khoang_cach_m: 0,
      la_diem_dung: false,
    },
  ];

  (legs || []).forEach((leg, legIdx) => {
    const rawSteps = Array.isArray(leg?.steps) ? leg.steps : [];
    for (const step of rawSteps) {
      const m = step?.maneuver || {};
      const type = String(m.type || '').toLowerCase();
      const modifier = String(m.modifier || '').toLowerCase();
      const exitNum = m.exit;
      const dist = Number(step?.distance || 0);
      const roadRaw = String(step?.name || '').trim();
      const intoRoad = roadRaw ? ` vào ${roadRaw}` : '';
      const alongRoad = roadRaw ? ` theo ${roadRaw}` : '';

      if (type === 'arrive') continue;
      if (dist < 12 && (type === 'new name' || type === 'continue' || type === 'notification')) continue;

      let icon = '⬆️ Đi thẳng';
      let desc = '';

      if (type === 'depart') {
        const dir = translateModifierDir(modifier);
        desc = roadRaw
          ? `Đi${dir} theo ${roadRaw} (${formatDistanceVi(dist)})`
          : `Đi${dir} thẳng (${formatDistanceVi(dist)})`;
      } else if (['turn', 'end of road', 'off ramp', 'on ramp'].includes(type)) {
        const [ic, label] = translateTurn(modifier);
        icon = ic;
        desc = `${label}${intoRoad} — đi ${formatDistanceVi(dist)}`;
      } else if (type === 'fork') {
        const [ic, label] = translateTurn(modifier, 'Giữ làn');
        icon = ic;
        desc = `Tại ngã ba, ${label.toLowerCase()}${intoRoad} — đi ${formatDistanceVi(dist)}`;
      } else if (['roundabout', 'rotary', 'roundabout turn'].includes(type)) {
        if (dist < 20) continue;
        icon = '⭕ Vòng xuyến';
        const exitTxt = exitNum ? ` ra lối thứ ${exitNum}` : '';
        desc = `Vào vòng xuyến,${exitTxt}${intoRoad} — đi ${formatDistanceVi(dist)}`;
      } else if (type === 'exit roundabout' || type === 'exit rotary') {
        icon = '⭕ Ra vòng xuyến';
        desc = `Ra khỏi vòng xuyến${intoRoad} — đi ${formatDistanceVi(dist)}`;
      } else if (type === 'merge') {
        icon = '🔀 Nhập làn';
        desc = `Nhập làn${intoRoad} — đi ${formatDistanceVi(dist)}`;
      } else if (type === 'continue' || type === 'new name') {
        desc = `Tiếp tục đi thẳng${alongRoad} (${formatDistanceVi(dist)})`;
      } else if (modifier) {
        const [ic, label] = translateTurn(modifier);
        icon = ic;
        desc = `${label}${intoRoad} — đi ${formatDistanceVi(dist)}`;
      } else {
        desc = `Đi tiếp${alongRoad} (${formatDistanceVi(dist)})`;
      }

      stepsOut.push({
        stt: stepsOut.length + 1,
        hanh_dong: icon,
        noi_dung: desc,
        khoang_cach_m: Math.round(dist),
        la_diem_dung: false,
      });
    }

    const legDist = Number(leg?.distance || 0);
    if (legIdx < stops.length) {
      const d = stops[legIdx];
      const catLabel = PLACE_CATEGORIES[d.loai]?.label || d.loai;
      const addrLine = d.dia_chi ? ` — ${d.dia_chi}` : '';
      stepsOut.push({
        stt: stepsOut.length + 1,
        hanh_dong: `📍 Điểm #${legIdx + 1}`,
        noi_dung: `Đến ${d.ten} (${catLabel}) • chặng ${formatDistanceVi(legDist)}${addrLine}`,
        khoang_cach_m: Math.round(legDist),
        la_diem_dung: true,
      });
    }
  });

  return stepsOut;
}

export function buildFallbackRoute(center, startName, stops) {
  if (!stops.length) return null;
  const coords = [[center.lat, center.lng]];
  const legDists = [];
  let prev = center;
  let totalStraight = 0;

  for (const s of stops) {
    coords.push([s.lat, s.lng]);
    const seg = haversineMeters(prev.lat, prev.lng, s.lat, s.lng);
    legDists.push(Math.round(seg * 1.32));
    totalStraight += seg;
    prev = s;
  }

  const estMeters = Math.round(totalStraight * 1.32);
  const steps = [
    {
      stt: 1,
      hanh_dong: '🚩 Xuất phát',
      noi_dung: `Bắt đầu từ ${startName || 'Siêu thị (Tâm quét)'}`,
      khoang_cach_m: 0,
      la_diem_dung: false,
    },
  ];

  stops.forEach((d, idx) => {
    const catLabel = PLACE_CATEGORIES[d.loai]?.label || d.loai;
    steps.push({
      stt: steps.length + 1,
      hanh_dong: `📍 Điểm #${idx + 1}`,
      noi_dung: `Đến ${d.ten} (${catLabel}) • ước lượng ${formatDistanceVi(legDists[idx])}${d.dia_chi ? ` — ${d.dia_chi}` : ''}`,
      khoang_cach_m: legDists[idx],
      la_diem_dung: true,
    });
  });

  return {
    diem_xuat_phat: { ten: startName || center.ten || 'Siêu thị', lat: center.lat, lng: center.lng },
    cac_diem_dung: stops,
    toa_do_duong_di: coords,
    tong_quang_duong_m: estMeters,
    thoi_gian_xe_may_phut: calcMotorbikeMinutes(estMeters),
    thoi_gian_di_bo_phut: calcWalkingMinutes(estMeters),
    la_duong_thuc_te: false,
    khoang_cach_chang_m: legDists,
    chi_dan: steps,
  };
}

export async function computeOptimalRouteWithOsrm(
  center,
  startName,
  places,
  radiusMeters = DEFAULT_RADIUS_METERS,
  fetchImpl = fetch
) {
  const stops = selectOptimalFlyerStops(center, places, radiusMeters);
  if (!stops.length) return null;

  const coordParts = [`${Number(center.lng).toFixed(6)},${Number(center.lat).toFixed(6)}`];
  for (const s of stops) {
    coordParts.push(`${Number(s.lng).toFixed(6)},${Number(s.lat).toFixed(6)}`);
  }
  const url = `https://router.project-osrm.org/route/v1/driving/${coordParts.join(';')}?overview=full&geometries=geojson&steps=true`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'DMX275-Portal/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const json = await res.json().catch(() => null);
      const firstRoute = json?.routes?.[0];
      const rawCoords = firstRoute?.geometry?.coordinates;
      if (Array.isArray(rawCoords) && rawCoords.length >= 2) {
        // Rút gọn nhẹ nếu polyline quá dày (>450 điểm) để giữ payload D1 gọn nhẹ
        const stride = rawCoords.length > 450 ? Math.ceil(rawCoords.length / 450) : 1;
        const poly = [];
        for (let i = 0; i < rawCoords.length; i += stride) {
          const pair = rawCoords[i];
          if (Array.isArray(pair) && pair.length >= 2) {
            poly.push([Number(pair[1].toFixed(6)), Number(pair[0].toFixed(6))]);
          }
        }
        const last = rawCoords[rawCoords.length - 1];
        if (Array.isArray(last) && last.length >= 2) {
          const lastPt = [Number(last[1].toFixed(6)), Number(last[0].toFixed(6))];
          const prevPt = poly[poly.length - 1];
          if (!prevPt || prevPt[0] !== lastPt[0] || prevPt[1] !== lastPt[1]) poly.push(lastPt);
        }

        const dist = Math.round(Number(firstRoute.distance || 0));
        const durSec = Number(firstRoute.duration || 0);
        const legs = Array.isArray(firstRoute.legs) ? firstRoute.legs : [];
        const legDists =
          legs.length === stops.length
            ? legs.map((l) => Math.round(Number(l?.distance || 0)))
            : stops.map((s) => s.khoang_cach_m);

        return {
          diem_xuat_phat: { ten: startName || center.ten || 'Siêu thị', lat: center.lat, lng: center.lng },
          cac_diem_dung: stops,
          toa_do_duong_di: poly,
          tong_quang_duong_m: dist,
          thoi_gian_xe_may_phut: calcMotorbikeMinutes(dist, durSec),
          thoi_gian_di_bo_phut: calcWalkingMinutes(dist),
          la_duong_thuc_te: true,
          khoang_cach_chang_m: legDists,
          chi_dan: formatOsrmInstructions(legs, startName || center.ten, stops),
        };
      }
    }
  } catch {
    // Fallback sang đường ước lượng nếu OSRM bận hoặc timeout
  }

  return buildFallbackRoute(center, startName, stops);
}

/* ============================================================================
 * TRUY VẤN NGUỒN DỮ LIỆU (ARCGIS WORLD PLACES + PHOTON OSM + OVERPASS + GOOGLE)
 * ============================================================================ */

function buildGeoBounds(center, radiusMeters) {
  const lat = Number(center.lat);
  const lng = Number(center.lng);
  const r = Math.round(Math.max(100, Math.min(15000, Number(radiusMeters || 2000))));
  const dLat = r / 111320;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dLng = r / (111320 * cosLat);
  return {
    r,
    lat,
    lng,
    south: (lat - dLat).toFixed(6),
    north: (lat + dLat).toFixed(6),
    west: (lng - dLng).toFixed(6),
    east: (lng + dLng).toFixed(6),
  };
}

/**
 * Nguồn chính cực nhanh & ổn định (miễn phí, không cần API key, không bị lỗi 502 như Overpass).
 */
export async function queryArcGisPlaces(
  center,
  radiusMeters,
  excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS,
  fetchImpl = fetch,
  compact = false
) {
  const b = buildGeoBounds(center, radiusMeters);
  const extent = `${b.west},${b.south},${b.east},${b.north}`;

  const queries = compact
    ? [
        { cat: 'Consumer Electronics Store', hint: 'doi_thu', strict: true },
        { cat: 'Furniture Store,Repair Services', hint: null, strict: false },
        { cat: 'School,College', hint: 'truong_hoc', strict: false },
        { cat: 'Market,Restaurant,Coffee Shop,Clothing Store,Pharmacy,Grocery,Shopping Center', hint: 'khac', strict: false },
      ]
    : [
        { cat: 'Consumer Electronics Store', hint: 'doi_thu', strict: true },
        { cat: 'Furniture Store', hint: null, strict: false },
        { cat: 'Repair Services', hint: null, strict: false },
        { cat: 'School,College', hint: 'truong_hoc', strict: false },
        { cat: 'Market', hint: 'cho', strict: false },
        { cat: 'Restaurant,Coffee Shop,Clothing Store,Pharmacy,Grocery,Shopping Center', hint: 'khac', strict: false },
      ];

  const items = [];
  let anyOk = false;

  await Promise.all(
    queries.map(async (q) => {
      const url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&category=${encodeURIComponent(q.cat)}&location=${b.lng.toFixed(6)},${b.lat.toFixed(6)}&searchExtent=${extent}&maxLocations=50&outFields=PlaceName,Place_addr,Type`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8500);
        const res = await fetchImpl(url, {
          headers: { 'User-Agent': 'DMX275-Portal/1.0' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!Array.isArray(json?.candidates)) return;
        anyOk = true;
        for (const c of json.candidates) {
          const ten = String(c?.attributes?.PlaceName || c?.address || '').trim();
          const diaChi = String(c?.attributes?.Place_addr || '').trim();
          const la = Number(c?.location?.y);
          const lo = Number(c?.location?.x);
          if (!ten || !Number.isFinite(la) || !Number.isFinite(lo)) continue;
          const kc = haversineMeters(b.lat, b.lng, la, lo);
          if (kc > b.r) continue;
          const loai = classifyPlace(ten, diaChi, q.hint, q.strict, excludeKeywords);
          if (!loai) continue;
          items.push({
            id: `arc_${Math.round(la * 100000)}_${Math.round(lo * 100000)}_${normalizeVi(ten).slice(0, 14).replace(/\s+/g, '_')}`,
            ten,
            dia_chi: diaChi,
            loai,
            lat: la,
            lng: lo,
            khoang_cach_m: Math.round(kc),
            nguon: 'ArcGIS',
          });
        }
      } catch {
        // Bỏ qua từng nhóm lỗi cục bộ
      }
    })
  );

  return { items, ok: anyOk };
}

/**
 * Nguồn bổ sung từ chỉ mục OpenStreetMap Photon (rất nhanh ~300ms, vẫn chạy tốt kể cả khi Overpass 502).
 */
export async function queryPhotonOsm(
  center,
  radiusMeters,
  excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS,
  fetchImpl = fetch
) {
  const b = buildGeoBounds(center, radiusMeters);
  const bbox = `${b.west},${b.south},${b.east},${b.north}`;
  const keywords = [
    { kw: 'Chợ', hint: 'cho' },
    { kw: 'Trường', hint: 'truong_hoc' },
    { kw: 'Điện máy', hint: null },
  ];

  const items = [];
  let anyOk = false;

  await Promise.all(
    keywords.map(async ({ kw, hint }) => {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(kw)}&lat=${b.lat.toFixed(6)}&lon=${b.lng.toFixed(6)}&bbox=${bbox}&limit=30`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const res = await fetchImpl(url, {
          headers: { 'User-Agent': 'DMX275-Portal/1.0' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!Array.isArray(json?.features)) return;
        anyOk = true;
        for (const f of json.features) {
          const props = f?.properties || {};
          const coords = f?.geometry?.coordinates;
          const ten = String(props.name || '').trim();
          if (!ten || !Array.isArray(coords) || coords.length < 2) continue;
          const lo = Number(coords[0]);
          const la = Number(coords[1]);
          if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
          const kc = haversineMeters(b.lat, b.lng, la, lo);
          if (kc > b.r) continue;
          const osmKey = String(props.osm_key || '').toLowerCase();
          const osmVal = String(props.osm_value || '').toLowerCase();
          const strictTag =
            (osmKey === 'amenity' && ['school', 'kindergarten', 'college', 'university', 'marketplace'].includes(osmVal)) ||
            (osmKey === 'shop' && ['electronics', 'appliance', 'electrical', 'mobile_phone', 'computer'].includes(osmVal));
          const diaChi = [props.housenumber, props.street, props.district || props.city]
            .map((x) => String(x || '').trim())
            .filter(Boolean)
            .join(', ');
          const loai = classifyPlace(ten, diaChi, hint, strictTag, excludeKeywords);
          if (!loai) continue;
          items.push({
            id: `osm_${props.osm_type || 'p'}_${props.osm_id || Math.round(la * 100000)}`,
            ten,
            dia_chi: diaChi,
            loai,
            lat: la,
            lng: lo,
            khoang_cach_m: Math.round(kc),
            nguon: 'OSM',
          });
        }
      } catch {
        // Bỏ qua lỗi từng từ khóa
      }
    })
  );

  return { items, ok: anyOk };
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export async function queryOverpassOsm(
  center,
  radiusMeters,
  excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS,
  fetchImpl = fetch
) {
  const b = buildGeoBounds(center, radiusMeters);
  const r = b.r;

  const query = `[out:json][timeout:10][bbox:${b.south},${b.west},${b.north},${b.east}];
(
  nwr["amenity"~"^(school|kindergarten|college|university|marketplace|restaurant|cafe|fast_food|pharmacy|veterinary)$"];
  nwr["shop"~"^(electronics|appliance|electrical|houseware|hifi|computer|mobile_phone|marketplace|clothes|fashion|pet|convenience|supermarket|bakery|beauty|hairdresser|shoes|cosmetics)$"];
  nwr["name"~"^(Chợ|Trường|Điện [Mm]áy|Điện [Ll]ạnh|Điện [Tt]hoại|Máy [Ll]ạnh|Thế [Gg]iới [Dd]i [Đđ]ộng|TopZone|Gia [Dd]ụng|Siêu [Tt]hị Điện)",i];
);
out center tags 420;`;

  let elements = null;
  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'DMX275-Portal/1.0 (https://dmx275.pages.dev)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json().catch(() => null);
      if (Array.isArray(json?.elements)) {
        elements = json.elements;
        break;
      }
    } catch {
      // Thử mirror tiếp theo
    }
  }

  if (!elements) return { items: [], ok: false };

  const items = [];
  for (const el of elements) {
    const tags = el?.tags || {};
    const ten = String(tags.name || tags.brand || '').trim();
    if (!ten) continue;

    let la = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    let lo = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (typeof la !== 'number' || typeof lo !== 'number') continue;

    const kc = haversineMeters(Number(center.lat), Number(center.lng), la, lo);
    if (kc > r) continue;

    const amenity = String(tags.amenity || '').toLowerCase();
    const shop = String(tags.shop || '').toLowerCase();

    let hint = null;
    let strictTag = false;
    if (['school', 'kindergarten', 'college', 'university'].includes(amenity)) {
      hint = 'truong_hoc';
      strictTag = true;
    } else if (amenity === 'marketplace' || shop === 'marketplace') {
      hint = 'cho';
      strictTag = true;
    } else if (['electronics', 'appliance', 'electrical', 'houseware', 'hifi', 'computer', 'mobile_phone'].includes(shop)) {
      hint = 'doi_thu';
      strictTag = true;
    } else if (
      ['restaurant', 'cafe', 'fast_food', 'pharmacy', 'veterinary'].includes(amenity) ||
      ['clothes', 'fashion', 'pet', 'convenience', 'supermarket', 'bakery', 'beauty', 'hairdresser', 'shoes', 'cosmetics'].includes(shop)
    ) {
      hint = 'khac';
      strictTag = true;
    }

    const diaChi = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'] || tags['addr:district']]
      .map((x) => String(x || '').trim())
      .filter(Boolean)
      .join(', ');

    const loai = classifyPlace(ten, diaChi, hint, strictTag, excludeKeywords);
    if (!loai) continue;

    const osmImg = typeof tags.image === 'string' && /^https?:\/\//i.test(tags.image.trim()) ? tags.image.trim() : '';
    const osmWc = typeof tags.wikimedia_commons === 'string' ? tags.wikimedia_commons.trim() : '';
    items.push({
      id: `osm_${el.type || 'n'}_${el.id || Math.round(la * 100000)}`,
      ten,
      dia_chi: diaChi,
      loai,
      lat: la,
      lng: lo,
      khoang_cach_m: Math.round(kc),
      nguon: 'OSM',
      ...(osmImg ? { image_url: osmImg } : {}),
      ...(osmWc ? { wikimedia_commons: osmWc } : {}),
    });
  }

  return { items, ok: true };
}

export async function queryGooglePlaces(
  center,
  radiusMeters,
  apiKey,
  excludeKeywords = DEFAULT_EXCLUDE_KEYWORDS,
  fetchImpl = fetch
) {
  const key = String(apiKey || '').trim();
  if (!key) return { items: [], ok: false };

  const r = Math.round(Math.max(100, Math.min(15000, Number(radiusMeters || 2000))));
  const loc = `${Number(center.lat).toFixed(6)},${Number(center.lng).toFixed(6)}`;
  const queries = [
    { qs: `keyword=${encodeURIComponent('Điện Máy Xanh Thế Giới Di Động')}`, hint: 'he_thong_mwg' },
    { qs: `type=electronics_store&keyword=${encodeURIComponent('điện máy gia dụng')}`, hint: 'doi_thu' },
    { qs: `type=home_goods_store&keyword=${encodeURIComponent('gia dụng')}`, hint: 'doi_thu' },
    { qs: 'type=school', hint: 'truong_hoc' },
    { qs: `keyword=${encodeURIComponent('chợ')}`, hint: 'cho' },
    { qs: 'type=restaurant', hint: 'khac' },
    { qs: 'type=clothing_store', hint: 'khac' },
    { qs: 'type=pet_store', hint: 'khac' },
  ];

  const items = [];
  let anyOk = false;

  await Promise.all(
    queries.map(async (q) => {
      const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${loc}&radius=${r}&${q.qs}&language=vi&key=${encodeURIComponent(key)}`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const res = await fetchImpl(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (json?.status === 'OK' || json?.status === 'ZERO_RESULTS') anyOk = true;
        const results = Array.isArray(json?.results) ? json.results : [];
        for (const row of results) {
          const ten = String(row?.name || '').trim();
          const la = row?.geometry?.location?.lat;
          const lo = row?.geometry?.location?.lng;
          if (!ten || typeof la !== 'number' || typeof lo !== 'number') continue;
          const kc = haversineMeters(Number(center.lat), Number(center.lng), la, lo);
          if (kc > r) continue;
          const diaChi = String(row?.vicinity || '').trim();
          const loai = classifyPlace(ten, diaChi, q.hint, false, excludeKeywords);
          if (!loai) continue;
          const photoRefs = Array.isArray(row?.photos)
            ? row.photos.map((ph) => String(ph?.photo_reference || '').trim()).filter(Boolean).slice(0, 3)
            : [];
          items.push({
            id: String(row.place_id || `gg_${Math.round(la * 100000)}_${Math.round(lo * 100000)}`),
            place_id: row.place_id ? String(row.place_id) : '',
            photo_refs: photoRefs,
            ten,
            dia_chi: diaChi,
            loai,
            lat: la,
            lng: lo,
            khoang_cach_m: Math.round(kc),
            nguon: 'Google',
          });
        }
      } catch {
        // Bỏ qua truy vấn lỗi cục bộ
      }
    })
  );

  return { items, ok: anyOk };
}

function parseDmsPart(deg, min, sec, dir) {
  const d = Number(deg) + Number(min) / 60 + Number(sec) / 3600;
  if (!Number.isFinite(d)) return NaN;
  return /[SW]/i.test(dir) ? -d : d;
}

export function extractPlaceNameFromMapUrl(raw) {
  let txt = String(raw || '').trim();
  if (!txt) return '';
  try {
    txt = decodeURIComponent(txt);
  } catch {}
  const m = txt.match(/\/maps\/place\/([^\/@?#]+)/i);
  if (m && m[1]) {
    const name = m[1].replace(/\+/g, ' ').trim();
    if (name && !/^-?\d+\.\d+[,\s]+-?\d+\.\d+$/.test(name)) {
      return name.slice(0, 140);
    }
  }
  const qm = txt.match(/[?&](?:q|query)=([^&#]+)/i);
  if (qm && qm[1]) {
    const val = qm[1].replace(/\+/g, ' ').trim();
    if (val && !/^-?\d+\.\d+[,\s]+-?\d+\.\d+$/.test(val) && !/^https?:/i.test(val)) {
      return val.slice(0, 140);
    }
  }
  return '';
}

export function parseDirectCoords(raw) {
  let txt = String(raw || '').trim();
  if (!txt) return null;
  try {
    txt = decodeURIComponent(txt);
  } catch {}

  // Hỗ trợ tọa độ DMS: 15°07'34.5"N 108°48'09.9"E
  const dms = txt.match(/(\d{1,2})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([NS])[,\s]+(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([EW])/i);
  if (dms) {
    const lat = parseDmsPart(dms[1], dms[2], dms[3], dms[4]);
    const lng = parseDmsPart(dms[5], dms[6], dms[7], dms[8]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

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
      // Pattern index 1 là !2d<lng>!3d<lat>
      const lat = Number(i === 1 ? m[2] : m[1]);
      const lng = Number(i === 1 ? m[1] : m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat, lng };
      }
    }
  }
  return null;
}

export function extractFirstUrl(raw) {
  const m = String(raw || '').match(/https?:\/\/[^\s<>"'\)]+/i);
  return m ? m[0].replace(/[.,;!?]+$/, '') : '';
}

export function isMapShortOrShareUrl(urlStr) {
  if (!urlStr) return false;
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    return (
      host === 'maps.app.goo.gl' ||
      host === 'goo.gl' ||
      host === 'g.co' ||
      host === 'maps.google.com' ||
      host === 'maps.apple.com' ||
      (host.endsWith('.google.com') && u.pathname.startsWith('/maps')) ||
      (host === 'google.com' && u.pathname.startsWith('/maps')) ||
      (host.endsWith('.google.com.vn') && u.pathname.startsWith('/maps'))
    );
  } catch {
    return false;
  }
}

/**
 * Giải mã link chia sẻ Google Maps / Apple Maps (kể cả link rút gọn maps.app.goo.gl, goo.gl/maps)
 * để lấy chính xác tọa độ (lat, lng) và tên siêu thị.
 */
export async function resolveMapLink(rawText, fetchImpl = fetch) {
  const urlStr = extractFirstUrl(rawText);
  if (!urlStr || !isMapShortOrShareUrl(urlStr)) return null;

  // Thử parse trực tiếp trước khi fetch
  const direct = parseDirectCoords(urlStr);
  if (direct) {
    return {
      lat: direct.lat,
      lng: direct.lng,
      name: extractPlaceNameFromMapUrl(urlStr),
      resolved_url: urlStr,
    };
  }

  let currentUrl = urlStr;
  let lastHtml = '';
  try {
    for (let hop = 0; hop < 5; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
          'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      const loc = res.headers?.get?.('location') || '';
      if (loc) {
        const nextUrl = new URL(loc, currentUrl).toString();
        const coordsFromLoc = parseDirectCoords(nextUrl);
        if (coordsFromLoc) {
          return {
            lat: coordsFromLoc.lat,
            lng: coordsFromLoc.lng,
            name: extractPlaceNameFromMapUrl(nextUrl),
            resolved_url: nextUrl,
          };
        }
        currentUrl = nextUrl;
        continue;
      }

      if (res.url && res.url !== currentUrl) {
        const coordsFromResUrl = parseDirectCoords(res.url);
        if (coordsFromResUrl) {
          return {
            lat: coordsFromResUrl.lat,
            lng: coordsFromResUrl.lng,
            name: extractPlaceNameFromMapUrl(res.url),
            resolved_url: res.url,
          };
        }
        currentUrl = res.url;
      }

      if (res.ok) {
        lastHtml = (await res.text().catch(() => '')).slice(0, 65000);
      }
      break;
    }
  } catch {
    // Bỏ qua lỗi mạng/timeout
  }

  // Fallback: trích tọa độ & tên từ HTML (meta og:url / og:title / link maps)
  if (lastHtml) {
    const ogUrl = lastHtml.match(/property=["']og:url["'][^>]*content=["']([^"']+)["']/i)?.[1]
      || lastHtml.match(/content=["']([^"']+)["'][^>]*property=["']og:url["']/i)?.[1]
      || '';
    const ogTitle = lastHtml.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1]
      || lastHtml.match(/content=["']([^"']+)["'][^>]*property=["']og:title["']/i)?.[1]
      || '';
    const cleanTitle = ogTitle
      .replace(/\s*[·\-–|]\s*Google Maps.*$/i, '')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .trim();

    const fromOg = parseDirectCoords(ogUrl);
    if (fromOg) {
      return {
        lat: fromOg.lat,
        lng: fromOg.lng,
        name: cleanTitle || extractPlaceNameFromMapUrl(ogUrl) || extractPlaceNameFromMapUrl(currentUrl),
        resolved_url: ogUrl || currentUrl,
      };
    }

    const fromHtml = parseDirectCoords(lastHtml);
    if (fromHtml) {
      return {
        lat: fromHtml.lat,
        lng: fromHtml.lng,
        name: cleanTitle || extractPlaceNameFromMapUrl(currentUrl),
        resolved_url: currentUrl,
      };
    }

    if (cleanTitle) {
      return {
        lat: null,
        lng: null,
        name: cleanTitle,
        resolved_url: currentUrl,
      };
    }
  }

  const fallbackName = extractPlaceNameFromMapUrl(currentUrl);
  if (fallbackName) {
    return { lat: null, lng: null, name: fallbackName, resolved_url: currentUrl };
  }
  return null;
}

const VALID_ZONE_PRIORITIES = new Set(['A', 'B', 'C']);
const VALID_ZONE_STATUSES = new Set(['chua_trien_khai', 'dang_trien_khai', 'hoan_thanh']);
const DEFAULT_ZONE_COLORS = [
  '#EF4444', '#84CC16', '#3B82F6', '#D97706', '#EAB308',
  '#06B6D4', '#EC4899', '#F97316', '#10B981', '#8B5CF6',
  '#6366F1', '#14B8A6',
];

export function sanitizeZones(rawZones) {
  if (!Array.isArray(rawZones)) return [];
  const usedCells = new Set();
  const out = [];
  for (let i = 0; i < rawZones.length && out.length < 24; i++) {
    const z = rawZones[i];
    if (!z || typeof z !== 'object') continue;
    const rawCells = Array.isArray(z.cells) ? z.cells : [];
    const cleanCells = [];
    for (const pair of rawCells) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const gx = Math.round(Number(pair[0]));
      const gy = Math.round(Number(pair[1]));
      if (!Number.isFinite(gx) || !Number.isFinite(gy) || Math.abs(gx) > 120 || Math.abs(gy) > 120) continue;
      const key = `${gx},${gy}`;
      if (usedCells.has(key)) continue;
      usedCells.add(key);
      cleanCells.push([gx, gy]);
      if (cleanCells.length >= 600) break;
    }
    const pri = String(z.uu_tien || 'B').toUpperCase();
    const st = String(z.trang_thai || 'chua_trien_khai');
    const mauRaw = String(z.mau || '').trim();
    const mau = /^#[0-9a-fA-F]{6}$/.test(mauRaw) ? mauRaw : DEFAULT_ZONE_COLORS[out.length % DEFAULT_ZONE_COLORS.length];
    out.push({
      id: String(z.id || `zone_${Date.now()}_${i}`).trim().slice(0, 80),
      so: out.length + 1,
      ten: String(z.ten || `Khối ${out.length + 1}`).trim().slice(0, 120) || `Khối ${out.length + 1}`,
      mau,
      uu_tien: VALID_ZONE_PRIORITIES.has(pri) ? pri : 'B',
      phu_trach: String(z.phu_trach || '').trim().slice(0, 160),
      trang_thai: VALID_ZONE_STATUSES.has(st) ? st : 'chua_trien_khai',
      ngay_ke_hoach: String(z.ngay_ke_hoach || '').trim().slice(0, 20),
      khung_gio: String(z.khung_gio || '').trim().slice(0, 60),
      so_to_roi: Math.max(0, Math.min(100000, Math.round(Number(z.so_to_roi || 0) || 0))),
      ghi_chu: String(z.ghi_chu || '').trim().slice(0, 400),
      cells: cleanCells,
    });
  }
  return out;
}

/* ============================================================================
 * LƯU TRỮ TRẠNG THÁI BẢN ĐỒ TRONG CLOUDFLARE D1
 * ============================================================================ */

export async function ensureMapWorkspaceTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS map_workspace_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload_json TEXT NOT NULL DEFAULT '{}',
      updated_by INTEGER,
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    )`
  ).run();

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`
  ).run();
}

export function buildDefaultWorkspace() {
  return {
    center: { ...DEFAULT_CENTER },
    radius: DEFAULT_RADIUS_METERS,
    saved_stores: [
      {
        id: 'store_dmx_275',
        ten: DEFAULT_CENTER.ten,
        lat: DEFAULT_CENTER.lat,
        lng: DEFAULT_CENTER.lng,
      },
    ],
    selected_store_ids: [],
    exclude_keywords: [...DEFAULT_EXCLUDE_KEYWORDS],
    excluded_places: [],
    places: [],
    route: null,
    sources: [],
    scanned_at: 0,
    zones: [],
    zone_origin: { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng },
    zone_grid_m: 200,
  };
}

export async function loadMapWorkspaceState(env) {
  await ensureMapWorkspaceTable(env);
  const row = await env.DB.prepare(
    'SELECT payload_json, updated_by_name, updated_at FROM map_workspace_state WHERE id = 1'
  ).first();

  const base = buildDefaultWorkspace();
  if (row?.payload_json) {
    try {
      const parsed = JSON.parse(row.payload_json);
      if (parsed && typeof parsed === 'object') {
        Object.assign(base, parsed);
      }
    } catch {}
  }

  if (!base.center || !Number.isFinite(Number(base.center.lat)) || !Number.isFinite(Number(base.center.lng))) {
    base.center = { ...DEFAULT_CENTER };
  }
  if (!Array.isArray(base.saved_stores)) base.saved_stores = [];
  if (!Array.isArray(base.selected_store_ids)) base.selected_store_ids = [];
  if (!Array.isArray(base.exclude_keywords)) base.exclude_keywords = [...DEFAULT_EXCLUDE_KEYWORDS];
  if (!Array.isArray(base.excluded_places)) base.excluded_places = [];
  if (!Array.isArray(base.places)) base.places = [];
  if (!Array.isArray(base.sources)) base.sources = [];
  if (!Array.isArray(base.zones)) base.zones = [];
  if (!base.zone_origin || !Number.isFinite(Number(base.zone_origin.lat)) || !Number.isFinite(Number(base.zone_origin.lng))) {
    base.zone_origin = { lat: Number(base.center.lat), lng: Number(base.center.lng) };
  }
  base.zone_grid_m = Math.round(Math.max(100, Math.min(800, Number(base.zone_grid_m || 200))));

  return {
    ...base,
    counts: countByCategory(base.places),
    updated_by_name: row?.updated_by_name || '',
    updated_at: Number(row?.updated_at || 0),
  };
}

export async function saveMapWorkspaceState(env, user, nextState) {
  await ensureMapWorkspaceTable(env);
  const now = Date.now();
  const updaterName = user
    ? user.display_name
      ? `${user.display_name} (${user.username})`
      : user.username
    : '';

  const toStore = {
    center: nextState.center || { ...DEFAULT_CENTER },
    radius: Math.round(Math.max(100, Math.min(15000, Number(nextState.radius || DEFAULT_RADIUS_METERS)))),
    saved_stores: Array.isArray(nextState.saved_stores) ? nextState.saved_stores.slice(0, 30) : [],
    selected_store_ids: Array.isArray(nextState.selected_store_ids) ? nextState.selected_store_ids.slice(0, 5) : [],
    exclude_keywords: Array.isArray(nextState.exclude_keywords) ? nextState.exclude_keywords.slice(0, 80) : [...DEFAULT_EXCLUDE_KEYWORDS],
    excluded_places: Array.isArray(nextState.excluded_places) ? nextState.excluded_places.slice(0, 200) : [],
    places: Array.isArray(nextState.places) ? nextState.places.slice(0, 600) : [],
    route: nextState.route || null,
    sources: Array.isArray(nextState.sources) ? nextState.sources.slice(0, 10) : [],
    scanned_at: Number(nextState.scanned_at || 0),
    zones: sanitizeZones(nextState.zones),
    zone_origin: nextState.zone_origin && Number.isFinite(Number(nextState.zone_origin.lat)) && Number.isFinite(Number(nextState.zone_origin.lng))
      ? { lat: Number(nextState.zone_origin.lat), lng: Number(nextState.zone_origin.lng) }
      : { lat: Number((nextState.center || DEFAULT_CENTER).lat), lng: Number((nextState.center || DEFAULT_CENTER).lng) },
    zone_grid_m: Math.round(Math.max(100, Math.min(800, Number(nextState.zone_grid_m || 200)))),
  };

  await env.DB.prepare(
    `INSERT INTO map_workspace_state (id, payload_json, updated_by, updated_by_name, updated_at)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       payload_json = excluded.payload_json,
       updated_by = excluded.updated_by,
       updated_by_name = excluded.updated_by_name,
       updated_at = excluded.updated_at`
  )
    .bind(JSON.stringify(toStore), user?.id || null, updaterName, now)
    .run();

  return {
    ...toStore,
    counts: countByCategory(toStore.places),
    updated_by_name: updaterName,
    updated_at: now,
  };
}

export async function getGooglePlacesApiKey(env) {
  await ensureMapWorkspaceTable(env);
  const row = await env.DB.prepare(
    "SELECT value FROM app_settings WHERE key = 'google_places_api_key'"
  ).first();
  return String(row?.value || '').trim();
}

export async function saveGooglePlacesApiKey(env, rawKey) {
  await ensureMapWorkspaceTable(env);
  const cleaned = String(rawKey || '').trim().slice(0, 160);
  if (!cleaned) {
    await env.DB.prepare("DELETE FROM app_settings WHERE key = 'google_places_api_key'").run();
    return false;
  }
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ('google_places_api_key', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(cleaned, Date.now())
    .run();
  return true;
}
