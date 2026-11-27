const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseScheduleText } = require('./parser');
const { generateIcs } = require('./ics');
const { WblAutomation } = require('./automation');

const PORT = Number(process.env.PORT) || 3456;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, '..', 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'server-config.json');

function loadAccessToken() {
  if (typeof process.env.ACCESS_TOKEN === 'string') {
    return process.env.ACCESS_TOKEN.trim();
  }
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (typeof cfg.accessToken === 'string') {
        return cfg.accessToken.trim();
      }
    }
  } catch {
    // ignore invalid config
  }
  return '';
}

const ACCESS_TOKEN = loadAccessToken();
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function safeTokenEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const app = express();
app.use(express.json({ limit: '2mb' }));

// CORS 中间件：支持 GitHub Pages（如 https://dengzhuofu.github.io）跨域连接本机后端
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    const allowed =
      ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes('*');
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Access-Token');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.static(path.join(__dirname, '..', 'public')));

// 公开健康检查接口（仅告知服务是否在线以及是否需要密钥）
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    authRequired: Boolean(ACCESS_TOKEN),
    timestamp: Date.now()
  });
});

// 密钥鉴权中间件：开启 ACCESS_TOKEN 后保护所有 /api/* 接口（/api/ics/:token 自身已使用随机短链令牌）
app.use('/api', (req, res, next) => {
  if (!ACCESS_TOKEN) return next();
  if (req.path === '/health' || /^\/ics\/[a-z0-9-]+$/i.test(req.path)) {
    return next();
  }
  const provided =
    (typeof req.headers['x-access-token'] === 'string' && req.headers['x-access-token'].trim()) ||
    (typeof req.query.token === 'string' && req.query.token.trim()) ||
    '';

  if (!provided || !safeTokenEqual(provided, ACCESS_TOKEN)) {
    return res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: '访问密钥错误或未填写，请在页面右上角「连接设置」中输入正确密钥'
    });
  }
  next();
});

// 鉴权连通测试接口
app.get('/api/ping', (req, res) => {
  res.json({
    ok: true,
    authRequired: Boolean(ACCESS_TOKEN),
    serverTime: new Date().toISOString()
  });
});

const automation = new WblAutomation(DATA_DIR);

// SSE 客户端列表，用于实时推送批量关注进度
const sseClients = new Set();
let lastTaskState = {
  running: false,
  mode: 'direct_detail',
  events: []
};

function broadcastEvent(payload) {
  const enriched = { ...payload, timestamp: Date.now() };
  lastTaskState.events.push(enriched);
  if (lastTaskState.events.length > 200) {
    lastTaskState.events.shift();
  }
  if (payload.type === 'start') {
    lastTaskState.running = true;
    lastTaskState.mode = payload.mode;
    lastTaskState.events = [enriched];
  } else if (payload.type === 'done' || payload.type === 'stopped' || payload.type === 'aborted') {
    lastTaskState.running = false;
  }

  const data = `data: ${JSON.stringify(enriched)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

// 1. 解析信息表
app.post('/api/parse', (req, res) => {
  try {
    const { text, baseDate } = req.body || {};
    const parsed = parseScheduleText(text || '', { baseDate });
    res.json({ ok: true, ...parsed });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || '解析失败' });
  }
});

// 2. 生成并下载 .ics 手机日历提醒文件（兼容 iOS Safari 与 Android 原生日历）
const icsStore = new Map();

function pruneIcsStore() {
  const now = Date.now();
  for (const [k, v] of icsStore.entries()) {
    if (now - v.createdAt > 10 * 60 * 1000) {
      icsStore.delete(k);
    }
  }
}

app.post('/api/ics-token', (req, res) => {
  try {
    const { items, remindMinutes } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, error: '没有可导出的有效时间条目' });
    }
    pruneIcsStore();
    const icsContent = generateIcs(items, { remindMinutes });
    const token = crypto.randomBytes(16).toString('hex');
    icsStore.set(token, { content: icsContent, createdAt: Date.now() });
    res.json({ ok: true, token, url: `/api/ics/${token}` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || '日历生成失败' });
  }
});

app.get('/api/ics/:token', (req, res) => {
  const entry = icsStore.get(req.params.token);
  if (!entry) {
    return res.status(404).send('日历链接已过期，请返回页面重新生成');
  }
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="jx3-wbl-reminders.ics"');
  res.send(entry.content);
});

app.post('/api/ics', (req, res) => {
  try {
    const { items, remindMinutes } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, error: '没有可导出的有效时间条目' });
    }
    const icsContent = generateIcs(items, { remindMinutes });
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="jx3-wbl-reminders.ics"');
    res.send(icsContent);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || '日历生成失败' });
  }
});

// 3. 远程浏览器状态与登录授权接口
app.get('/api/browser/meta', async (req, res) => {
  try {
    const meta = await automation.getPageMeta();
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/open', async (req, res) => {
  try {
    const { target } = req.body || {};
    const meta = await automation.openPage(target || 'login');
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/check-login', async (req, res) => {
  try {
    const status = await automation.verifyLoginStatus();
    res.json({ ok: true, ...status });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/reset', async (req, res) => {
  try {
    const meta = await automation.resetSession();
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/browser/screenshot', async (req, res) => {
  try {
    const quality = Math.max(35, Math.min(90, Number(req.query.q) || 68));
    const buf = await automation.getScreenshotBuffer(quality);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(buf);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/browser/item-screenshot/:code', (req, res) => {
  const buf = automation.getItemScreenshot(req.params.code);
  if (!buf) {
    return res.status(404).json({ ok: false, error: '暂无该商品截图' });
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
});

app.post('/api/browser/tap', async (req, res) => {
  try {
    const { x, y } = req.body || {};
    const meta = await automation.tap(x, y);
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/drag', async (req, res) => {
  try {
    const { points } = req.body || {};
    const meta = await automation.drag(points);
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/scroll', async (req, res) => {
  try {
    const { deltaY } = req.body || {};
    const meta = await automation.scroll(deltaY);
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/type', async (req, res) => {
  try {
    const { text, clear, submit } = req.body || {};
    const meta = await automation.typeText(text, { clear, submit });
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/key', async (req, res) => {
  try {
    const { key } = req.body || {};
    const meta = await automation.pressKey(key);
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/browser/reload', async (req, res) => {
  try {
    const meta = await automation.reload();
    res.json({ ok: true, ...meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 4. 批量自动关注任务接口 + SSE 实时流
app.get('/api/tasks/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: 'connected', state: lastTaskState })}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

app.post('/api/tasks/follow', async (req, res) => {
  const { items, mode } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ ok: false, error: '请至少选择 1 条角色记录' });
  }
  if (automation.isRunningTask) {
    return res.status(409).json({ ok: false, error: '已有关注任务正在执行中' });
  }

  res.json({ ok: true, started: true, total: items.length });

  automation
    .runBatchFollow(items, { mode }, (evt) => broadcastEvent(evt))
    .catch((err) => {
      broadcastEvent({
        type: 'aborted',
        reason: 'error',
        message: err.message || '任务发生未知异常'
      });
    });
});

app.post('/api/tasks/stop', (req, res) => {
  automation.stopTask();
  res.json({ ok: true, message: '已发送停止指令' });
});

function getLanIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(interfaces)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const server = app.listen(PORT, HOST, () => {
  console.log('\n==================================================');
  console.log('  剑网3万宝楼角色关注 & 手机时钟助手 已启动');
  console.log('==================================================');
  console.log(`  本机访问：http://localhost:${PORT}`);
  for (const ip of getLanIps()) {
    console.log(`  局域网手机访问：http://${ip}:${PORT}`);
  }
  console.log(`  公网密钥鉴权：${ACCESS_TOKEN ? '已开启（保护中）' : '未开启（仅限本地/内网使用）'}`);
  console.log('==================================================\n');
});

async function shutdown() {
  console.log('\n正在关闭服务与浏览器会话...');
  await automation.close();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
