(() => {
  const SAMPLE_TEXT = `10：58 1439810422265679872
灰刀沉夜刀爹2200
17:19 1439906087297683456
17红他山月扇爹800
17:25 1439908639108042752
茶金瑶池纯蓝咩萝520
11.21
0：29 1440015355988475904
兔二他山月扇爹888
0：51 1440020309247590400
粉3赵云花哥688`;

  const STORAGE_KEY_TEXT = 'jx3_wbl_schedule_text_v1';
  const STORAGE_KEY_DATE = 'jx3_wbl_base_date_v1';
  const STORAGE_KEY_VISITED = 'jx3_wbl_visited_codes_v1';

  const state = {
    items: [],
    visitedCodes: new Set(),
    webAlarmActive: false,
    webAlarmTimer: null,
    firedAlarmKeys: new Set(),
    wakeLock: null
  };

  const $ = (id) => document.getElementById(id);

  let toastTimer = null;
  function showToast(msg, duration = 2400) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function todayStr() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function loadVisited() {
    try {
      const arr = JSON.parse(localStorage.getItem(STORAGE_KEY_VISITED) || '[]');
      state.visitedCodes = new Set(Array.isArray(arr) ? arr : []);
    } catch {
      state.visitedCodes = new Set();
    }
  }

  function saveVisited() {
    localStorage.setItem(STORAGE_KEY_VISITED, JSON.stringify([...state.visitedCodes]));
  }

  // ==================== 1. 清单实时解析与渲染 ====================
  let parseDebounce = null;
  function parseInputNow() {
    const text = $('scheduleInput').value;
    const baseDate = $('baseDateInput').value || todayStr();
    localStorage.setItem(STORAGE_KEY_TEXT, text);
    localStorage.setItem(STORAGE_KEY_DATE, baseDate);

    if (!text.trim()) {
      state.items = [];
      renderWarnings([]);
      renderParsedList([]);
      return;
    }

    try {
      const data = window.WblParser.parseScheduleText(text, { baseDate });
      state.items = data.items || [];
      renderWarnings(data.warnings || []);
      renderParsedList(state.items);
      if (state.webAlarmActive) updateNextAlarmBanner();
    } catch (err) {
      showToast(`解析失败：${err.message}`);
    }
  }

  function scheduleParse() {
    clearTimeout(parseDebounce);
    parseDebounce = setTimeout(parseInputNow, 150);
  }

  function renderWarnings(warnings) {
    const box = $('parseWarnings');
    if (!warnings || warnings.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = warnings.map((w) => `<div>⚠️ ${escapeHtml(w)}</div>`).join('');
  }

  function updateCounts() {
    const total = state.items.length;
    const selected = state.items.filter((it) => it.selected).length;
    const visited = state.items.filter((it) => state.visitedCodes.has(it.code)).length;

    $('parsedCount').textContent = total;
    $('selectedCount').textContent = selected;
    $('chkSelectAll').checked = total > 0 && selected === total;

    const pill = $('visitedPill');
    pill.textContent = `已点 ${visited}/${total}`;
    pill.className = `status-pill ${total > 0 && visited === total ? 'status-ok' : 'status-idle'}`;
  }

  function renderParsedList(items) {
    const container = $('parsedList');
    updateCounts();

    if (!items || items.length === 0) {
      container.innerHTML =
        '<div class="empty-state">在上方粘贴信息表后，将自动识别日期、时间、19位角色编码与名称</div>';
      return;
    }

    container.innerHTML = items
      .map((item, idx) => {
        const isVisited = state.visitedCodes.has(item.code);
        const timeLabel = item.hasTime ? `${item.dateStr.slice(5)} ${item.timeStr}` : '无时间';
        return `
          <div class="item-card ${isVisited ? 'is-visited' : ''} ${item.duplicate ? 'is-dup' : ''}">
            <input type="checkbox" class="item-check" data-idx="${idx}" ${item.selected ? 'checked' : ''} />
            <div class="item-body">
              <div class="item-top">
                <span class="item-name">${escapeHtml(item.name || '（未填角色名）')}</span>
                <span class="item-time-badge">${escapeHtml(timeLabel)}</span>
              </div>
              <div class="item-meta">
                <button type="button" class="item-code" data-copy-code="${escapeHtml(item.code)}" title="点击复制编码">${escapeHtml(item.code)}</button>
                ${item.price ? `<span>约 ¥${escapeHtml(item.price)}</span>` : ''}
                ${item.duplicate ? '<span style="color:#c2410c;">重复编码</span>' : ''}
              </div>
              <div class="item-actions">
                <a
                  class="btn-goto ${isVisited ? 'done' : ''}"
                  href="${escapeHtml(item.detailUrl)}"
                  target="_blank"
                  rel="noopener"
                  data-visit-code="${escapeHtml(item.code)}"
                >${isVisited ? '✓ 已打开 · 再次查看 ↗' : '直达万宝楼点关注 ↗'}</a>
                <button
                  type="button"
                  class="btn-mark"
                  data-toggle-visit="${escapeHtml(item.code)}"
                >${isVisited ? '取消标记' : '标为已关'}</button>
              </div>
            </div>
          </div>`;
      })
      .join('');
  }

  function getSelectedItems() {
    return state.items.filter((it) => it.selected);
  }

  function openNextUnvisited() {
    const next = state.items.find((it) => !state.visitedCodes.has(it.code));
    if (!next) {
      showToast(state.items.length > 0 ? '🎉 列表里的角色已全部点完！' : '请先粘贴角色信息表');
      return;
    }
    state.visitedCodes.add(next.code);
    saveVisited();
    renderParsedList(state.items);
    window.open(next.detailUrl, '_blank', 'noopener');
  }

  // ==================== 2. 手机日历 (.ics) & 闹钟 ====================
  function getSelectedRemindMinutes() {
    const chips = Array.from(document.querySelectorAll('#remindChips .toggle-chip.active'));
    const mins = chips.map((c) => Number(c.dataset.min));
    return mins.length > 0 ? mins : [5];
  }

  function exportIcsCalendar() {
    const selected = getSelectedItems().filter((it) => it.hasTime);
    if (selected.length === 0) {
      showToast('没有包含有效时间的角色条目');
      return;
    }
    const remindMinutes = getSelectedRemindMinutes();
    const icsText = window.WblIcs.generateIcs(selected, { remindMinutes });
    const blob = new Blob([icsText], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'jx3-wbl-reminders.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`已生成 ${selected.length} 条日历提醒，请打开下载的 .ics 文件导入`, 3400);
  }

  function buildAlarmPayloadLines() {
    const selected = getSelectedItems().filter((it) => it.hasTime);
    const leadMin = Math.max(...getSelectedRemindMinutes());
    return selected.map((item) => {
      const [y, m, d] = item.dateStr.split('-').map(Number);
      const [hh, mm] = item.timeStr.split(':').map(Number);
      const dt = new Date(y, m - 1, d, hh, mm - leadMin, 0);
      const p = (n) => String(n).padStart(2, '0');
      const alarmTime = `${p(dt.getHours())}:${p(dt.getMinutes())}`;
      const label = `万宝楼 ${item.name || item.code} (${item.timeStr}开售)`;
      return `${alarmTime}|${label}|${item.dateStr}`;
    });
  }

  function triggerIosShortcut() {
    const lines = buildAlarmPayloadLines();
    if (lines.length === 0) {
      showToast('没有包含有效时间的角色条目');
      return;
    }
    const payload = lines.join('\n');
    const url = `shortcuts://run-shortcut?name=${encodeURIComponent('万宝楼批量闹钟')}&input=text&text=${encodeURIComponent(payload)}`;
    window.location.href = url;
    showToast('正在唤起 iPhone 快捷指令（首次使用请先按下方指引创建）', 3600);
  }

  async function copyAlarmList() {
    const selected = getSelectedItems().filter((it) => it.hasTime);
    if (selected.length === 0) {
      showToast('没有可复制的时间条目');
      return;
    }
    const leadMin = Math.max(...getSelectedRemindMinutes());
    const text = selected
      .map((it) => `${it.dateStr} ${it.timeStr}（提前${leadMin}分） ${it.name || ''} 编号:${it.code}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制 ${selected.length} 条闹钟清单`);
    } catch {
      showToast('复制失败，请手动长按复制');
    }
  }

  // ==================== 3. 页内倒计时响铃 ====================
  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      [880, 1174.66, 1318.51].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.18;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.35, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.46);
      });
    } catch {
      // ignore
    }
  }

  function updateNextAlarmBanner() {
    const now = Date.now();
    const remindMins = getSelectedRemindMinutes();
    const upcoming = [];

    for (const item of getSelectedItems()) {
      if (!item.hasTime || !item.isoTime) continue;
      const baseTs = new Date(item.isoTime).getTime();
      if (Number.isNaN(baseTs)) continue;

      for (const m of remindMins) {
        const targetTs = baseTs - m * 60 * 1000;
        const key = `${item.code}_${m}_${item.isoTime}`;
        if (targetTs <= now && now - targetTs < 45000 && !state.firedAlarmKeys.has(key)) {
          state.firedAlarmKeys.add(key);
          playChime();
          const title = m === 0 ? `【准点开售】${item.name || item.code}` : `【提前${m}分钟】${item.name || item.code}`;
          showToast(`🔔 ${title}`, 6000);
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(title, { body: `编号：${item.code}，点击前往万宝楼` });
          }
        }
        if (targetTs > now) {
          upcoming.push({ targetTs, item, m });
        }
      }
    }

    upcoming.sort((a, b) => a.targetTs - b.targetTs);
    if (upcoming.length === 0) {
      $('nextAlarmText').textContent = '暂无未来待触发提醒（请确认日期未过期）';
      return;
    }
    const next = upcoming[0];
    const diffSec = Math.max(0, Math.floor((next.targetTs - now) / 1000));
    const hrs = Math.floor(diffSec / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    const secs = diffSec % 60;
    const countdown = hrs > 0 ? `${hrs}小时${mins}分${secs}秒` : `${mins}分${secs}秒`;
    $('nextAlarmText').textContent = `下一提醒：${next.item.name || next.item.code}（${countdown}后）`;
  }

  async function toggleWebAlarm() {
    state.webAlarmActive = !state.webAlarmActive;
    const btn = $('btnToggleWebAlarm');
    const banner = $('webAlarmBanner');

    if (state.webAlarmActive) {
      playChime();
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      if ('wakeLock' in navigator) {
        try {
          state.wakeLock = await navigator.wakeLock.request('screen');
        } catch {
          // ignore
        }
      }
      btn.textContent = '🔕 关闭页内倒计时响铃';
      banner.classList.remove('hidden');
      updateNextAlarmBanner();
      state.webAlarmTimer = setInterval(updateNextAlarmBanner, 1000);
      showToast('已开启页内倒计时响铃（建议同时导出系统日历防锁屏杀后台）');
    } else {
      clearInterval(state.webAlarmTimer);
      state.wakeLock?.release?.().catch(() => {});
      state.wakeLock = null;
      btn.textContent = '🔔 开启页内倒计时响铃（前台实时播报）';
      banner.classList.add('hidden');
    }
  }

  // ==================== 初始化 ====================
  function init() {
    loadVisited();
    $('baseDateInput').value = localStorage.getItem(STORAGE_KEY_DATE) || todayStr();
    const savedText = localStorage.getItem(STORAGE_KEY_TEXT);
    if (savedText) {
      $('scheduleInput').value = savedText;
      parseInputNow();
    }

    $('scheduleInput').addEventListener('input', scheduleParse);
    $('baseDateInput').addEventListener('change', parseInputNow);

    $('btnFillSample').addEventListener('click', () => {
      $('scheduleInput').value = SAMPLE_TEXT;
      parseInputNow();
      showToast('已填入示例清单');
    });

    $('btnClearInput').addEventListener('click', () => {
      $('scheduleInput').value = '';
      parseInputNow();
    });

    $('btnOpenNext').addEventListener('click', openNextUnvisited);

    $('btnResetVisited').addEventListener('click', () => {
      state.visitedCodes.clear();
      saveVisited();
      renderParsedList(state.items);
      showToast('已清空“已打开”标记');
    });

    $('chkSelectAll').addEventListener('change', (e) => {
      const checked = e.target.checked;
      state.items.forEach((it) => (it.selected = checked));
      renderParsedList(state.items);
    });

    $('parsedList').addEventListener('change', (e) => {
      if (e.target.classList.contains('item-check')) {
        const idx = Number(e.target.dataset.idx);
        if (state.items[idx]) {
          state.items[idx].selected = e.target.checked;
          updateCounts();
        }
      }
    });

    $('parsedList').addEventListener('click', async (e) => {
      const visitLink = e.target.closest('[data-visit-code]');
      if (visitLink) {
        state.visitedCodes.add(visitLink.dataset.visitCode);
        saveVisited();
        setTimeout(() => renderParsedList(state.items), 120);
        return;
      }

      const toggleBtn = e.target.closest('[data-toggle-visit]');
      if (toggleBtn) {
        const code = toggleBtn.dataset.toggleVisit;
        if (state.visitedCodes.has(code)) {
          state.visitedCodes.delete(code);
        } else {
          state.visitedCodes.add(code);
        }
        saveVisited();
        renderParsedList(state.items);
        return;
      }

      const copyBtn = e.target.closest('[data-copy-code]');
      if (copyBtn) {
        try {
          await navigator.clipboard.writeText(copyBtn.dataset.copyCode);
          showToast(`已复制编号：${copyBtn.dataset.copyCode}`);
        } catch {
          showToast('复制失败，请长按复制');
        }
      }
    });

    $('remindChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.toggle-chip');
      if (!chip) return;
      chip.classList.toggle('active');
      if (state.webAlarmActive) updateNextAlarmBanner();
    });

    $('btnExportIcs').addEventListener('click', exportIcsCalendar);
    $('btnIosShortcut').addEventListener('click', triggerIosShortcut);
    $('btnCopyAlarmText').addEventListener('click', copyAlarmList);
    $('btnToggleWebAlarm').addEventListener('click', toggleWebAlarm);
    $('btnTestSound').addEventListener('click', () => {
      playChime();
      showToast('铃声正常');
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
