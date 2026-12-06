/* ============================================================================
 * DMX275 — Tab Xử lý đơn (Tạo yêu cầu, Nhận & Đánh dấu đã xử lý, Web Push, Cài đặt Admin)
 * ============================================================================ */
(function () {
  const core = window.DMX275Core;
  if (!core) return;
  const { state, $, escapeHtml, formatDate, showToast, apiFetch, copyTextToClipboard, normSearchStr } = core;

  const LAST_ASSIGNEE_KEY = 'dmx275_last_order_assignee';

  const ordState = {
    activeTab: 'list', // 'list' | 'assigned' | 'settings'
    scope: 'all', // 'all' | 'assigned' | 'mine'
    statusFilter: 'ALL', // 'ALL' | 'pending' | 'done'
    assignedStatusFilter: 'ALL', // 'ALL' | 'pending' | 'done'
    search: '',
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
    loading: false,
  };

  function roleLabelVi(role) {
    if (role === 'admin') return 'Admin';
    if (role === 'manager') return 'Quản trị viên';
    return 'Nhân viên';
  }

  function updateNavOrdersBadge(pendingCount) {
    const n = Number(pendingCount || 0);
    const navBadge = $('nav-orders-badge');
    if (navBadge) {
      navBadge.textContent = n > 99 ? '99+' : String(n);
      navBadge.classList.toggle('hidden', n <= 0);
    }
    const tabBadge = $('ord-assigned-badge');
    if (tabBadge) {
      tabBadge.textContent = String(n);
      tabBadge.classList.toggle('ord-badge-hot', n > 0);
    }
    const scopeBadge = $('ord-scope-assigned-cnt');
    if (scopeBadge) {
      scopeBadge.textContent = String(n);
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
          ? 'Bạn chưa chọn danh sách người xử lý. Hãy mở tab "⚙️ Cài đặt" ở trên để chọn tài khoản xử lý đơn.'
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

    document.querySelectorAll('#ord-subtabs .coupon-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ordtab === tab);
    });

    $('ord-panel-list')?.classList.toggle('hidden', tab !== 'list');
    $('ord-panel-assigned')?.classList.toggle('hidden', tab !== 'assigned');
    $('ord-panel-settings')?.classList.toggle('hidden', tab !== 'settings');

    if (tab === 'settings' && isAdmin) {
      loadAdminOrderSettings();
    } else {
      renderOrdersLists();
    }
  }

  function buildOrderCardHtml(order, opts = {}) {
    const currentUser = state.user || {};
    const isDone = order.status === 'done';
    const isAssignee = Number(order.assignee_id) === Number(currentUser.id);
    const isAdmin = currentUser.role === 'admin';
    const isCreator = Number(order.created_by) === Number(currentUser.id);
    const canHandle = isAssignee || isAdmin;
    const canDelete = isAdmin || (isCreator && !isDone);
    const prefix = opts.prefix || 'all';

    const statusBadge = isDone
      ? '<span class="ord-status ord-status-done">✅ Đã xử lý</span>'
      : '<span class="ord-status ord-status-pending">⏳ Chờ xử lý</span>';

    const typeBadge = order.order_type
      ? `<span class="ord-type-tag">${escapeHtml(order.order_type)}</span>`
      : '';

    const handledMeta = isDone && order.handled_at
      ? `<div class="ord-meta-item ord-meta-done">
           <span class="ord-meta-lbl">Hoàn tất:</span>
           <strong>${escapeHtml(formatDate(order.handled_at))}</strong>
           ${order.handled_by_name ? `<span>(${escapeHtml(order.handled_by_name)})</span>` : ''}
         </div>`
      : '';

    const creatorNoteHtml = order.note
      ? `<div class="ord-note-box ord-note-creator">
           <span class="ord-note-title">Ghi chú yêu cầu:</span>
           <span>${escapeHtml(order.note)}</span>
         </div>`
      : '';

    const handlerNoteHtml = order.handler_note
      ? `<div class="ord-note-box ord-note-handler">
           <span class="ord-note-title">Phản hồi người xử lý:</span>
           <span>${escapeHtml(order.handler_note)}</span>
         </div>`
      : '';

    let actionPanelHtml = '';
    if (canHandle && !isDone) {
      actionPanelHtml = `
        <div class="ord-handler-box">
          <label class="ord-handler-label" for="ord-hnote-${prefix}-${order.id}">
            Ghi chú gửi thông báo cho người tạo đơn (có thể để trống)
          </label>
          <textarea
            id="ord-hnote-${prefix}-${order.id}"
            class="ord-hnote-input"
            rows="2"
            maxlength="500"
            placeholder="VD: Đã xử lý xong, kiểm tra lại giúp nhé..."
          >${escapeHtml(order.handler_note || '')}</textarea>
          <div class="ord-handler-actions">
            <button type="button" class="btn btn-ord-done btn-sm" data-ord-action="complete" data-ord-id="${order.id}" data-ord-prefix="${prefix}">
              ✅ Đánh dấu đã xử lý
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-ord-action="notify_note" data-ord-id="${order.id}" data-ord-prefix="${prefix}">
              📩 Gửi ghi chú
            </button>
          </div>
        </div>`;
    } else if (canHandle && isDone) {
      actionPanelHtml = `
        <div class="ord-done-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-ord-action="toggle_followup" data-ord-id="${order.id}" data-ord-prefix="${prefix}">
            📩 Gửi thêm ghi chú
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-ord-action="reopen" data-ord-id="${order.id}" data-ord-prefix="${prefix}">
            ↩️ Mở lại chưa xử lý
          </button>
        </div>
        <div class="ord-handler-box hidden" id="ord-followup-${prefix}-${order.id}">
          <label class="ord-handler-label" for="ord-hnote-${prefix}-${order.id}">
            Ghi chú gửi thông báo cho người tạo đơn
          </label>
          <textarea
            id="ord-hnote-${prefix}-${order.id}"
            class="ord-hnote-input"
            rows="2"
            maxlength="500"
            placeholder="Nhập ghi chú gửi người tạo đơn..."
          >${escapeHtml(order.handler_note || '')}</textarea>
          <div class="ord-handler-actions">
            <button type="button" class="btn btn-primary btn-sm" data-ord-action="notify_note" data-ord-id="${order.id}" data-ord-prefix="${prefix}">
              📩 Gửi thông báo ghi chú
            </button>
          </div>
        </div>`;
    }

    const deleteBtn = canDelete
      ? `<button type="button" class="btn btn-danger-outline btn-xs" data-ord-action="delete" data-ord-id="${order.id}" title="Xóa yêu cầu">Xóa</button>`
      : '';

    return `
      <article class="ord-card ${isDone ? 'ord-card-done' : 'ord-card-pending'} ${isAssignee && !isDone ? 'ord-card-mine-pending' : ''}" data-order-id="${order.id}">
        <div class="ord-card-top">
          <div class="ord-code-wrap">
            <code class="ord-code">${escapeHtml(order.order_code)}</code>
            <button type="button" class="btn btn-ghost btn-xs ord-copy-btn" data-ord-copy="${escapeHtml(order.order_code)}" title="Sao chép mã đơn">Copy</button>
            ${typeBadge}
          </div>
          <div class="ord-top-right">
            ${statusBadge}
            ${deleteBtn}
          </div>
        </div>

        <div class="ord-meta-grid">
          <div class="ord-meta-item">
            <span class="ord-meta-lbl">Người tạo:</span>
            <strong>${escapeHtml(order.created_by_name)}</strong>
          </div>
          <div class="ord-meta-item">
            <span class="ord-meta-lbl">Người xử lý:</span>
            <strong>${escapeHtml(order.assignee_name)}</strong>
          </div>
          <div class="ord-meta-item">
            <span class="ord-meta-lbl">Ngày giờ tạo:</span>
            <span>${escapeHtml(formatDate(order.created_at))}</span>
          </div>
          ${handledMeta}
        </div>

        ${creatorNoteHtml}
        ${handlerNoteHtml}
        ${actionPanelHtml}
      </article>`;
  }

  function filterOrdersLocal(orders, { scope, status, search }) {
    const uid = Number(state.user?.id || 0);
    const qNorm = normSearchStr(search || '');
    return (orders || []).filter((o) => {
      if (scope === 'assigned' && Number(o.assignee_id) !== uid) return false;
      if (scope === 'mine' && Number(o.created_by) !== uid) return false;
      if (status === 'pending' && o.status !== 'pending') return false;
      if (status === 'done' && o.status !== 'done') return false;
      if (qNorm) {
        const hay = normSearchStr(
          `${o.order_code} ${o.order_type} ${o.note} ${o.handler_note} ${o.created_by_name} ${o.assignee_name} ${o.handled_by_name}`
        );
        if (!hay.includes(qNorm)) return false;
      }
      return true;
    });
  }

  function renderOrdersLists() {
    const statsEl = $('ord-list-stats');
    if (statsEl) {
      const c = ordState.counts;
      statsEl.textContent = `Tổng: ${c.all} | Chờ xử lý: ${c.pending} | Đã xử lý: ${c.done}`;
    }

    // 1. Danh sách chung (tab Tạo & Danh sách đơn)
    const listWrap = $('ord-list-container');
    if (listWrap) {
      const filtered = filterOrdersLocal(ordState.orders, {
        scope: ordState.scope,
        status: ordState.statusFilter,
        search: ordState.search,
      });
      if (!filtered.length) {
        listWrap.innerHTML = '<div class="empty-state">Chưa có yêu cầu xử lý đơn nào phù hợp.</div>';
      } else {
        listWrap.innerHTML = filtered.map((o) => buildOrderCardHtml(o, { prefix: 'all' })).join('');
      }
    }

    // 2. Danh sách đơn gửi cho tôi (tab Đơn gửi cho tôi)
    const assignedWrap = $('ord-assigned-container');
    const assignedStats = $('ord-assigned-stats');
    if (assignedStats) {
      assignedStats.textContent = `Chờ xử lý: ${ordState.counts.assigned_pending} | Tổng đơn được giao: ${ordState.counts.assigned_total}`;
    }
    if (assignedWrap) {
      const assignedFiltered = filterOrdersLocal(ordState.orders, {
        scope: 'assigned',
        status: ordState.assignedStatusFilter,
        search: '',
      });
      if (!assignedFiltered.length) {
        assignedWrap.innerHTML = '<div class="empty-state">Hiện chưa có đơn nào được gửi cho bạn.</div>';
      } else {
        assignedWrap.innerHTML = assignedFiltered
          .map((o) => buildOrderCardHtml(o, { prefix: 'assigned' }))
          .join('');
      }
    }
  }

  async function loadOrdersData(silent = false) {
    if (!state.user || state.user.role === 'guest') return;
    if (ordState.loading) return;
    ordState.loading = true;
    try {
      const data = await apiFetch('/api/orders?limit=200');
      ordState.orders = Array.isArray(data.orders) ? data.orders : [];
      ordState.handlers = Array.isArray(data.handlers) ? data.handlers : [];
      ordState.counts = data.counts || ordState.counts;
      updateNavOrdersBadge(ordState.counts.assigned_pending);
      renderAssigneeSelect();
      renderOrdersLists();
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
        const label = u.display_name && u.display_name !== u.username
          ? `${u.display_name} <span class="muted">(${u.username})</span>`
          : escapeHtml(u.username);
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
      const res = await apiFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_code, order_type, note, assignee_id }),
      });

      try {
        localStorage.setItem(LAST_ASSIGNEE_KEY, String(assignee_id));
      } catch {}

      if (codeInput) codeInput.value = '';
      if (typeInput) typeInput.value = '';
      if (noteInput) noteInput.value = '';

      showToast(`Đã tạo yêu cầu đơn ${res.order.order_code} và gửi thông báo đến ${res.order.assignee_name}!`);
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
    const copyBtn = e.target.closest('[data-ord-copy]');
    if (copyBtn) {
      const code = copyBtn.dataset.ordCopy || '';
      if (code) {
        const ok = await copyTextToClipboard(code);
        showToast(ok ? `Đã sao chép mã đơn: ${code}` : 'Không thể sao chép tự động.');
      }
      return;
    }

    const actionBtn = e.target.closest('[data-ord-action]');
    if (!actionBtn) return;

    const action = actionBtn.dataset.ordAction;
    const orderId = Number(actionBtn.dataset.ordId || 0);
    const prefix = actionBtn.dataset.ordPrefix || 'all';
    if (!orderId) return;

    if (action === 'toggle_followup') {
      const box = $(`ord-followup-${prefix}-${orderId}`);
      if (box) box.classList.toggle('hidden');
      return;
    }

    if (action === 'delete') {
      if (!confirm('Xóa yêu cầu xử lý đơn này?')) return;
      actionBtn.disabled = true;
      try {
        await apiFetch(`/api/orders/${orderId}`, { method: 'DELETE' });
        showToast('Đã xóa yêu cầu xử lý đơn.');
        await loadOrdersData(true);
      } catch (err) {
        showToast(err.message || 'Không thể xóa yêu cầu.');
        actionBtn.disabled = false;
      }
      return;
    }

    const noteEl = $(`ord-hnote-${prefix}-${orderId}`);
    const handler_note = noteEl ? noteEl.value.trim() : '';

    if (action === 'notify_note' && !handler_note) {
      showToast('Vui lòng nhập nội dung ghi chú trước khi gửi thông báo.');
      noteEl?.focus();
      return;
    }

    const origText = actionBtn.textContent;
    actionBtn.disabled = true;
    actionBtn.textContent = 'Đang xử lý...';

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
        showToast(`Đã đánh dấu xử lý xong đơn ${res.order.order_code} & gửi thông báo cho ${res.order.created_by_name}.`);
      } else if (action === 'notify_note') {
        showToast(`Đã gửi thông báo ghi chú đến ${res.order.created_by_name}.`);
      } else if (action === 'reopen') {
        showToast(`Đã mở lại trạng thái chờ xử lý cho đơn ${res.order.order_code}.`);
      }
      await loadOrdersData(true);
    } catch (err) {
      showToast(err.message || 'Cập nhật thất bại.');
      actionBtn.disabled = false;
      actionBtn.textContent = origText;
    }
  }

  function bindEventsOnce() {
    if (window._dmx275OrdersBound) return;
    window._dmx275OrdersBound = true;

    document.querySelectorAll('#ord-subtabs .coupon-tab').forEach((btn) => {
      btn.addEventListener('click', () => setOrdSubTab(btn.dataset.ordtab));
    });

    $('ord-create-form')?.addEventListener('submit', handleCreateOrderSubmit);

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
    $('btn-ord-assigned-reload')?.addEventListener('click', () => loadOrdersData(false));

    document.querySelectorAll('#ord-scope-chips .ops-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        ordState.scope = btn.dataset.scope || 'all';
        document.querySelectorAll('#ord-scope-chips .ops-chip').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderOrdersLists();
      });
    });

    document.querySelectorAll('#ord-status-chips .ops-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        ordState.statusFilter = btn.dataset.status || 'ALL';
        document.querySelectorAll('#ord-status-chips .ops-chip').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderOrdersLists();
      });
    });

    document.querySelectorAll('#ord-assigned-status-chips .ops-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        ordState.assignedStatusFilter = btn.dataset.status || 'ALL';
        document.querySelectorAll('#ord-assigned-status-chips .ops-chip').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderOrdersLists();
      });
    });

    $('ord-search')?.addEventListener('input', (e) => {
      ordState.search = e.target.value || '';
      renderOrdersLists();
    });

    $('ord-list-container')?.addEventListener('click', handleCardActionClick);
    $('ord-assigned-container')?.addEventListener('click', handleCardActionClick);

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

    if (ordState.activeTab === 'settings' && !isAdmin) {
      ordState.activeTab = 'list';
    }
    setOrdSubTab(ordState.activeTab);
    await loadOrdersData(false);
  }

  async function refreshOrdersBadge() {
    if (!state.user || state.user.role === 'guest') {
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
