/* ============================================================================
 * DMX275 — Tab Xử lý đơn (Tạo đơn riêng, Danh sách 2 hàng gọn + tick Gửi cho tôi, Cài đặt Admin)
 * ============================================================================ */
(function () {
  const core = window.DMX275Core;
  if (!core) return;
  const { state, $, escapeHtml, formatDate, showToast, apiFetch, openLightbox, copyTextToClipboard, normSearchStr } = core;

  const LAST_ASSIGNEE_KEY = 'dmx275_last_order_assignee';

  const ordState = {
    activeTab: 'create', // 'create' | 'list' | 'settings'
    onlyAssigned: false,
    isHandler: false,
    statusFilter: 'ALL', // 'ALL' | 'pending' | 'done'
    search: '',
    expandedIds: new Set(),
    orders: [],
    handlers: [],
    counts: {
      all: 0,
      pending: 0,
      done: 0,
      assigned_total: 0,
      assigned_pending: 0,
      mine_total: 0,
      mine_pending: 0,
    },
    adminStaff: [],
    adminSelectedIds: new Set(),
    adminSearch: '',
    selectedImageFile: null,
    selectedImageUrl: '',
    loading: false,
  };

  function roleLabelVi(role) {
    if (role === 'admin') return 'Admin';
    if (role === 'manager') return 'Quản trị viên';
    return 'Nhân viên';
  }

  function formatShortDateTime(ms) {
    if (!ms) return '';
    const d = new Date(Number(ms));
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  }

  async function compressOrderImage(file) {
    if (!file || !file.type || !file.type.startsWith('image/')) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1600;
      let w = bitmap.width;
      let h = bitmap.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82))
        || await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (blob && blob.size < file.size) {
        const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
        const base = String(file.name || 'order').replace(/\.[^.]+$/, '');
        return new File([blob], `${base}.${ext}`, { type: blob.type });
      }
    } catch {
      // Giữ nguyên file gốc nếu trình duyệt không nén được
    }
    return file;
  }

  function clearSelectedOrderImage() {
    if (ordState.selectedImageUrl) {
      try { URL.revokeObjectURL(ordState.selectedImageUrl); } catch {}
    }
    ordState.selectedImageFile = null;
    ordState.selectedImageUrl = '';
    const input = $('ord-image-input');
    if (input) input.value = '';
    const wrap = $('ord-image-preview-wrap');
    if (wrap) wrap.classList.add('hidden');
    const img = $('ord-image-preview');
    if (img) img.src = '';
  }

  function updateNavOrdersBadge(pendingCount) {
    const n = Number(pendingCount || 0);
    const navBadge = $('nav-orders-badge');
    if (navBadge) {
      navBadge.textContent = n > 99 ? '99+' : String(n);
      navBadge.classList.toggle('hidden', n <= 0);
    }
    const tabBadge = $('ord-list-badge');
    if (tabBadge) {
      tabBadge.textContent = n > 99 ? '99+' : String(n);
      tabBadge.classList.toggle('hidden', n <= 0);
    }
    const chkCount = $('ord-only-assigned-cnt');
    if (chkCount) {
      chkCount.textContent = String(n);
    }
  }

  function renderAssigneeSelect() {
    const sel = $('ord-assignee');
    const warn = $('ord-no-handler-warn');
    const submitBtn = $('btn-ord-submit');
    if (!sel) return;

    const handlers = ordState.handlers || [];
    const prevVal = sel.value || (() => {
      try {
        return localStorage.getItem(LAST_ASSIGNEE_KEY) || '';
      } catch {
        return '';
      }
    })();

    if (!handlers.length) {
      sel.innerHTML = '<option value="">-- Admin chưa chọn người xử lý --</option>';
      sel.disabled = true;
      if (warn) {
        const isAdmin = state.user && state.user.role === 'admin';
        warn.textContent = isAdmin
          ? 'Bạn chưa chọn người xử lý. Hãy mở tab "Cài đặt" ở trên để tích chọn tài khoản xử lý đơn.'
          : 'Admin chưa cài đặt danh sách người xử lý đơn. Vui lòng liên hệ Admin.';
        warn.classList.remove('hidden');
      }
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    sel.disabled = false;
    if (warn) warn.classList.add('hidden');
    if (submitBtn) submitBtn.disabled = false;

    const opts = ['<option value="">-- Chọn người xử lý --</option>'];
    for (const h of handlers) {
      const text = h.display_name && h.display_name !== h.username
        ? `${h.display_name} (${h.username})`
        : h.username;
      opts.push(`<option value="${h.id}">${escapeHtml(text)}</option>`);
    }
    sel.innerHTML = opts.join('');

    if (prevVal && handlers.some((h) => String(h.id) === String(prevVal))) {
      sel.value = String(prevVal);
    } else if (handlers.length === 1) {
      sel.value = String(handlers[0].id);
    }
  }

  function setOrdSubTab(tab) {
    const isAdmin = state.user && state.user.role === 'admin';
    if (tab === 'settings' && !isAdmin) tab = 'list';
    ordState.activeTab = tab;

    document.querySelectorAll('#ord-subtabs .ord-subtab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ordtab === tab);
    });

    $('ord-panel-create')?.classList.toggle('hidden', tab !== 'create');
    $('ord-panel-list')?.classList.toggle('hidden', tab !== 'list');
    $('ord-panel-settings')?.classList.toggle('hidden', tab !== 'settings');

    if (tab === 'settings' && isAdmin) {
      loadAdminOrderSettings();
    } else if (tab === 'list') {
      renderOrdersList();
    }
  }

  function buildCompactOrderRowHtml(order) {
    const currentUser = state.user || {};
    const isDone = order.status === 'done';
    const isAssignee = Number(order.assignee_id) === Number(currentUser.id);
    const isAdmin = currentUser.role === 'admin';
    const isCreator = Number(order.created_by) === Number(currentUser.id);
    const canHandle = isAssignee || isAdmin;
    const canDelete = isAdmin || (isCreator && !isDone);
    const isExpanded = ordState.expandedIds.has(order.id);
    const hasNotes = Boolean(order.note || order.handler_note);

    const statusBadge = isDone
      ? '<span class="ord-status ord-status-done">✅ Xong</span>'
      : '<span class="ord-status ord-status-pending">⏳ Chờ</span>';

    const typeBadge = order.order_type
      ? `<span class="ord-type-tag">${escapeHtml(order.order_type)}</span>`
      : '';

    const quickHandleBtn = canHandle && !isDone
      ? `<button type="button" class="btn btn-ord-done btn-xs ord-quick-btn" data-ord-action="toggle_expand" data-ord-id="${order.id}">Xử lý</button>`
      : (isCreator && !isDone
        ? `<button type="button" class="btn btn-danger-outline btn-xs ord-quick-btn" data-ord-action="delete" data-ord-id="${order.id}" data-ord-code="${escapeHtml(order.order_code)}">Hủy</button>`
        : '');

    const imgDot = order.image_url ? '<span class="ord-note-dot" title="Có ảnh đính kèm">📷</span>' : '';
    const noteDot = (hasNotes ? '<span class="ord-note-dot" title="Có ghi chú">💬</span>' : '') + imgDot;
    const timeText = isDone && order.handled_at
      ? `${formatShortDateTime(order.created_at)} • ✓${formatShortDateTime(order.handled_at)}`
      : formatShortDateTime(order.created_at);

    let expandedHtml = '';
    if (isExpanded) {
      const creatorNoteHtml = order.note
        ? `<div class="ord-note-box ord-note-creator"><span class="ord-note-title">Ghi chú tạo:</span> ${escapeHtml(order.note)}</div>`
        : '';
      const handlerNoteHtml = order.handler_note
        ? `<div class="ord-note-box ord-note-handler"><span class="ord-note-title">Phản hồi xử lý:</span> ${escapeHtml(order.handler_note)}</div>`
        : '';

      const deleteLabel = isCreator && !isDone && !isAdmin ? '❌ Hủy yêu cầu' : '🗑️ Xóa đơn';
      const deleteInlineBtn = canDelete
        ? `<button type="button" class="btn btn-danger-outline btn-sm" data-ord-action="delete" data-ord-id="${order.id}" data-ord-code="${escapeHtml(order.order_code)}">${deleteLabel}</button>`
        : '';

      let handlerBoxHtml = '';
      if (canHandle && !isDone) {
        handlerBoxHtml = `
          <div class="ord-handler-box">
            <label class="ord-handler-label" for="ord-hnote-${order.id}">
              Ghi chú phản hồi cho người tạo đơn
            </label>
            <textarea
              id="ord-hnote-${order.id}"
              class="ord-hnote-input"
              rows="2"
              maxlength="500"
              placeholder="VD: Đã xử lý xong, kiểm tra lại giúp nhé..."
            >${escapeHtml(order.handler_note || '')}</textarea>
            <div class="ord-handler-subrow">
              <button type="button" class="btn btn-ghost btn-sm" data-ord-action="notify_note" data-ord-id="${order.id}">
                📩 Gửi ghi chú
              </button>
              ${deleteInlineBtn}
            </div>
            <button type="button" class="btn btn-ord-done btn-full ord-done-main-btn" data-ord-action="complete" data-ord-id="${order.id}">
              ✅ Đánh dấu đã xử lý
            </button>
          </div>`;
      } else if (canHandle && isDone) {
        handlerBoxHtml = `
          <div class="ord-handler-box">
            <label class="ord-handler-label" for="ord-hnote-${order.id}">
              Ghi chú phản hồi cho người tạo đơn
            </label>
            <textarea
              id="ord-hnote-${order.id}"
              class="ord-hnote-input"
              rows="2"
              maxlength="500"
              placeholder="Nhập ghi chú nếu muốn gửi thêm thông báo..."
            >${escapeHtml(order.handler_note || '')}</textarea>
            <div class="ord-handler-subrow">
              <button type="button" class="btn btn-primary btn-sm" data-ord-action="notify_note" data-ord-id="${order.id}">
                📩 Gửi ghi chú
              </button>
              ${deleteInlineBtn}
            </div>
            <button type="button" class="btn btn-ghost btn-full ord-done-main-btn" data-ord-action="reopen" data-ord-id="${order.id}">
              ↩️ Mở lại chưa xử lý
            </button>
          </div>`;
      }

      const standaloneDeleteFoot = !canHandle && deleteInlineBtn
        ? `<div class="ord-expand-foot ord-expand-foot-end">${deleteInlineBtn}</div>`
        : '';

      expandedHtml = `
        <div class="ord-expand-body">
          <div class="ord-copy-banner" data-ord-copy="${escapeHtml(order.order_code)}" role="button" tabindex="0" title="Bấm để sao chép mã đơn">
            <div class="ord-copy-banner-code">
              <span class="ord-copy-banner-lbl">Mã đơn hàng</span>
              <code>${escapeHtml(order.order_code)}</code>
            </div>
            <button type="button" class="btn ord-copy-banner-btn" data-ord-copy="${escapeHtml(order.order_code)}">📋 Copy</button>
          </div>
          <div class="ord-expand-meta">
            <span><strong>Tạo lúc:</strong> ${escapeHtml(formatDate(order.created_at))}</span>
            ${isDone && order.handled_at ? `<span><strong>Xử lý lúc:</strong> ${escapeHtml(formatDate(order.handled_at))}${order.handled_by_name ? ` (${escapeHtml(order.handled_by_name)})` : ''}</span>` : ''}
          </div>
          ${creatorNoteHtml}
          ${handlerNoteHtml}
          ${order.image_url ? `<div class="ord-attach-wrap"><img class="ord-attach-thumb" src="${escapeHtml(order.image_url)}" alt="Ảnh đính kèm đơn ${escapeHtml(order.order_code)}" data-ord-view-img="${escapeHtml(order.image_url)}" loading="lazy" /></div>` : ''}
          ${handlerBoxHtml}
          ${standaloneDeleteFoot}
        </div>`;
    }

    return `
      <article class="ord-row-card ${isDone ? 'ord-card-done' : 'ord-card-pending'} ${isAssignee && !isDone ? 'ord-card-mine-pending' : ''} ${isExpanded ? 'expanded' : ''}" data-order-id="${order.id}">
        <div class="ord-row-head" data-ord-action="toggle_expand" data-ord-id="${order.id}">
          <div class="ord-row-line1">
            <div class="ord-line1-left">
              <code class="ord-code">${escapeHtml(order.order_code)}</code>
              <button type="button" class="ord-row-copy-btn" data-ord-copy="${escapeHtml(order.order_code)}" title="Sao chép mã đơn">📋 Copy</button>
              ${typeBadge}
            </div>
            <div class="ord-line1-right">
              ${quickHandleBtn}
              ${statusBadge}
            </div>
          </div>
          <div class="ord-row-line2">
            <span class="ord-line2-people"><strong>${escapeHtml(order.created_by_name)}</strong> → <strong>${escapeHtml(order.assignee_name)}</strong></span>
            <span class="ord-line2-right">${noteDot}<span class="ord-line2-time">${escapeHtml(timeText)}</span></span>
          </div>
        </div>
        ${expandedHtml}
      </article>`;
  }

  function filterOrdersLocal(orders) {
    const uid = Number(state.user?.id || 0);
    const qNorm = normSearchStr(ordState.search || '');
    return (orders || []).filter((o) => {
      if (ordState.onlyAssigned && Number(o.assignee_id) !== uid) return false;
      if (ordState.statusFilter === 'pending' && o.status !== 'pending') return false;
      if (ordState.statusFilter === 'done' && o.status !== 'done') return false;
      if (qNorm) {
        const hay = normSearchStr(
          `${o.order_code} ${o.order_type} ${o.note} ${o.handler_note} ${o.created_by_name} ${o.assignee_name} ${o.handled_by_name}`
        );
        if (!hay.includes(qNorm)) return false;
      }
      return true;
    });
  }

  function renderOrdersList() {
    const statsEl = $('ord-list-stats');
    if (statsEl) {
      const c = ordState.counts;
      statsEl.textContent = `Tổng: ${c.all} | Chờ: ${c.pending} | Xong: ${c.done}`;
    }

    const listWrap = $('ord-list-container');
    if (!listWrap) return;

    const filtered = filterOrdersLocal(ordState.orders);
    if (!filtered.length) {
      listWrap.innerHTML = ordState.onlyAssigned
        ? '<div class="empty-state">Hiện chưa có đơn nào được gửi cho bạn.</div>'
        : '<div class="empty-state">Chưa có yêu cầu xử lý đơn nào phù hợp.</div>';
      return;
    }

    listWrap.innerHTML = filtered.map(buildCompactOrderRowHtml).join('');
  }

  async function loadOrdersData(silent = false) {
    if (!state.user || state.user.role === 'guest' || state.user.role === 'pg_manager') return;
    if (ordState.loading) return;
    ordState.loading = true;
    try {
      const data = await apiFetch('/api/orders?limit=200');
      ordState.orders = Array.isArray(data.orders) ? data.orders : [];
      ordState.handlers = Array.isArray(data.handlers) ? data.handlers : [];
      ordState.counts = data.counts || ordState.counts;
      ordState.isHandler = Boolean(data.is_handler);
      const canSeeAssignedFilter = Boolean(data.is_admin || data.is_handler);
      if (!canSeeAssignedFilter) {
        ordState.onlyAssigned = false;
        const chk = $('ord-only-assigned');
        if (chk) chk.checked = false;
      }
      $('ord-only-assigned-wrap')?.classList.toggle('hidden', !canSeeAssignedFilter);
      updateNavOrdersBadge(ordState.counts.assigned_pending);
      renderAssigneeSelect();
      renderOrdersList();
    } catch (err) {
      if (!silent) showToast(err.message || 'Không thể tải danh sách xử lý đơn.');
    } finally {
      ordState.loading = false;
    }
  }

  /* ==================== CÀI ĐẶT ADMIN (CHỌN NGƯỜI XỬ LÝ) ==================== */
  function renderAdminStaffChecklist() {
    const wrap = $('ord-admin-staff-list');
    const countEl = $('ord-admin-selected-count');
    if (!wrap) return;

    if (countEl) {
      countEl.textContent = `Đang chọn: ${ordState.adminSelectedIds.size} người xử lý`;
    }

    const qNorm = normSearchStr(ordState.adminSearch || '');
    const list = (ordState.adminStaff || []).filter((u) => {
      if (!qNorm) return true;
      return normSearchStr(`${u.display_name} ${u.username} ${roleLabelVi(u.role)}`).includes(qNorm);
    });

    if (!list.length) {
      wrap.innerHTML = '<div class="empty-state">Không tìm thấy tài khoản nhân viên phù hợp.</div>';
      return;
    }

    wrap.innerHTML = list
      .map((u) => {
        const checked = ordState.adminSelectedIds.has(u.id);
        return `
          <label class="ord-staff-check-item ${checked ? 'selected' : ''}">
            <input type="checkbox" class="ord-staff-checkbox" value="${u.id}" ${checked ? 'checked' : ''} />
            <div class="ord-staff-check-info">
              <div class="ord-staff-check-name">${u.display_name && u.display_name !== u.username ? `${escapeHtml(u.display_name)} <span class="muted">(${escapeHtml(u.username)})</span>` : escapeHtml(u.username)}</div>
              <span class="role-badge ${u.role === 'admin' ? 'admin' : u.role === 'manager' ? 'manager' : ''}">${roleLabelVi(u.role)}</span>
            </div>
          </label>`;
      })
      .join('');
  }

  async function loadAdminOrderSettings() {
    if (!state.user || state.user.role !== 'admin') return;
    const wrap = $('ord-admin-staff-list');
    if (wrap) wrap.innerHTML = '<div class="empty-state">Đang tải danh sách tài khoản...</div>';
    try {
      const data = await apiFetch('/api/orders/settings');
      ordState.adminStaff = Array.isArray(data.staff) ? data.staff : [];
      ordState.adminSelectedIds = new Set((data.handler_ids || []).map(Number));
      renderAdminStaffChecklist();
    } catch (err) {
      if (wrap) wrap.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  }

  async function saveAdminOrderSettings() {
    const btn = $('btn-ord-save-settings');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Đang lưu...';
    try {
      const ids = Array.from(ordState.adminSelectedIds);
      const data = await apiFetch('/api/orders/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handler_ids: ids }),
      });
      ordState.handlers = Array.isArray(data.handlers) ? data.handlers : [];
      renderAssigneeSelect();
      showToast(`Đã lưu ${ordState.handlers.length} người xử lý đơn.`);
    } catch (err) {
      showToast(err.message || 'Không thể lưu cài đặt người xử lý.');
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 Lưu danh sách người xử lý';
    }
  }

  /* ==================== XỬ LÝ SỰ KIỆN FORM & CARD ==================== */
  async function handleCreateOrderSubmit(e) {
    e.preventDefault();
    const msgEl = $('ord-form-msg');
    const submitBtn = $('btn-ord-submit');
    const codeInput = $('ord-code');
    const typeInput = $('ord-type');
    const noteInput = $('ord-note');
    const assigneeSel = $('ord-assignee');

    if (msgEl) msgEl.classList.add('hidden');

    const order_code = (codeInput?.value || '').trim();
    const order_type = (typeInput?.value || '').trim();
    const note = (noteInput?.value || '').trim();
    const assignee_id = Number(assigneeSel?.value || 0);

    if (!order_code) {
      if (msgEl) {
        msgEl.className = 'alert alert-error';
        msgEl.textContent = 'Vui lòng nhập mã đơn hàng (ví dụ: 00076SO26110047111).';
      }
      codeInput?.focus();
      return;
    }

    if (!assignee_id) {
      if (msgEl) {
        msgEl.className = 'alert alert-error';
        msgEl.textContent = 'Vui lòng chọn người xử lý đơn.';
      }
      assigneeSel?.focus();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang gửi yêu cầu...';
    }

    try {
      let fetchOpts;
      if (ordState.selectedImageFile) {
        const compressed = await compressOrderImage(ordState.selectedImageFile);
        const fd = new FormData();
        fd.append('order_code', order_code);
        fd.append('order_type', order_type);
        fd.append('note', note);
        fd.append('assignee_id', String(assignee_id));
        fd.append('image', compressed);
        fetchOpts = { method: 'POST', body: fd };
      } else {
        fetchOpts = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order_code, order_type, note, assignee_id }),
        };
      }
      const res = await apiFetch('/api/orders', fetchOpts);

      try {
        localStorage.setItem(LAST_ASSIGNEE_KEY, String(assignee_id));
      } catch {}

      if (codeInput) codeInput.value = '';
      if (typeInput) typeInput.value = '';
      if (noteInput) noteInput.value = '';
      clearSelectedOrderImage();

      showToast(`Đã tạo đơn ${res.order.order_code} & gửi thông báo đến ${res.order.assignee_name}!`);
      await loadOrdersData(true);
    } catch (err) {
      if (msgEl) {
        msgEl.className = 'alert alert-error';
        msgEl.textContent = err.message || 'Không thể tạo yêu cầu xử lý đơn.';
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '📤 Tạo yêu cầu';
      }
    }
  }

  async function handleCardActionClick(e) {
    const viewImgEl = e.target.closest('[data-ord-view-img]');
    if (viewImgEl) {
      e.stopPropagation();
      const src = viewImgEl.dataset.ordViewImg || '';
      if (src && typeof openLightbox === 'function') {
        openLightbox([{ url: src, filename: 'anh-don-hang.jpg' }], 0);
      }
      return;
    }

    const copyTarget = e.target.closest('[data-ord-copy]');
    if (copyTarget) {
      e.stopPropagation();
      const code = copyTarget.dataset.ordCopy || '';
      if (code) {
        await copyTextToClipboard(code);
        const btnEl = copyTarget.classList.contains('ord-copy-banner')
          ? copyTarget.querySelector('.ord-copy-banner-btn')
          : copyTarget;
        if (btnEl) {
          const prev = btnEl.dataset.origLabel || btnEl.textContent;
          btnEl.dataset.origLabel = prev;
          btnEl.textContent = '✅ Đã copy';
          btnEl.classList.add('copied');
          clearTimeout(btnEl._copyTimer);
          btnEl._copyTimer = setTimeout(() => {
            btnEl.textContent = prev;
            btnEl.classList.remove('copied');
          }, 1600);
        }
      }
      return;
    }

    const actionEl = e.target.closest('[data-ord-action]');
    if (!actionEl) return;

    const action = actionEl.dataset.ordAction;
    const orderId = Number(actionEl.dataset.ordId || 0);
    if (!orderId) return;

    if (action === 'toggle_expand') {
      if (ordState.expandedIds.has(orderId)) ordState.expandedIds.delete(orderId);
      else ordState.expandedIds.add(orderId);
      renderOrdersList();
      return;
    }

    if (action === 'delete') {
      e.stopPropagation();
      const code = actionEl.dataset.ordCode || '';
      const msg = code
        ? `Bạn chắc chắn muốn hủy/xóa yêu cầu đơn ${code}?`
        : 'Bạn chắc chắn muốn hủy/xóa yêu cầu xử lý đơn này?';
      if (!confirm(msg)) return;
      actionEl.disabled = true;
      try {
        await apiFetch(`/api/orders/${orderId}`, { method: 'DELETE' });
        ordState.expandedIds.delete(orderId);
        showToast(code ? `Đã hủy yêu cầu đơn ${code}.` : 'Đã hủy yêu cầu xử lý đơn.');
        await loadOrdersData(true);
      } catch (err) {
        showToast(err.message || 'Không thể hủy yêu cầu.');
        actionEl.disabled = false;
      }
      return;
    }

    const noteEl = $(`ord-hnote-${orderId}`);
    const handler_note = noteEl ? noteEl.value.trim() : '';

    if (action === 'notify_note' && !handler_note) {
      showToast('Vui lòng nhập nội dung ghi chú trước khi gửi thông báo.');
      noteEl?.focus();
      return;
    }

    const origText = actionEl.textContent;
    actionEl.disabled = true;
    actionEl.textContent = 'Đang xử lý...';

    try {
      const payload = { action };
      if (action === 'complete' || action === 'notify_note') {
        payload.handler_note = handler_note;
      }
      const res = await apiFetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (action === 'complete') {
        ordState.expandedIds.delete(orderId);
        showToast(`Đã đánh dấu xử lý xong đơn ${res.order.order_code} & gửi thông báo cho ${res.order.created_by_name}.`);
      } else if (action === 'notify_note') {
        showToast(`Đã gửi thông báo ghi chú đến ${res.order.created_by_name}.`);
      } else if (action === 'reopen') {
        showToast(`Đã mở lại trạng thái chờ xử lý cho đơn ${res.order.order_code}.`);
      }
      await loadOrdersData(true);
    } catch (err) {
      showToast(err.message || 'Cập nhật thất bại.');
      actionEl.disabled = false;
      actionEl.textContent = origText;
    }
  }

  function bindEventsOnce() {
    if (window._dmx275OrdersBound) return;
    window._dmx275OrdersBound = true;

    document.querySelectorAll('#ord-subtabs .ord-subtab').forEach((btn) => {
      btn.addEventListener('click', () => setOrdSubTab(btn.dataset.ordtab));
    });

    $('ord-create-form')?.addEventListener('submit', handleCreateOrderSubmit);

    $('ord-image-input')?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) {
        clearSelectedOrderImage();
        return;
      }
      if (ordState.selectedImageUrl) {
        try { URL.revokeObjectURL(ordState.selectedImageUrl); } catch {}
      }
      ordState.selectedImageFile = file;
      ordState.selectedImageUrl = URL.createObjectURL(file);
      const img = $('ord-image-preview');
      if (img) img.src = ordState.selectedImageUrl;
      $('ord-image-preview-wrap')?.classList.remove('hidden');
    });

    $('btn-ord-remove-img')?.addEventListener('click', clearSelectedOrderImage);

    $('btn-ord-paste-code')?.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        const cleaned = String(text || '').trim().replace(/\s+/g, '');
        if (!cleaned) {
          showToast('Clipboard đang trống.');
          return;
        }
        const input = $('ord-code');
        if (input) {
          input.value = cleaned.slice(0, 80);
          input.focus();
        }
      } catch {
        showToast('Trình duyệt chặn đọc Clipboard, hãy dán thủ công vào ô Mã đơn.');
      }
    });

    $('btn-ord-reload')?.addEventListener('click', () => loadOrdersData(false));

    $('ord-only-assigned')?.addEventListener('change', (e) => {
      ordState.onlyAssigned = Boolean(e.target.checked);
      renderOrdersList();
    });

    document.querySelectorAll('#ord-status-chips .ops-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        ordState.statusFilter = btn.dataset.status || 'ALL';
        document.querySelectorAll('#ord-status-chips .ops-chip').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderOrdersList();
      });
    });

    $('ord-search')?.addEventListener('input', (e) => {
      ordState.search = e.target.value || '';
      renderOrdersList();
    });

    $('ord-list-container')?.addEventListener('click', handleCardActionClick);

    $('ord-admin-search')?.addEventListener('input', (e) => {
      ordState.adminSearch = e.target.value || '';
      renderAdminStaffChecklist();
    });

    $('ord-admin-staff-list')?.addEventListener('change', (e) => {
      const cb = e.target.closest('.ord-staff-checkbox');
      if (!cb) return;
      const id = Number(cb.value);
      if (cb.checked) ordState.adminSelectedIds.add(id);
      else ordState.adminSelectedIds.delete(id);
      cb.closest('.ord-staff-check-item')?.classList.toggle('selected', cb.checked);
      const countEl = $('ord-admin-selected-count');
      if (countEl) countEl.textContent = `Đang chọn: ${ordState.adminSelectedIds.size} người xử lý`;
    });

    $('btn-ord-select-all')?.addEventListener('click', () => {
      for (const u of ordState.adminStaff) ordState.adminSelectedIds.add(u.id);
      renderAdminStaffChecklist();
    });

    $('btn-ord-clear-all')?.addEventListener('click', () => {
      ordState.adminSelectedIds.clear();
      renderAdminStaffChecklist();
    });

    $('btn-ord-save-settings')?.addEventListener('click', saveAdminOrderSettings);
  }

  async function openOrdersView() {
    bindEventsOnce();
    const isAdmin = state.user && state.user.role === 'admin';
    $('ord-tab-settings')?.classList.toggle('hidden', !isAdmin);

    if (window.location.hash === '#orders-list') {
      ordState.activeTab = 'list';
    } else if (ordState.activeTab === 'settings' && !isAdmin) {
      ordState.activeTab = 'create';
    }

    const chk = $('ord-only-assigned');
    if (chk) chk.checked = ordState.onlyAssigned;

    setOrdSubTab(ordState.activeTab);
    await loadOrdersData(false);
  }

  async function refreshOrdersBadge() {
    if (!state.user || state.user.role === 'guest' || state.user.role === 'pg_manager') {
      updateNavOrdersBadge(0);
      return;
    }
    try {
      const data = await apiFetch('/api/orders?limit=10');
      updateNavOrdersBadge(data?.counts?.assigned_pending || 0);
    } catch {
      // Bỏ qua lỗi mạng nền
    }
  }

  window.DMX275Orders = {
    openOrdersView,
    refreshOrdersBadge,
  };
})();
