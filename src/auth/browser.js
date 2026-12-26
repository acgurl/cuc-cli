'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { CookieJar } = require('../cookies');
const { CUCError, CODES } = require('../errors');
const { sleep } = require('../util');
const { browserProfileDir, headlessBrowserProfileDir } = require('../store');
const { isTermux, hasGraphicalDisplay, openUrl } = require('../prompt');
const { startLoginBridge } = require('./bridge');
const { BKJW_APP, PCARD_LOGIN } = require('./cas');

const SSO_LOGIN = 'https://sso.cuc.edu.cn/authserver/login?service=' + encodeURIComponent('https://i.cuc.edu.cn/login');
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const SITE_TIMEOUT_MS = 20 * 1000;
const DEFAULT_CDP_PORT = 9222;
const LOCAL_CDP_PROBE_TIMEOUT_MS = 500;

function uniquePush(list, seen, value) {
  if (!value || seen.has(value)) return;
  seen.add(value);
  list.push(value);
}

function playwrightCandidates(env, platform, home) {
  const roots = [];
  if (env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== '0') {
    roots.push(env.PLAYWRIGHT_BROWSERS_PATH);
  }
  if (platform === 'win32' && env.LOCALAPPDATA) {
    roots.push(path.join(env.LOCALAPPDATA, 'ms-playwright'));
  } else if (platform === 'darwin') {
    roots.push(path.join(home, 'Library', 'Caches', 'ms-playwright'));
  } else {
    roots.push(path.join(home, '.cache', 'ms-playwright'));
  }

  const results = [];
  for (let i = 0; i < roots.length; i++) {
    let entries;
    try {
      entries = fs.readdirSync(roots[i]);
    } catch (error) {
      continue;
    }
    const chromiumDirs = entries
      .filter(function (name) { return /^chromium(?:_headless_shell)?-\d+/.test(name); })
      .sort()
      .reverse();
    for (let j = 0; j < chromiumDirs.length; j++) {
      const base = path.join(roots[i], chromiumDirs[j]);
      if (platform === 'win32') {
        results.push(path.join(base, 'chrome-win', 'chrome.exe'));
        results.push(path.join(base, 'chrome-win', 'headless_shell.exe'));
      } else if (platform === 'darwin') {
        results.push(path.join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
        results.push(path.join(base, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
      } else {
        results.push(path.join(base, 'chrome-linux', 'chrome'));
        results.push(path.join(base, 'chrome-linux', 'headless_shell'));
        results.push(path.join(base, 'chrome-linux64', 'chrome'));
      }
    }
  }
  return results;
}

function pathBinCandidates(env, platform) {
  const pathEnv = env.PATH || env.Path || '';
  if (!pathEnv) return [];
  const names = platform === 'win32'
    ? ['msedge.exe', 'chrome.exe', 'chromium.exe', 'brave.exe']
    : [
      'microsoft-edge',
      'microsoft-edge-stable',
      'google-chrome',
      'google-chrome-stable',
      'chromium',
      'chromium-browser',
      'brave-browser'
    ];
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const out = [];
  for (let i = 0; i < dirs.length; i++) {
    for (let j = 0; j < names.length; j++) {
      out.push(path.join(dirs[i], names[j]));
    }
  }
  return out;
}

function browserCandidates(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const home = opts.homedir || os.homedir();
  const list = [];
  const seen = new Set();

  if (opts.executable) uniquePush(list, seen, opts.executable);
  if (env.CUC_BROWSER) uniquePush(list, seen, env.CUC_BROWSER);

  if (platform === 'win32') {
    const roots = [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA].filter(Boolean);
    for (let i = 0; i < roots.length; i++) {
      uniquePush(list, seen, path.join(roots[i], 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      uniquePush(list, seen, path.join(roots[i], 'Google', 'Chrome', 'Application', 'chrome.exe'));
      uniquePush(list, seen, path.join(roots[i], 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'));
    }
  } else if (platform === 'darwin') {
    uniquePush(list, seen, '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    uniquePush(list, seen, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    uniquePush(list, seen, '/Applications/Chromium.app/Contents/MacOS/Chromium');
    uniquePush(list, seen, '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser');
  } else {
    if (isTermux(env, platform) && env.PREFIX) {
      uniquePush(list, seen, path.join(env.PREFIX, 'bin', 'chromium'));
      uniquePush(list, seen, path.join(env.PREFIX, 'bin', 'chromium-browser'));
      uniquePush(list, seen, path.join(env.PREFIX, 'bin', 'google-chrome'));
    }
    const linuxPaths = [
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/local/bin/chromium',
      '/usr/bin/brave-browser'
    ];
    for (let i = 0; i < linuxPaths.length; i++) uniquePush(list, seen, linuxPaths[i]);
  }

  const fromPath = pathBinCandidates(env, platform);
  for (let i = 0; i < fromPath.length; i++) uniquePush(list, seen, fromPath[i]);

  const fromPlaywright = playwrightCandidates(env, platform, home);
  for (let i = 0; i < fromPlaywright.length; i++) uniquePush(list, seen, fromPlaywright[i]);

  return list;
}

function findBrowser(options) {
  const opts = options || {};
  const exists = opts.existsSync || fs.existsSync;
  const candidates = browserCandidates(opts);
  for (let i = 0; i < candidates.length; i++) {
    try {
      if (exists(candidates[i])) return candidates[i];
    } catch (error) {
      // 忽略不可访问的候选路径
    }
  }
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  if (isTermux(env, platform)) {
    throw new CUCError(
      CODES.UNSUPPORTED,
      '未找到 Chromium。Termux 可运行 pkg install x11-repo && pkg install chromium，或通过 --cdp-url / CUC_CDP_URL 复用其他设备上的浏览器'
    );
  }
  throw new CUCError(
    CODES.UNSUPPORTED,
    '未找到 Edge、Chrome 或 Chromium。可设置环境变量 CUC_BROWSER 指向浏览器可执行文件，或通过 --cdp-url / CUC_CDP_URL 复用已开启调试端口的浏览器'
  );
}

function parseCdpEndpoint(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^wss?:\/\//i.test(text)) {
    return { type: 'ws', wsUrl: text };
  }
  if (/^\d+$/.test(text)) {
    const port = Number(text);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new CUCError(CODES.INVALID_PARAM, '无效的调试端口：' + text);
    }
    return { type: 'http', url: 'http://127.0.0.1:' + port };
  }
  const withProto = /^https?:\/\//i.test(text) ? text : ('http://' + text);
  let parsed;
  try {
    parsed = new URL(withProto);
  } catch (error) {
    throw new CUCError(CODES.INVALID_PARAM, '无效的 --cdp-url 地址：' + text);
  }
  return { type: 'http', url: parsed.origin };
}

function rewriteWsUrl(wsUrl, baseUrl) {
  try {
    const ws = new URL(wsUrl);
    const base = new URL(baseUrl);
    const isLoopback = ws.hostname === '127.0.0.1' || ws.hostname === 'localhost';
    const baseIsLoopback = base.hostname === '127.0.0.1' || base.hostname === 'localhost';
    if (isLoopback && !baseIsLoopback) {
      ws.hostname = base.hostname;
      if (base.port) ws.port = base.port;
    }
    return ws.href;
  } catch (error) {
    return wsUrl;
  }
}

function isHeadlessVersion(json) {
  const signature = String((json && json.Browser) || '') + ' ' + String((json && json['User-Agent']) || '');
  return /headless/i.test(signature);
}

async function devtoolsInfoFromHttp(baseUrl, timeoutMs) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  const response = await fetch(origin + '/json/version', { signal: AbortSignal.timeout(timeoutMs || 2000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const json = await response.json();
  if (!json || !json.webSocketDebuggerUrl) throw new Error('缺少 webSocketDebuggerUrl');
  const parsedOrigin = new URL(origin);
  return {
    port: Number(parsedOrigin.port) || (parsedOrigin.protocol === 'https:' ? 443 : 80),
    wsUrl: rewriteWsUrl(json.webSocketDebuggerUrl, origin),
    browser: json.Browser || null,
    userAgent: json['User-Agent'] || null,
    headless: isHeadlessVersion(json)
  };
}

async function devtoolsInfo(port, timeoutMs) {
  return devtoolsInfoFromHttp('http://127.0.0.1:' + port, timeoutMs);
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
    const info = await devtoolsInfo(port, 1500);
    return Object.assign(info, { source: 'profile', external: false, profile: profile });
  } catch (error) {
    return null;
  }
}

function localCdpPort(env) {
  const e = env || process.env;
  if (e.CUC_CDP_PORT === undefined || e.CUC_CDP_PORT === '') return DEFAULT_CDP_PORT;
  const n = Number(e.CUC_CDP_PORT);
  if (!Number.isInteger(n) || n <= 0 || n > 65535) return 0;
  return n;
}

function matchesHeadlessPreference(info, preference) {
  if (preference === 'headless') return !!info.headless;
  if (preference === 'headed') return !info.headless;
  return true;
}

async function resolveExistingDevtools(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const probeHttp = opts.devtoolsInfoFromHttp || devtoolsInfoFromHttp;
  const probeProfile = opts.existingDevtools || existingDevtools;
  const explicitRaw = opts.cdpUrl || env.CUC_CDP_URL;

  if (explicitRaw) {
    const endpoint = parseCdpEndpoint(explicitRaw);
    if (endpoint.type === 'ws') {
      return {
        wsUrl: endpoint.wsUrl,
        headless: !!opts.headless,
        source: 'cdp-url',
        external: true
      };
    }
    try {
      const info = await probeHttp(endpoint.url, 3000);
      return Object.assign(info, { source: 'cdp-url', external: true });
    } catch (error) {
      throw new CUCError(
        CODES.INTERNAL,
        '无法连接指定的浏览器调试地址（' + explicitRaw + '）：' + (error && error.message ? error.message : String(error))
      );
    }
  }

  const preference = opts.preference || 'any';
  const profiles = Array.isArray(opts.profiles) ? opts.profiles : [];
  for (let i = 0; i < profiles.length; i++) {
    const info = await probeProfile(profiles[i]);
    if (info && matchesHeadlessPreference(info, preference)) return info;
  }

  const port = opts.localPort !== undefined ? opts.localPort : localCdpPort(env);
  if (port > 0) {
    try {
      const info = await probeHttp('http://127.0.0.1:' + port, LOCAL_CDP_PROBE_TIMEOUT_MS);
      if (info && matchesHeadlessPreference(info, preference)) {
        return Object.assign(info, { source: 'local-port', external: true });
      }
    } catch (error) {
      // 本机默认端口未开启调试浏览器，继续按需启动
    }
  }

  return null;
}

function buildLaunchArgs(profile, startUrl, options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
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
    const size = opts.windowSize || (isTermux(env, platform) ? '412,820' : '1280,800');
    args.push('--headless=new', '--disable-gpu', '--disable-dev-shm-usage', '--window-size=' + size);
  } else {
    args.push('--new-window');
  }
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  if (isTermux(env, platform) || isRoot) {
    args.push('--no-sandbox');
  }
  if (startUrl) args.push(startUrl);
  return args;
}

async function launch(profile, targetUrl, options) {
  const opts = options || {};
  const executable = findBrowser(opts);
  const startUrl = targetUrl === undefined ? SSO_LOGIN : targetUrl;
  const args = buildLaunchArgs(profile, startUrl, opts);
  const child = spawn(executable, args, { detached: false, stdio: 'ignore' });
  child.on('error', function () {});
  child.unref();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const info = await existingDevtools(profile);
    if (info) {
      info.headless = !!opts.headless || !!info.headless;
      return { child: child, info: info };
    }
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  throw new CUCError(
    CODES.INTERNAL,
    '浏览器调试端口未就绪。若专用登录窗口已打开，请先关闭再重试'
  );
}

class CDPSession {
  constructor(cdp, sessionId, targetId) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this._listeners = [];
  }

  send(method, params) {
    return this.cdp.send(method, params, this.sessionId);
  }

  on(method, handler) {
    const self = this;
    const wrapped = function (params, message) {
      if (message.sessionId === self.sessionId) handler(params, message);
    };
    this._listeners.push({ method: method, handler: handler, wrapped: wrapped });
    this.cdp.on(method, wrapped);
  }

  off(method, handler) {
    for (let i = this._listeners.length - 1; i >= 0; i--) {
      const entry = this._listeners[i];
      if (entry.method === method && entry.handler === handler) {
        this.cdp.off(method, entry.wrapped);
        this._listeners.splice(i, 1);
      }
    }
  }

  async detach() {
    for (let i = 0; i < this._listeners.length; i++) {
      this.cdp.off(this._listeners[i].method, this._listeners[i].wrapped);
    }
    this._listeners = [];
    try {
      await this.cdp.send('Target.detachFromTarget', { sessionId: this.sessionId });
    } catch (error) {
      // 目标可能已关闭
    }
  }
}

class CDP {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    const self = this;
    socket.addEventListener('message', function (event) {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
      } catch (error) {
        return;
      }
      if (message.id) {
        const waiter = self.pending.get(message.id);
        if (!waiter) return;
        self.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message || 'CDP 调用失败'));
        else waiter.resolve(message.result || {});
        return;
      }
      if (message.method) {
        const set = self.listeners.get(message.method);
        if (!set) return;
        for (const fn of Array.from(set)) {
          try { fn(message.params || {}, message); } catch (error) { /* 忽略监听器异常 */ }
        }
      }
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

  on(method, handler) {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(handler);
  }

  off(method, handler) {
    const set = this.listeners.get(method);
    if (!set) return;
    set.delete(handler);
    if (!set.size) this.listeners.delete(method);
  }

  send(method, params, sessionId) {
    const self = this;
    if (this.closed) return Promise.reject(new Error('浏览器连接已关闭'));
    const id = this.nextId++;
    const payload = { id: id, method: method, params: params || {} };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise(function (resolve, reject) {
      self.pending.set(id, { resolve: resolve, reject: reject });
      self.socket.send(JSON.stringify(payload));
    });
  }

  async attach(targetId) {
    const result = await this.send('Target.attachToTarget', { targetId: targetId, flatten: true });
    return new CDPSession(this, result.sessionId, targetId);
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

async function closeTargets(cdp, targetIds) {
  for (let i = 0; i < targetIds.length; i++) {
    try {
      await cdp.send('Target.closeTarget', { targetId: targetIds[i] });
    } catch (error) {
      // 标签页可能已关闭
    }
  }
}

function reuseNotice(info) {
  if (info.source === 'cdp-url') return '已连接指定浏览器调试端点…';
  if (info.source === 'local-port') return '复用本机已打开的浏览器（调试端口 ' + info.port + '）…';
  return info.headless ? '复用已运行的无头浏览器…' : '复用已打开的专用浏览器窗口…';
}

async function captureSiteCookies(options) {
  const opts = options || {};
  if (!opts.url) throw new CUCError(CODES.INVALID_PARAM, '缺少要访问的地址');
  const host = opts.host || new URL(opts.url).hostname;
  const notify = opts.onStatus || function () {};
  const timeoutMs = opts.timeoutMs || 30000;
  const settleMs = opts.settleMs === undefined ? 5000 : opts.settleMs;
  const wantsHeadless = !!opts.headless;
  const profile = opts.profile || (wantsHeadless ? headlessBrowserProfileDir() : browserProfileDir());
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });

  let info = await resolveExistingDevtools({
    cdpUrl: opts.cdpUrl,
    profiles: [profile],
    preference: wantsHeadless ? 'any' : 'headed'
  });
  let launched = false;
  if (!info) {
    notify(wantsHeadless ? '正在后台通过人机检测…' : '正在打开独立浏览器窗口…');
    const started = await launch(profile, opts.url, { headless: wantsHeadless });
    info = started.info;
    launched = true;
  } else {
    notify(reuseNotice(info));
  }

  const cdp = await CDP.connect(info.wsUrl, 10000);
  const createdTargets = [];
  try {
    if (!launched) {
      const target = await cdp.send('Target.createTarget', { url: opts.url });
      if (target && target.targetId) createdTargets.push(target.targetId);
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
      await closeTargets(cdp, createdTargets);
      if (launched && !info.external) {
        try { await cdp.send('Browser.close', {}); } catch (error) { /* 忽略 */ }
      }
    }
    return { jar: jar, cookies: jar.toJSON(), kept: !!opts.keep };
  } finally {
    cdp.close();
  }
}

function decideLoginMode(options) {
  const opts = options || {};
  const graphical = opts.hasDisplay !== undefined ? !!opts.hasDisplay : hasGraphicalDisplay(opts.env, opts.platform);
  if (opts.headless) return { wantsHeadless: true, preference: 'headless', graphical: graphical };
  if (opts.show) return { wantsHeadless: false, preference: 'headed', graphical: graphical };
  return {
    wantsHeadless: !graphical,
    preference: 'any',
    graphical: graphical
  };
}

async function loginWithBrowser(options) {
  const opts = options || {};
  const notify = opts.onStatus || function () {};
  const mode = decideLoginMode(opts);
  const headedProfile = browserProfileDir();
  const headlessProfile = headlessBrowserProfileDir();
  const primaryProfile = mode.wantsHeadless ? headlessProfile : headedProfile;
  const profileOrder = mode.wantsHeadless ? [headlessProfile, headedProfile] : [headedProfile, headlessProfile];

  fs.mkdirSync(primaryProfile, { recursive: true, mode: 0o700 });

  let info = await resolveExistingDevtools({
    cdpUrl: opts.cdpUrl,
    profiles: profileOrder,
    preference: mode.preference,
    headless: mode.wantsHeadless
  });
  let launched = false;

  if (!info) {
    if (mode.wantsHeadless) {
      notify(mode.graphical ? '正在启动无头浏览器…' : '未检测到桌面图形环境，正在启动无头浏览器…');
      const started = await launch(primaryProfile, 'about:blank', { headless: true });
      info = started.info;
    } else {
      notify('正在打开独立浏览器窗口…');
      const started = await launch(primaryProfile, SSO_LOGIN, { headless: false });
      info = started.info;
    }
    launched = true;
  } else {
    notify(reuseNotice(info));
  }

  const cdp = await CDP.connect(info.wsUrl, 10000);
  const createdTargets = [];
  let pageSession = null;
  let bridge = null;
  let bridgeFinished = false;

  try {
    const existing = await getCookies(cdp);
    const useBridge = !!info.headless || mode.wantsHeadless || !mode.graphical;

    if (!hasLoginCookie(existing)) {
      let loginTargetId = null;
      if (!launched || info.headless || useBridge) {
        const target = await cdp.send('Target.createTarget', { url: SSO_LOGIN });
        loginTargetId = target && target.targetId ? target.targetId : null;
        if (loginTargetId) createdTargets.push(loginTargetId);
      }

      if (useBridge && loginTargetId) {
        pageSession = await cdp.attach(loginTargetId);
        const mobileViewport = isTermux(opts.env, opts.platform);
        bridge = await startLoginBridge({
          session: pageSession,
          viewport: mobileViewport
            ? { width: 412, height: 820, mobile: true }
            : { width: 1024, height: 760, mobile: false },
          initialStatus: '请在浏览器中完成登录（密码、滑块、短信或扫码均可）'
        });

        notify('本地登录页地址：' + bridge.url);
        if (opts.noOpen) {
          notify('已按 --no-open 跳过自动打开浏览器，请手动访问上述地址完成登录…');
        } else {
          const opened = await openUrl(bridge.url);
          if (opened.opened) {
            notify('已调起默认浏览器（' + opened.command + '），请在打开的页面中完成登录，成功后会自动继续…');
          } else {
            notify('未能自动调起默认浏览器，请在手机或电脑浏览器中打开上述地址完成登录（SSH 可先转发端口 ' + bridge.port + '）…');
          }
        }
      } else {
        notify('请在浏览器窗口中完成登录（密码、扫码或短信验证均可），登录成功后会自动继续…');
      }

      const loggedIn = await waitFor(cdp, hasLoginCookie, LOGIN_TIMEOUT_MS);
      if (!loggedIn) {
        throw new CUCError(CODES.TIMEOUT, '等待登录超时。可重新运行命令继续');
      }
      if (bridge) bridge.setStatus('检测到登录成功，正在建立各站点会话…');
    } else {
      notify('检测到已有登录态，正在建立各站点会话…');
    }

    const warnings = [];
    const bkjwTarget = await cdp.send('Target.createTarget', { url: BKJW_APP });
    if (bkjwTarget && bkjwTarget.targetId) createdTargets.push(bkjwTarget.targetId);
    const bkjwCookies = await waitFor(cdp, function (cookies) {
      return hasSiteCookie(cookies, 'bkjw.cuc.edu.cn');
    }, SITE_TIMEOUT_MS);
    if (!bkjwCookies) warnings.push('课表站点会话未建立，可能需要在课表页停留后重试');

    const pcardTarget = await cdp.send('Target.createTarget', { url: PCARD_LOGIN });
    if (pcardTarget && pcardTarget.targetId) createdTargets.push(pcardTarget.targetId);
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

    if (bridge) {
      bridge.finish(true, '登录成功，会话已保存到本机，可以关闭此页面并回到终端');
      bridgeFinished = true;
      await sleep(300);
    }

    if (!opts.keep) {
      await closeTargets(cdp, createdTargets);
      if (!info.external) {
        try { await cdp.send('Browser.close', {}); } catch (error) { /* 浏览器可能已自行退出 */ }
      }
    }
    return {
      jar: jar,
      warnings: warnings,
      kept: !!opts.keep && !info.external,
      reused: !launched,
      headless: !!info.headless
    };
  } catch (error) {
    if (bridge && !bridgeFinished) {
      bridge.finish(false, error && error.message ? error.message : '登录未完成');
      bridgeFinished = true;
      await sleep(200);
    }
    if (info.external && !opts.keep) {
      await closeTargets(cdp, createdTargets);
    }
    throw error;
  } finally {
    if (bridge) await bridge.close();
    if (pageSession) await pageSession.detach();
    cdp.close();
  }
}

async function loginSiteWithBrowser(options) {
  const opts = options || {};
  if (!opts.url) throw new CUCError(CODES.INVALID_PARAM, '缺少要访问的地址');
  const host = opts.host || new URL(opts.url).hostname;
  const notify = opts.onStatus || function () {};
  const mode = decideLoginMode(opts);
  const headedProfile = browserProfileDir();
  const headlessProfile = headlessBrowserProfileDir();
  const primaryProfile = mode.wantsHeadless ? headlessProfile : headedProfile;
  const profileOrder = mode.wantsHeadless ? [headlessProfile, headedProfile] : [headedProfile, headlessProfile];

  fs.mkdirSync(primaryProfile, { recursive: true, mode: 0o700 });

  let info = await resolveExistingDevtools({
    cdpUrl: opts.cdpUrl,
    profiles: profileOrder,
    preference: mode.preference,
    headless: mode.wantsHeadless
  });
  let launched = false;

  if (!info) {
    if (mode.wantsHeadless) {
      notify(mode.graphical ? '正在启动无头浏览器…' : '未检测到桌面图形环境，正在启动无头浏览器…');
      const started = await launch(primaryProfile, 'about:blank', { headless: true });
      info = started.info;
    } else {
      notify('正在打开独立浏览器窗口…');
      const started = await launch(primaryProfile, opts.url, { headless: false });
      info = started.info;
    }
    launched = true;
  } else {
    notify(reuseNotice(info));
  }

  const cdp = await CDP.connect(info.wsUrl, 10000);
  const createdTargets = [];
  let pageSession = null;
  let bridge = null;
  let bridgeFinished = false;

  try {
    const useBridge = !!info.headless || mode.wantsHeadless || !mode.graphical;
    const isLoggedIn = typeof opts.isLoggedIn === 'function'
      ? opts.isLoggedIn
      : async function (cookies) { return hasSiteCookie(cookies, host); };

    const existing = await getCookies(cdp);
    let loggedInJar = await isLoggedIn(toHostJar(existing, host), existing);

    if (!loggedInJar) {
      let loginTargetId = null;
      if (!launched || info.headless || useBridge) {
        const target = await cdp.send('Target.createTarget', { url: opts.url });
        loginTargetId = target && target.targetId ? target.targetId : null;
        if (loginTargetId) createdTargets.push(loginTargetId);
      }

      if (useBridge && loginTargetId) {
        pageSession = await cdp.attach(loginTargetId);
        const mobileViewport = isTermux(opts.env, opts.platform);
        bridge = await startLoginBridge({
          session: pageSession,
          viewport: mobileViewport
            ? { width: 412, height: 820, mobile: true }
            : { width: 1024, height: 760, mobile: false },
          initialStatus: opts.initialStatus || '请在浏览器中完成登录'
        });

        notify('本地登录页地址：' + bridge.url);
        if (opts.noOpen) {
          notify('已按 --no-open 跳过自动打开浏览器，请手动访问上述地址完成登录…');
        } else {
          const opened = await openUrl(bridge.url);
          if (opened.opened) {
            notify('已调起默认浏览器（' + opened.command + '），请在打开的页面中完成登录，成功后会自动继续…');
          } else {
            notify('未能自动调起默认浏览器，请在手机或电脑浏览器中打开上述地址完成登录（SSH 可先转发端口 ' + bridge.port + '）…');
          }
        }
      } else {
        notify(opts.windowStatus || '请在浏览器窗口中完成登录，登录成功后会自动继续…');
      }

      const deadline = Date.now() + (opts.timeoutMs || LOGIN_TIMEOUT_MS);
      while (Date.now() < deadline) {
        if (cdp.closed) throw new CUCError(CODES.CANCELLED, '登录窗口已关闭');
        const current = await getCookies(cdp);
        const candidateJar = toHostJar(current, host);
        if (candidateJar.cookies.length) {
          loggedInJar = await isLoggedIn(candidateJar, current);
          if (loggedInJar) break;
        }
        await sleep(1000);
      }

      if (!loggedInJar) {
        throw new CUCError(CODES.TIMEOUT, '等待登录超时。可重新运行命令继续');
      }
    } else {
      notify('检测到已有登录态，正在保存会话…');
    }

    const cookies = await getCookies(cdp);
    const jar = loggedInJar instanceof CookieJar ? loggedInJar : toHostJar(cookies, host);
    if (!jar.cookies.length) {
      throw new CUCError(CODES.AUTH_FAILED, '登录成功但未获取到站点 Cookie');
    }

    if (bridge) {
      bridge.finish(true, '登录成功，会话已保存到本机，可以关闭此页面并回到终端');
      bridgeFinished = true;
      await sleep(300);
    }

    if (!opts.keep) {
      await closeTargets(cdp, createdTargets);
      if (!info.external) {
        try { await cdp.send('Browser.close', {}); } catch (error) { /* 忽略 */ }
      }
    }
    return {
      jar: jar,
      kept: !!opts.keep && !info.external,
      reused: !launched,
      headless: !!info.headless
    };
  } catch (error) {
    if (bridge && !bridgeFinished) {
      bridge.finish(false, error && error.message ? error.message : '登录未完成');
      bridgeFinished = true;
      await sleep(200);
    }
    if (info.external && !opts.keep) {
      await closeTargets(cdp, createdTargets);
    }
    throw error;
  } finally {
    if (bridge) await bridge.close();
    if (pageSession) await pageSession.detach();
    cdp.close();
  }
}


/** Run a task in a disposable browser, never reusing another profile. */
async function withIsolatedPage(url, cookies, task) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-site-'));
  let started, cdp, page;
  try {
    started = await launch(profile, 'about:blank', { headless: true });
    cdp = await CDP.connect(started.info.wsUrl, 10000);
    const target = await cdp.send('Target.createTarget', { url: 'about:blank' });
    page = await cdp.attach(target.targetId);
    if (cookies.length) await page.send('Network.setCookies', { cookies });
    await page.send('Page.navigate', { url });
    return await task(page);
  } finally {
    if (page) {
      try { await page.send('Network.clearBrowserCookies', {}); } catch (error) { /* detached */ }
    }
    if (cdp) {
      try { await cdp.send('Browser.close', {}); } catch (error) { /* closed */ }
      cdp.close();
    }
    if (started && started.child) started.child.kill();
    if (path.dirname(path.resolve(profile)) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('cuc-site-')) {
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (error) { /* browser may still be closing */ }
    }
  }
}

module.exports = {
  withIsolatedPage,
  loginWithBrowser,
  loginSiteWithBrowser,
  captureSiteCookies,
  isCampusCookie,
  hasLoginCookie,
  hasSiteCookie,
  toHostJar,
  __test: {
    browserCandidates,
    findBrowser,
    parseCdpEndpoint,
    rewriteWsUrl,
    isHeadlessVersion,
    localCdpPort,
    matchesHeadlessPreference,
    resolveExistingDevtools,
    buildLaunchArgs,
    decideLoginMode,
    launch,
    existingDevtools,
    CDP,
    CDPSession,
    getCookies,
    toJar
  }
};
