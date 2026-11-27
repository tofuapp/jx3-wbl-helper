const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const VIEWPORT = { width: 390, height: 844 };
const URLS = {
  buyer: 'https://m.seasunwbl.com/jx3/buyer.html',
  login: 'https://m.seasunwbl.com/jx3/login.html?goods_type=2&redirect=/jx3/role-list.html',
  roleList: 'https://m.seasunwbl.com/jx3/role-list.html?goods_type=2',
  mine: 'https://m.seasunwbl.com/jx3/mine.html',
  detail: (code) =>
    `https://m.seasunwbl.com/jx3/detail.html?goods_type=2&consignment_id=${encodeURIComponent(code)}`
};

function findBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  const candidates = [
    // Windows
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    // Linux
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelay(minMs, maxMs) {
  return Math.floor(minMs + Math.random() * (maxMs - minMs));
}

class WblAutomation {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.profileDir = path.join(dataDir, 'browser-profile');
    this.context = null;
    this.page = null;
    this.launching = null;
    this.isRunningTask = false;
    this.cancelRequested = false;
    this.lastScreenshotCache = new Map();
  }

  async ensureBrowser() {
    if (this.page && !this.page.isClosed()) {
      return this.page;
    }
    if (this.launching) {
      return this.launching;
    }

    this.launching = (async () => {
      fs.mkdirSync(this.profileDir, { recursive: true });
      const executablePath = findBrowserExecutable();
      const headless = process.env.HEADLESS !== 'false';

      this.context = await chromium.launchPersistentContext(this.profileDir, {
        executablePath,
        headless,
        viewport: VIEWPORT,
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        args: [
          '--disable-blink-features=AutomationControlled',
          '--no-sandbox',
          '--disable-setuid-sandbox'
        ]
      });

      const pages = this.context.pages();
      this.page = pages.length > 0 ? pages[0] : await this.context.newPage();
      this.page.setDefaultTimeout(15000);

      // 监听新弹窗标签页（例如第三方登录跳转），自动切到主页面上下文展示
      this.context.on('page', async (newPage) => {
        try {
          await newPage.waitForLoadState('domcontentloaded', { timeout: 8000 });
          this.page = newPage;
        } catch {
          this.page = newPage;
        }
      });

      return this.page;
    })();

    try {
      return await this.launching;
    } finally {
      this.launching = null;
    }
  }

  async close() {
    if (this.context) {
      try {
        await this.context.close();
      } catch {
        // ignore
      }
      this.context = null;
      this.page = null;
    }
  }

  async resetSession() {
    if (this.isRunningTask) {
      throw new Error('当前有任务正在执行，请先停止任务');
    }
    await this.close();
    if (fs.existsSync(this.profileDir)) {
      fs.rmSync(this.profileDir, { recursive: true, force: true });
    }
    const page = await this.ensureBrowser();
    await page.goto(URLS.login, { waitUntil: 'domcontentloaded' });
    return this.getPageMeta();
  }

  async openPage(target = 'login') {
    const page = await this.ensureBrowser();
    const url = URLS[target] || URLS.login;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await sleep(600);
    return this.getPageMeta();
  }

  async getPageMeta() {
    const page = await this.ensureBrowser();
    const url = page.url();
    let title = '';
    try {
      title = await page.title();
    } catch {
      title = '';
    }
    const cookies = await this.context.cookies('https://m.seasunwbl.com').catch(() => []);
    const onLoginPage = url.includes('/login.html');
    const hasAuthCookie = cookies.some((c) =>
      /token|session|uid|passport|auth|xoyo|seasun/i.test(c.name)
    );
    return {
      url,
      title,
      viewport: VIEWPORT,
      onLoginPage,
      hasAuthCookie,
      cookieCount: cookies.length,
      isRunningTask: this.isRunningTask
    };
  }

  /**
   * 主动校验当前是否已登录万宝楼（尝试打开个人中心或检查重定向）
   */
  async verifyLoginStatus() {
    if (this.isRunningTask) {
      return { loggedIn: true, busy: true, message: '任务执行中' };
    }
    const page = await this.ensureBrowser();
    await page.goto(URLS.mine, { waitUntil: 'domcontentloaded' });
    await sleep(1500);
    const currentUrl = page.url();
    const bodyText = await page.evaluate(() => document.body?.innerText || '').catch(() => '');

    const redirectedToLogin =
      currentUrl.includes('/login.html') ||
      (/立即登录/.test(bodyText) && /金山通行证/.test(bodyText));

    if (redirectedToLogin) {
      return {
        loggedIn: false,
        url: currentUrl,
        message: '尚未登录万宝楼，请先完成授权登录'
      };
    }

    // 也检测页面上是否存在“登录/注册”按钮提示未登录
    const showsLoginPrompt = /点击登录|立即登录|请先登录/.test(bodyText);
    return {
      loggedIn: !showsLoginPrompt,
      url: currentUrl,
      message: showsLoginPrompt ? '当前处于未登录状态，请点击授权登录' : '已检测到有效登录状态'
    };
  }

  async getScreenshotBuffer(quality = 68) {
    const page = await this.ensureBrowser();
    if (page.url() === 'about:blank') {
      await page.goto(URLS.login, { waitUntil: 'domcontentloaded' });
      await sleep(500);
    }
    return page.screenshot({ type: 'jpeg', quality });
  }

  async tap(x, y) {
    const page = await this.ensureBrowser();
    const cx = Math.max(1, Math.min(VIEWPORT.width - 1, Number(x) || 0));
    const cy = Math.max(1, Math.min(VIEWPORT.height - 1, Number(y) || 0));
    await page.mouse.click(cx, cy);
    await sleep(250);
    return this.getPageMeta();
  }

  async drag(points) {
    const page = await this.ensureBrowser();
    if (!Array.isArray(points) || points.length < 2) {
      return this.getPageMeta();
    }
    const clampX = (v) => Math.max(1, Math.min(VIEWPORT.width - 1, Number(v) || 0));
    const clampY = (v) => Math.max(1, Math.min(VIEWPORT.height - 1, Number(v) || 0));

    const first = points[0];
    await page.mouse.move(clampX(first.x), clampY(first.y));
    await page.mouse.down();

    for (let i = 1; i < points.length; i++) {
      const pt = points[i];
      await page.mouse.move(clampX(pt.x), clampY(pt.y), { steps: 3 });
      await sleep(18);
    }

    await page.mouse.up();
    await sleep(350);
    return this.getPageMeta();
  }

  async scroll(deltaY = 260) {
    const page = await this.ensureBrowser();
    await page.mouse.wheel(0, Number(deltaY) || 260);
    await sleep(200);
    return this.getPageMeta();
  }

  async typeText(text, options = {}) {
    const page = await this.ensureBrowser();
    if (options.clear) {
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Backspace').catch(() => {});
    }
    if (text) {
      await page.keyboard.insertText(String(text));
    }
    if (options.submit) {
      await page.keyboard.press('Enter');
    }
    await sleep(250);
    return this.getPageMeta();
  }

  async pressKey(key) {
    const page = await this.ensureBrowser();
    const allowed = new Set(['Backspace', 'Enter', 'Escape', 'Tab', 'ArrowDown', 'ArrowUp']);
    if (!allowed.has(key)) {
      throw new Error('不支持的按键');
    }
    await page.keyboard.press(key);
    await sleep(200);
    return this.getPageMeta();
  }

  async reload() {
    const page = await this.ensureBrowser();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(500);
    return this.getPageMeta();
  }

  stopTask() {
    this.cancelRequested = true;
  }

  getItemScreenshot(code) {
    return this.lastScreenshotCache.get(code) || null;
  }

  async captureItemSnapshot(code) {
    try {
      const buf = await this.page.screenshot({ type: 'jpeg', quality: 60 });
      this.lastScreenshotCache.set(code, buf);
    } catch {
      // ignore
    }
  }

  /**
   * 在详情页查找并点击“关注”按钮（避免误点“已关注”取消关注或误点“X个关注”计数）
   */
  async inspectAndClickFollowOnDetail(page, code) {
    await sleep(1400);

    if (page.url().includes('/login.html')) {
      return { status: 'auth_required', message: '登录状态已失效，请重新授权登录' };
    }

    const pageInfo = await page.evaluate(() => {
      const text = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
      const unavailableMatch = text.match(
        /(暂无商品|商品不存在|商品已下架|已下架|已售出|商品已失效|找不到该商品|交易已完成|商品已取消寄售)/
      );

      // 扫描所有可见元素，区分“已关注”和“关注”按钮
      const candidates = [];
      const nodes = document.querySelectorAll('button, a, [role="button"], div, span');
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 16 || rect.height < 16 || rect.width > 240 || rect.height > 110) {
          continue;
        }
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          continue;
        }
        const raw = (el.innerText || el.textContent || '').replace(/\s+/g, '').trim();
        if (!raw || raw.length > 8) continue;

        // 排除 “7个关注” / “我的关注” / “关注数” 等非按钮文案
        if (/\d+个?关注|我的关注|关注数|关注列表|热门关注/.test(raw)) continue;

        if (/^(已关注|取消关注)$/.test(raw)) {
          candidates.push({
            kind: 'already_followed',
            text: raw,
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            area: rect.width * rect.height,
            inBottomBar: rect.top > window.innerHeight * 0.65
          });
        } else if (/^(关注|加关注|\+关注|收藏)$/.test(raw)) {
          candidates.push({
            kind: 'follow',
            text: raw,
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            area: rect.width * rect.height,
            inBottomBar: rect.top > window.innerHeight * 0.65
          });
        }
      }

      // 优先底部操作栏且元素最紧凑的按钮
      const sortBest = (arr) =>
        arr.sort((a, b) => {
          if (a.inBottomBar !== b.inBottomBar) return a.inBottomBar ? -1 : 1;
          return a.area - b.area;
        });

      const already = sortBest(candidates.filter((c) => c.kind === 'already_followed'));
      const follow = sortBest(candidates.filter((c) => c.kind === 'follow'));

      return {
        unavailableReason: unavailableMatch ? unavailableMatch[1] : null,
        alreadyFollowed: already[0] || null,
        followButton: follow[0] || null,
        snippet: text.slice(0, 120)
      };
    });

    if (pageInfo.unavailableReason && !pageInfo.followButton && !pageInfo.alreadyFollowed) {
      await this.captureItemSnapshot(code);
      return {
        status: 'unavailable',
        message: `商品不可关注（页面提示：${pageInfo.unavailableReason}）`
      };
    }

    if (pageInfo.alreadyFollowed) {
      await this.captureItemSnapshot(code);
      return {
        status: 'already_followed',
        message: '该角色此前已关注，已自动跳过（防止取消关注）'
      };
    }

    if (!pageInfo.followButton) {
      await this.captureItemSnapshot(code);
      return {
        status: 'not_found',
        message: '未在详情页识别到“关注”按钮，可点下方查看截图确认页面状态'
      };
    }

    // 点击关注按钮
    await page.mouse.click(pageInfo.followButton.x, pageInfo.followButton.y);
    await sleep(1300);

    if (page.url().includes('/login.html')) {
      await this.captureItemSnapshot(code);
      return { status: 'auth_required', message: '点击关注后跳转到登录页，请先授权登录' };
    }

    // 验证是否关注成功
    const afterInfo = await page.evaluate(() => {
      const text = (document.body?.innerText || '').replace(/\s+/g, ' ');
      const hasSuccessToast = /关注成功|已关注|收藏成功/.test(text);
      const hasLimit = /关注上限|关注数量已达上限|最多关注/.test(text);
      const hasCaptcha = Boolean(document.querySelector('iframe[src*="captcha"], #tcaptcha_transform_dy'));
      return { hasSuccessToast, hasLimit, hasCaptcha };
    });

    await this.captureItemSnapshot(code);

    if (afterInfo.hasLimit) {
      return { status: 'failed', message: '关注失败：万宝楼关注列表已达上限' };
    }
    if (afterInfo.hasCaptcha) {
      return { status: 'captcha_required', message: '触发安全验证，请在远程窗口手动完成验证后重试' };
    }
    if (afterInfo.hasSuccessToast) {
      return { status: 'followed', message: '关注成功' };
    }

    return {
      status: 'uncertain',
      message: '已点击关注按钮，但未检测到明确“已关注”文案，建议点击截图确认'
    };
  }

  /**
   * 方式 A：直接进入角色详情页关注（最快、最稳）
   */
  async followViaDirectDetail(page, item) {
    await page.goto(URLS.detail(item.code), { waitUntil: 'domcontentloaded' });
    return this.inspectAndClickFollowOnDetail(page, item.code);
  }

  /**
   * 方式 B：进入角色列表 -> 点击“筛选” -> 填入商品编号 -> 点击“查询” -> 点进详情页关注
   */
  async followViaRoleFilter(page, item) {
    await page.goto(URLS.roleList, { waitUntil: 'domcontentloaded' });
    await sleep(1000);

    // 点击“筛选”按钮
    const filterBtn = page.locator('button', { hasText: '筛选' }).first();
    await filterBtn.waitFor({ state: 'visible', timeout: 8000 });
    await filterBtn.click();
    await sleep(600);

    // 填入商品编号
    const idInput = page.locator('input[placeholder*="商品编号"]').first();
    await idInput.waitFor({ state: 'visible', timeout: 8000 });
    await idInput.fill('');
    await idInput.fill(String(item.code));
    await sleep(300);

    // 点击“查询”
    const queryBtn = page.locator('[role="button"]:has-text("查询"), button:has-text("查询")').first();
    await queryBtn.click();
    await sleep(1500);

    // 检查是否无商品
    const emptyText = await page
      .evaluate(() => {
        const text = document.body?.innerText || '';
        return /暂无商品|暂无符合条件|没有找到/.test(text);
      })
      .catch(() => false);

    if (emptyText) {
      await this.captureItemSnapshot(item.code);
      return {
        status: 'unavailable',
        message: '角色列表查询结果为空（该编号可能已售出、已下架或未到公示期）'
      };
    }

    // 点击第一张角色卡片进入详情页
    const card = page
      .locator('[class*="role-list-item_container"], [class*="role-info-card"]')
      .first();
    const visible = await card.isVisible().catch(() => false);
    if (!visible) {
      await this.captureItemSnapshot(item.code);
      return {
        status: 'not_found',
        message: '查询后未找到角色卡片，请查看截图确认'
      };
    }

    await card.click();
    await sleep(1000);
    return this.inspectAndClickFollowOnDetail(page, item.code);
  }

  /**
   * 批量执行关注任务，通过 onEvent 推送实时进度
   */
  async runBatchFollow(items, options = {}, onEvent = () => {}) {
    if (this.isRunningTask) {
      throw new Error('已有关注任务正在运行中，请等待完成或先停止');
    }

    const mode = options.mode === 'role_filter' ? 'role_filter' : 'direct_detail';
    this.isRunningTask = true;
    this.cancelRequested = false;

    const results = [];
    try {
      const page = await this.ensureBrowser();
      onEvent({ type: 'start', total: items.length, mode });

      for (let i = 0; i < items.length; i++) {
        if (this.cancelRequested) {
          onEvent({ type: 'stopped', message: '用户已手动停止任务' });
          break;
        }

        const item = items[i];
        onEvent({
          type: 'progress',
          index: i,
          total: items.length,
          code: item.code,
          name: item.name,
          status: 'running',
          message:
            mode === 'role_filter'
              ? `正在角色筛选中查询编号 ${item.code}...`
              : `正在打开角色详情页 ${item.code}...`
        });

        let outcome;
        try {
          outcome =
            mode === 'role_filter'
              ? await this.followViaRoleFilter(page, item)
              : await this.followViaDirectDetail(page, item);
        } catch (err) {
          await this.captureItemSnapshot(item.code);
          outcome = {
            status: 'failed',
            message: `执行异常：${err.message || String(err)}`
          };
        }

        const record = {
          code: item.code,
          name: item.name,
          ...outcome,
          hasScreenshot: this.lastScreenshotCache.has(item.code)
        };
        results.push(record);

        onEvent({
          type: 'item_done',
          index: i,
          total: items.length,
          ...record
        });

        // 遇到需要登录或人机验证，立即中止后续条目，避免反复触发风控
        if (outcome.status === 'auth_required' || outcome.status === 'captcha_required') {
          onEvent({
            type: 'aborted',
            reason: outcome.status,
            message: outcome.message
          });
          break;
        }

        if (i < items.length - 1 && !this.cancelRequested) {
          await sleep(randomDelay(1400, 2600));
        }
      }

      onEvent({ type: 'done', results });
      return results;
    } finally {
      this.isRunningTask = false;
      this.cancelRequested = false;
    }
  }
}

module.exports = {
  WblAutomation,
  URLS,
  VIEWPORT
};
