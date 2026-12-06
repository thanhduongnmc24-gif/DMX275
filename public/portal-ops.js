/* ============================================================================
 * DMX275 — Cổng Lịch Nhân Viên, Đăng Ký & Lịch Tổng PG, và Check-in Phát Tờ Rơi
 * ============================================================================ */
(function () {
  const core = window.DMX275Core;
  if (!core) return;
  const { state, $, escapeHtml, formatDate, showToast, apiFetch, openLightbox, normSearchStr } = core;

  function safeHttpUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch {}
    return '';
  }

  function normName(s) {
    return normSearchStr(String(s || '').split('(')[0]).replace(/\s+/g, ' ').trim();
  }

  function formatNowVN() {
    const d = new Date();
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  }

  /* ==========================================================================
   * 1. LỊCH LÀM VIỆC NHÂN VIÊN (CHỈ ADMIN & NHÂN VIÊN; DÁN LỊCH: ADMIN + CAN_POST)
   * ========================================================================== */
  const ssState = {
    weeks: [],
    active: null,
    suggestedWeeks: null,
    canManage: false,
    canDelete: false,
    isPGManager: false,
    registrationLock: { locked: false, locked_by_name: '', locked_at: 0 },
    selectedWeek: '',
    deptFilter: 'ALL',
    search: '',
    dayFilter: 'all',
    viewMode: 'compact', // 'compact' | 'detail'
  };

  function quickInspectStaffTSV(rawText) {
    const lines = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((l) => l.trim().length > 0);
    if (!lines.length) return null;

    let hasDates = false;
    let firstDateText = '';
    let lastDateText = '';
    for (let r = 0; r < Math.min(lines.length, 4); r++) {
      const cells = lines[r].split('\t');
      const matches = [];
      for (const c of cells) {
        const m = c.match(/(?:T[2-7]|CN|Thứ\s*[2-7]|Chủ\s*nhật)[^0-9]*(\d{1,2}\/\d{1,2})/i);
        if (m) matches.push(m[1]);
      }
      if (matches.length >= 4) {
        hasDates = true;
        firstDateText = matches[0];
        lastDateText = matches[matches.length - 1];
        break;
      }
    }

    let empCount = 0;
    const depts = new Set();
    let curDept = '';
    for (const line of lines) {
      const cells = line.split('\t');
      if (cells.length < 4) continue;
      const c0 = (cells[0] || '').trim();
      const c2 = (cells[2] || '').trim();
      const n2 = normSearchStr(c2);
      const n0 = normSearchStr(c0);
      if (n2 === 'ho ten' || n0 === 'bo phan' || n0 === 'tong' || n2 === 'tong') continue;
      if (c0) {
        curDept = c0;
        depts.add(c0);
      }
      if (c2) empCount++;
    }

    return { hasDates, firstDateText, lastDateText, empCount, deptCount: depts.size };
  }

  async function openStaffSchedule(weekKey = '') {
    if (!state.user || state.user.role === 'guest' || state.user.role === 'pg_manager') return;
    try {
      const qs = weekKey ? `?week=${encodeURIComponent(weekKey)}` : '';
      const data = await apiFetch(`/api/schedules/staff${qs}`);
      ssState.weeks = data.weeks || [];
      ssState.active = data.active || null;
      ssState.suggestedWeeks = data.suggested_weeks || null;
      ssState.canManage = Boolean(data.can_manage);
      ssState.canDelete = Boolean(data.can_delete);
      ssState.selectedWeek = ssState.active?.week_key || '';

      $('btn-open-ss-paste')?.classList.toggle('hidden', !ssState.canManage);
      $('btn-delete-ss-week')?.classList.toggle('hidden', !ssState.canDelete || !ssState.active);

      // Cập nhật nhãn gợi ý tuần khi bảng không có ngày tháng
      const fbSel = $('ss-fallback-week');
      if (fbSel && ssState.suggestedWeeks) {
        const cur = ssState.suggestedWeeks.current;
        const nxt = ssState.suggestedWeeks.next;
        const optCur = fbSel.querySelector('option[value="current"]');
        const optNxt = fbSel.querySelector('option[value="next"]');
        if (optCur && cur) optCur.textContent = `Tuần hiện tại (${cur.khoang_ngay})`;
        if (optNxt && nxt) optNxt.textContent = `Tuần tiếp theo (${nxt.khoang_ngay})`;
      }

      renderStaffScheduleControls();
      renderStaffScheduleContent();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderStaffScheduleControls() {
    const wkSel = $('ss-week-select');
    if (wkSel) {
      wkSel.innerHTML = '';
      if (!ssState.weeks.length) {
        wkSel.innerHTML = '<option value="">-- Chưa có tuần nào --</option>';
      } else {
        for (const w of ssState.weeks) {
          const opt = document.createElement('option');
          opt.value = w.week_key;
          opt.textContent = w.week_label;
          wkSel.appendChild(opt);
        }
        wkSel.value = ssState.selectedWeek || ssState.weeks[0].week_key;
      }
    }

    const deptSel = $('ss-dept-filter');
    if (deptSel) {
      const rows = ssState.active?.rows || [];
      const depts = Array.from(new Set(rows.map((r) => r.bo_phan).filter(Boolean)));
      deptSel.innerHTML = '<option value="ALL">Tất cả bộ phận</option>';
      for (const d of depts) {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        deptSel.appendChild(opt);
      }
      deptSel.value = depts.includes(ssState.deptFilter) ? ssState.deptFilter : 'ALL';
      ssState.deptFilter = deptSel.value;
    }

    const metaEl = $('ss-meta-info');
    if (metaEl) {
      if (ssState.active) {
        const count = (ssState.active.rows || []).length;
        const who = ssState.active.updated_by_name ? ` • Cập nhật bởi ${ssState.active.updated_by_name}` : '';
        const when = ssState.active.updated_at ? ` lúc ${formatDate(ssState.active.updated_at)}` : '';
        metaEl.textContent = `${ssState.active.week_label} • ${count} nhân viên${who}${when}`;
      } else {
        metaEl.textContent = ssState.canManage
          ? 'Chưa có lịch nhân viên. Bấm "+ Dán / Cập nhật lịch" để dán từ bảng phân ca.'
          : 'Chưa có lịch làm việc nhân viên nào được cập nhật.';
      }
    }

    const headers = ssState.active?.day_headers || [];
    document.querySelectorAll('#ss-day-chips .ops-chip').forEach((chip) => {
      const d = chip.dataset.day;
      chip.classList.toggle('active', d === ssState.dayFilter);
      if (d !== 'all') {
        const idx = Number(d);
        if (headers[idx]) chip.textContent = headers[idx].label || headers[idx].thu;
      }
    });
  }

  function shiftBadgeClassForStaff(day) {
    if (!day || day.kind === 'off') return 'sp-off';
    if (day.kind === 'sang') return 'sp-sang';
    if (day.kind === 'chieu') return 'sp-chieu';
    if (day.kind === 'gay') return 'sp-gay';
    return 'sp-full';
  }

  function renderStaffDayCellHtml(day) {
    if (!day || day.kind === 'off') {
      return '<span class="shift-pill sp-off">OFF</span>';
    }
    const cls = shiftBadgeClassForStaff(day);
    if (ssState.viewMode === 'detail' && Array.isArray(day.raw)) {
      const chips = day.raw
        .map((h, i) => (h > 0 ? `<span class="ca-mini">C${i + 1}:${h}</span>` : ''))
        .filter(Boolean)
        .join('');
      return (
        `<span class="shift-pill ${cls}">${escapeHtml(day.gio || day.ca_label)}</span>` +
        `<div class="ca-mini-row">${chips}</div>`
      );
    }
    return (
      `<span class="shift-pill ${cls}">${escapeHtml(day.gio || day.ca_label)}</span>` +
      `<span class="shift-subtime">${escapeHtml(day.ca_label)} (${day.hours}h)</span>`
    );
  }

  function renderStaffScheduleContent() {
    const box = $('ss-content');
    const hcEl = $('ss-headcount');
    if (!box || !hcEl) return;

    const active = ssState.active;
    if (!active || !Array.isArray(active.rows) || !active.rows.length) {
      hcEl.classList.add('hidden');
      box.innerHTML = '<div class="empty-state">Chưa có dữ liệu lịch làm việc nhân viên.</div>';
      return;
    }

    const q = normSearchStr(ssState.search.trim());
    const filtered = active.rows.filter((r) => {
      if (ssState.deptFilter !== 'ALL' && r.bo_phan !== ssState.deptFilter) return false;
      if (!q) return true;
      return (
        normSearchStr(r.ho_ten).includes(q) ||
        normSearchStr(r.user_code).includes(q) ||
        normSearchStr(r.bo_phan).includes(q)
      );
    });

    const headers = active.day_headers || [];
    hcEl.classList.remove('hidden');
    hcEl.innerHTML = headers
      .map((h, dIdx) => {
        let sang = 0;
        let chieu = 0;
        let lam = 0;
        for (const r of filtered) {
          const day = r.days?.[dIdx];
          if (!day || day.kind === 'off') continue;
          lam++;
          if (day.has_sang) sang++;
          if (day.has_chieu) chieu++;
        }
        return (
          `<div class="hc-cell">` +
            `<div class="hc-day">${escapeHtml(h.thu)}</div>` +
            `<div class="hc-ok">Làm:${lam}</div>` +
            `<div class="hc-sub">S:${sang} • C:${chieu}</div>` +
          `</div>`
        );
      })
      .join('');

    if (!filtered.length) {
      box.innerHTML = '<div class="empty-state">Không tìm thấy nhân viên khớp bộ lọc.</div>';
      return;
    }

    if (ssState.dayFilter === 'all') {
      let html = '<div class="matrix-wrap"><table class="matrix-table"><thead><tr>';
      html += `<th class="sticky-col">Nhân viên (${filtered.length})</th><th>Tổng</th>`;
      for (const h of headers) {
        html += `<th>${escapeHtml(h.label || h.thu)}</th>`;
      }
      html += '</tr></thead><tbody>';

      let lastDept = '';
      let stt = 0;
      for (const r of filtered) {
        if (r.bo_phan && r.bo_phan !== lastDept) {
          lastDept = r.bo_phan;
          html += `<tr class="dept-divider-row"><td colspan="9">${escapeHtml(lastDept)}</td></tr>`;
        }
        stt++;
        html +=
          `<tr>` +
            `<td class="sticky-col">` +
              `<div class="staff-cell-name">${stt}. ${escapeHtml(r.ho_ten)}</div>` +
              `<div class="staff-cell-dept">${escapeHtml(r.user_code ? 'User: ' + r.user_code : r.bo_phan)}</div>` +
            `</td>` +
            `<td><strong>${escapeHtml(String(r.tong_gio ?? 0))}h</strong></td>`;
        for (let d = 0; d < 7; d++) {
          html += `<td>${renderStaffDayCellHtml(r.days?.[d])}</td>`;
        }
        html += '</tr>';
      }
      html += '</tbody></table></div>';
      box.innerHTML = html;
    } else {
      const dIdx = Number(ssState.dayFilter);
      const sorted = filtered
        .slice()
        .sort((a, b) => {
          const offA = !a.days?.[dIdx] || a.days[dIdx].kind === 'off' ? 1 : 0;
          const offB = !b.days?.[dIdx] || b.days[dIdx].kind === 'off' ? 1 : 0;
          return offA - offB;
        });

      let html = '<div class="day-card-list">';
      sorted.forEach((r, i) => {
        const day = r.days?.[dIdx];
        html +=
          `<div class="day-staff-row">` +
            `<div class="day-staff-left">` +
              `<div class="staff-cell-name">${i + 1}. ${escapeHtml(r.ho_ten)}</div>` +
              `<div class="staff-cell-dept">${escapeHtml(r.bo_phan)}${r.user_code ? ' • ' + escapeHtml(r.user_code) : ''}</div>` +
            `</div>` +
            `<div class="day-staff-right">${renderStaffDayCellHtml(day)}</div>` +
          `</div>`;
      });
      html += '</div>';
      box.innerHTML = html;
    }
  }

  function updateStaffPastePreview() {
    const raw = $('ss-paste-textarea')?.value || '';
    const box = $('ss-paste-preview');
    if (!box) return;
    if (!raw.trim()) {
      box.classList.add('hidden');
      return;
    }
    const info = quickInspectStaffTSV(raw);
    if (!info || info.empCount === 0) {
      box.className = 'ops-pill warn';
      box.textContent = 'Chưa nhận diện được dòng nhân viên (hãy dán nguyên bảng có cột Tab từ Excel).';
      box.classList.remove('hidden');
      return;
    }
    box.className = 'ops-pill ok';
    box.textContent = info.hasDates
      ? `✅ Nhận diện ${info.empCount} nhân viên (${info.deptCount} bộ phận) • Có ngày trong bảng: ${info.firstDateText} – ${info.lastDateText}`
      : `✅ Nhận diện ${info.empCount} nhân viên (${info.deptCount} bộ phận) • Bảng không có dòng ngày → sẽ áp dụng tuần đang chọn bên trên.`;
    box.classList.remove('hidden');
  }

  $('btn-open-ss-paste')?.addEventListener('click', () => {
    $('ss-paste-box')?.classList.toggle('hidden');
    $('ss-paste-err')?.classList.add('hidden');
  });
  $('btn-ss-cancel-paste')?.addEventListener('click', () => {
    $('ss-paste-box')?.classList.add('hidden');
  });
  $('ss-fallback-week')?.addEventListener('change', (e) => {
    $('ss-custom-date-wrap')?.classList.toggle('hidden', e.target.value !== 'custom');
  });
  $('ss-paste-textarea')?.addEventListener('input', updateStaffPastePreview);

  $('btn-ss-clipboard')?.addEventListener('click', async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (!txt) {
        showToast('Clipboard đang trống.');
        return;
      }
      $('ss-paste-textarea').value = txt;
      updateStaffPastePreview();
      showToast('Đã dán từ Clipboard!');
    } catch {
      $('ss-paste-textarea')?.focus();
      showToast('Hãy nhấn giữ vào ô dán bên dưới rồi chọn Dán.');
    }
  });

  $('btn-ss-save-paste')?.addEventListener('click', async () => {
    const errEl = $('ss-paste-err');
    const btn = $('btn-ss-save-paste');
    errEl.classList.add('hidden');
    const rawText = $('ss-paste-textarea').value;
    if (!rawText.trim()) {
      errEl.textContent = 'Vui lòng dán bảng lịch làm việc nhân viên vào ô trên.';
      errEl.classList.remove('hidden');
      return;
    }

    let fallbackWeek = $('ss-fallback-week').value;
    if (fallbackWeek === 'custom') {
      const picked = $('ss-custom-monday').value;
      if (!picked) {
        errEl.textContent = 'Vui lòng chọn ngày thuộc tuần cần áp dụng.';
        errEl.classList.remove('hidden');
        return;
      }
      fallbackWeek = picked;
    }

    btn.disabled = true;
    btn.textContent = 'Đang lưu...';
    try {
      const res = await apiFetch('/api/schedules/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw_text: rawText, fallback_week: fallbackWeek }),
      });
      $('ss-paste-textarea').value = '';
      $('ss-paste-preview').classList.add('hidden');
      $('ss-paste-box').classList.add('hidden');
      showToast(`Đã lưu lịch ${res.schedule.staff_count} nhân viên (${res.schedule.week_label})!`);
      await openStaffSchedule(res.schedule.week_key);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Lưu lịch nhân viên';
    }
  });

  $('btn-delete-ss-week')?.addEventListener('click', async () => {
    if (!ssState.active) return;
    if (!confirm(`Xóa lịch nhân viên "${ssState.active.week_label}"?`)) return;
    try {
      await apiFetch(`/api/schedules/staff?week=${encodeURIComponent(ssState.active.week_key)}`, {
        method: 'DELETE',
      });
      showToast('Đã xóa lịch tuần đã chọn.');
      await openStaffSchedule();
    } catch (err) {
      showToast(err.message);
    }
  });

  $('ss-week-select')?.addEventListener('change', (e) => {
    openStaffSchedule(e.target.value);
  });
  $('ss-dept-filter')?.addEventListener('change', (e) => {
    ssState.deptFilter = e.target.value;
    renderStaffScheduleContent();
  });
  $('ss-search')?.addEventListener('input', (e) => {
    ssState.search = e.target.value || '';
    renderStaffScheduleContent();
  });
  document.querySelectorAll('#ss-mode-toggle .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ssState.viewMode = btn.dataset.mode;
      document.querySelectorAll('#ss-mode-toggle .ops-seg-btn').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderStaffScheduleContent();
    });
  });
  document.querySelectorAll('#ss-day-chips .ops-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      ssState.dayFilter = chip.dataset.day;
      document.querySelectorAll('#ss-day-chips .ops-chip').forEach((c) =>
        c.classList.toggle('active', c === chip)
      );
      renderStaffScheduleContent();
    });
  });

  /* ==========================================================================
   * 2. ĐĂNG KÝ CA & XEM LỊCH TỔNG PG (CẢ 3 VAI TRÒ; QUẢN LÝ DS: ADMIN + CAN_POST)
   * ========================================================================== */
  const PG_SHIFT_OPTIONS = [
    { val: 'SÁNG', label: 'SÁNG', gio: '8h-16h', cls: 'sh-sang' },
    { val: 'CHIỀU', label: 'CHIỀU', gio: '15h-20h', cls: 'sh-chieu' },
    { val: 'GÃY ( SÁNG VS CHIỀU)', label: 'GÃY', gio: '8h-20h', cls: 'sh-gay' },
    { val: 'OFF', label: 'OFF', gio: 'Nghỉ', cls: 'sh-off' },
    { val: 'ST #', label: 'ST #', gio: 'ST khác', cls: 'sh-st' },
  ];

  const pgState = {
    subtab: 'register',
    staff: [],
    weeks: [],
    canManage: false,
    canDelete: false,
    regWeekKind: 'current',
    regDraft: ['', '', '', '', '', '', ''],
    regDraftGio: ['', '', '', '', '', '', ''],
    teamWeekKind: 'current',
    teamDayFilter: 'all',
    teamSearch: '',
  };

  function getPGWeek(kind) {
    return pgState.weeks.find((w) => w.kind === kind) || pgState.weeks[0] || null;
  }

  function normalizePGShiftVal(raw) {
    const up = String(raw || '').trim().toUpperCase();
    if (!up) return '';
    if (up === 'SÁNG' || up === 'SANG') return 'SÁNG';
    if (up === 'CHIỀU' || up === 'CHIEU') return 'CHIỀU';
    if (up.includes('GÃY') || up.includes('GAY')) return 'GÃY ( SÁNG VS CHIỀU)';
    if (up === 'OFF') return 'OFF';
    if (up.startsWith('ST')) return 'ST #';
    return raw;
  }

  function showPGAlert(msg, isError = false) {
    const box = $('pg-reg-alert');
    if (!box) return;
    box.className = `alert ${isError ? 'alert-error' : 'alert-success'}`;
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function switchPGSubtab(tab) {
    if (tab === 'manage' && !pgState.canManage) tab = 'register';
    pgState.subtab = tab;
    document.querySelectorAll('#pg-subtabs .ord-subtab').forEach((b) =>
      b.classList.toggle('active', b.dataset.pgtab === tab)
    );
    $('pg-panel-register')?.classList.toggle('hidden', tab !== 'register');
    $('pg-panel-team')?.classList.toggle('hidden', tab !== 'team');
    $('pg-panel-manage')?.classList.toggle('hidden', tab !== 'manage');
    if (tab === 'team') renderPGTeamSchedule();
    if (tab === 'manage') renderPGManageTable();
  }

  async function openPGSchedule() {
    try {
      const data = await apiFetch('/api/pg/schedule');
      pgState.staff = data.staff || [];
      pgState.weeks = data.weeks || [];
      pgState.canManage = Boolean(data.can_manage_staff);
      pgState.canDelete = Boolean(data.can_delete_staff);
      pgState.isPGManager = Boolean(data.is_pg_manager) || state.user?.role === 'pg_manager';
      pgState.registrationLock = data.registration_lock || { locked: false, locked_by_name: '', locked_at: 0 };

      $('pg-tab-manage')?.classList.toggle('hidden', !pgState.canManage);
      if ($('pg-total-badge')) $('pg-total-badge').textContent = String(pgState.staff.length);

      renderPGRegisterSection();
      renderPGTeamSchedule();
      renderPGManageTable();
      switchPGSubtab(pgState.subtab);
    } catch (err) {
      showToast(err.message);
    }
  }

  function isPGRegLockedForCurrentUser() {
    return Boolean(pgState.registrationLock?.locked) && !pgState.isPGManager;
  }

  function renderPGLockUI() {
    const lock = pgState.registrationLock || { locked: false };
    const isLocked = Boolean(lock.locked);
    const bar = $('pg-lock-bar');
    const banner = $('pg-lock-banner');
    const toggleBtn = $('btn-pg-toggle-lock');
    const titleEl = $('pg-lock-bar-title');
    const descEl = $('pg-lock-bar-desc');

    if (bar) {
      bar.classList.toggle('hidden', !pgState.isPGManager);
      bar.classList.toggle('is-locked', isLocked);
    }
    if (titleEl && descEl && toggleBtn) {
      if (isLocked) {
        titleEl.textContent = '🔒 Đang KHÓA đăng ký lịch PG';
        descEl.textContent = 'Các PG khác không thể đăng ký. Chỉ Quản lý PG mới có quyền sửa lịch.';
        toggleBtn.textContent = '🔓 Mở lại đăng ký';
        toggleBtn.className = 'btn btn-sm btn-primary';
      } else {
        titleEl.textContent = '🔓 Đang mở đăng ký lịch PG';
        descEl.textContent = 'PG có thể tự chọn ca và lưu lịch làm việc.';
        toggleBtn.textContent = '🔒 Khóa đăng ký';
        toggleBtn.className = 'btn btn-sm btn-danger-outline';
      }
    }

    if (banner) {
      if (isLocked && !pgState.isPGManager) {
        const who = lock.locked_by_name ? ` (${lock.locked_by_name})` : '';
        banner.textContent = `🔒 Quản lý PG${who} đã khóa chức năng đăng ký lịch làm việc. Hiện tại chỉ Quản lý PG mới được sửa lịch.`;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }

    const lockedForMe = isPGRegLockedForCurrentUser();
    const copyBtn = $('btn-pg-copy-other');
    const clearBtn = $('btn-pg-clear-week');
    const saveBtn = $('btn-pg-save');
    if (copyBtn) copyBtn.disabled = lockedForMe;
    if (clearBtn) clearBtn.disabled = lockedForMe;
    if (saveBtn) {
      saveBtn.disabled = lockedForMe;
      saveBtn.textContent = lockedForMe ? '🔒 Đã khóa đăng ký lịch' : '✅ Lưu đăng ký ca làm việc';
    }
  }

  function renderPGRegisterSection() {
    renderPGLockUI();
    const wCur = getPGWeek('current');
    const wNext = getPGWeek('next');
    document.querySelectorAll('#pg-week-selector .ops-seg-btn').forEach((btn) => {
      const k = btn.dataset.week;
      btn.classList.toggle('active', k === pgState.regWeekKind);
      if (k === 'current' && wCur) btn.textContent = `📍 Tuần hiện tại (${wCur.khoangNgay})`;
      if (k === 'next' && wNext) btn.textContent = `⏭️ Tuần tiếp theo (${wNext.khoangNgay})`;
    });

    const activeWeek = getPGWeek(pgState.regWeekKind);
    if ($('pg-week-info')) {
      $('pg-week-info').textContent = activeWeek
        ? `Đang đăng ký cho: ${activeWeek.label}`
        : 'Chưa tải được thông tin tuần.';
    }

    const sel = $('pg-reg-select');
    if (!sel) return;
    const prevVal = sel.value || localStorage.getItem('dmx275_pg_reg_name') || '';

    sel.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = pgState.staff.length
      ? `-- Chọn tên PG (${pgState.staff.length} người) --`
      : '-- Chưa có danh sách PG (nhờ Admin/Quản lý thêm PG) --';
    sel.appendChild(opt0);

    for (const p of pgState.staff) {
      const opt = document.createElement('option');
      opt.value = p.ten;
      opt.textContent = p.boPhan ? `${p.ten} (${p.boPhan})` : p.ten;
      sel.appendChild(opt);
    }

    if (prevVal && pgState.staff.some((x) => x.ten === prevVal)) {
      sel.value = prevVal;
    } else if (state.user && (state.user.role === 'guest' || state.user.role === 'pg_manager')) {
      // Tự khớp tên PG nếu tên hiển thị của tài khoản PG trùng danh sách
      const autoMatch = pgState.staff.find(
        (x) => normName(x.ten) === normName(state.user.display_name)
      );
      if (autoMatch) sel.value = autoMatch.ten;
    }

    loadPGDraftFromState();
  }

  function loadPGDraftFromState() {
    const ten = $('pg-reg-select')?.value || '';
    const wk = getPGWeek(pgState.regWeekKind);
    if (!ten || !wk) {
      pgState.regDraft = ['', '', '', '', '', '', ''];
      pgState.regDraftGio = ['', '', '', '', '', '', ''];
      renderPGDaysList();
      return;
    }
    const row = (wk.rows || []).find((r) => normName(r.ten) === normName(ten));
    if (row && Array.isArray(row.days) && row.days.length === 7) {
      pgState.regDraft = row.days.map((d) => normalizePGShiftVal(d.ca));
    pgState.regDraftGio = row.days.map((d, idx) => {
      const ca = pgState.regDraft[idx];
      const opt = PG_SHIFT_OPTIONS.find((o) => o.val === ca);
      if (!ca || ca === 'OFF') return '';
      return (d.gio && String(d.gio).trim()) || (opt ? opt.gio : '');
    });
      pgState.regDraftGio = row.days.map((d, idx) => {
        const ca = pgState.regDraft[idx];
        const opt = PG_SHIFT_OPTIONS.find((o) => o.val === ca);
        if (!ca || ca === 'OFF') return '';
        return (d.gio && String(d.gio).trim()) || (opt ? opt.gio : '');
      });
    } else {
      pgState.regDraft = ['', '', '', '', '', '', ''];
      pgState.regDraftGio = ['', '', '', '', '', '', ''];
    }
    renderPGDaysList();
  }

  function renderPGDaysList() {
    const container = $('pg-days-list');
    const summaryEl = $('pg-reg-summary');
    if (!container || !summaryEl) return;

    const ten = $('pg-reg-select')?.value || '';
    const wk = getPGWeek(pgState.regWeekKind);
    if (!wk || !ten) {
      summaryEl.className = 'ops-pill neutral';
      summaryEl.textContent = '👆 Chọn tên PG ở trên để xem ca hiện có và bấm chọn cho 7 ngày.';
      container.innerHTML = '';
      return;
    }

    let cSang = 0, cChieu = 0, cGay = 0, cOff = 0, cSt = 0, cTrong = 0;
    for (const v of pgState.regDraft) {
      if (v === 'SÁNG') cSang++;
      else if (v === 'CHIỀU') cChieu++;
      else if (v === 'GÃY ( SÁNG VS CHIỀU)') cGay++;
      else if (v === 'OFF') cOff++;
      else if (v === 'ST #') cSt++;
      else cTrong++;
    }
    const tongLam = cSang + cChieu + cGay;
    summaryEl.className = `ops-pill ${cTrong === 0 ? 'ok' : 'warn'}`;
    summaryEl.textContent = `📊 ${ten}: ${tongLam} ngày làm (${cSang} Sáng, ${cChieu} Chiều, ${cGay} Gãy) • ${cOff} OFF${cSt ? ' • ' + cSt + ' ST #' : ''}${cTrong ? ' • Còn ' + cTrong + ' ngày chưa chọn' : ' • Đủ 7/7 ngày'}`;

    container.innerHTML = '';
    const headers = wk.ngayHeaders || [];
    const EDITABLE_TIME_SHIFTS = new Set(['SÁNG', 'CHIỀU', 'GÃY ( SÁNG VS CHIỀU)']);

    for (let d = 0; d < 7; d++) {
      const h = headers[d] || { thuDai: `Ngày ${d + 1}`, ngay: '' };
      const curVal = pgState.regDraft[d] || '';
      const optObj = PG_SHIFT_OPTIONS.find((o) => o.val === curVal);
      const curGio = optObj
        ? (curVal === 'OFF' ? optObj.gio : (pgState.regDraftGio[d] || optObj.gio))
        : '';
      const lockedForMe = isPGRegLockedForCurrentUser();
      const canEditTime = EDITABLE_TIME_SHIFTS.has(curVal) && !lockedForMe;

      const card = document.createElement('div');
      card.className = 'pg-day-card';
      const head = document.createElement('div');
      head.className = 'pg-day-head';

      const daySpan = document.createElement('span');
      daySpan.textContent = `${h.thuDai} (${h.ngay})`;
      head.appendChild(daySpan);

      if (canEditTime && optObj) {
        const timeBtn = document.createElement('button');
        timeBtn.type = 'button';
        timeBtn.className = 'pg-day-time pg-day-time-editable';
        timeBtn.title = 'Bấm để sửa giờ làm';
        timeBtn.innerHTML = `${escapeHtml(optObj.label)} • <strong>${escapeHtml(curGio)}</strong> <span class="pg-time-edit-ic">✎</span>`;
        timeBtn.addEventListener('click', () => {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.className = 'pg-time-edit-input';
          inp.maxLength = 30;
          inp.value = curGio;
          inp.placeholder = optObj.gio;
          let committed = false;
          const commit = () => {
            if (committed) return;
            committed = true;
            const next = inp.value.trim().slice(0, 30);
            pgState.regDraftGio[d] = next || optObj.gio;
            renderPGDaysList();
          };
          inp.addEventListener('blur', commit);
          inp.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              commit();
            } else if (ev.key === 'Escape') {
              committed = true;
              renderPGDaysList();
            }
          });
          timeBtn.replaceWith(inp);
          inp.focus();
          inp.select();
        });
        head.appendChild(timeBtn);
      } else {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'pg-day-time';
        timeSpan.textContent = optObj ? `${optObj.label} • ${curGio}` : 'Chưa chọn';
        head.appendChild(timeSpan);
      }

      card.appendChild(head);

      const wrap = document.createElement('div');
      wrap.className = 'pg-shift-btns';
      for (const opt of PG_SHIFT_OPTIONS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `pg-shift-btn ${opt.cls}${curVal === opt.val ? ' active' : ''}`;
        b.textContent = opt.label;
        if (lockedForMe) b.disabled = true;
        b.addEventListener('click', () => {
          if (isPGRegLockedForCurrentUser()) return;
          if (pgState.regDraft[d] === opt.val) {
            pgState.regDraft[d] = '';
            pgState.regDraftGio[d] = '';
          } else {
            pgState.regDraft[d] = opt.val;
            pgState.regDraftGio[d] = opt.val === 'OFF' ? '' : opt.gio;
          }
          renderPGDaysList();
        });
        wrap.appendChild(b);
      }
      card.appendChild(wrap);
      container.appendChild(card);
    }
  }

  function pillInfoForPG(day) {
    const ca = normalizePGShiftVal(day && day.ca);
    if (!ca) return { text: '—', gio: '', cls: 'sp-off', sang: false, chieu: false, off: true };
    if (ca === 'SÁNG') return { text: 'SÁNG', gio: day.gio || '8h-16h', cls: 'sp-sang', sang: true, chieu: false, off: false };
    if (ca === 'CHIỀU') return { text: 'CHIỀU', gio: day.gio || '15h-20h', cls: 'sp-chieu', sang: false, chieu: true, off: false };
    if (ca === 'GÃY ( SÁNG VS CHIỀU)') return { text: 'GÃY', gio: day.gio || '8h-20h', cls: 'sp-gay', sang: true, chieu: true, off: false };
    if (ca === 'OFF') return { text: 'OFF', gio: '', cls: 'sp-off', sang: false, chieu: false, off: true };
    if (ca === 'ST #') return { text: 'ST #', gio: day.gio || 'ST khác', cls: 'sp-st', sang: false, chieu: false, off: true };
    return { text: ca, gio: day.gio || '', cls: 'sp-sang', sang: false, chieu: false, off: false };
  }

  function renderPGTeamSchedule() {
    const box = $('pg-team-content');
    const labelEl = $('pg-team-week-label');
    const hcEl = $('pg-team-headcount');
    if (!box || !labelEl || !hcEl) return;

    const wCur = getPGWeek('current');
    const wNext = getPGWeek('next');
    document.querySelectorAll('#pg-team-week-bar .ops-seg-btn').forEach((b) => {
      const k = b.dataset.tweek;
      b.classList.toggle('active', k === pgState.teamWeekKind);
      if (k === 'current' && wCur) b.textContent = `📍 Tuần hiện tại (${wCur.khoangNgay})`;
      if (k === 'next' && wNext) b.textContent = `⏭️ Tuần tiếp theo (${wNext.khoangNgay})`;
    });

    const wk = getPGWeek(pgState.teamWeekKind);
    if (!wk || !Array.isArray(wk.rows) || !wk.rows.length) {
      labelEl.textContent = 'Chưa có danh sách PG.';
      hcEl.classList.add('hidden');
      box.innerHTML = '<div class="empty-state">Chưa có danh sách PG trong hệ thống.</div>';
      return;
    }

    const headers = wk.ngayHeaders || [];
    document.querySelectorAll('#pg-team-day-chips .ops-chip').forEach((chip) => {
      const d = chip.dataset.day;
      chip.classList.toggle('active', d === pgState.teamDayFilter);
      if (d !== 'all') {
        const idx = Number(d);
        if (headers[idx]) chip.textContent = headers[idx].label || headers[idx].thu;
      }
    });

    labelEl.textContent = `📅 Lịch tổng ${wk.rows.length} PG • ${wk.label}`;

    hcEl.classList.remove('hidden');
    hcEl.innerHTML = headers
      .map((h, dIdx) => {
        let s = 0, t = 0;
        for (const r of wk.rows) {
          const info = pillInfoForPG(r.days[dIdx]);
          if (info.sang) s++;
          if (info.chieu) t++;
        }
        return (
          `<div class="hc-cell">` +
            `<div class="hc-day">${escapeHtml(h.thu)}</div>` +
            `<div class="${s >= 10 ? 'hc-ok' : 'hc-warn'}">S:${s}</div>` +
            `<div class="${t >= 10 ? 'hc-ok' : 'hc-warn'}">T:${t}</div>` +
          `</div>`
        );
      })
      .join('');

    const q = normSearchStr(pgState.teamSearch.trim());
    const filtered = wk.rows.filter(
      (r) => !q || normSearchStr(r.ten).includes(q) || normSearchStr(r.nganh).includes(q)
    );
    if (!filtered.length) {
      box.innerHTML = '<div class="empty-state">Không tìm thấy PG khớp từ khóa.</div>';
      return;
    }

    if (pgState.teamDayFilter === 'all') {
      let html = `<div class="matrix-wrap"><table class="matrix-table"><thead><tr><th class="sticky-col">PG (${filtered.length})</th>`;
      for (const h of headers) html += `<th>${escapeHtml(h.label || h.thu)}</th>`;
      html += '</tr></thead><tbody>';
      filtered.forEach((r, i) => {
        html += `<tr><td class="sticky-col"><div class="staff-cell-name">${i + 1}. ${escapeHtml(r.ten)}</div><div class="staff-cell-dept">${escapeHtml(r.nganh)}</div></td>`;
        for (let d = 0; d < 7; d++) {
          const info = pillInfoForPG(r.days[d]);
          html += `<td><span class="shift-pill ${info.cls}">${escapeHtml(info.text)}</span>${info.gio ? `<span class="shift-subtime">${escapeHtml(info.gio)}</span>` : ''}</td>`;
        }
        html += '</tr>';
      });
      html += '</tbody></table></div>';
      box.innerHTML = html;
    } else {
      const dIdx = Number(pgState.teamDayFilter);
      const sorted = filtered
        .slice()
        .sort((a, b) => Number(pillInfoForPG(a.days[dIdx]).off) - Number(pillInfoForPG(b.days[dIdx]).off));
      let html = '<div class="day-card-list">';
      sorted.forEach((r, i) => {
        const info = pillInfoForPG(r.days[dIdx]);
        html +=
          `<div class="day-staff-row">` +
            `<div class="day-staff-left"><div class="staff-cell-name">${i + 1}. ${escapeHtml(r.ten)}</div><div class="staff-cell-dept">${escapeHtml(r.nganh)}</div></div>` +
            `<div class="day-staff-right"><span class="shift-pill ${info.cls}">${escapeHtml(info.text)}</span>${info.gio ? `<span class="shift-subtime">${escapeHtml(info.gio)}</span>` : ''}</div>` +
          `</div>`;
      });
      html += '</div>';
      box.innerHTML = html;
    }
  }

  function renderPGManageTable() {
    const tbody = $('pg-manage-tbody');
    if (!tbody || !pgState.canManage) return;
    if (!pgState.staff.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center;padding:18px">Chưa có PG nào. Hãy thêm PG ở biểu mẫu phía trên.</td></tr>';
      return;
    }
    tbody.innerHTML = pgState.staff
      .map(
        (p, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${escapeHtml(p.ten)}</strong></td>
          <td>${escapeHtml(p.boPhan || '')}</td>
          <td>${
            pgState.canDelete
              ? `<button type="button" class="btn btn-danger-outline btn-sm" data-del-pg="${p.id}" data-pg-name="${escapeHtml(p.ten)}">Xóa</button>`
              : '<span class="muted">Chỉ Admin</span>'
          }</td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('button[data-del-pg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm(`Gỡ PG "${btn.dataset.pgName}" khỏi danh sách hiện tại?`)) return;
        try {
          const data = await apiFetch(`/api/pg/staff?id=${btn.dataset.delPg}`, { method: 'DELETE' });
          pgState.staff = data.staff || [];
          pgState.weeks = data.weeks || [];
          if ($('pg-total-badge')) $('pg-total-badge').textContent = String(pgState.staff.length);
          renderPGRegisterSection();
          renderPGTeamSchedule();
          renderPGManageTable();
          showToast(`Đã gỡ PG ${btn.dataset.pgName}.`);
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  $('btn-pg-toggle-lock')?.addEventListener('click', async () => {
    if (!pgState.isPGManager) return;
    const nextLocked = !Boolean(pgState.registrationLock?.locked);
    const confirmMsg = nextLocked
      ? 'Khóa chức năng đăng ký lịch PG? Sau khi khóa, chỉ Quản lý PG mới sửa được lịch.'
      : 'Mở lại chức năng đăng ký lịch PG cho mọi người?';
    if (!confirm(confirmMsg)) return;
    const btn = $('btn-pg-toggle-lock');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/pg/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locked: nextLocked }),
      });
      pgState.registrationLock = res.registration_lock || { locked: nextLocked };
      renderPGRegisterSection();
      showToast(nextLocked ? '🔒 Đã khóa đăng ký lịch PG.' : '🔓 Đã mở lại đăng ký lịch PG.');
    } catch (err) {
      showToast(err.message || 'Không thể cập nhật trạng thái khóa.');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.querySelectorAll('#pg-subtabs .ord-subtab').forEach((btn) => {
    btn.addEventListener('click', () => switchPGSubtab(btn.dataset.pgtab));
  });
  $('btn-pg-reload')?.addEventListener('click', () => openPGSchedule());

  document.querySelectorAll('#pg-week-selector .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      pgState.regWeekKind = btn.dataset.week;
      $('pg-reg-alert')?.classList.add('hidden');
      renderPGRegisterSection();
    });
  });

  $('pg-reg-select')?.addEventListener('change', (e) => {
    if (e.target.value) localStorage.setItem('dmx275_pg_reg_name', e.target.value);
    $('pg-reg-alert')?.classList.add('hidden');
    loadPGDraftFromState();
  });

  $('btn-pg-copy-other')?.addEventListener('click', () => {
    const ten = $('pg-reg-select')?.value || '';
    if (!ten) {
      showPGAlert('Vui lòng chọn tên PG trước khi sao chép.', true);
      return;
    }
    const other = getPGWeek(pgState.regWeekKind === 'current' ? 'next' : 'current');
    const row = other && (other.rows || []).find((r) => normName(r.ten) === normName(ten));
    if (!row || !row.days || !row.days.some((d) => d.ca)) {
      showPGAlert(`Tuần còn lại chưa có lịch của ${ten} để sao chép.`, true);
      return;
    }
    pgState.regDraft = row.days.map((d) => normalizePGShiftVal(d.ca));
    renderPGDaysList();
    showPGAlert(`Đã sao chép lịch 7 ngày của ${ten} từ ${other.badge}. Bấm "Lưu đăng ký ca làm việc" để lưu!`, false);
  });

  $('btn-pg-clear-week')?.addEventListener('click', () => {
    pgState.regDraft = ['', '', '', '', '', '', ''];
    pgState.regDraftGio = ['', '', '', '', '', '', ''];
    renderPGDaysList();
  });

  $('btn-pg-save')?.addEventListener('click', async () => {
    $('pg-reg-alert')?.classList.add('hidden');
    const ten = $('pg-reg-select')?.value || '';
    const wk = getPGWeek(pgState.regWeekKind);
    if (!ten) {
      showPGAlert('Vui lòng chọn tên PG trước khi lưu.', true);
      return;
    }
    if (!wk) {
      showPGAlert('Chưa tải được thông tin tuần. Hãy bấm Tải lại.', true);
      return;
    }

    const btn = $('btn-pg-save');
    btn.disabled = true;
    btn.textContent = '⏳ Đang lưu đăng ký ca...';
    try {
      const res = await apiFetch('/api/pg/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          week_key: wk.weekKey,
          staff_name: ten,
          shifts: pgState.regDraft.map((ca, idx) => ({ ca, gio: pgState.regDraftGio[idx] || '' })),
        }),
      });
      pgState.staff = res.staff || pgState.staff;
      pgState.weeks = res.weeks || pgState.weeks;
      renderPGRegisterSection();
      renderPGTeamSchedule();
      showPGAlert(`✅ Đã lưu lịch làm việc cho ${ten} (${wk.label}) lúc ${formatDate(res.updated_at)}!`, false);
      showToast(`Đã lưu lịch ca cho ${ten}.`);
    } catch (err) {
      showPGAlert(`Lưu thất bại: ${err.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '✅ Lưu đăng ký ca làm việc';
    }
  });

  document.querySelectorAll('#pg-team-week-bar .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      pgState.teamWeekKind = btn.dataset.tweek;
      renderPGTeamSchedule();
    });
  });
  document.querySelectorAll('#pg-team-day-chips .ops-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      pgState.teamDayFilter = chip.dataset.day;
      renderPGTeamSchedule();
    });
  });
  $('pg-team-search')?.addEventListener('input', (e) => {
    pgState.teamSearch = e.target.value || '';
    renderPGTeamSchedule();
  });

  $('pg-add-single-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('pg-new-name').value.trim();
    const department = $('pg-new-dept').value.trim();
    if (!name) return;
    try {
      const res = await apiFetch('/api/pg/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, department }),
      });
      e.target.reset();
      pgState.staff = res.staff || [];
      pgState.weeks = res.weeks || [];
      if ($('pg-total-badge')) $('pg-total-badge').textContent = String(pgState.staff.length);
      renderPGRegisterSection();
      renderPGTeamSchedule();
      renderPGManageTable();
      showToast(`Đã thêm PG ${name}.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-pg-bulk-add')?.addEventListener('click', async () => {
    const bulkText = $('pg-bulk-text').value.trim();
    if (!bulkText) {
      showToast('Hãy nhập danh sách PG trước.');
      return;
    }
    try {
      const res = await apiFetch('/api/pg/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bulk_text: bulkText }),
      });
      $('pg-bulk-text').value = '';
      pgState.staff = res.staff || [];
      pgState.weeks = res.weeks || [];
      if ($('pg-total-badge')) $('pg-total-badge').textContent = String(pgState.staff.length);
      renderPGRegisterSection();
      renderPGTeamSchedule();
      renderPGManageTable();
      showToast(`Đã thêm/cập nhật ${res.added_count} PG.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  /* ==========================================================================
   * 3. CHECK-IN PHÁT TỜ RƠI (CLOUDFLARE D1 + R2)
   * ========================================================================== */
  const ciState = {
    subtab: 'form',
    guestOnlyPG: false,
    group: 'PG',
    staff: { pg: [], nv: [] },
    history: [],
    schedule: null,
    historyFilter: 'all',
    selectedRoute: localStorage.getItem('dmx275_ci_route') || 'Tuyến 1',
    lat: null,
    lng: null,
    accuracy: 0,
    photoBlob: null,
    photoPreviewUrl: '',
  };

  function showCIAlert(msg, isError = false) {
    const box = $('ci-alert');
    if (!box) return;
    box.className = `alert ${isError ? 'alert-error' : 'alert-success'}`;
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function switchCISubtab(tab) {
    ciState.subtab = tab;
    document.querySelectorAll('#ci-subtabs .coupon-tab').forEach((b) =>
      b.classList.toggle('active', b.dataset.citab === tab)
    );
    $('ci-panel-form')?.classList.toggle('hidden', tab !== 'form');
    $('ci-panel-history')?.classList.toggle('hidden', tab !== 'history');
    if (tab === 'history') renderCIHistory();
  }

  async function openCheckin() {
    try {
      const data = await apiFetch('/api/checkins');
      ciState.guestOnlyPG = Boolean(data.guest_only_pg) || state.user?.role === 'guest' || state.user?.role === 'pg_manager';
      ciState.staff = data.staff || { pg: [], nv: [] };
      ciState.history = data.history || [];
      ciState.schedule = data.schedule || null;

      if (ciState.guestOnlyPG) {
        ciState.group = 'PG';
      } else {
        const saved = localStorage.getItem('dmx275_ci_group');
        ciState.group = saved === 'NV' ? 'NV' : 'PG';
      }

      // Ẩn hoàn toàn nút chuyển sang Nhân viên khi là tài khoản Khách (PG)
      $('ci-group-selector')?.classList.toggle('hidden', ciState.guestOnlyPG);
      if ($('ci-count-pg')) $('ci-count-pg').textContent = String(ciState.staff.pg.length);
      if ($('ci-count-nv')) $('ci-count-nv').textContent = String(ciState.staff.nv.length);
      if ($('ci-history-count')) $('ci-history-count').textContent = String(ciState.history.length);

      applyCIGroupUI();
      renderCIHistory();
      switchCISubtab(ciState.subtab);
    } catch (err) {
      showToast(err.message);
    }
  }

  function getSelectedCIStaff() {
    const sel = $('ci-staff-select')?.value || '';
    if (sel === '__OTHER__') {
      return {
        hoTen: ($('ci-staff-custom')?.value || '').trim(),
        nhom: ciState.guestOnlyPG ? 'PG' : ciState.group,
        boPhan: ciState.group === 'PG' ? 'PG' : 'NV Siêu thị',
      };
    }
    const list = ciState.group === 'PG' ? ciState.staff.pg : ciState.staff.nv;
    const found = list.find((x) => x.ten === sel);
    return {
      hoTen: found ? found.ten : sel,
      nhom: ciState.guestOnlyPG ? 'PG' : ciState.group,
      boPhan: found ? found.boPhan : '',
    };
  }

  function applyCIGroupUI() {
    document.querySelectorAll('#ci-group-selector .ops-seg-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.group === ciState.group)
    );
    const select = $('ci-staff-select');
    if (!select) return;
    const list = ciState.group === 'PG' ? ciState.staff.pg : ciState.staff.nv;
    const savedName = localStorage.getItem(`dmx275_ci_name_${ciState.group}`) || '';

    select.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = list.length
      ? `-- Chọn tên ${ciState.group} (${list.length} người) --`
      : '-- Nhập tên thủ công bên dưới --';
    select.appendChild(opt0);

    for (const p of list) {
      const opt = document.createElement('option');
      opt.value = p.ten;
      opt.textContent = p.boPhan ? `${p.ten} (${p.boPhan})` : p.ten;
      select.appendChild(opt);
    }

    const optOther = document.createElement('option');
    optOther.value = '__OTHER__';
    optOther.textContent = '✏️ Tên khác (tự nhập tay)...';
    select.appendChild(optOther);

    if (savedName && list.some((x) => x.ten === savedName)) {
      select.value = savedName;
      $('ci-staff-custom-wrap')?.classList.add('hidden');
    } else if (!list.length) {
      select.value = '__OTHER__';
      $('ci-staff-custom-wrap')?.classList.remove('hidden');
    } else {
      $('ci-staff-custom-wrap')?.classList.add('hidden');
    }

    updateCIStaffMeta();
  }

  function selectCIRouteByName(routeName) {
    if (!routeName) return;
    const chips = Array.from(document.querySelectorAll('#ci-route-chips .ops-chip'));
    let matched = chips.find((c) => normName(c.dataset.route) === normName(routeName));
    if (!matched) {
      const m = String(routeName).match(/tuy[eêế]n\s*(\d+)/i);
      if (m) matched = chips.find((c) => c.dataset.route === `Tuyến ${m[1]}`);
    }
    if (matched) {
      chips.forEach((c) => c.classList.remove('active'));
      matched.classList.add('active');
      ciState.selectedRoute = matched.dataset.route;
      localStorage.setItem('dmx275_ci_route', ciState.selectedRoute);
    }
  }

  function updateCIStaffMeta() {
    const info = getSelectedCIStaff();
    const metaEl = $('ci-staff-meta');
    if (metaEl) {
      metaEl.textContent = info.hoTen
        ? `Đang chọn: ${info.hoTen} • ${info.nhom}${info.boPhan ? ' (' + info.boPhan + ')' : ''}`
        : '';
    }
    renderCIScheduleBox(info);
  }

  function renderCIScheduleBox(info) {
    const box = $('ci-schedule-box');
    if (!box) return;
    const tenKey = normName(info.hoTen);
    const sched = ciState.schedule;
    if (!tenKey || !sched || !Array.isArray(sched.cacPhanCong) || !sched.cacPhanCong.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    const tuyenMap = {};
    for (const t of sched.cacTuyen || []) tuyenMap[String(t.id || '')] = t;

    const mySlots = sched.cacPhanCong.filter((o) => {
      const allNames = [...(o.danhSachPG || []), ...(ciState.guestOnlyPG ? [] : o.danhSachNV || [])];
      return allNames.some((n) => {
        const k = normName(n);
        return k && (k === tenKey || k.includes(tenKey) || tenKey.includes(k));
      });
    });

    if (!mySlots.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    let html = `<div class="schedule-head">📅 Tuyến phát tờ rơi được phân công (${mySlots.length} buổi)</div>`;
    for (const slot of mySlots) {
      const tObj = tuyenMap[String(slot.tuyenId || '')] || {};
      const routeTitle = slot.tenTuyen || tObj.ten || 'Tuyến phát tờ rơi';
      const m = routeTitle.match(/tuy[eêế]n\s*(\d+)/i);
      const shortRoute = m ? `Tuyến ${m[1]}` : routeTitle;
      const khungGio = slot.buoi === 'Sáng' ? '07:00–09:00' : '16:30–18:30';
      const safeMapUrl = safeHttpUrl(tObj.googleMapsUrl);
      const firstStop = (Array.isArray(tObj.cacDiemMucTieu) && tObj.cacDiemMucTieu[0]?.ten) || '';

      html +=
        `<div class="schedule-item">` +
          `<div class="schedule-top"><strong>🗓️ ${escapeHtml(slot.thuTen || '')} • ${escapeHtml(slot.buoi || '')} (${khungGio})</strong></div>` +
          `<div class="schedule-route">🛣️ ${escapeHtml(routeTitle)}</div>` +
          `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">` +
            (safeMapUrl ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(safeMapUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Dẫn đường ↗</a>` : '') +
            `<button type="button" class="btn btn-primary btn-sm" data-pick-route="${escapeHtml(shortRoute)}" data-pick-stop="${escapeHtml(firstStop)}">📍 Chọn ${escapeHtml(shortRoute)}</button>` +
          `</div>` +
        `</div>`;
    }

    box.innerHTML = html;
    box.classList.remove('hidden');
    box.querySelectorAll('button[data-pick-route]').forEach((b) => {
      b.addEventListener('click', () => {
        selectCIRouteByName(b.dataset.pickRoute);
        if (b.dataset.pickStop && !$('ci-location-name').value.trim()) {
          $('ci-location-name').value = b.dataset.pickStop;
        }
      });
    });
  }

  function parseCoordsFromText(raw) {
    let txt = raw || '';
    try {
      txt = decodeURIComponent(txt);
    } catch {}
    const patterns = [
      /!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/,
      /[?&](?:q|query|ll|center|destination)=(-?\d{1,2}\.\d{3,})[,\s+]+(-?\d{1,3}\.\d{3,})/,
      /@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/,
      /(-?\d{1,2}\.\d{4,})\s*[,;\s]\s*(-?\d{1,3}\.\d{4,})/,
    ];
    for (const re of patterns) {
      const m = txt.match(re);
      if (m) {
        const lat = parseFloat(m[1]);
        const lng = parseFloat(m[2]);
        if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
      }
    }
    return null;
  }

  function updateCIGpsUI(lat, lng, acc, customLink) {
    ciState.lat = lat;
    ciState.lng = lng;
    ciState.accuracy = acc || 0;

    const statusEl = $('ci-gps-status');
    const linkEl = $('ci-gps-link');
    if (lat !== null && lng !== null) {
      const accText = acc > 0 ? ` (sai số ±${Math.round(acc)}m)` : '';
      statusEl.className = 'ops-pill ok';
      statusEl.textContent = `🟢 Đã lấy GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)}${accText}`;
      linkEl.href = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
      linkEl.classList.remove('hidden');
    } else if (safeHttpUrl(customLink)) {
      statusEl.className = 'ops-pill warn';
      statusEl.textContent = '📍 Đã nhận link Google Maps hợp lệ.';
      linkEl.href = safeHttpUrl(customLink);
      linkEl.classList.remove('hidden');
    } else {
      statusEl.className = 'ops-pill neutral';
      statusEl.textContent = 'Chưa lấy tọa độ. Bấm “📍 Lấy vị trí GPS ngay” khi tới điểm phát.';
      linkEl.classList.add('hidden');
    }
  }

  function processCIPhoto(file) {
    if (!file) return;
    $('ci-photo-meta').textContent = '⏳ Đang nén ảnh & đóng dấu thời gian/GPS...';

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 1280;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (Math.max(w, h) > maxSide) {
          const ratio = maxSide / Math.max(w, h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);

        const info = getSelectedCIStaff();
        const line1 = `DMX CHECK-IN • ${info.hoTen || 'Nhân sự'} (${info.nhom}) • ${formatNowVN()}`;
        const gpsStr =
          ciState.lat !== null && ciState.lng !== null
            ? `GPS: ${ciState.lat.toFixed(6)}, ${ciState.lng.toFixed(6)} • ${ciState.selectedRoute}`
            : `${ciState.selectedRoute} • ${$('ci-location-name').value.trim() || 'Minh chứng phát tờ rơi'}`;

        const fontSize = Math.max(18, Math.round(w * 0.025));
        const padX = Math.round(fontSize * 0.8);
        const barH = Math.round(fontSize * 3.1);
        ctx.fillStyle = 'rgba(7, 25, 56, 0.75)';
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = '#FFD400';
        ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillText(line1, padX, h - barH + Math.round(fontSize * 1.25), w - padX * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `600 ${Math.round(fontSize * 0.88)}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillText(gpsStr, padX, h - Math.round(fontSize * 0.55), w - padX * 2);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              $('ci-photo-meta').textContent = '⚠️ Không xử lý được ảnh. Hãy thử chụp lại.';
              return;
            }
            if (ciState.photoPreviewUrl) URL.revokeObjectURL(ciState.photoPreviewUrl);
            ciState.photoBlob = blob;
            ciState.photoPreviewUrl = URL.createObjectURL(blob);
            $('ci-photo-preview').src = ciState.photoPreviewUrl;
            $('ci-photo-preview').classList.remove('hidden');
            $('ci-photo-placeholder').classList.add('hidden');
            const kb = Math.round(blob.size / 1024);
            $('ci-photo-meta').textContent = `✅ Ảnh sẵn sàng (${w}×${h}px • ~${kb} KB • đã đóng dấu giờ & GPS)`;
          },
          'image/jpeg',
          0.82
        );
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  function renderCIHistory() {
    const box = $('ci-history-list');
    if (!box) return;
    const myName = normName(getSelectedCIStaff().hoTen);
    const list =
      ciState.historyFilter === 'mine' && myName
        ? ciState.history.filter((x) => normName(x.ho_ten) === myName)
        : ciState.history;

    if (!list.length) {
      box.innerHTML = '<div class="empty-state">Chưa có lượt check-in nào trong mục này.</div>';
      return;
    }

    const isAdmin = state.user?.role === 'admin';
    box.innerHTML = '';
    list.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'ci-history-item';

      const img = document.createElement('img');
      img.className = 'ci-history-thumb';
      img.src = item.image_url || '/icon-192.png';
      img.alt = item.ho_ten || 'Ảnh check-in';
      img.loading = 'lazy';
      if (item.image_url) {
        img.addEventListener('click', () => {
          openLightbox(
            [{ url: item.image_url, filename: `checkin-${item.id}.jpg` }],
            0
          );
        });
      }

      const body = document.createElement('div');
      body.className = 'ci-history-body';
      const safeMap = safeHttpUrl(item.link_maps);
      body.innerHTML =
        `<div class="ci-history-name">#${list.length - idx} ${escapeHtml(item.ho_ten)} <span class="tag">${escapeHtml(item.nhom)}</span></div>` +
        `<div class="muted" style="font-size:0.8rem">🕒 ${escapeHtml(formatDate(item.created_at))} • 🛣️ ${escapeHtml(item.tuyen)}</div>` +
        `<div style="font-size:0.86rem;margin-top:2px">📍 ${escapeHtml(item.dia_diem || '')}</div>` +
        (item.ghi_chu ? `<div class="muted" style="font-size:0.8rem">💬 ${escapeHtml(item.ghi_chu)}</div>` : '') +
        `<div class="ci-history-links">` +
          (safeMap ? `<a href="${escapeHtml(safeMap)}" target="_blank" rel="noopener noreferrer">🗺️ Google Maps ↗</a>` : '') +
          (isAdmin ? `<button type="button" class="btn btn-danger-outline btn-sm" data-del-ci="${item.id}" style="padding:2px 8px;font-size:0.74rem">Xóa</button>` : '') +
        `</div>`;

      card.appendChild(img);
      card.appendChild(body);
      box.appendChild(card);
    });

    box.querySelectorAll('button[data-del-ci]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Xóa lượt check-in này?')) return;
        try {
          await apiFetch(`/api/checkins?id=${btn.dataset.delCi}`, { method: 'DELETE' });
          showToast('Đã xóa lượt check-in.');
          await openCheckin();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  document.querySelectorAll('#ci-subtabs .coupon-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchCISubtab(btn.dataset.citab));
  });

  document.querySelectorAll('#ci-group-selector .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (ciState.guestOnlyPG) return;
      ciState.group = btn.dataset.group;
      localStorage.setItem('dmx275_ci_group', ciState.group);
      applyCIGroupUI();
    });
  });

  $('ci-staff-select')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === '__OTHER__') {
      $('ci-staff-custom-wrap')?.classList.remove('hidden');
      $('ci-staff-custom')?.focus();
    } else {
      $('ci-staff-custom-wrap')?.classList.add('hidden');
      if (val) localStorage.setItem(`dmx275_ci_name_${ciState.group}`, val);
    }
    updateCIStaffMeta();
    renderCIHistory();
  });
  $('ci-staff-custom')?.addEventListener('input', updateCIStaffMeta);

  document.querySelectorAll('#ci-route-chips .ops-chip').forEach((chip) => {
    if (chip.dataset.route === ciState.selectedRoute) {
      document.querySelectorAll('#ci-route-chips .ops-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
    }
    chip.addEventListener('click', () => {
      document.querySelectorAll('#ci-route-chips .ops-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      ciState.selectedRoute = chip.dataset.route;
      localStorage.setItem('dmx275_ci_route', ciState.selectedRoute);
    });
  });

  $('btn-ci-gps')?.addEventListener('click', () => {
    $('ci-alert')?.classList.add('hidden');
    if (!navigator.geolocation) {
      showCIAlert('Trình duyệt không hỗ trợ GPS. Hãy dán link vị trí từ Google Maps.', true);
      return;
    }
    const btn = $('btn-ci-gps');
    btn.disabled = true;
    btn.textContent = '⏳ Đang định vị...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        btn.textContent = '📍 Lấy lại GPS';
        const { latitude, longitude, accuracy } = pos.coords;
        $('ci-maps-input').value = `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
        updateCIGpsUI(latitude, longitude, accuracy, '');
      },
      (err) => {
        btn.disabled = false;
        btn.textContent = '📍 Lấy vị trí GPS ngay';
        const statusEl = $('ci-gps-status');
        statusEl.className = 'ops-pill warn';
        statusEl.textContent =
          err.code === 1
            ? '⚠️ Bạn đã từ chối quyền Vị trí. Hãy bật Định vị cho Safari/Chrome hoặc dán link Google Maps.'
            : `⚠️ Chưa bắt được GPS (${err.message}). Hãy thử ra ngoài trời hoặc dán link Google Maps.`;
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

  $('btn-ci-paste-maps')?.addEventListener('click', async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        showToast('Clipboard đang trống.');
        return;
      }
      $('ci-maps-input').value = clip;
      handleCIMapsInput();
    } catch {
      $('ci-maps-input')?.focus();
      showToast('Hãy chạm giữ vào ô Link Google Maps rồi bấm Dán.');
    }
  });

  function handleCIMapsInput() {
    const val = ($('ci-maps-input')?.value || '').trim();
    if (!val) return;
    const parsed = parseCoordsFromText(val);
    if (parsed) updateCIGpsUI(parsed.lat, parsed.lng, 0, val);
    else if (safeHttpUrl(val)) updateCIGpsUI(null, null, 0, val);
  }
  $('ci-maps-input')?.addEventListener('change', handleCIMapsInput);
  $('ci-maps-input')?.addEventListener('blur', handleCIMapsInput);

  $('ci-camera-input')?.addEventListener('change', (e) => processCIPhoto(e.target.files?.[0]));
  $('ci-gallery-input')?.addEventListener('change', (e) => processCIPhoto(e.target.files?.[0]));

  document.querySelectorAll('#ci-history-filter .ops-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ciState.historyFilter = btn.dataset.filter;
      document.querySelectorAll('#ci-history-filter .ops-seg-btn').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderCIHistory();
    });
  });

  $('btn-ci-submit')?.addEventListener('click', async () => {
    $('ci-alert')?.classList.add('hidden');
    const info = getSelectedCIStaff();
    if (!info.hoTen) {
      showCIAlert('Vui lòng chọn tên nhân sự ở Mục 1 trước khi gửi.', true);
      return;
    }
    const mapsUrl = ($('ci-maps-input')?.value || '').trim();
    if (ciState.lat === null && !safeHttpUrl(mapsUrl)) {
      showCIAlert('Vui lòng lấy GPS hoặc dán link Google Maps hợp lệ (https://...) ở Mục 2.', true);
      return;
    }
    if (!ciState.photoBlob) {
      showCIAlert('Vui lòng chụp hoặc chọn 1 tấm ảnh minh chứng ở Mục 4.', true);
      return;
    }

    const btn = $('btn-ci-submit');
    btn.disabled = true;
    btn.textContent = '⏳ Đang gửi Check-in...';
    try {
      const fd = new FormData();
      fd.append('ho_ten', info.hoTen);
      fd.append('nhom', info.nhom);
      fd.append('bo_phan', info.boPhan);
      fd.append('tuyen', ciState.selectedRoute);
      fd.append('dia_diem', $('ci-location-name').value.trim());
      fd.append('ghi_chu', $('ci-note').value.trim());
      if (ciState.lat !== null && ciState.lng !== null) {
        fd.append('lat', String(ciState.lat));
        fd.append('lng', String(ciState.lng));
        fd.append('accuracy', String(ciState.accuracy || 0));
      }
      if (mapsUrl) fd.append('link_maps', mapsUrl);
      fd.append('photo', ciState.photoBlob, `checkin-${Date.now()}.jpg`);

      await apiFetch('/api/checkins', { method: 'POST', body: fd });

      // Xóa ảnh & ghi chú cho lượt tiếp theo
      if (ciState.photoPreviewUrl) URL.revokeObjectURL(ciState.photoPreviewUrl);
      ciState.photoBlob = null;
      ciState.photoPreviewUrl = '';
      $('ci-photo-preview').src = '';
      $('ci-photo-preview').classList.add('hidden');
      $('ci-photo-placeholder').classList.remove('hidden');
      $('ci-photo-meta').textContent = '';
      $('ci-location-name').value = '';
      $('ci-note').value = '';
      $('ci-camera-input').value = '';
      $('ci-gallery-input').value = '';

      showCIAlert(`✅ Check-in thành công cho ${info.hoTen} lúc ${formatNowVN()}!`, false);
      showToast('Check-in phát tờ rơi thành công!');
      await openCheckin();
    } catch (err) {
      showCIAlert(`Gửi check-in thất bại: ${err.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '✅ Gửi Check-in Phát Tờ Rơi';
    }
  });

  window.DMX275Ops = {
    openStaffSchedule,
    openPGSchedule,
    openCheckin,
  };

  // Nếu phiên đã được khôi phục sẵn trước khi portal-ops.js tải xong -> nạp đúng view hiện tại
  if (state.user) {
    const h = window.location.hash;
    const isGuestLike = state.user.role === 'guest' || state.user.role === 'pg_manager';
    if (h === '#staff-schedule' && !isGuestLike) openStaffSchedule();
    else if (h === '#pg-schedule' || isGuestLike) openPGSchedule();
    else if (h === '#checkin') openCheckin();
  }
})();
