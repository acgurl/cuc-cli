'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { __test } = require('../src/auth/browser');

const {
  browserCandidates,
  findBrowser,
  parseCdpEndpoint,
  rewriteWsUrl,
  isHeadlessVersion,
  localCdpPort,
  resolveExistingDevtools,
  buildLaunchArgs,
  decideLoginMode,
  CDP
} = __test;

test('浏览器候选发现：覆盖 Termux、PATH 与环境变量', function () {
  const termuxList = browserCandidates({
    env: {
      TERMUX_VERSION: '0.118.0',
      PREFIX: '/data/data/com.termux/files/usr',
      PATH: '/data/data/com.termux/files/usr/bin'
    },
    platform: 'linux',
    homedir: '/data/data/com.termux/files/home'
  });
  assert.ok(termuxList.some(function (p) { return p.indexOf('com.termux') !== -1 && p.endsWith('chromium'); }));

  const custom = findBrowser({
    env: { CUC_BROWSER: '/custom/chromium' },
    platform: 'linux',
    homedir: '/tmp',
    existsSync: function (p) { return p === '/custom/chromium'; }
  });
  assert.equal(custom, '/custom/chromium');

  assert.throws(function () {
    findBrowser({
      env: { TERMUX_VERSION: '0.118.0', PREFIX: '/data/data/com.termux/files/usr' },
      platform: 'linux',
      homedir: '/tmp',
      existsSync: function () { return false; }
    });
  }, /pkg install x11-repo && pkg install chromium/);
});

test('CDP 端点解析与远端 WebSocket 主机重写', function () {
  assert.deepEqual(parseCdpEndpoint('ws://127.0.0.1:9222/devtools/browser/1'), {
    type: 'ws',
    wsUrl: 'ws://127.0.0.1:9222/devtools/browser/1'
  });
  assert.deepEqual(parseCdpEndpoint('9222'), { type: 'http', url: 'http://127.0.0.1:9222' });
  assert.deepEqual(parseCdpEndpoint('192.168.1.8:9222'), { type: 'http', url: 'http://192.168.1.8:9222' });
  assert.deepEqual(parseCdpEndpoint('http://127.0.0.1:9333/'), { type: 'http', url: 'http://127.0.0.1:9333' });

  assert.equal(
    rewriteWsUrl('ws://127.0.0.1:9222/devtools/browser/abc', 'http://192.168.1.8:9222'),
    'ws://192.168.1.8:9222/devtools/browser/abc'
  );
  assert.equal(
    rewriteWsUrl('ws://127.0.0.1:9222/devtools/browser/abc', 'http://127.0.0.1:9222'),
    'ws://127.0.0.1:9222/devtools/browser/abc'
  );

  assert.equal(isHeadlessVersion({ Browser: 'HeadlessChrome/130.0.0.0' }), true);
  assert.equal(isHeadlessVersion({ Browser: 'Chrome/130.0.0.0', 'User-Agent': 'Mozilla/5.0' }), false);
});

test('复用已有浏览器优先级：显式 cdpUrl > 专用 profile > 本机默认调试端口', async function () {
  // 1. 显式 cdpUrl 优先
  const explicit = await resolveExistingDevtools({
    cdpUrl: 'http://127.0.0.1:9555',
    profiles: ['/p1'],
    devtoolsInfoFromHttp: async function (url) {
      assert.equal(url, 'http://127.0.0.1:9555');
      return { port: 9555, wsUrl: 'ws://127.0.0.1:9555/devtools/browser/x', headless: true };
    },
    existingDevtools: async function () { throw new Error('不应探测 profile'); }
  });
  assert.equal(explicit.source, 'cdp-url');
  assert.equal(explicit.external, true);
  assert.equal(explicit.headless, true);

  // 2. 显式 cdpUrl 不可达时报错，不静默回退
  await assert.rejects(resolveExistingDevtools({
    cdpUrl: 'http://127.0.0.1:9555',
    devtoolsInfoFromHttp: async function () { throw new Error('ECONNREFUSED'); }
  }), /无法连接指定的浏览器调试地址/);

  // 3. 无专用 profile 时复用本机 9222 已有浏览器
  const localPort = await resolveExistingDevtools({
    env: {},
    profiles: ['/p1'],
    existingDevtools: async function () { return null; },
    devtoolsInfoFromHttp: async function (url) {
      assert.equal(url, 'http://127.0.0.1:9222');
      return { port: 9222, wsUrl: 'ws://127.0.0.1:9222/devtools/browser/y', headless: false };
    }
  });
  assert.equal(localPort.source, 'local-port');
  assert.equal(localPort.external, true);

  // 4. CUC_CDP_PORT=0 关闭默认端口探测
  assert.equal(localCdpPort({ CUC_CDP_PORT: '0' }), 0);
  const none = await resolveExistingDevtools({
    env: { CUC_CDP_PORT: '0' },
    profiles: ['/p1'],
    existingDevtools: async function () { return null; },
    devtoolsInfoFromHttp: async function () { throw new Error('不应探测本机端口'); }
  });
  assert.equal(none, null);

  // 5. preference=headless 时跳过非无头实例
  const skipped = await resolveExistingDevtools({
    env: {},
    profiles: ['/p1'],
    preference: 'headless',
    existingDevtools: async function () {
      return { port: 9111, wsUrl: 'ws://127.0.0.1:9111/b', headless: false, source: 'profile', external: false };
    },
    devtoolsInfoFromHttp: async function () {
      return { port: 9222, wsUrl: 'ws://127.0.0.1:9222/b', headless: true };
    }
  });
  assert.equal(skipped.source, 'local-port');
  assert.equal(skipped.headless, true);
});

test('启动参数与登录模式决策：Termux 与无图形环境自动切换无头', function () {
  assert.deepEqual(decideLoginMode({ env: { TERMUX_VERSION: '0.118.0' }, platform: 'linux' }), {
    wantsHeadless: true,
    preference: 'any',
    graphical: false
  });
  assert.deepEqual(decideLoginMode({ env: {}, platform: 'win32' }), {
    wantsHeadless: false,
    preference: 'any',
    graphical: true
  });
  assert.deepEqual(decideLoginMode({ env: {}, platform: 'win32', headless: true }), {
    wantsHeadless: true,
    preference: 'headless',
    graphical: true
  });
  assert.deepEqual(decideLoginMode({ env: {}, platform: 'linux', show: true }), {
    wantsHeadless: false,
    preference: 'headed',
    graphical: false
  });

  const termuxArgs = buildLaunchArgs('/tmp/prof', 'about:blank', {
    headless: true,
    env: { TERMUX_VERSION: '0.118.0' },
    platform: 'linux'
  });
  assert.ok(termuxArgs.includes('--headless=new'));
  assert.ok(termuxArgs.includes('--disable-dev-shm-usage'));
  assert.ok(termuxArgs.includes('--no-sandbox'));
  assert.ok(termuxArgs.includes('--window-size=412,820'));
});

test('CDP 会话 attach 与按 sessionId 隔离事件分发', async function () {
  const sent = [];
  const handlers = { message: [], close: [] };
  const fakeSocket = {
    addEventListener: function (type, fn) { handlers[type].push(fn); },
    send: function (raw) {
      const msg = JSON.parse(raw);
      sent.push(msg);
      if (msg.method === 'Target.attachToTarget') {
        handlers.message.forEach(function (fn) {
          fn({ data: JSON.stringify({ id: msg.id, result: { sessionId: 'S-1' } }) });
        });
      } else {
        handlers.message.forEach(function (fn) {
          fn({ data: JSON.stringify({ id: msg.id, result: { ok: true } }) });
        });
      }
    },
    close: function () {}
  };

  const cdp = new CDP(fakeSocket);
  const session = await cdp.attach('T-1');
  assert.equal(session.sessionId, 'S-1');

  const received = [];
  session.on('Page.screencastFrame', function (params) { received.push(params.seq); });

  // 其他 session 的事件不应触发当前 session 回调
  handlers.message.forEach(function (fn) {
    fn({ data: JSON.stringify({ method: 'Page.screencastFrame', sessionId: 'S-2', params: { seq: 1 } }) });
    fn({ data: JSON.stringify({ method: 'Page.screencastFrame', sessionId: 'S-1', params: { seq: 2 } }) });
  });
  assert.deepEqual(received, [2]);

  await session.send('Page.enable', {});
  const enableCall = sent.find(function (m) { return m.method === 'Page.enable'; });
  assert.equal(enableCall.sessionId, 'S-1');

  await session.detach();
  handlers.message.forEach(function (fn) {
    fn({ data: JSON.stringify({ method: 'Page.screencastFrame', sessionId: 'S-1', params: { seq: 3 } }) });
  });
  assert.deepEqual(received, [2]);
});
