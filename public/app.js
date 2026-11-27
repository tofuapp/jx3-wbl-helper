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

  const VIEWPORT_W = 390;
  const VIEWPORT_H = 844;
  const STORAGE_KEY_TEXT = 'jx3_wbl_schedule_text_v1';
  const STORAGE_KEY_DATE = 'jx3_wbl_base_date_v1';
  const STORAGE_KEY_API = 'jx3_wbl_api_base_v1';
  const STORAGE_KEY_TOKEN = 'jx3_wbl_access_token_v1';

  const IS_STATIC_HOST = /\.github\.io$/i.test(window.location.hostname);

  const state = {
    apiBase: '',
    accessToken: '',
    backendOnline: false,
    sse: null,
    items: [],
    itemResults: new Map(),
    running: false,
    remoteOpen: false,
    remoteTimer: null,
    remoteFetching: false,
    webAlarmActive: false,
    webAlarmTimer: null,
    firedAlarmKeys: new Set(),
    wakeLock: null
  };

  const $ = (id) => document.getElementById(id);

  let toastTimer = null;
  function showToast(msg, duration = 2600) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function normalizeApiBase(raw) {
    return String(raw || '').trim().replace(/\/+$/, '');
  }

  function buildApiUrl(pathname, includeQueryToken = false) {
    const base = state.apiBase || '';
    const full = `${base}${pathname}`;
    if (!includeQueryToken || !state.accessToken) return full;
    const sep = full.includes('?') ? '&' : '?';
    return `${full}${sep}token=${encodeURIComponent(state.accessToken)}`;
  }

  function authHeaders(extra = {}) {
    const headers = { ...extra };
    if (state.accessToken) {
      headers['X-Access-Token'] = state.accessToken;
    }
    return headers;
  }

  function requireBackendReady() {
    if (IS_STATIC_HOST && !state.apiBase) {
      openConnModal('当前在 GitHub Pages 云端页面，请先填写本机电脑的 HTTPS 穿透地址');
      throw new Error('请先配置本机电脑后端地址');
    }
  }

  async function api(pathname, options = {}) {
    requireBackendReady();
    const res = await fetch(buildApiUrl(pathname), {
      headers: authHeaders({ 'Content-Type': 'application/json', ...(options.headers || {}) }),
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      updateConnIndicator('err', '密钥错误');
      openConnModal(data.error || '访问密钥错误，请重新输入');
      throw new Error(data.error || '访问密钥错误');
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function todayStr() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // ==================== 0. 云端/本机连接管理 ====================
  function loadConnectionConfig() {
    const params = new URLSearchParams(window.location.search);
    const qApi = params.get('api');
    const qToken = params.get('token');

    if (qApi !== null || qToken !== null) {
      if (qApi !== null) {
        localStorage.setItem(STORAGE_KEY_API, normalizeApiBase(qApi));
      }
      if (qToken !== null) {
        localStorage.setItem(STORAGE_KEY_TOKEN, qToken.trim());
      }
      // 清除地址栏中的敏感参数
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, '', cleanUrl);
      showToast('已自动导入电脑后端连接配置');
    }

    state.apiBase = normalizeApiBase(localStorage.getItem(STORAGE_KEY_API) || '');
    state.accessToken = (localStorage.getItem(STORAGE_KEY_TOKEN) || '').trim();
    updateCloudBanner();
  }

  function updateCloudBanner() {
    const needSetup = IS_STATIC_HOST && !state.apiBase;
    $('cloudBanner').classList.toggle('hidden', !needSetup);
  }

  function updateConnIndicator(status, label) {
    const dot = $('connDot');
    dot.className = `conn-dot dot-${status}`;
    $('connLabel').textContent = label;
  }

  function openConnModal(hintMsg = '') {
    $('apiBaseInput').value = state.apiBase;
    $('accessTokenInput').value = state.accessToken;
    $('connTestResult').textContent = hintMsg;
    $('connModal').classList.remove('hidden');
  }

  function closeConnModal() {
    $('connModal').classList.add('hidden');
  }

  async function testBackendConnection(silent = false) {
    if (IS_STATIC_HOST && !state.apiBase) {
      state.backendOnline = false;
      updateConnIndicator('idle', '未配后端');
      return false;
    }

    if (
      window.location.protocol === 'https:' &&
      state.apiBase &&
      /^http:\/\//i.test(state.apiBase) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(state.apiBase)
    ) {
      const msg = '当前页面是 HTTPS，后端地址必须是 https:// 开头的穿透地址（不能用 http://）';
      $('connTestResult').textContent = `❌ ${msg}`;
      updateConnIndicator('err', '需HTTPS');
      if (!silent) showToast(msg, 3600);
      return false;
    }

    try {
      const res = await fetch(buildApiUrl('/api/ping'), {
        headers: authHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        state.backendOnline = false;
        updateConnIndicator('err', '密钥错误');
        $('connTestResult').textContent = '❌ 电脑后端在线，但访问密钥不正确';
        if (!silent) showToast('访问密钥不正确');
        return false;
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      state.backendOnline = true;
      updateConnIndicator('ok', state.apiBase ? '已连电脑' : '本地直连');
      $('connTestResult').textContent = '✅ 已成功连接到本机电脑后端！';
      connectSse();
      return true;
    } catch (err) {
      state.backendOnline = false;
      updateConnIndicator('err', '未连接');
      $('connTestResult').textContent = `❌ 连接失败：${err.message}（请确认电脑端已运行且穿透有效）`;
      if (!silent) showToast('无法连接到本机电脑后端，请检查穿透是否开启');
      return false;
    }
  }

  // ==================== 1. 登录状态管理 ====================
  function setAuthBadge(type, label, msg) {
    const badge = $('authStatusBadge');
    badge.className = `status-pill status-${type}`;
    badge.textContent = label;
    if (msg !== undefined) {
      $('authMessage').textContent = msg;
    }
  }

  async function checkLoginStatus(silent = false) {
    setAuthBadge('run', '检测中...', '正在检查万宝楼会话状态...');
    try {
      const data = await api('/api/browser/check-login', { method: 'POST' });
      if (data.loggedIn) {
        setAuthBadge('ok', '已授权登录', data.message || '当前会话有效，可以直接批量关注角色');
        if (!silent) showToast('已检测到万宝楼登录状态');
      } else {
        setAuthBadge('warn', '未登录', data.message || '请点击“打开万宝楼授权登录”完成一次登录');
        if (!silent) showToast('当前未登录，请先授权登录');
      }
      return data.loggedIn;
    } catch (err) {
      setAuthBadge('err', '检测失败', err.message);
      if (!silent) showToast(err.message);
      return false;
    }
  }

  // ==================== 2. 远程浏览器实时交互弹窗 ====================
  async function openRemoteModal(target = 'login') {
    try {
      requireBackendReady();
    } catch (err) {
      showToast(err.message);
      return;
    }

    $('remoteModal').classList.remove('hidden');
    state.remoteOpen = true;
    $('remoteUrlLabel').textContent = '正在启动远程浏览器...';

    try {
      const meta = await api('/api/browser/open', {
        method: 'POST',
        body: JSON.stringify({ target })
      });
      $('remoteUrlLabel').textContent = meta.url || '已连接';
    } catch (err) {
      showToast(`打开远程页面失败：${err.message}`);
    }

    startRemotePolling();
  }

  function closeRemoteModal() {
    state.remoteOpen = false;
    clearTimeout(state.remoteTimer);
    $('remoteModal').classList.add('hidden');
  }

  async function refreshRemoteFrame() {
    if (!state.remoteOpen || state.remoteFetching) return;
    state.remoteFetching = true;
    try {
      const res = await fetch(buildApiUrl(`/api/browser/screenshot?q=65&t=${Date.now()}`), {
        cache: 'no-store',
        headers: authHeaders()
      });
      if (res.ok) {
        const blob = await res.blob();
        const img = $('remoteScreen');
        const oldUrl = img.dataset.blobUrl;
        const nextUrl = URL.createObjectURL(blob);
        img.src = nextUrl;
        img.dataset.blobUrl = nextUrl;
        if (oldUrl) URL.revokeObjectURL(oldUrl);
      }
    } catch {
      // ignore transient poll errors
    } finally {
      state.remoteFetching = false;
      if (state.remoteOpen) {
        state.remoteTimer = setTimeout(refreshRemoteFrame, 480);
      }
    }
  }

  function startRemotePolling() {
    clearTimeout(state.remoteTimer);
    refreshRemoteFrame();
  }

  async function syncRemoteMeta() {
    try {
      const meta = await api('/api/browser/meta');
      $('remoteUrlLabel').textContent = meta.url || '';
    } catch {
      // ignore
    }
  }

  function setupRemoteTouchBridge() {
    const stage = $('remoteStage');
    const indicator = $('tapIndicator');
    let pointerDown = false;
    let points = [];

    function toLogical(clientX, clientY) {
      const rect = stage.getBoundingClientRect();
      const x = Math.max(0, Math.min(VIEWPORT_W, ((clientX - rect.left) / rect.width) * VIEWPORT_W));
      const y = Math.max(0, Math.min(VIEWPORT_H, ((clientY - rect.top) / rect.height) * VIEWPORT_H));
      return { x: Math.round(x), y: Math.round(y), px: clientX - rect.left, py: clientY - rect.top };
    }

    function flashTap(px, py) {
      indicator.style.left = `${px}px`;
      indicator.style.top = `${py}px`;
      indicator.classList.remove('hidden');
      setTimeout(() => indicator.classList.add('hidden'), 260);
    }

    stage.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      stage.setPointerCapture?.(e.pointerId);
      pointerDown = true;
      points = [toLogical(e.clientX, e.clientY)];
    });

    stage.addEventListener('pointermove', (e) => {
      if (!pointerDown) return;
      e.preventDefault();
      const pt = toLogical(e.clientX, e.clientY);
      const last = points[points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 4) {
        points.push(pt);
      }
    });

    const handlePointerEnd = async (e) => {
      if (!pointerDown) return;
      pointerDown = false;
      e.preventDefault();
      const endPt = toLogical(e.clientX, e.clientY);
      points.push(endPt);

      const startPt = points[0];
      const dist = Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y);

      try {
        if (dist < 10) {
          flashTap(endPt.px, endPt.py);
          const meta = await api('/api/browser/tap', {
            method: 'POST',
            body: JSON.stringify({ x: endPt.x, y: endPt.y })
          });
          $('remoteUrlLabel').textContent = meta.url || '';
        } else {
          const step = Math.max(1, Math.floor(points.length / 24));
          const sampled = points.filter((_, idx) => idx % step === 0 || idx === points.length - 1);
          const meta = await api('/api/browser/drag', {
            method: 'POST',
            body: JSON.stringify({ points: sampled.map(({ x, y }) => ({ x, y })) })
          });
          $('remoteUrlLabel').textContent = meta.url || '';
        }
        refreshRemoteFrame();
      } catch (err) {
        showToast(err.message);
      }
    };

    stage.addEventListener('pointerup', handlePointerEnd);
    stage.addEventListener('pointercancel', handlePointerEnd);
  }

  // ==================== 3. 清单本地实时解析（云端离线也秒开） ====================
  let parseDebounce = null;
  function parseInputNow() {
    const text = $('scheduleInput').value;
    const baseDate = $('baseDateInput').value || todayStr();
    localStorage.setItem(STORAGE_KEY_TEXT, text);
    localStorage.setItem(STORAGE_KEY_DATE, baseDate);

    if (!text.trim()) {
      state.items = [];
      renderParsedList([]);
      renderWarnings([]);
      return;
    }

    try {
      const data = window.WblParser.parseScheduleText(text, { baseDate });
      state.items = data.items || [];
      renderWarnings(data.warnings || []);
      renderParsedList(state.items);
      if (state.webAlarmActive) {
        updateNextAlarmBanner();
      }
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

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function updateCounts() {
    $('parsedCount').textContent = state.items.length;
    const selected = state.items.filter((it) => it.selected).length;
    $('selectedCount').textContent = selected;
    $('chkSelectAll').checked = state.items.length > 0 && selected === state.items.length;
  }

  function renderParsedList(items) {
    const container = $('parsedList');
    updateCounts();

    if (!items || items.length === 0) {
      container.innerHTML =
        '<div class="empty-state">粘贴上方信息表后，将自动实时识别日期、时间、19位角色编码与名称</div>';
      return;
    }

    container.innerHTML = items
      .map((item, idx) => {
        const res = state.itemResults.get(item.code);
        const timeLabel = item.hasTime ? `${item.dateStr.slice(5)} ${item.timeStr}` : '无时间';
        let resultHtml = '';
        if (res) {
          const shotBtn = res.hasScreenshot
            ? `<button type="button" class="link-btn" data-shot-code="${escapeHtml(item.code)}" data-shot-name="${escapeHtml(item.name || item.code)}">查看截图</button>`
            : '';
          resultHtml = `
            <div class="item-result res-${escapeHtml(res.status)}">
              <span>${escapeHtml(res.message)}</span>
              ${shotBtn}
            </div>`;
        }
        return `
          <div class="item-card ${item.duplicate ? 'is-dup' : ''}">
            <input type="checkbox" class="item-check" data-idx="${idx}" ${item.selected ? 'checked' : ''} />
            <div class="item-body">
              <div class="item-top">
                <span class="item-name">${escapeHtml(item.name || '（未填角色名）')}</span>
                <span class="item-time-badge">${escapeHtml(timeLabel)}</span>
              </div>
              <div class="item-meta">
                <span class="item-code">${escapeHtml(item.code)}</span>
                ${item.price ? `<span>约 ¥${escapeHtml(item.price)}</span>` : ''}
                ${item.duplicate ? '<span style="color:#c2410c;">重复编码</span>' : ''}
                <a class="item-link" href="${escapeHtml(item.detailUrl)}" target="_blank" rel="noopener">万宝楼直达 ↗</a>
              </div>
              ${resultHtml}
            </div>
          </div>`;
      })
      .join('');
  }

  function getSelectedItems() {
    return state.items.filter((it) => it.selected);
  }

  async function openItemScreenshot(code, name) {
    $('shotModalTitle').textContent = `页面截图 · ${name}`;
    $('shotModal').classList.remove('hidden');
    try {
      const res = await fetch(buildApiUrl(`/api/browser/item-screenshot/${encodeURIComponent(code)}?t=${Date.now()}`), {
        headers: authHeaders(),
        cache: 'no-store'
      });
      if (!res.ok) throw new Error('暂无截图');
      const blob = await res.blob();
      const img = $('shotImage');
      if (img.dataset.blobUrl) URL.revokeObjectURL(img.dataset.blobUrl);
      const url = URL.createObjectURL(blob);
      img.src = url;
      img.dataset.blobUrl = url;
    } catch (err) {
      showToast(err.message);
    }
  }

  // ==================== 4. 批量关注 + SSE 实时进度 ====================
  function appendLog(text) {
    const box = $('taskLogBox');
    box.classList.remove('hidden');
    const div = document.createElement('div');
    div.className = 'log-line';
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    div.textContent = `[${t}] ${text}`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function setTaskRunningUI(running) {
    state.running = running;
    $('btnRunFollow').disabled = running;
    $('btnStopFollow').classList.toggle('hidden', !running);
    const badge = $('taskStatusBadge');
    badge.className = `status-pill ${running ? 'status-run' : 'status-idle'}`;
    badge.textContent = running ? '执行中' : '待机';
  }

  function connectSse() {
    if (state.sse) {
      state.sse.close();
      state.sse = null;
    }
    if (IS_STATIC_HOST && !state.apiBase) return;

    const es = new EventSource(buildApiUrl('/api/tasks/stream', true));
    state.sse = es;
    es.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'connected') {
        if (msg.state?.running) {
          setTaskRunningUI(true);
        }
        return;
      }

      if (msg.type === 'start') {
        setTaskRunningUI(true);
        $('taskProgressWrap').classList.remove('hidden');
        $('taskProgressBar').style.width = '4%';
        $('taskProgressText').textContent = `开始执行，共 ${msg.total} 条角色...`;
        $('taskLogBox').innerHTML = '';
        appendLog(`任务启动（模式：${msg.mode === 'role_filter' ? '角色筛选查询' : '极速直达详情页'}，共 ${msg.total} 条）`);
        return;
      }

      if (msg.type === 'progress') {
        const pct = Math.round(((msg.index + 0.3) / Math.max(1, msg.total)) * 100);
        $('taskProgressBar').style.width = `${pct}%`;
        $('taskProgressText').textContent = `正在处理 (${msg.index + 1}/${msg.total})：${msg.name || msg.code}`;
        state.itemResults.set(msg.code, { status: 'running', message: msg.message, hasScreenshot: false });
        renderParsedList(state.items);
        appendLog(`(${msg.index + 1}/${msg.total}) ${msg.message}`);
        return;
      }

      if (msg.type === 'item_done') {
        const pct = Math.round(((msg.index + 1) / Math.max(1, msg.total)) * 100);
        $('taskProgressBar').style.width = `${pct}%`;
        state.itemResults.set(msg.code, {
          status: msg.status,
          message: msg.message,
          hasScreenshot: msg.hasScreenshot
        });
        renderParsedList(state.items);
        appendLog(`[${msg.status}] ${msg.name || msg.code} -> ${msg.message}`);
        return;
      }

      if (msg.type === 'aborted') {
        setTaskRunningUI(false);
        const badge = $('taskStatusBadge');
        badge.className = 'status-pill status-err';
        badge.textContent = '已中止';
        appendLog(`⚠️ 任务中止：${msg.message}`);
        showToast(msg.message, 3600);
        if (msg.reason === 'auth_required' || msg.reason === 'captcha_required') {
          setAuthBadge('warn', '需要验证/登录', msg.message);
        }
        return;
      }

      if (msg.type === 'stopped') {
        setTaskRunningUI(false);
        appendLog('已手动停止任务');
        showToast('已停止批量关注');
        return;
      }

      if (msg.type === 'done') {
        setTaskRunningUI(false);
        $('taskProgressBar').style.width = '100%';
        const results = msg.results || [];
        const okCount = results.filter((r) => r.status === 'followed' || r.status === 'already_followed').length;
        $('taskProgressText').textContent = `已完成：${okCount}/${results.length} 条已关注（其余可点条目查看截图）`;
        const badge = $('taskStatusBadge');
        badge.className = 'status-pill status-ok';
        badge.textContent = '已完成';
        appendLog(`全部完成！成功/已关注 ${okCount} 条，共处理 ${results.length} 条`);
        showToast(`批量关注完成（${okCount}/${results.length}）`);
      }
    };
  }

  async function startBatchFollow() {
    const selected = getSelectedItems();
    if (selected.length === 0) {
      showToast('请先粘贴清单并勾选至少 1 条角色');
      return;
    }
    const mode = document.querySelector('input[name="followMode"]:checked')?.value || 'direct_detail';
    try {
      await api('/api/tasks/follow', {
        method: 'POST',
        body: JSON.stringify({ items: selected, mode })
      });
    } catch (err) {
      showToast(err.message);
    }
  }

  // ==================== 5. 手机时钟 / 日历提醒导出 ====================
  function getSelectedRemindMinutes() {
    const chips = Array.from(document.querySelectorAll('#remindChips .toggle-chip.active'));
    const mins = chips.map((c) => Number(c.dataset.min));
    return mins.length > 0 ? mins : [5];
  }

  function buildClientIcsFallback(items, remindMinutes) {
    const esc = (s) =>
      String(s || '')
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r?\n/g, '\\n');
    const p2 = (n) => String(n).padStart(2, '0');
    const toLocal = (dStr, tStr, addMin) => {
      const [y, m, d] = dStr.split('-').map(Number);
      const [hh, mm] = tStr.split(':').map(Number);
      const dt = new Date(y, m - 1, d, hh, mm + addMin, 0);
      return `${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}T${p2(dt.getHours())}${p2(dt.getMinutes())}00`;
    };
    const now = new Date();
    const dtStamp = `${now.getUTCFullYear()}${p2(now.getUTCMonth() + 1)}${p2(now.getUTCDate())}T${p2(now.getUTCHours())}${p2(now.getUTCMinutes())}${p2(now.getUTCSeconds())}Z`;
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//JX3 WBL Helper//Offline ICS//CN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Shanghai',
      'BEGIN:STANDARD',
      'TZOFFSETFROM:+0800',
      'TZOFFSETTO:+0800',
      'TZNAME:CST',
      'DTSTART:19700101T000000',
      'END:STANDARD',
      'END:VTIMEZONE'
    ];
    items.forEach((item, i) => {
      const title = item.name ? `【万宝楼】${item.name}` : `【万宝楼】角色 ${item.code}`;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:jx3-wbl-${item.code}-${i}@local`);
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART;TZID=Asia/Shanghai:${toLocal(item.dateStr, item.timeStr, 0)}`);
      lines.push(`DTEND;TZID=Asia/Shanghai:${toLocal(item.dateStr, item.timeStr, 10)}`);
      lines.push(`SUMMARY:${esc(title)}`);
      lines.push(`DESCRIPTION:${esc(`编号：${item.code}\n链接：${item.detailUrl}`)}`);
      lines.push(`URL:${item.detailUrl}`);
      remindMinutes.forEach((mins) => {
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push(`DESCRIPTION:${esc(mins === 0 ? `【准点】${title}` : `【提前${mins}分】${title}`)}`);
        lines.push(`TRIGGER:${mins === 0 ? 'PT0M' : `-PT${mins}M`}`);
        lines.push('END:VALARM');
      });
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  async function exportIcsCalendar() {
    const selected = getSelectedItems().filter((it) => it.hasTime);
    if (selected.length === 0) {
      showToast('没有包含有效时间的角色条目');
      return;
    }
    const remindMinutes = getSelectedRemindMinutes();

    // 优先走本机后端短链（iOS Safari 原生日历导入体验最好）
    if (!IS_STATIC_HOST || state.apiBase) {
      try {
        const data = await api('/api/ics-token', {
          method: 'POST',
          body: JSON.stringify({ items: selected, remindMinutes })
        });
        window.location.href = buildApiUrl(data.url);
        showToast(`已生成 ${selected.length} 条日历提醒，请在系统弹窗确认添加`);
        return;
      } catch {
        // 后端不可达时自动降级到前端本地生成 .ics 下载
      }
    }

    const icsText = buildClientIcsFallback(selected, remindMinutes);
    const blob = new Blob([icsText], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'jx3-wbl-reminders.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast(`已离线生成 ${selected.length} 条日历提醒文件`);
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
    showToast('正在唤起 iPhone 快捷指令（首次使用请先按下方指引创建快捷指令）', 3600);
  }

  async function copyAlarmList() {
    const selected = getSelectedItems().filter((it) => it.hasTime);
    if (selected.length === 0) {
      showToast('没有可复制的时间条目');
      return;
    }
    const leadMin = Math.max(...getSelectedRemindMinutes());
    const text = selected
      .map((it) => `${it.dateStr} ${it.timeStr}（建议提前${leadMin}分） ${it.name || ''} 编号:${it.code}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制 ${selected.length} 条闹钟清单`);
    } catch {
      showToast('复制失败，请手动长按复制');
    }
  }

  // ==================== 6. 页内实时倒计时响铃 ====================
  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = [880, 1174.66, 1318.51];
      notes.forEach((freq, idx) => {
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
      showToast('已开启页内倒计时响铃（建议同时导入系统日历防锁屏杀后台）');
    } else {
      clearInterval(state.webAlarmTimer);
      state.wakeLock?.release?.().catch(() => {});
      state.wakeLock = null;
      btn.textContent = '🔔 开启页内倒计时响铃（前台实时播报）';
      banner.classList.add('hidden');
    }
  }

  // ==================== 初始化与事件绑定 ====================
  function init() {
    loadConnectionConfig();

    $('baseDateInput').value = localStorage.getItem(STORAGE_KEY_DATE) || todayStr();
    const savedText = localStorage.getItem(STORAGE_KEY_TEXT);
    if (savedText) {
      $('scheduleInput').value = savedText;
      parseInputNow();
    }

    // 连接设置弹窗
    $('btnOpenConn').addEventListener('click', () => openConnModal());
    $('btnBannerSetup').addEventListener('click', () => openConnModal());
    $('btnCloseConn').addEventListener('click', closeConnModal);
    $('btnSaveConn').addEventListener('click', async () => {
      state.apiBase = normalizeApiBase($('apiBaseInput').value);
      state.accessToken = $('accessTokenInput').value.trim();
      localStorage.setItem(STORAGE_KEY_API, state.apiBase);
      localStorage.setItem(STORAGE_KEY_TOKEN, state.accessToken);
      updateCloudBanner();
      const ok = await testBackendConnection(false);
      if (ok) {
        showToast('连接成功，已保存配置');
        setTimeout(closeConnModal, 600);
      }
    });
    $('btnResetConn').addEventListener('click', async () => {
      state.apiBase = '';
      state.accessToken = '';
      localStorage.removeItem(STORAGE_KEY_API);
      localStorage.removeItem(STORAGE_KEY_TOKEN);
      $('apiBaseInput').value = '';
      $('accessTokenInput').value = '';
      updateCloudBanner();
      await testBackendConnection(true);
      showToast('已恢复默认直连模式');
    });

    // 登录与远程控制
    $('btnStartLogin').addEventListener('click', () => openRemoteModal('login'));
    $('btnOpenRemoteTop').addEventListener('click', () => openRemoteModal('roleList'));
    $('btnCheckLogin').addEventListener('click', () => checkLoginStatus(false));
    $('btnResetLogin').addEventListener('click', async () => {
      if (!confirm('确定清除已保存的万宝楼登录会话并重新登录吗？')) return;
      try {
        await api('/api/browser/reset', { method: 'POST' });
        setAuthBadge('warn', '已重置', '登录缓存已清空，请重新授权登录');
        showToast('会话已重置');
      } catch (err) {
        showToast(err.message);
      }
    });

    $('btnCloseRemote').addEventListener('click', closeRemoteModal);
    $('btnGoLogin').addEventListener('click', async () => {
      await api('/api/browser/open', { method: 'POST', body: JSON.stringify({ target: 'login' }) });
      syncRemoteMeta();
      refreshRemoteFrame();
    });
    $('btnGoRoleList').addEventListener('click', async () => {
      await api('/api/browser/open', { method: 'POST', body: JSON.stringify({ target: 'roleList' }) });
      syncRemoteMeta();
      refreshRemoteFrame();
    });
    $('btnRemoteReload').addEventListener('click', async () => {
      await api('/api/browser/reload', { method: 'POST' });
      refreshRemoteFrame();
    });
    $('btnScrollUp').addEventListener('click', async () => {
      await api('/api/browser/scroll', { method: 'POST', body: JSON.stringify({ deltaY: -320 }) });
      refreshRemoteFrame();
    });
    $('btnScrollDown').addEventListener('click', async () => {
      await api('/api/browser/scroll', { method: 'POST', body: JSON.stringify({ deltaY: 320 }) });
      refreshRemoteFrame();
    });
    $('btnDoneLogin').addEventListener('click', async () => {
      const ok = await checkLoginStatus(false);
      if (ok) closeRemoteModal();
    });

    $('btnSendText').addEventListener('click', async () => {
      const input = $('remoteTextInput');
      const val = input.value;
      if (!val) return;
      try {
        await api('/api/browser/type', { method: 'POST', body: JSON.stringify({ text: val }) });
        input.value = '';
        refreshRemoteFrame();
      } catch (err) {
        showToast(err.message);
      }
    });

    $('remoteTextInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('btnSendText').click();
      }
    });

    $('btnSendBackspace').addEventListener('click', async () => {
      try {
        await api('/api/browser/key', { method: 'POST', body: JSON.stringify({ key: 'Backspace' }) });
        refreshRemoteFrame();
      } catch (err) {
        showToast(err.message);
      }
    });

    setupRemoteTouchBridge();

    // 清单输入
    $('scheduleInput').addEventListener('input', scheduleParse);
    $('baseDateInput').addEventListener('change', parseInputNow);
    $('btnFillSample').addEventListener('click', () => {
      $('scheduleInput').value = SAMPLE_TEXT;
      parseInputNow();
      showToast('已填入示例清单');
    });
    $('btnClearInput').addEventListener('click', () => {
      $('scheduleInput').value = '';
      state.itemResults.clear();
      parseInputNow();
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

    $('parsedList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-shot-code]');
      if (!btn) return;
      openItemScreenshot(btn.dataset.shotCode, btn.dataset.shotName);
    });

    $('btnCloseShot').addEventListener('click', () => $('shotModal').classList.add('hidden'));

    // 批量关注
    $('btnRunFollow').addEventListener('click', startBatchFollow);
    $('btnStopFollow').addEventListener('click', async () => {
      await api('/api/tasks/stop', { method: 'POST' });
    });

    // 提醒选项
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

    testBackendConnection(true);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
