const state = {
  user: null,
  posts: [],
  categories: [],
  pagination: { page: 1, total_pages: 1, total: 0 },
  query: '',
  category: 'ALL',
  currentPost: null,
  selectedFiles: [],
  removedImageIds: new Set(),
  lightboxImages: [],
  lightboxIndex: 0,
  marqueeText: 'Chào mừng đến với Cổng Thông Tin Nội Bộ DMX275',
  showExpiredCoupons: false,
};

const THEME_KEY = 'dmx275_theme';
const MARQUEE_CACHE_KEY = 'dmx275_marquee';
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
  }
  return data;
}

async function prepareShareImageFile(blob, filename) {
  const safeName = filename || `anh-${Date.now()}.jpg`;
  if (blob.type && blob.type !== 'image/webp') {
    return new File([blob], safeName, { type: blob.type });
  }
  const baseName = safeName.replace(/\.[^.]+$/, '');
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const jpgBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (jpgBlob) {
      return new File([jpgBlob], `${baseName}.jpg`, { type: 'image/jpeg' });
    }
  } catch {
    // Fallback giữ nguyên blob gốc
  }
  return new File([blob], safeName, { type: blob.type || 'image/jpeg' });
}

/* ==================== DÒNG CHỮ CHẠY QUA CHẠY LẠI ==================== */
function updateMarqueeDisplay(text) {
  state.marqueeText = text || '';
  const textEl = $('marquee-text');
  const wrapEl = $('marquee-wrap');
  const trackEl = wrapEl ? wrapEl.querySelector('.marquee-track') : null;
  if (!textEl || !wrapEl || !trackEl) return;

  textEl.textContent = state.marqueeText;
  try {
    localStorage.setItem(MARQUEE_CACHE_KEY, state.marqueeText);
  } catch {}

  requestAnimationFrame(() => {
    const wrapW = wrapEl.clientWidth;
    const textW = textEl.scrollWidth;
    if (textW > wrapW) {
      const overflow = textW - wrapW + 12;
      trackEl.style.setProperty('--marquee-shift', `-${overflow}px`);
      const duration = Math.max(6, Math.min(22, overflow / 28 + 4));
      trackEl.style.animationDuration = `${duration.toFixed(1)}s`;
    } else {
      const travel = Math.max(24, wrapW - textW);
      trackEl.style.setProperty('--marquee-shift', `${travel}px`);
      trackEl.style.animationDuration = '8s';
    }
  });
}

async function loadAppSettings() {
  try {
    const cached = localStorage.getItem(MARQUEE_CACHE_KEY);
    if (cached) updateMarqueeDisplay(cached);
  } catch {}

  try {
    const data = await apiFetch('/api/settings');
    if (typeof data.marquee_text === 'string') {
      updateMarqueeDisplay(data.marquee_text);
    }
    if (typeof data.show_expired_coupons === 'boolean') {
      state.showExpiredCoupons = data.show_expired_coupons;
      syncExpiredCouponUI();
    }
  } catch {
    // Giữ giá trị mặc định/cache nếu chưa kịp kết nối
  }
}

/* ==================== CÀI ĐẶT GIAO DIỆN ==================== */
function getSavedTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark-neon' ? 'dark-neon' : 'light';
  } catch {
    return 'light';
  }
}

function applyTheme(theme) {
  const isNeon = theme === 'dark-neon';
  if (isNeon) {
    document.documentElement.setAttribute('data-theme', 'dark-neon');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  const meta = $('meta-theme-color');
  if (meta) {
    meta.setAttribute('content', isNeon ? '#14174a' : '#1659e8');
  }
  try {
    localStorage.setItem(THEME_KEY, isNeon ? 'dark-neon' : 'light');
  } catch {}
  syncThemePickerUI(isNeon ? 'dark-neon' : 'light');
}

function syncThemePickerUI(activeTheme) {
  document.querySelectorAll('.theme-option[data-theme-choice]').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.themeChoice === activeTheme);
  });
}

/* ==================== PWA SERVICE WORKER ==================== */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

/* ==================== SIDE DRAWER MENU ==================== */
function openDrawer() {
  $('side-drawer').classList.add('open');
  $('side-drawer').setAttribute('aria-hidden', 'false');
  $('drawer-backdrop').classList.remove('hidden');
}

function closeDrawer() {
  $('side-drawer').classList.remove('open');
  $('side-drawer').setAttribute('aria-hidden', 'true');
  $('drawer-backdrop').classList.add('hidden');
}

function setActiveNav(key) {
  document.querySelectorAll('.drawer-item[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === key);
  });
}

/* ==================== AUTH & BOOTSTRAP ==================== */
async function checkSession() {
  try {
    const { user } = await apiFetch('/api/auth/me');
    state.user = user;
    enterApp();
  } catch {
    state.user = null;
    $('app-shell').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
  }
}

function enterApp() {
  $('login-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');

  const isAdmin = state.user.role === 'admin';
  const isManager = state.user.role === 'manager';
  const isGuest = state.user.role === 'guest' || state.user.role === 'pg_manager';
  const canViewMap = isAdmin || isManager;
  const canPost = isAdmin || isManager || (state.user.role === 'user' && state.user.can_post === 1);

  const displayName = state.user.display_name || state.user.username;
  $('drawer-user-title').textContent = state.user.username.toUpperCase();
  $('current-user-name').textContent = displayName;

  const roleEl = $('current-user-role');
  roleEl.textContent = roleDisplayLabel(state.user.role);
  roleEl.classList.toggle('admin', isAdmin);
  roleEl.classList.toggle('manager', isManager);
  roleEl.classList.toggle('guest', isGuest);

  // Phân quyền thanh menu trái:
  // - Admin: Toàn quyền (bao gồm Bản đồ khu vực & Quản trị)
  // - Quản trị viên: Xem Bản đồ khu vực, bài viết, lịch, lấy coupon cá nhân (KHÔNG vào Quản trị/xóa NV/thêm-xóa coupon)
  // - Nhân viên: Nội bộ (KHÔNG xem Bản đồ khu vực, KHÔNG vào Quản trị)
  // - Khách (PG): CHỈ thấy Đăng ký & Lịch PG, Check-in, Cài đặt giao diện và Đăng xuất
  $('nav-home').classList.toggle('hidden', isGuest);
  $('nav-new-post').classList.toggle('hidden', !canPost);
  $('nav-coupons').classList.toggle('hidden', isGuest);
  $('nav-orders')?.classList.toggle('hidden', isGuest);
  $('nav-staff-schedule').classList.toggle('hidden', isGuest);
  $('nav-pg-schedule').classList.remove('hidden');
  $('nav-checkin').classList.remove('hidden');
  $('nav-area-map')?.classList.toggle('hidden', !canViewMap);
  $('nav-admin').classList.toggle('hidden', !isAdmin);
  const settingsLbl = $('nav-settings-label');
  if (settingsLbl) settingsLbl.textContent = isGuest ? 'Cài đặt giao diện' : 'Cài đặt';

  // Phân quyền trong Modal Cài đặt: Khách (PG) CHỈ hiện khối chọn Giao diện
  $('marquee-setting-box').classList.toggle('hidden', !isAdmin);
  $('expired-coupon-setting-box').classList.toggle('hidden', !isAdmin);
  $('push-setting-box').classList.toggle('hidden', isGuest);
  $('staff-change-pass-box')?.classList.toggle('hidden', isGuest);
  const settingsTitle = $('settings-modal-title');
  if (settingsTitle) settingsTitle.textContent = isGuest ? 'Cài đặt giao diện' : 'Cài đặt';

  loadAppSettings();
  if (!isGuest && window.DMX275Orders) window.DMX275Orders.refreshOrdersBadge();
  handleRoute();
}

/* ==================== ROUTING (URL HASH) ==================== */
function showView(viewId) {
  for (const id of [
    'view-list',
    'view-detail',
    'view-admin',
    'view-coupons',
    'view-orders',
    'view-staff-schedule',
    'view-pg-schedule',
    'view-checkin',
    'view-area-map',
  ]) {
    const node = $(id);
    if (node) node.classList.toggle('hidden', id !== viewId);
  }
  if (viewId !== 'view-detail') {
    $('view-detail').classList.remove('has-dock-thumbs', 'has-dock-expanded');
    closeDockPreview();
  }
}

async function handleRoute() {
  if (!state.user) return;
  closeDrawer();
  const isGuest = state.user.role === 'guest' || state.user.role === 'pg_manager';
  const hash = window.location.hash || (isGuest ? '#pg-schedule' : '#home');

  // Chặn hoàn toàn mọi route nội bộ đối với tài khoản Khách (PG)
  if (isGuest && hash !== '#pg-schedule' && hash !== '#checkin') {
    window.location.hash = '#pg-schedule';
    showView('view-pg-schedule');
    setActiveNav('pg-schedule');
    if (window.DMX275Ops) await window.DMX275Ops.openPGSchedule();
    return;
  }

  if (hash === '#pg-schedule') {
    showView('view-pg-schedule');
    setActiveNav('pg-schedule');
    if (window.DMX275Ops) await window.DMX275Ops.openPGSchedule();
    return;
  }

  if (hash === '#checkin') {
    showView('view-checkin');
    setActiveNav('checkin');
    if (window.DMX275Ops) await window.DMX275Ops.openCheckin();
    return;
  }

  if (hash === '#staff-schedule' && !isGuest) {
    showView('view-staff-schedule');
    setActiveNav('staff-schedule');
    if (window.DMX275Ops) await window.DMX275Ops.openStaffSchedule();
    return;
  }

  if (hash === '#area-map' && (state.user.role === 'admin' || state.user.role === 'manager')) {
    showView('view-area-map');
    setActiveNav('area-map');
    if (window.DMX275AreaMap) await window.DMX275AreaMap.openAreaMap();
    return;
  }

  if (hash === '#admin' && state.user.role === 'admin') {
    showView('view-admin');
    setActiveNav('admin');
    await loadAdminDashboard();
    return;
  }

  if (hash === '#coupons' && !isGuest) {
    showView('view-coupons');
    setActiveNav('coupons');
    await openCouponsView();
    return;
  }

  if ((hash === '#orders' || hash.startsWith('#orders-')) && !isGuest) {
    showView('view-orders');
    setActiveNav('orders');
    if (window.DMX275Orders) await window.DMX275Orders.openOrdersView();
    return;
  }

  const postMatch = hash.match(/^#post-(\d+)$/);
  if (postMatch && !isGuest) {
    showView('view-detail');
    setActiveNav('home');
    await loadPostDetail(Number(postMatch[1]));
    return;
  }

  showView('view-list');
  setActiveNav('home');
  await loadPosts();
}

/* ==================== HELPER: Ô ẢNH VUÔNG NHỎ ==================== */
function buildMiniThumbTilesHtml(images, postIdAttr = '') {
  return images
    .map((img, idx) => {
      const label = img.filename ? escapeHtml(img.filename) : `Ảnh #${idx + 1}`;
      return `
        <button type="button" class="mini-thumb-tile" ${postIdAttr} data-img-idx="${idx}" title="Bấm để phóng to">
          <img src="${escapeHtml(img.url)}" alt="${label}" loading="lazy"
               onerror="this.parentElement.innerHTML='<span class=\\'gallery-expired\\'>Hết hạn</span>'" />
        </button>
      `;
    })
    .join('');
}

/* ==================== POSTS LIST & DETAIL ==================== */
async function loadPosts(page = state.pagination.page) {
  const params = new URLSearchParams({ page: String(page), limit: '18' });
  if (state.query) params.set('q', state.query);
  if (state.category && state.category !== 'ALL') params.set('category', state.category);

  try {
    const data = await apiFetch(`/api/posts?${params.toString()}`);
    state.posts = data.posts || [];
    state.categories = data.categories || [];
    state.pagination = data.pagination || { page: 1, total_pages: 1, total: 0 };

    renderCategoryFilter();
    renderPostsGrid();
    renderPagination();
  } catch (err) {
    showToast(err.message);
  }
}

function renderCategoryFilter() {
  const select = $('category-filter');
  const current = state.category;
  select.innerHTML = '<option value="ALL">Tất cả danh mục</option>';
  for (const cat of state.categories) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    select.appendChild(opt);
  }
  select.value = state.categories.includes(current) ? current : 'ALL';
}

function renderPostsGrid() {
  const grid = $('posts-grid');
  const empty = $('posts-empty');

  if (state.posts.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  grid.innerHTML = state.posts
    .map((p) => {
      const imgs = p.images || [];
      const thumbsHtml =
        imgs.length > 0
          ? `<div class="horizontal-thumbs">${buildMiniThumbTilesHtml(imgs, `data-thumb-post="${p.id}"`)}</div>`
          : '';

      return `
        <article class="post-card" data-post-id="${p.id}">
          <div class="post-card-body">
            <div class="post-card-meta">
              <span class="tag">${escapeHtml(p.category || 'Chung')}</span>
              <span>${escapeHtml(formatDate(p.created_at))}</span>
            </div>
            <h2 class="post-card-title">${escapeHtml(p.title)}</h2>
            <p class="post-card-excerpt">${escapeHtml(p.content)}</p>
            ${thumbsHtml}
            <div class="post-card-meta">
              <span>${escapeHtml(p.author_name || p.author_username || 'Ẩn danh')}</span>
              ${imgs.length > 0 ? `<span>${imgs.length} ảnh</span>` : ''}
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.mini-thumb-tile[data-thumb-post]').forEach((tile) => {
    tile.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!tile.querySelector('img')) return;
      const postId = Number(tile.dataset.thumbPost);
      const idx = Number(tile.dataset.imgIdx);
      const post = state.posts.find((x) => x.id === postId);
      if (post && post.images && post.images.length > 0) {
        openLightbox(post.images, idx);
      }
    });
  });

  grid.querySelectorAll('.post-card').forEach((card) => {
    card.addEventListener('click', () => {
      window.location.hash = `#post-${card.dataset.postId}`;
    });
  });
}

function renderPagination() {
  const el = $('pagination');
  const { page, total_pages } = state.pagination;
  if (total_pages <= 1) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `
    <button class="btn btn-ghost btn-sm" id="pg-prev" ${page <= 1 ? 'disabled' : ''}>&larr; Trước</button>
    <span class="muted">Trang ${page} / ${total_pages}</span>
    <button class="btn btn-ghost btn-sm" id="pg-next" ${page >= total_pages ? 'disabled' : ''}>Sau &rarr;</button>
  `;
  $('pg-prev')?.addEventListener('click', () => loadPosts(page - 1));
  $('pg-next')?.addEventListener('click', () => loadPosts(page + 1));
}

async function loadPostDetail(postId) {
  try {
    const { post } = await apiFetch(`/api/posts/${postId}`);
    state.currentPost = post;

    $('detail-category').textContent = post.category || 'Chung';
    $('detail-author').textContent = `Đăng bởi: ${post.author_name || post.author_username || 'Ẩn danh'}`;
    $('detail-date').textContent = formatDate(post.created_at);
    $('detail-title').textContent = post.title;
    $('detail-content').textContent = post.content;

    const canModify = state.user.role === 'admin' || post.author_id === state.user.id;
    $('detail-owner-actions').classList.toggle('hidden', !canModify);

    const imgs = post.images || [];
    const wrap = $('detail-gallery-wrap');
    const gallery = $('detail-gallery');
    const detailSection = $('view-detail');

    closeDockPreview();
    if (imgs.length === 0) {
      wrap.classList.add('hidden');
      detailSection.classList.remove('has-dock-thumbs', 'has-dock-expanded');
      gallery.innerHTML = '';
    } else {
      wrap.classList.remove('hidden');
      detailSection.classList.add('has-dock-thumbs');
      gallery.innerHTML = buildMiniThumbTilesHtml(imgs);

      gallery.querySelectorAll('.mini-thumb-tile').forEach((tile) => {
        tile.addEventListener('click', () => {
          if (!tile.querySelector('img')) return;
          const idx = Number(tile.dataset.imgIdx);
          if (state.dockPreviewIndex === idx) {
            closeDockPreview();
          } else {
            openDockPreview(imgs, idx);
          }
        });
      });
    }
  } catch (err) {
    showToast(err.message);
    window.location.hash = '#home';
  }
}

/* ==================== CREATE / EDIT / DELETE POST ==================== */
function openPostModal(post = null) {
  closeDrawer();
  state.selectedFiles = [];
  state.removedImageIds = new Set();
  $('post-form-error').classList.add('hidden');
  $('post-images-input').value = '';
  $('new-images-preview').innerHTML = '';

  if (post) {
    $('post-modal-title').textContent = 'Chỉnh sửa bài viết';
    $('post-submit-btn').textContent = 'Lưu thay đổi';
    $('post-edit-id').value = String(post.id);
    $('post-title').value = post.title;
    $('post-category').value = post.category || 'Chung';
    $('post-content').value = post.content;

    const existingImgs = post.images || [];
    if (existingImgs.length > 0) {
      $('existing-images-section').classList.remove('hidden');
      renderExistingImages(existingImgs);
    } else {
      $('existing-images-section').classList.add('hidden');
    }
  } else {
    $('post-modal-title').textContent = 'Đăng bài viết mới';
    $('post-submit-btn').textContent = 'Đăng bài';
    $('post-edit-id').value = '';
    $('post-title').value = '';
    $('post-category').value = 'Chung';
    $('post-content').value = '';
    $('existing-images-section').classList.add('hidden');
  }

  $('post-modal').classList.remove('hidden');
}

function renderExistingImages(images) {
  const container = $('existing-images-list');
  const visible = images.filter((img) => !state.removedImageIds.has(img.id));
  container.innerHTML = visible
    .map(
      (img) => `
      <div class="preview-item">
        <img src="${escapeHtml(img.url)}" alt="" />
        <button type="button" class="preview-remove" data-remove-id="${img.id}" title="Gỡ ảnh">&times;</button>
      </div>
    `
    )
    .join('');

  container.querySelectorAll('.preview-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.removedImageIds.add(Number(btn.dataset.removeId));
      renderExistingImages(images);
    });
  });
}

function renderNewFilesPreview() {
  const container = $('new-images-preview');
  container.innerHTML = '';
  state.selectedFiles.forEach((file, index) => {
    const url = URL.createObjectURL(file);
    const item = document.createElement('div');
    item.className = 'preview-item';
    item.innerHTML = `
      <img src="${url}" alt="" />
      <button type="button" class="preview-remove" title="Bỏ ảnh này">&times;</button>
    `;
    item.querySelector('img').onload = () => URL.revokeObjectURL(url);
    item.querySelector('.preview-remove').addEventListener('click', () => {
      state.selectedFiles.splice(index, 1);
      renderNewFilesPreview();
    });
    container.appendChild(item);
  });
  if (state.selectedFiles.length > 0) {
    container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

async function compressPostImageForUpload(file) {
  if (!file || !file.type) return file;
  const low = file.type.toLowerCase();
  if (low === 'image/gif' || low === 'image/avif') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxSide = 1600;
    let w = bitmap.width;
    let h = bitmap.height;
    if (Math.max(w, h) > maxSide) {
      const ratio = maxSide / Math.max(w, h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.84));
    if (blob && blob.size > 0 && blob.size < file.size) {
      const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
      return new File([blob], `${baseName}.webp`, { type: 'image/webp' });
    }
  } catch {
    // Fallback dùng ảnh gốc nếu trình duyệt không hỗ trợ WebP canvas
  }
  return file;
}

async function handlePostSubmit(e) {
  e.preventDefault();
  const errEl = $('post-form-error');
  const btn = $('post-submit-btn');
  errEl.classList.add('hidden');

  const editId = $('post-edit-id').value;
  const title = $('post-title').value.trim();
  const category = $('post-category').value.trim() || 'Chung';
  const content = $('post-content').value.trim();

  if (state.selectedFiles.length > 12) {
    errEl.textContent = 'Mỗi bài viết chỉ cho phép tối đa 12 ảnh.';
    errEl.classList.remove('hidden');
    return;
  }

  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = state.selectedFiles.length > 0 ? 'Đang nén & tải ảnh...' : 'Đang lưu...';

  try {
    const formData = new FormData();
    formData.append('title', title);
    formData.append('category', category);
    formData.append('content', content);

    if (state.removedImageIds.size > 0) {
      formData.append('remove_image_ids', Array.from(state.removedImageIds).join(','));
    }

    for (const rawFile of state.selectedFiles) {
      const optimized = await compressPostImageForUpload(rawFile);
      formData.append('images', optimized, optimized.name);
    }

    const url = editId ? `/api/posts/${editId}` : '/api/posts';
    const method = editId ? 'PUT' : 'POST';
    const data = await apiFetch(url, { method, body: formData });

    $('post-modal').classList.add('hidden');
    if (data.storage && data.storage.prunedCount > 0) {
      showToast(`Đã lưu bài! R2 chạm 2 GB nên tự xóa ${data.storage.prunedCount} ảnh cũ nhất.`);
    } else {
      showToast(editId ? 'Đã cập nhật bài viết.' : 'Đã đăng bài viết mới.');
    }

    window.location.hash = `#post-${data.post.id}`;
    await loadPostDetail(data.post.id);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

async function handleDeleteCurrentPost() {
  if (!state.currentPost) return;
  if (!confirm(`Xóa bài viết "${state.currentPost.title}" và toàn bộ ảnh đính kèm?`)) return;

  try {
    await apiFetch(`/api/posts/${state.currentPost.id}`, { method: 'DELETE' });
    showToast('Đã xóa bài viết.');
    window.location.hash = '#home';
  } catch (err) {
    showToast(err.message);
  }
}

/* ==================== ADMIN PANEL ==================== */
async function loadAdminDashboard() {
  try {
    const [storage, usersData] = await Promise.all([
      apiFetch('/api/admin/storage'),
      apiFetch('/api/admin/users'),
    ]);

    $('stat-r2-used').textContent = `${formatBytes(storage.used_bytes)} / ${formatBytes(storage.max_bytes)}`;
    $('stat-img-count').textContent = String(storage.image_count);
    $('stat-post-count').textContent = String(storage.post_count);
    $('stat-user-count').textContent = String(storage.user_count);
    $('storage-bar').style.width = `${storage.usage_percent}%`;

    renderUsersTable(usersData.users || []);
  } catch (err) {
    showToast(err.message);
  }
}

function roleDisplayLabel(role) {
  if (role === 'admin') return 'Admin';
  if (role === 'manager') return 'Quản trị viên';
  if (role === 'pg_manager') return 'Quản lý PG';
  if (role === 'guest') return 'Khách (PG)';
  return 'Nhân viên';
}

function renderUsersTable(users) {
  const tbody = $('users-tbody');
  tbody.innerHTML = users
    .map((u) => {
      const isSelf = u.id === state.user.id;
      const postPermLabel =
        u.role === 'admin'
          ? 'Toàn quyền'
          : u.role === 'manager'
          ? 'Bản đồ khu vực & Đăng bài (không xóa NV/Coupon)'
          : u.role === 'pg_manager'
          ? 'PG + Check-in + Khóa/sửa lịch PG'
          : u.role === 'guest'
          ? 'Chỉ PG + Check-in'
          : u.can_post === 1
          ? 'Đăng bài & dán lịch NV'
          : 'Chỉ xem';
      const roleTagClass =
        u.role === 'guest' || u.role === 'pg_manager' ? 'tag-guest' : u.role === 'manager' ? 'tag-manager' : u.role === 'admin' ? 'tag-admin' : '';
      return `
        <tr>
          <td><strong>${escapeHtml(u.username)}</strong></td>
          <td>${escapeHtml(u.display_name || '')}</td>
          <td><span class="tag ${roleTagClass}">${roleDisplayLabel(u.role)}</span></td>
          <td>${postPermLabel}</td>
          <td>${u.post_count || 0}</td>
          <td>${u.is_active === 1 ? '<span class="status-ok">Hoạt động</span>' : '<span class="status-locked">Đã khóa</span>'}</td>
          <td>
            <div class="action-group">
              <button class="btn btn-ghost btn-sm" data-act="rename" data-id="${u.id}" data-name="${escapeHtml(u.username)}" data-display="${escapeHtml(u.display_name || '')}">Đổi tên</button>
              <button class="btn btn-ghost btn-sm" data-act="reset" data-id="${u.id}" data-name="${escapeHtml(u.username)}">Đổi MK</button>
              ${
                !isSelf
                  ? `<button class="btn btn-ghost btn-sm" data-act="change-role" data-id="${u.id}" data-name="${escapeHtml(u.username)}" data-role="${escapeHtml(u.role)}">Loại TK</button>`
                  : ''
              }
              ${
                !isSelf && u.role === 'user'
                  ? `<button class="btn btn-ghost btn-sm" data-act="toggle-post" data-id="${u.id}" data-val="${u.can_post === 1 ? 0 : 1}">${u.can_post === 1 ? 'Tắt đăng' : 'Bật đăng'}</button>`
                  : ''
              }
              ${
                !isSelf
                  ? `<button class="btn btn-ghost btn-sm" data-act="toggle-lock" data-id="${u.id}" data-val="${u.is_active === 1 ? 0 : 1}">${u.is_active === 1 ? 'Khóa' : 'Mở'}</button>
                     <button class="btn btn-danger-outline btn-sm" data-act="delete" data-id="${u.id}" data-name="${escapeHtml(u.username)}">Xóa</button>`
                  : '<span class="muted">(Bạn)</span>'
              }
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      const id = Number(btn.dataset.id);
      try {
        if (act === 'rename') {
          const newName = prompt(`Nhập tên hiển thị mới cho "${btn.dataset.name}":`, btn.dataset.display || '');
          if (newName === null || !newName.trim()) return;
          await apiFetch(`/api/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ display_name: newName.trim() }),
          });
          if (id === state.user.id) {
            state.user.display_name = newName.trim();
            $('current-user-name').textContent = newName.trim();
          }
          showToast(`Đã đổi tên hiển thị cho ${btn.dataset.name}.`);
          await loadAdminDashboard();
        } else if (act === 'reset') {
          const pw = prompt(`Nhập mật khẩu mới cho "${btn.dataset.name}" (tối thiểu 6 ký tự):`);
          if (!pw) return;
          await apiFetch(`/api/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: pw }),
          });
          showToast(`Đã đổi mật khẩu cho ${btn.dataset.name}. Phiên cũ đã được đăng xuất.`);
        } else if (act === 'change-role') {
          const cur = btn.dataset.role;
          const defaultChoice = cur === 'user' ? '1' : cur === 'manager' ? '2' : cur === 'guest' ? '3' : cur === 'pg_manager' ? '4' : '5';
          const choice = prompt(
            `Chọn loại tài khoản mới cho "${btn.dataset.name}" (hiện tại: ${roleDisplayLabel(cur)}):\n1 = Tài khoản thường (Nhân viên)\n2 = Quản trị viên (Xem bản đồ khu vực, đối thủ...)\n3 = Tài khoản khách (PG)\n4 = Quản lý PG (Khóa/mở đăng ký & sửa lịch PG)\n5 = Admin (Toàn quyền)`,
            defaultChoice
          );
          if (!choice) return;
          const map = { '1': 'user', '2': 'manager', '3': 'guest', '4': 'pg_manager', '5': 'admin' };
          const nextRole = map[choice.trim()];
          if (!nextRole) {
            showToast('Hãy nhập 1, 2, 3, 4 hoặc 5.');
            return;
          }
          await apiFetch(`/api/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: nextRole }),
          });
          showToast(`Đã đổi "${btn.dataset.name}" sang ${roleDisplayLabel(nextRole)}.`);
          await loadAdminDashboard();
        } else if (act === 'toggle-post') {
          await apiFetch(`/api/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ can_post: Number(btn.dataset.val) }),
          });
          showToast('Đã cập nhật quyền đăng bài & dán lịch NV.');
          await loadAdminDashboard();
        } else if (act === 'toggle-lock') {
          await apiFetch(`/api/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ is_active: Number(btn.dataset.val) }),
          });
          showToast('Đã cập nhật trạng thái tài khoản.');
          await loadAdminDashboard();
        } else if (act === 'delete') {
          if (!confirm(`Xóa tài khoản "${btn.dataset.name}" và toàn bộ bài viết của người này?`)) return;
          await apiFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
          showToast(`Đã xóa tài khoản ${btn.dataset.name}.`);
          await loadAdminDashboard();
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}


/* ==================== XEM TRƯỚC ẢNH 1/3 MÀN HÌNH TỪ ĐÁY ==================== */
state.dockPreviewImages = [];
state.dockPreviewIndex = -1;

function closeDockPreview() {
  state.dockPreviewIndex = -1;
  const pane = document.getElementById('dock-preview-pane');
  if (pane) pane.remove();
  const detail = $('view-detail');
  if (detail) detail.classList.remove('has-dock-expanded');
  document.querySelectorAll('#detail-gallery .mini-thumb-tile').forEach((el) => {
    el.classList.remove('active-thumb');
  });
}


const dockZoom = {
  scale: 1,
  tx: 0,
  ty: 0,
  startDist: 0,
  startScale: 1,
  panStartX: 0,
  panStartY: 0,
  startTx: 0,
  startTy: 0,
  lastTap: 0,
};

function applyDockZoomTransform() {
  const imgEl = document.getElementById('dock-preview-img');
  if (!imgEl) return;
  if (dockZoom.scale <= 1.01) {
    dockZoom.scale = 1;
    dockZoom.tx = 0;
    dockZoom.ty = 0;
  } else {
    const pane = document.getElementById('dock-preview-pane');
    if (pane) {
      const maxX = ((dockZoom.scale - 1) * pane.clientWidth) / 2;
      const maxY = ((dockZoom.scale - 1) * pane.clientHeight) / 2;
      dockZoom.tx = Math.max(-maxX, Math.min(maxX, dockZoom.tx));
      dockZoom.ty = Math.max(-maxY, Math.min(maxY, dockZoom.ty));
    }
  }
  imgEl.style.transform = `translate3d(${dockZoom.tx}px, ${dockZoom.ty}px, 0) scale(${dockZoom.scale})`;
}

function resetDockZoom() {
  dockZoom.scale = 1;
  dockZoom.tx = 0;
  dockZoom.ty = 0;
  applyDockZoomTransform();
}

function attachDockPinchZoom(pane) {
  const getDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  pane.addEventListener(
    'touchstart',
    (e) => {
      if (e.target.closest('button')) return;
      if (e.touches.length === 2) {
        e.preventDefault();
        dockZoom.startDist = getDist(e.touches[0], e.touches[1]);
        dockZoom.startScale = dockZoom.scale;
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - dockZoom.lastTap < 280) {
          e.preventDefault();
          if (dockZoom.scale > 1.1) {
            resetDockZoom();
          } else {
            dockZoom.scale = 2.5;
            dockZoom.tx = 0;
            dockZoom.ty = 0;
            applyDockZoomTransform();
          }
          dockZoom.lastTap = 0;
          return;
        }
        dockZoom.lastTap = now;
        dockZoom.panStartX = e.touches[0].clientX;
        dockZoom.panStartY = e.touches[0].clientY;
        dockZoom.startTx = dockZoom.tx;
        dockZoom.startTy = dockZoom.ty;
      }
    },
    { passive: false }
  );

  pane.addEventListener(
    'touchmove',
    (e) => {
      if (e.target.closest('button')) return;
      if (e.touches.length === 2 && dockZoom.startDist > 0) {
        e.preventDefault();
        const dist = getDist(e.touches[0], e.touches[1]);
        dockZoom.scale = Math.max(1, Math.min(5, dockZoom.startScale * (dist / dockZoom.startDist)));
        applyDockZoomTransform();
      } else if (e.touches.length === 1 && dockZoom.scale > 1.01) {
        e.preventDefault();
        dockZoom.tx = dockZoom.startTx + (e.touches[0].clientX - dockZoom.panStartX);
        dockZoom.ty = dockZoom.startTy + (e.touches[0].clientY - dockZoom.panStartY);
        applyDockZoomTransform();
      }
    },
    { passive: false }
  );

  pane.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) {
      dockZoom.startDist = 0;
    }
    if (e.touches.length === 1) {
      dockZoom.panStartX = e.touches[0].clientX;
      dockZoom.panStartY = e.touches[0].clientY;
      dockZoom.startTx = dockZoom.tx;
      dockZoom.startTy = dockZoom.ty;
    }
  });
}

function openDockPreview(images, index) {
  state.dockPreviewImages = images;
  state.dockPreviewIndex = index;
  const wrap = $('detail-gallery-wrap');
  const detail = $('view-detail');
  if (!wrap || !detail) return;

  let pane = document.getElementById('dock-preview-pane');
  if (!pane) {
    pane = document.createElement('div');
    pane.id = 'dock-preview-pane';
    pane.className = 'dock-preview-pane';
    pane.innerHTML = `
      <button type="button" class="dock-preview-nav dock-preview-prev" id="dock-prev" aria-label="Ảnh trước">&#8249;</button>
      <img id="dock-preview-img" src="" alt="Xem trước ảnh" />
      <button type="button" class="dock-preview-nav dock-preview-next" id="dock-next" aria-label="Ảnh sau">&#8250;</button>
      <div class="dock-preview-actions">
        <button type="button" class="dock-action-btn" id="dock-fullscreen-btn">&#x26F6; Phóng to</button>
        <button type="button" class="dock-action-btn" id="dock-close-btn">&times;</button>
      </div>
    `;
    wrap.insertBefore(pane, wrap.firstChild);
    attachDockPinchZoom(pane);

    document.getElementById('dock-close-btn').addEventListener('click', closeDockPreview);
    document.getElementById('dock-fullscreen-btn').addEventListener('click', () => {
      openLightbox(state.dockPreviewImages, state.dockPreviewIndex);
    });
    document.getElementById('dock-prev').addEventListener('click', () => {
      const len = state.dockPreviewImages.length;
      if (len <= 1) return;
      openDockPreview(state.dockPreviewImages, (state.dockPreviewIndex - 1 + len) % len);
    });
    document.getElementById('dock-next').addEventListener('click', () => {
      const len = state.dockPreviewImages.length;
      if (len <= 1) return;
      openDockPreview(state.dockPreviewImages, (state.dockPreviewIndex + 1) % len);
    });
  }

  const img = images[index];
  if (!img) return;
  document.getElementById('dock-preview-img').src = img.url;
  resetDockZoom();
  const multi = images.length > 1;
  document.getElementById('dock-prev').classList.toggle('hidden', !multi);
  document.getElementById('dock-next').classList.toggle('hidden', !multi);

  detail.classList.add('has-dock-expanded');
  document.querySelectorAll('#detail-gallery .mini-thumb-tile').forEach((el) => {
    const active = Number(el.dataset.imgIdx) === index;
    el.classList.toggle('active-thumb', active);
    if (active) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });
}

/* ==================== LIGHTBOX ==================== */
function openLightbox(images, index = 0) {
  state.lightboxImages = images;
  state.lightboxIndex = index;
  renderLightbox();
  $('lightbox').classList.remove('hidden');
}

function renderLightbox() {
  const img = state.lightboxImages[state.lightboxIndex];
  if (!img) return;
  $('lightbox-img').src = img.url;
  $('lightbox-counter').textContent = `${state.lightboxIndex + 1} / ${state.lightboxImages.length}`;

  const multi = state.lightboxImages.length > 1;
  $('lightbox-prev').classList.toggle('hidden', !multi);
  $('lightbox-next').classList.toggle('hidden', !multi);
}

async function saveCurrentLightboxImage() {
  const img = state.lightboxImages[state.lightboxIndex];
  if (!img) return;
  const btn = $('lightbox-download');
  btn.disabled = true;
  btn.textContent = 'Đang chuẩn bị...';

  try {
    const res = await fetch(img.url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Không thể tải ảnh.');
    const blob = await res.blob();
    const file = await prepareShareImageFile(blob, img.filename);

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }

    const blobUrl = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    showToast('Đã tải ảnh về máy.');
  } catch (err) {
    if (err && err.name !== 'AbortError') {
      showToast('Không lưu được ảnh. Anh hai có thể nhấn giữ trực tiếp vào ảnh để lưu.');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Lưu ảnh';
  }
}

/* ==================== EVENT LISTENERS ==================== */
$('btn-open-drawer').addEventListener('click', openDrawer);
$('drawer-backdrop').addEventListener('click', closeDrawer);

$('nav-home').addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#home';
});
$('nav-new-post').addEventListener('click', () => openPostModal(null));

/* ==================== WEB PUSH NOTIFICATIONS ==================== */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function refreshPushUI() {
  const statusEl = $('push-status-text');
  const btn = $('btn-toggle-push');
  if (!statusEl || !btn) return;

  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    statusEl.textContent = 'Chưa hỗ trợ (hãy mở từ icon PWA ngoài MH chính)';
    btn.disabled = true;
    btn.textContent = 'Không hỗ trợ';
    return;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    const testBtn = $('btn-test-push');
    if (sub && Notification.permission === 'granted') {
      statusEl.textContent = 'Đang bật thông báo trên máy này';
      btn.disabled = false;
      btn.textContent = 'Tắt thông báo';
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-danger-outline');
      if (testBtn) testBtn.classList.remove('hidden');
    } else if (Notification.permission === 'denied') {
      statusEl.textContent = 'Đã bị chặn (hãy mở lại trong Cài đặt điện thoại)';
      btn.disabled = true;
      btn.textContent = 'Đã chặn';
    } else {
      statusEl.textContent = 'Đang tắt';
      btn.disabled = false;
      btn.textContent = 'Bật thông báo';
      btn.classList.remove('btn-danger-outline');
      btn.classList.add('btn-primary');
      if (testBtn) testBtn.classList.add('hidden');
    }
  } catch {
    statusEl.textContent = 'Chưa sẵn sàng';
  }
}

async function togglePushNotification() {
  const btn = $('btn-toggle-push');
  btn.disabled = true;
  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();

    if (existing) {
      await apiFetch('/api/push/subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: existing.endpoint }),
      }).catch(() => {});
      await existing.unsubscribe();
      showToast('Đã tắt thông báo trên thiết bị này.');
      await refreshPushUI();
      return;
    }

    const cfg = await apiFetch('/api/push/subscribe');
    if (!cfg.configured || !cfg.vapid_public_key) {
      throw new Error('Admin chưa cấu hình khóa VAPID trên Cloudflare.');
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('Bạn chưa cho phép nhận thông báo.');
    }

    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapid_public_key),
    });

    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    });

    showToast('Đã bật thông báo bài viết mới!');
  } catch (err) {
    showToast(err.message || 'Không thể bật thông báo.');
  } finally {
    await refreshPushUI();
  }
}

$('btn-toggle-push').addEventListener('click', togglePushNotification);

async function sendTestPush() {
  const btn = $('btn-test-push');
  btn.disabled = true;
  btn.textContent = 'Đang gửi...';
  try {
    await apiFetch('/api/push/test', { method: 'POST' });
    showToast('Đã gửi thông báo thử! Kiểm tra thanh thông báo điện thoại.');
  } catch (err) {
    showToast(err.message || 'Gửi thông báo thử thất bại.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Gửi thử';
  }
}
$('btn-test-push').addEventListener('click', sendTestPush);


$('nav-settings').addEventListener('click', () => {
  closeDrawer();
  syncThemePickerUI(getSavedTheme());
  $('marquee-input').value = state.marqueeText;
  $('settings-modal').classList.remove('hidden');
  if (state.user && state.user.role !== 'guest' && state.user.role !== 'pg_manager') {
    refreshPushUI();
    syncExpiredCouponUI();
  }
});
$('nav-orders')?.addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#orders';
});
$('nav-staff-schedule')?.addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#staff-schedule';
});
$('nav-pg-schedule')?.addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#pg-schedule';
});
$('nav-checkin')?.addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#checkin';
});
$('nav-area-map')?.addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#area-map';
});
$('btn-settings-change-pass')?.addEventListener('click', () => {
  $('settings-modal').classList.add('hidden');
  $('password-form').reset();
  $('pass-form-error').classList.add('hidden');
  $('password-modal').classList.remove('hidden');
});
$('new-role')?.addEventListener('change', () => {
  const roleVal = $('new-role').value;
  $('new-can-post-wrap')?.classList.toggle('hidden', roleVal !== 'user');
  $('new-pg-role-wrap')?.classList.toggle('hidden', roleVal !== 'guest');
});
$('nav-admin').addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#admin';
});
$('nav-logout').addEventListener('click', async () => {
  closeDrawer();
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  window.location.hash = '#home';
  $('app-shell').classList.add('hidden');
  $('login-screen').classList.remove('hidden');
});

// Lưu dòng chữ chạy từ Cài đặt
$('btn-save-marquee').addEventListener('click', async () => {
  const btn = $('btn-save-marquee');
  const val = $('marquee-input').value.trim();
  btn.disabled = true;
  try {
    await apiFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ marquee_text: val }),
    });
    updateMarqueeDisplay(val);
    showToast('Đã lưu dòng chữ chạy cho toàn hệ thống.');
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
  }
});

// Chọn giao diện trong Cài đặt
document.querySelectorAll('.theme-option[data-theme-choice]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const choice = btn.dataset.themeChoice;
    applyTheme(choice);
    showToast(choice === 'dark-neon' ? 'Đã chuyển sang Giao diện Tối Neon.' : 'Đã chuyển sang Giao diện Sáng.');
  });
});

// Nút Đổi mật khẩu trong trang Quản trị
$('btn-open-change-pass').addEventListener('click', () => {
  $('password-form').reset();
  $('pass-form-error').classList.add('hidden');
  $('password-modal').classList.remove('hidden');
});

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('login-error');
  const btn = $('login-submit-btn');
  errEl.classList.add('hidden');
  btn.disabled = true;

  try {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('login-username').value.trim(),
        password: $('login-password').value,
      }),
    });
    state.user = data.user;
    $('login-password').value = '';
    enterApp();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

$('btn-back-list').addEventListener('click', () => (window.location.hash = '#home'));
$('btn-edit-post').addEventListener('click', () => openPostModal(state.currentPost));
$('btn-delete-post').addEventListener('click', handleDeleteCurrentPost);
$('post-form').addEventListener('submit', handlePostSubmit);

$('post-images-input').addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  state.selectedFiles.push(...files);
  renderNewFilesPreview();
  e.target.value = '';
});

$('btn-search').addEventListener('click', () => {
  state.query = $('search-input').value.trim();
  loadPosts(1);
});
$('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    state.query = $('search-input').value.trim();
    loadPosts(1);
  }
});
$('category-filter').addEventListener('change', (e) => {
  state.category = e.target.value;
  loadPosts(1);
});

$('create-user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('new-username').value.trim(),
        display_name: $('new-display-name').value.trim(),
        password: $('new-password').value,
        role: $('new-role').value === 'guest' && $('new-pg-manager')?.value === '1' ? 'pg_manager' : $('new-role').value,
        can_post: Number($('new-can-post').value),
      }),
    });
    e.target.reset();
    $('new-can-post-wrap')?.classList.remove('hidden');
    $('new-pg-role-wrap')?.classList.add('hidden');
    showToast('Đã tạo tài khoản mới thành công.');
    await loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
});

$('btn-prune-r2').addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/admin/storage', { method: 'POST' });
    if (res.prunedCount > 0) {
      showToast(`Đã dọn ${res.prunedCount} ảnh cũ (${formatBytes(res.freedBytes)}).`);
    } else {
      showToast('Dung lượng R2 đang dưới ngưỡng 2 GB, chưa cần dọn.');
    }
    await loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
});

$('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('pass-form-error');
  errEl.classList.add('hidden');
  try {
    await apiFetch('/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current_password: $('cur-password').value,
        new_password: $('next-password').value,
      }),
    });
    $('password-modal').classList.add('hidden');
    showToast('Đổi mật khẩu thành công.');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
});

document.querySelectorAll('[data-close]').forEach((el) => {
  el.addEventListener('click', () => $(el.dataset.close).classList.add('hidden'));
});

$('lightbox-close').addEventListener('click', () => {
  $('lightbox').classList.add('hidden');
  closeDockPreview();
});
$('lightbox-download').addEventListener('click', saveCurrentLightboxImage);
$('lightbox-prev').addEventListener('click', () => {
  state.lightboxIndex = (state.lightboxIndex - 1 + state.lightboxImages.length) % state.lightboxImages.length;
  renderLightbox();
});
$('lightbox-next').addEventListener('click', () => {
  state.lightboxIndex = (state.lightboxIndex + 1) % state.lightboxImages.length;
  renderLightbox();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeDrawer();
    $('lightbox').classList.add('hidden');
    closeDockPreview();
  }
  if ($('lightbox').classList.contains('hidden')) return;
  if (e.key === 'ArrowLeft') $('lightbox-prev').click();
  if (e.key === 'ArrowRight') $('lightbox-next').click();
});

window.addEventListener('resize', () => updateMarqueeDisplay(state.marqueeText));

/* ==================== MỤC LẤY MÃ COUPON & QUẢN LÝ COUPON ==================== */
const couponState = {
  adminTab: 'import',
  selectedCategory: 'Tivi / Loa',
  selectedDate: 'ALL',
  searchText: '',
  models: [],
  lastClaimedCode: '',
};

function normSearchStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function getFilteredClaimableModels() {
  const kw = normSearchStr(couponState.searchText.trim());
  if (!kw) return couponState.models;
  return couponState.models.filter((m) => {
    const hay = normSearchStr(`${m.model} ${m.coupon_date} ${m.category}`);
    return hay.includes(kw);
  });
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Đã sao chép mã: ' + text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast('Đã sao chép mã: ' + text);
  }
}

async function openCouponsView() {
  const isAdmin = state.user && state.user.role === 'admin';
  $('coupon-admin-tabs').classList.toggle('hidden', !isAdmin);

  if (isAdmin) {
    switchCouponAdminTab(couponState.adminTab || 'import');
  } else {
    $('coupon-panel-import').classList.add('hidden');
    $('coupon-panel-history').classList.add('hidden');
    $('coupon-panel-claim').classList.remove('hidden');
    await loadClaimableCoupons();
  }
}

async function switchCouponAdminTab(tab) {
  couponState.adminTab = tab;
  document.querySelectorAll('#coupon-admin-tabs .coupon-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ctab === tab);
  });
  $('coupon-panel-import').classList.toggle('hidden', tab !== 'import');
  $('coupon-panel-history').classList.toggle('hidden', tab !== 'history');
  $('coupon-panel-claim').classList.toggle('hidden', tab !== 'claim');

  if (tab === 'history') {
    await loadCouponHistory();
  } else if (tab === 'claim') {
    await loadClaimableCoupons();
  }
}

async function loadClaimableCoupons() {
  const params = new URLSearchParams({
    category: couponState.selectedCategory,
    date: couponState.selectedDate,
  });

  try {
    const data = await apiFetch(`/api/coupons?${params.toString()}`);

    // Cập nhật số mã còn lại trên 4 nút ngành hàng
    const counts = data.category_counts || {};
    document.querySelectorAll('[data-cat-count]').forEach((el) => {
      const cat = el.dataset.catCount;
      el.textContent = String(counts[cat] || 0);
    });

    // Cập nhật danh sách ngày
    const dateSelect = $('coupon-date-select');
    const dates = data.dates || [];
    dateSelect.innerHTML = '<option value="ALL">Tất cả ngày</option>';
    for (const d of dates) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = 'Ngày ' + d;
      dateSelect.appendChild(opt);
    }
    if (dates.includes(couponState.selectedDate)) {
      dateSelect.value = couponState.selectedDate;
    } else {
      couponState.selectedDate = 'ALL';
      dateSelect.value = 'ALL';
    }

    couponState.models = data.models || [];
    renderClaimableModels(getFilteredClaimableModels());
    renderMyClaimedCoupons(data.my_claimed || []);
  } catch (err) {
    showToast(err.message);
  }
}

function renderClaimableModels(models) {
  const list = $('coupon-models-list');
  const empty = $('coupon-models-empty');

  if (!models || models.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  list.innerHTML = models
    .map(
      (m, idx) => `
      <div class="coupon-model-card">
        <div class="coupon-model-info">
          <div class="coupon-model-name">${escapeHtml(m.model)}</div>
          <div class="coupon-model-meta">
            <span class="tag">Ngày ${escapeHtml(m.coupon_date)}</span>
            <span class="coupon-left-badge">Còn ${m.available_count} mã</span>
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-claim-idx="${idx}">Lấy mã</button>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('button[data-claim-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const item = models[Number(btn.dataset.claimIdx)];
      if (!item) return;
      if (!confirm(`Xác nhận lấy 1 mã Coupon cho:
${item.model}
(Ngày ${item.coupon_date})?`)) {
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Đang lấy...';
      try {
        const res = await apiFetch('/api/coupons/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: item.category,
            coupon_date: item.coupon_date,
            model: item.model,
          }),
        });
        const c = res.coupon;
        couponState.lastClaimedCode = c.code;
        $('cr-meta').textContent = `${c.category} • Ngày ${c.coupon_date}`;
        $('cr-model').textContent = c.model;
        $('cr-code').textContent = c.code;
        $('coupon-result-modal').classList.remove('hidden');
        await loadClaimableCoupons();
      } catch (err) {
        showToast(err.message);
        await loadClaimableCoupons();
      }
    });
  });
}

function renderMyClaimedCoupons(items) {
  const card = $('my-coupons-card');
  const list = $('my-coupons-list');
  if (!items || items.length === 0) {
    card.classList.add('hidden');
    list.innerHTML = '';
    return;
  }
  card.classList.remove('hidden');
  list.innerHTML = items
    .map(
      (c) => `
      <div class="my-coupon-item">
        <div style="min-width:0;flex:1">
          <div class="my-coupon-code">${escapeHtml(c.code)}</div>
          <div class="muted" style="font-size:0.8rem">${escapeHtml(c.model)} • Ngày ${escapeHtml(c.coupon_date)}</div>
          <div class="muted" style="font-size:0.75rem">Nhận lúc: ${escapeHtml(formatDate(c.claimed_at))}</div>
        </div>
        <div class="action-group">
          <button type="button" class="btn btn-ghost btn-sm" data-copy-code="${escapeHtml(c.code)}">Copy</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-return-id="${c.id}" data-return-code="${escapeHtml(c.code)}">Trả mã</button>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('button[data-copy-code]').forEach((btn) => {
    btn.addEventListener('click', () => copyTextToClipboard(btn.dataset.copyCode));
  });

  list.querySelectorAll('button[data-return-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.returnCode;
      if (!confirm(`Hoàn tác trả mã ${code} về lại kho chung?\n(Chỉ trả lại khi bạn CHƯA sử dụng mã này)`)) return;
      btn.disabled = true;
      try {
        await apiFetch('/api/coupons/return', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: Number(btn.dataset.returnId) }),
        });
        showToast(`Đã hoàn tác mã ${code} về lại kho!`);
        await loadClaimableCoupons();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
      }
    });
  });
}

async function loadCouponHistory() {
  const params = new URLSearchParams({
    status: $('ch-status').value,
    category: $('ch-category').value,
    date: $('ch-date').value,
    q: $('ch-search').value.trim(),
  });

  try {
    const data = await apiFetch(`/api/coupons/history?${params.toString()}`);
    const st = data.stats || { total: 0, available: 0, claimed: 0 };
    $('coupon-history-stats').textContent = `Tổng: ${st.total} | Còn lại: ${st.available} | Đã nhận: ${st.claimed}`;

    const dateSelect = $('ch-date');
    const curDate = dateSelect.value;
    const dates = data.dates || [];
    dateSelect.innerHTML = '<option value="ALL">Tất cả ngày</option>';
    for (const d of dates) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = 'Ngày ' + d;
      dateSelect.appendChild(opt);
    }
    dateSelect.value = dates.includes(curDate) ? curDate : 'ALL';

    const tbody = $('coupon-history-tbody');
    const items = data.items || [];
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;padding:20px">Không có dữ liệu phù hợp.</td></tr>';
      return;
    }

    tbody.innerHTML = items
      .map(
        (c) => `
        <tr>
          <td>${escapeHtml(c.coupon_date)}</td>
          <td><span class="tag">${escapeHtml(c.category)}</span></td>
          <td>${escapeHtml(c.model)}</td>
          <td><strong class="my-coupon-code">${escapeHtml(c.code)}</strong></td>
          <td>${
            c.status === 'claimed'
              ? `<span class="status-locked">${escapeHtml(c.claimed_by_name || 'Đã nhận')}</span>`
              : '<span class="status-ok">Còn lại</span>'
          }</td>
          <td>${c.claimed_at ? escapeHtml(formatDate(c.claimed_at)) : '-'}</td>
          <td>
            <div class="action-group">
              ${
                c.status === 'claimed'
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-return="${c.id}" data-admin-code="${escapeHtml(c.code)}">Hoàn tác</button>`
                  : ''
              }
              <button type="button" class="btn btn-danger-outline btn-sm" data-del-coupon="${c.id}">Xóa</button>
            </div>
          </td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('button[data-admin-return]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.dataset.adminCode;
        if (!confirm(`Hoàn tác trả mã ${code} về trạng thái Còn lại?`)) return;
        try {
          await apiFetch('/api/coupons/return', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: Number(btn.dataset.adminReturn) }),
          });
          showToast(`Đã hoàn tác mã ${code} về kho.`);
          await loadCouponHistory();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    tbody.querySelectorAll('button[data-del-coupon]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Xóa mã Coupon này khỏi kho?')) return;
        try {
          await apiFetch(`/api/coupons?id=${btn.dataset.delCoupon}`, { method: 'DELETE' });
          showToast('Đã xóa mã Coupon.');
          await loadCouponHistory();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  } catch (err) {
    showToast(err.message);
  }
}

$('nav-coupons').addEventListener('click', () => {
  closeDrawer();
  window.location.hash = '#coupons';
});

document.querySelectorAll('#coupon-admin-tabs .coupon-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchCouponAdminTab(btn.dataset.ctab));
});

document.querySelectorAll('#coupon-cat-tabs .coupon-cat-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    couponState.selectedCategory = btn.dataset.cat;
    couponState.selectedDate = 'ALL';
    document.querySelectorAll('#coupon-cat-tabs .coupon-cat-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    loadClaimableCoupons();
  });
});

$('coupon-date-select').addEventListener('change', (e) => {
  couponState.selectedDate = e.target.value;
  loadClaimableCoupons();
});

$('coupon-model-search').addEventListener('input', (e) => {
  couponState.searchText = e.target.value || '';
  renderClaimableModels(getFilteredClaimableModels());
});

$('btn-copy-claimed-code').addEventListener('click', () => {
  if (couponState.lastClaimedCode) copyTextToClipboard(couponState.lastClaimedCode);
});

$('btn-paste-coupons').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) {
      showToast('Clipboard đang trống.');
      return;
    }
    $('coupon-import-text').value = text;
    showToast('Đã dán từ Clipboard!');
  } catch {
    showToast('Trình duyệt chặn đọc Clipboard tự động — anh hai nhấn giữ vào ô trống rồi bấm Dán nhé.');
  }
});

$('btn-clear-import').addEventListener('click', () => {
  $('coupon-import-text').value = '';
  $('coupon-import-msg').classList.add('hidden');
});

$('btn-submit-coupons').addEventListener('click', async () => {
  const raw = $('coupon-import-text').value.trim();
  const cat = $('coupon-import-cat').value;
  const msgEl = $('coupon-import-msg');
  const btn = $('btn-submit-coupons');

  msgEl.classList.add('hidden');
  msgEl.classList.remove('alert-error', 'alert-success');

  if (!raw) {
    msgEl.textContent = 'Vui lòng dán nội dung mã Coupon vào ô trên.';
    msgEl.classList.add('alert-error');
    msgEl.classList.remove('hidden');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Đang nhập...';
  try {
    const res = await apiFetch('/api/coupons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw_text: raw, category: cat }),
    });
    if (res.skipped_count > 0 && res.inserted_count === 0) {
      msgEl.textContent = `Không thêm mã nào vì cả ${res.skipped_count} mã đều bị trùng.`;
      msgEl.classList.add('alert-error');
    } else if (res.skipped_count > 0) {
      msgEl.textContent = `Đã thêm ${res.inserted_count} mã mới — Bỏ qua ${res.skipped_count} mã bị trùng.`;
      msgEl.classList.add('alert-success');
    } else {
      msgEl.textContent = `Đã thêm thành công ${res.inserted_count} mã mới (không có mã trùng).`;
      msgEl.classList.add('alert-success');
    }
    msgEl.classList.remove('hidden');
    $('coupon-import-text').value = '';
    showToast(`Thêm ${res.inserted_count} mã mới, trùng ${res.skipped_count} mã.`);
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.classList.add('alert-error');
    msgEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Nhập mã vào kho';
  }
});

['ch-status', 'ch-category', 'ch-date'].forEach((id) => {
  $(id).addEventListener('change', loadCouponHistory);
});
$('ch-search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') loadCouponHistory();
});


function syncExpiredCouponUI() {
  const toggle = $('toggle-expired-coupons');
  if (!toggle) return;
  toggle.checked = Boolean(state.showExpiredCoupons);
}

$('toggle-expired-coupons').addEventListener('change', async (e) => {
  const toggle = e.target;
  const nextVal = Boolean(toggle.checked);
  toggle.disabled = true;
  try {
    await apiFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ show_expired_coupons: nextVal }),
    });
    state.showExpiredCoupons = nextVal;
    syncExpiredCouponUI();
    showToast(nextVal ? 'Đã bật: Hiện mã quá hạn.' : 'Đã tắt: Ẩn mã quá hạn.');
    if (window.location.hash === '#coupons') {
      await loadClaimableCoupons();
    }
  } catch (err) {
    toggle.checked = !nextVal;
    showToast(err.message);
  } finally {
    toggle.disabled = false;
  }
});

$('btn-clear-all-coupons').addEventListener('click', async () => {
  if (!confirm('CẢNH BÁO: Xóa TẤT CẢ mã Coupon trong kho (bao gồm cả mã chưa dùng và đã nhận)?')) return;
  if (!confirm('Xác nhận lần cuối: Toàn bộ mã Coupon sẽ bị xóa vĩnh viễn và không thể khôi phục!')) return;
  try {
    const res = await apiFetch('/api/coupons?clear_all=1', { method: 'DELETE' });
    showToast(`Đã xóa tất cả ${res.deleted || 0} mã Coupon.`);
    await loadCouponHistory();
  } catch (err) {
    showToast(err.message);
  }
});

$('btn-clear-claimed-coupons').addEventListener('click', async () => {
  if (!confirm('Xóa toàn bộ lịch sử các mã đã có người nhận? (Không thể hoàn tác)')) return;
  try {
    const res = await apiFetch('/api/coupons?clear_claimed=1', { method: 'DELETE' });
    showToast(`Đã xóa ${res.deleted || 0} mã đã nhận.`);
    await loadCouponHistory();
  } catch (err) {
    showToast(err.message);
  }
});

window.DMX275Core = {
  state,
  $,
  escapeHtml,
  formatDate,
  showToast,
  apiFetch,
  openLightbox,
  copyTextToClipboard,
  normSearchStr,
};

window.addEventListener('hashchange', handleRoute);

applyTheme(getSavedTheme());
checkSession();
