'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { CookieJar } = require('../cookies');
const { CUCError, CODES } = require('../errors');
const { sleep } = require('../util');
const { browserProfileDir, headlessBrowserProfileDir } = require('../store');
const { BKJW_APP, PCARD_LOGIN } = require('./cas');

const SSO_LOGIN = 'https://sso.cuc.edu.cn/authserver/login?service=' + encodeURIComponent('https://i.cuc.edu.cn/login');
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const SITE_TIMEOUT_MS = 20 * 1000;

function browserCandidates() {
  const env = process.env.CUC_BROWSER;
  const list = [];
  if (env) list.push(env);
  if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean);
    for (let i = 0; i < roots.length; i++) {
      list.push(path.join(roots[i], 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      list.push(path.join(roots[i], 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    list.push('/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium');
  }
  return list;
}

function findBrowser() {
  const candidates = browserCandidates();
  for (let i = 0; i < candidates.length; i++) {
    try {
      if (fs.existsSync(candidates[i])) return candidates[i];
    } catch (error) {
      // 忽略不可访问的候选路径
    }
  }
  throw new CUCError(
    CODES.UNSUPPORTED,
    '未找到 Edge 或 Chrome。可设置环境变量 CUC_BROWSER 指向浏览器可执行文件'
  );
}

async function devtoolsInfo(port) {
  const response = await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const json = await response.json();
  return { port: port, wsUrl: json.webSocketDebuggerUrl };
}

async function existingDevtools(profile) {
  const file = path.join(profile, 'DevToolsActivePort');
  if (!fs.existsSync(file)) return null;
  let port;
  try {
    port = Number(fs.readFileSync(file, 'utf8').split(/\r?\n/)[0]);
  } catch (error) {
    return null;
  }
  if (!port) return null;
  try {
    return await devtoolsInfo(port);
  } catch (error) {
    return null;
  }
}

async function launch(profile, targetUrl, options) {
  const executable = findBrowser();
  const opts = options || {};
  const startUrl = targetUrl || SSO_LOGIN;
  const args = [
    '--user-data-dir=' + profile,
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-background-mode',
    '--disable-features=Translate,MediaRouter,OptimizationHints'
  ];
  if (opts.headless) {
    args.push('--headless=new', '--disable-gpu', '--window-size=1280,800');
  } else {
    args.push('--new-window');
  }
  args.push(startUrl);
  const child = spawn(executable, args, { detached: false, stdio: 'ignore' });
  child.unref();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const info = await existingDevtools(profile);
    if (info) return { child: child, info: info };
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  throw new CUCError(
    CODES.INTERNAL,
    '浏览器调试端口未就绪。若专用登录窗口已打开，请先关闭再重试'
  );
}

class CDP {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    const self = this;
    socket.addEventListener('message', function (event) {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
      } catch (error) {
        return;
      }
      if (!message.id) return;
      const waiter = self.pending.get(message.id);
      if (!waiter) return;
      self.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message || 'CDP 调用失败'));
      else waiter.resolve(message.result || {});
    });
    socket.addEventListener('close', function () {
      self.closed = true;
      for (const waiter of self.pending.values()) waiter.reject(new Error('浏览器连接已关闭'));
      self.pending.clear();
    });
  }

  static connect(wsUrl, timeoutMs) {
    return new Promise(function (resolve, reject) {
      const socket = new WebSocket(wsUrl);
      const timer = setTimeout(function () {
        try { socket.close(); } catch (error) { /* 忽略 */ }
        reject(new CUCError(CODES.TIMEOUT, '连接浏览器调试端口超时'));
      }, timeoutMs || 10000);
      socket.addEventListener('open', function () {
        clearTimeout(timer);
        resolve(new CDP(socket));
      });
      socket.addEventListener('error', function () {
        clearTimeout(timer);
        reject(new CUCError(CODES.INTERNAL, '无法连接浏览器调试端口'));
      });
    });
  }

  send(method, params) {
    const self = this;
    if (this.closed) return Promise.reject(new Error('浏览器连接已关闭'));
    const id = this.nextId++;
    return new Promise(function (resolve, reject) {
      self.pending.set(id, { resolve: resolve, reject: reject });
      self.socket.send(JSON.stringify({ id: id, method: method, params: params || {} }));
    });
  }

  close() {
    try { this.socket.close(); } catch (error) { /* 忽略 */ }
  }
}

async function getCookies(cdp) {
  try {
    const result = await cdp.send('Storage.getCookies', {});
    return result.cookies || [];
  } catch (error) {
    const result = await cdp.send('Network.getAllCookies', {});
    return result.cookies || [];
  }
}

function isCampusCookie(cookie) {
  const domain = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
  return domain === 'cuc.edu.cn' || domain.endsWith('.cuc.edu.cn');
}

function hasLoginCookie(cookies) {
  return cookies.some(function (cookie) {
    return /^(CASTGC|TGC)$/i.test(cookie.name) && isCampusCookie(cookie);
  });
}

function hasSiteCookie(cookies, host) {
  return cookies.some(function (cookie) {
    const domain = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
    return domain === host || domain.endsWith('.' + host);
  });
}

async function waitFor(cdp, predicate, timeoutMs, onTick) {
  const deadline = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < deadline) {
    if (cdp.closed) throw new CUCError(CODES.CANCELLED, '登录窗口已关闭');
    last = await getCookies(cdp);
    if (predicate(last)) return last;
    if (onTick) await onTick(last);
    await sleep(1000);
  }
  return null;
}

function isHostCookie(cookie, host) {
  const domain = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
  const target = String(host || '').toLowerCase();
  return !!target && (domain === target || domain.endsWith('.' + target));
}

function cookieEntry(cookie) {
  const expires = cookie.session ? null : Math.round(Number(cookie.expirationDate || 0) * 1000) || null;
  if (expires !== null && expires <= Date.now()) return null;
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    hostOnly: !String(cookie.domain || '').startsWith('.'),
    path: cookie.path || '/',
    secure: !!cookie.secure,
    httpOnly: !!cookie.httpOnly,
    expires: expires
  };
}

function jarFromCookies(cookies, predicate) {
  const jar = new CookieJar();
  for (let i = 0; i < cookies.length; i++) {
    const cookie = cookies[i];
    if (!predicate(cookie)) continue;
    const entry = cookieEntry(cookie);
    if (entry) jar.add(entry);
  }
  return jar;
}

function toJar(cookies) {
  return jarFromCookies(cookies, isCampusCookie);
}

function toHostJar(cookies, host) {
  return jarFromCookies(cookies, function (cookie) {
    return isHostCookie(cookie, host);
  });
}

async function captureSiteCookies(options) {
  const opts = options || {};
  if (!opts.url) throw new CUCError(CODES.INVALID_PARAM, '缺少要访问的地址');
  const host = opts.host || new URL(opts.url).hostname;
  const notify = opts.onStatus || function () {};
  const timeoutMs = opts.timeoutMs || 30000;
  const settleMs = opts.settleMs === undefined ? 5000 : opts.settleMs;
  const profile = opts.profile || (opts.headless ? headlessBrowserProfileDir() : browserProfileDir());
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });

  let info = await existingDevtools(profile);
  let launched = false;
  if (!info) {
    notify(opts.headless ? '正在后台通过人机检测…' : '正在打开独立浏览器窗口…');
    const started = await launch(profile, opts.url, { headless: !!opts.headless });
    info = started.info;
    launched = true;
  } else {
    notify('复用已打开的专用浏览器窗口…');
  }

  const cdp = await CDP.connect(info.wsUrl, 10000);
  let targetId = null;
  try {
    if (!launched) {
      const target = await cdp.send('Target.createTarget', { url: opts.url });
      targetId = target.targetId;
    }

    const waitNames = opts.waitForCookies || [];
    let ready = false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (cdp.closed) throw new CUCError(CODES.CANCELLED, '浏览器窗口已关闭');
      const current = await getCookies(cdp);
      const hostCookies = current.filter(function (cookie) {
        return isHostCookie(cookie, host);
      });
      if (hostCookies.length && waitNames.every(function (name) {
        return hostCookies.some(function (cookie) { return cookie.name === name; });
      })) {
        ready = true;
        break;
      }
      await sleep(500);
    }

    if (settleMs) {
      notify(ready ? '检测完成，正在读取 Cookie…' : '等待人机检测完成…');
      await sleep(settleMs);
    }
    const cookies = await getCookies(cdp);
    const jar = toHostJar(cookies, host);
    if (!jar.cookies.length) {
      throw new CUCError(CODES.TIMEOUT, '未获取到 ' + host + ' 的 Cookie，请稍后重试');
    }

    if (!opts.keep) {
      if (targetId) {
        try { await cdp.send('Target.closeTarget', { targetId: targetId }); } catch (error) { /* 忽略 */ }
      }
      if (launched) {
        try { await cdp.send('Browser.close', {}); } catch (error) { /* 忽略 */ }
      }
    }
    return { jar: jar, cookies: jar.toJSON(), kept: !!opts.keep };
  } finally {
    cdp.close();
  }
}

async function loginWithBrowser(options) {
  const opts = options || {};
  const notify = opts.onStatus || function () {};
  const profile = browserProfileDir();
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });

  let info = await existingDevtools(profile);
  if (!info) {
    notify('正在打开独立浏览器窗口…');
    const launched = await launch(profile);
    info = launched.info;
  } else {
    notify('复用已打开的专用浏览器窗口…');
  }

  const cdp = await CDP.connect(info.wsUrl, 10000);
  try {
    const existing = await getCookies(cdp);
    if (!hasLoginCookie(existing)) {
      notify('请在浏览器窗口中完成登录（密码、扫码或短信验证均可），登录成功后会自动继续…');
      const loggedIn = await waitFor(cdp, hasLoginCookie, LOGIN_TIMEOUT_MS);
      if (!loggedIn) {
        throw new CUCError(CODES.TIMEOUT, '等待登录超时。登录窗口保持打开，可重新运行命令继续');
      }
    } else {
      notify('检测到已有登录态，正在建立各站点会话…');
    }

    const warnings = [];
    await cdp.send('Target.createTarget', { url: BKJW_APP });
    const bkjwCookies = await waitFor(cdp, function (cookies) {
      return hasSiteCookie(cookies, 'bkjw.cuc.edu.cn');
    }, SITE_TIMEOUT_MS);
    if (!bkjwCookies) warnings.push('课表站点会话未建立，可能需要在课表页停留后重试');

    await cdp.send('Target.createTarget', { url: PCARD_LOGIN });
    const cardCookies = await waitFor(cdp, function (cookies) {
      return hasSiteCookie(cookies, 'pcard.cuc.edu.cn');
    }, SITE_TIMEOUT_MS);
    if (!cardCookies) warnings.push('校园卡站点会话未建立，首次查询时可能需要重新登录');

    await sleep(800);
    const cookies = await getCookies(cdp);
    const jar = toJar(cookies);
    if (!jar.has('bkjw.cuc.edu.cn') && !jar.has('pcard.cuc.edu.cn')) {
      throw new CUCError(CODES.AUTH_FAILED, '登录成功但未获取到业务站点 Cookie');
    }

    if (!opts.keep) {
      try { await cdp.send('Browser.close', {}); } catch (error) { /* 浏览器可能已自行退出 */ }
    }
    return { jar: jar, warnings: warnings, kept: !!opts.keep };
  } finally {
    cdp.close();
  }
}

module.exports = {
  loginWithBrowser,
  captureSiteCookies,
  findBrowser,
  isCampusCookie,
  isHostCookie,
  hasLoginCookie,
  hasSiteCookie,
  toHostJar,
  __test: { launch, existingDevtools, CDP, getCookies, toJar }
};
