'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { buildArgv, createHandler, authorize, statusForExit } = require('../src/server');

function url(pathname) {
  return new URL(pathname, 'http://localhost');
}

test('buildArgv 把路径映射为命令、把查询参数映射为选项', function () {
  assert.deepStrictEqual(
    buildArgv(url('/tt/today?date=2026-10-24')),
    ['tt', 'today', '--date', '2026-10-24', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/activity/show/53')),
    ['activity', 'show', '53', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/card/tx?from=2026-10-01&to=2026-10-24&size=10')),
    ['card', 'tx', '--from', '2026-10-01', '--to', '2026-10-24', '--size', '10', '--json']
  );
  assert.deepStrictEqual(buildArgv(url('/status')), ['status', '--json']);
  assert.deepStrictEqual(
    buildArgv(url('/lms/courses?term=2026-1&size=10')),
    ['lms', 'courses', '--term', '2026-1', '--size', '10', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lms/course/186957')),
    ['lms', 'course', '186957', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/jw/exams?term=2026-2027-1')),
    ['jw', 'exams', '--term', '2026-2027-1', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/jw/plan?courses=1')),
    ['jw', 'plan', '--courses', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/status')),
    ['lib', 'status', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/seats?date=2026-11-26&floor=5')),
    ['lib', 'seats', '--date', '2026-11-26', '--floor', '5', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/seats/my?type=history&page=2&size=5')),
    ['lib', 'seats', 'my', '--type', 'history', '--page', '2', '--size', '5', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/spaces?type=研讨间&free=1')),
    ['lib', 'spaces', '--type', '研讨间', '--free', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/spaces/my?type=reservations')),
    ['lib', 'spaces', 'my', '--type', 'reservations', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/db?type=chinese&search=知网&size=10')),
    ['lib', 'db', '--type', 'chinese', '--search', '知网', '--size', '10', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/db/show/6')),
    ['lib', 'db', 'show', '6', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/news?page=2&size=5')),
    ['lib', 'news', '--page', '2', '--size', '5', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/book/search?keyword=传播学&field=title&size=5')),
    ['lib', 'book', 'search', '--keyword', '传播学', '--field', 'title', '--size', '5', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/lib/book/show/01h0445426')),
    ['lib', 'book', 'show', '01h0445426', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/room/free?date=2026-11-04&period=5-8')),
    ['room', 'free', '--date', '2026-11-04', '--period', '5-8', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/room/show?room=一教104&date=2026-11-04')),
    ['room', 'show', '--room', '一教104', '--date', '2026-11-04', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/net/status')),
    ['net', 'status', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/net/detail-log?from=2026-10-01&to=2026-10-24&all=1')),
    ['net', 'detail-log', '--from', '2026-10-01', '--to', '2026-10-24', '--all', '--json']
  );
  assert.throws(function () { buildArgv(url('/lib/book/auth')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/library/book/auth')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/lib/book/auth/extra')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/net/login')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/net/logout')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/inet/login')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/network/logout')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/mail/auth')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/mail/login')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/mail/logout')); }, /需要在本机交互执行/);
  assert.throws(function () { buildArgv(url('/email/auth')); }, /需要在本机交互执行/);
  assert.deepStrictEqual(buildArgv(url('/mail/status')), ['mail', 'status', '--json']);
  assert.deepStrictEqual(buildArgv(url('/mail/unread')), ['mail', 'unread', '--json']);
  assert.deepStrictEqual(
    buildArgv(url('/mail/list?folder=inbox&unread=1&size=10')),
    ['mail', 'list', '--folder', 'inbox', '--unread', '--size', '10', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/mail/show/AL6AQgAdKoTxe8hghmp-I4qp')),
    ['mail', 'show', 'AL6AQgAdKoTxe8hghmp-I4qp', '--json']
  );
  assert.deepStrictEqual(buildArgv(url('/notice/columns')), ['notice', 'columns', '--json']);
  assert.deepStrictEqual(
    buildArgv(url('/notice/list?column=校园公告&unread=1&size=10')),
    ['notice', 'list', '--column', '校园公告', '--unread', '--size', '10', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/notice/show/60912E0075FCC5B2E063210B10AC76CE')),
    ['notice', 'show', '60912E0075FCC5B2E063210B10AC76CE', '--json']
  );
  assert.deepStrictEqual(buildArgv(url('/portal/summary')), ['portal', 'summary', '--json']);
  assert.deepStrictEqual(buildArgv(url('/portal/todo')), ['portal', 'todo', '--json']);
  assert.deepStrictEqual(buildArgv(url('/portal/schedule')), ['portal', 'schedule', '--json']);
  assert.deepStrictEqual(
    buildArgv(url('/portal/services?search=教务&category=系统')),
    ['portal', 'services', '--search', '教务', '--category', '系统', '--json']
  );
  assert.deepStrictEqual(buildArgv(url('/portal/profile')), ['portal', 'profile', '--json']);
});

test('buildArgv 处理布尔选项并忽略重复项', function () {
  assert.deepStrictEqual(
    buildArgv(url('/tt/week?week=7&week=8&all=1&json=1')),
    ['tt', 'week', '--week', '7', '--all', '--json']
  );
  assert.deepStrictEqual(
    buildArgv(url('/activity/list?all=0&search=讲座')),
    ['activity', 'list', '--search', '讲座', '--json']
  );
  assert.throws(function () { buildArgv(url('/tt/week?all=maybe')); }, /只接受 0 或 1/);
});

test('buildArgv 不暴露登录与交互式选项', function () {
  assert.throws(function () { buildArgv(url('/login')); }, /不允许/);
  assert.throws(function () { buildArgv(url('/logout')); }, /不允许/);
  assert.throws(function () { buildArgv(url('/tt/today?web=1')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/tt/today?password-stdin=1')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/tt/today?user=123')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/tt/today?show-pii=1')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/status?show-pii=1')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/status?headless=1')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/status?no-open=1')); }, /非法选项/);
  assert.throws(function () { buildArgv(url('/status?cdp-url=http://127.0.0.1:9222')); }, /非法选项/);
});

test('buildArgv 拒绝非法路径与空选项值', function () {
  assert.throws(function () { buildArgv(url('/tt/a%2Fb')); }, /非法路径片段/);
  assert.throws(function () { buildArgv(url('/tt/today?date')); }, /缺少值/);
  assert.throws(function () { buildArgv(url('/tt/today?Date=1')); }, /非法选项/);
});

test('authorize 支持 X-API-Key 与 Bearer', function () {
  assert.strictEqual(authorize({ headers: { 'x-api-key': 'secret' } }, 'secret'), true);
  assert.strictEqual(authorize({ headers: { authorization: 'Bearer secret' } }, 'secret'), true);
  assert.strictEqual(authorize({ headers: { 'x-api-key': 'nope' } }, 'secret'), false);
  assert.strictEqual(authorize({ headers: {} }, 'secret'), false);
});

test('statusForExit 把 CLI 退出码映射为 HTTP 状态', function () {
  assert.strictEqual(statusForExit(0), 200);
  assert.strictEqual(statusForExit(1), 400);
  assert.strictEqual(statusForExit(2), 401);
  assert.strictEqual(statusForExit(3), 502);
  assert.strictEqual(statusForExit(124), 504);
  assert.strictEqual(statusForExit(130), 400);
  assert.strictEqual(statusForExit(-1), 500);
});

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise(function (resolve) { server.listen(0, '127.0.0.1', resolve); });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(base);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(function (resolve) { server.close(resolve); });
  }
}

test('HTTP 接口透传 CLI 的 JSON 输出', async function () {
  let received = null;
  const handler = createHandler({
    key: 'test-key',
    log: false,
    runCli: async function (argv) {
      received = argv;
      return { code: 0, stdout: '{"loggedIn":true}', stderr: '' };
    }
  });

  await withServer(handler, async function (base) {
    const response = await fetch(base + '/status', { headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.deepStrictEqual(await response.json(), { loggedIn: true });
  });
  assert.deepStrictEqual(received, ['status', '--json']);
});

test('HTTP 接口拒绝错误的 key', async function () {
  const handler = createHandler({ key: 'test-key', log: false, runCli: async function () { throw new Error('不应执行'); } });
  await withServer(handler, async function (base) {
    const missing = await fetch(base + '/status');
    assert.strictEqual(missing.status, 401);
    const wrong = await fetch(base + '/status', { headers: { Authorization: 'Bearer nope' } });
    assert.strictEqual(wrong.status, 401);
    assert.deepStrictEqual(await wrong.json(), { error: '未授权：缺少或错误的 API Key' });
  });
});

test('HTTP 接口把 CLI 失败映射为对应状态码', async function () {
  const handler = createHandler({
    key: 'test-key',
    log: false,
    runCli: async function () { return { code: 2, stdout: '', stderr: '会话已过期，请重新登录' }; }
  });
  await withServer(handler, async function (base) {
    const response = await fetch(base + '/tt/today', { headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(response.status, 401);
    assert.deepStrictEqual(await response.json(), { error: '会话已过期，请重新登录', exitCode: 2 });
  });
});

test('HTTP 接口拒绝非 GET 请求', async function () {
  const handler = createHandler({ key: 'test-key', log: false, runCli: async function () { throw new Error('不应执行'); } });
  await withServer(handler, async function (base) {
    const response = await fetch(base + '/status', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(response.status, 405);
    assert.strictEqual(response.headers.get('allow'), 'GET');
  });
});
