'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { buildArgv, createHandler, authorize, statusForExit, runInProcess } = require('../src/server');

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
  assert.deepStrictEqual(buildArgv(url('/qrcode/show')), ['qrcode', 'show', '--json']);
  assert.deepStrictEqual(
    buildArgv(url('/qrcode/show?scene=1167033975810387968')),
    ['qrcode', 'show', '--scene', '1167033975810387968', '--json']
  );
  assert.deepStrictEqual(buildArgv(url('/qrcode/info')), ['qrcode', 'info', '--json']);
  assert.deepStrictEqual(buildArgv(url('/qr/show')), ['qr', 'show', '--json']);
  assert.throws(function () { buildArgv(url('/qrcode/show?open=1')); }, /非法选项/);
  assert.deepStrictEqual(
    buildArgv(url('/tt/today?profile=alice&date=2026-10-24')),
    ['tt', 'today', '--profile', 'alice', '--date', '2026-10-24', '--json']
  );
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
  assert.throws(function () { buildArgv(url('/tt/today?profile=../bad')); }, /非法的配置名称/);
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
    assert.strictEqual(response.headers.get('cache-control'), 'no-store');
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

test('HTTP 认证接口：微信扫码登录、轮询、图片下载、取消、注销与错误码', async function () {
  const calls = [];
  const fakeAuthManager = {
    startWechatLogin: async function () {
      calls.push('start');
      return {
        taskId: 'task_123',
        status: 'pending',
        message: '请扫码',
        confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=u1',
        qrPath: '/auth/login/wechat/task_123/qr',
        qrMimeType: 'image/png',
        qrBase64: Buffer.from('png').toString('base64')
      };
    },
    getTask: function (taskId) {
      calls.push('get:' + taskId);
      if (taskId !== 'task_123') return null;
      return { taskId: 'task_123', status: 'pending' };
    },
    waitForTask: async function (taskId, opts) {
      calls.push('wait:' + taskId + ':' + (opts.timeoutMs || 'default'));
      if (taskId !== 'task_123') return null;
      return { taskId: 'task_123', status: 'confirmed' };
    },
    getQrImage: function (taskId) {
      if (taskId !== 'task_123') return null;
      return { buffer: Buffer.from('png-bin'), mimeType: 'image/png' };
    },
    cancelTask: function (taskId) {
      if (taskId !== 'task_123') return null;
      return { taskId: 'task_123', status: 'cancelled' };
    },
    logout: function () {
      calls.push('logout');
      return { loggedOut: true, cleared: true };
    }
  };

  const handler = createHandler({
    key: 'test-key',
    log: false,
    authManager: fakeAuthManager,
    runCli: async function () { throw new Error('不应调用 CLI'); }
  });

  await withServer(handler, async function (base) {
    const unauth = await fetch(base + '/auth/login/wechat', { method: 'POST' });
    assert.strictEqual(unauth.status, 401);

    const wrongMethodStart = await fetch(base + '/auth/login/wechat', {
      method: 'GET',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(wrongMethodStart.status, 405);
    assert.strictEqual(wrongMethodStart.headers.get('allow'), 'POST');

    const startRes = await fetch(base + '/auth/login/wechat', {
      method: 'POST',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(startRes.status, 200);
    const startBody = await startRes.json();
    assert.strictEqual(startBody.taskId, 'task_123');

    const qrRes = await fetch(base + '/auth/login/wechat/task_123/qr', {
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(qrRes.status, 200);
    assert.strictEqual(qrRes.headers.get('content-type'), 'image/png');
    assert.strictEqual(Buffer.from(await qrRes.arrayBuffer()).toString(), 'png-bin');

    const getRes = await fetch(base + '/auth/login/wechat/task_123', {
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual((await getRes.json()).status, 'pending');

    const waitRes = await fetch(base + '/auth/login/wechat/task_123?wait=1&timeout=5000', {
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(waitRes.status, 200);
    assert.strictEqual((await waitRes.json()).status, 'confirmed');

    const delRes = await fetch(base + '/auth/login/wechat/task_123', {
      method: 'DELETE',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(delRes.status, 200);
    assert.strictEqual((await delRes.json()).status, 'cancelled');

    const missingRes = await fetch(base + '/auth/login/wechat/missing', {
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(missingRes.status, 404);

    const logoutRes = await fetch(base + '/auth/logout', {
      method: 'POST',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(logoutRes.status, 200);
    assert.deepStrictEqual(await logoutRes.json(), { loggedOut: true, cleared: true });

    const unknownAuth = await fetch(base + '/auth/other', {
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(unknownAuth.status, 404);
  });

  assert.deepStrictEqual(calls, ['start', 'get:task_123', 'wait:task_123:5000', 'get:missing', 'logout']);
});

test('HTTP 子站点认证接口：OPAC、校内邮箱与校园网认证及注销', async function () {
  const calls = [];
  const fakeAuthManager = {
    authOpac: async function () {
      calls.push('opac-auth');
      return { authenticated: true, updatedAt: '2026-11-26T06:00:00.000Z' };
    },
    logoutOpac: function () {
      calls.push('opac-logout');
      return { loggedOut: true, cleared: true };
    },
    startMailAuth: async function () {
      calls.push('mail-start');
      return { taskId: 'mail_1', status: 'sms_required', mobile: '138****0000' };
    },
    submitMailSms: async function (taskId, code) {
      calls.push('mail-sms:' + taskId + ':' + code);
      if (taskId !== 'mail_1') return null;
      return { taskId: taskId, status: 'confirmed', source: 'sms' };
    },
    logoutMail: function () {
      calls.push('mail-logout');
      return { loggedOut: true, cleared: true };
    },
    startNetLogin: async function () {
      calls.push('net-start');
      return {
        taskId: 'net_1',
        status: 'captcha_required',
        captchaPath: '/auth/net/net_1/captcha',
        captchaMimeType: 'image/png',
        captchaBase64: Buffer.from('cap').toString('base64')
      };
    },
    getNetCaptchaImage: function (taskId) {
      if (taskId !== 'net_1') return null;
      return { buffer: Buffer.from('cap-bin'), mimeType: 'image/png' };
    },
    submitNetLogin: async function (taskId, body) {
      calls.push('net-submit:' + taskId + ':' + body.verifyCode);
      if (taskId !== 'net_1') return null;
      return { taskId: taskId, status: 'sms_required', message: '请输入短信验证码' };
    },
    submitNetSms: async function (taskId, smsCode) {
      calls.push('net-sms:' + taskId + ':' + smsCode);
      if (taskId !== 'net_1') return null;
      return { taskId: taskId, status: 'confirmed', source: 'password' };
    },
    cancelNetTask: function (taskId) {
      calls.push('net-cancel:' + taskId);
      if (taskId !== 'net_1') return null;
      return { taskId: taskId, status: 'cancelled' };
    },
    logoutNet: function () {
      calls.push('net-logout');
      return { loggedOut: true, cleared: true };
    }
  };

  const handler = createHandler({
    key: 'test-key',
    log: false,
    authManager: fakeAuthManager,
    runCli: async function () { throw new Error('不应调用 CLI'); }
  });

  await withServer(handler, async function (base) {
    const opac = await fetch(base + '/auth/lib/book', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(opac.status, 200);
    assert.strictEqual((await opac.json()).authenticated, true);

    const opacLogout = await fetch(base + '/auth/lib/book/logout', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(opacLogout.status, 200);

    const mailStart = await fetch(base + '/auth/mail', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(mailStart.status, 200);
    assert.strictEqual((await mailStart.json()).status, 'sms_required');

    const badJson = await fetch(base + '/auth/mail/mail_1/sms', {
      method: 'POST',
      headers: { 'X-API-Key': 'test-key', 'Content-Type': 'application/json' },
      body: '{bad'
    });
    assert.strictEqual(badJson.status, 400);

    const mailSms = await fetch(base + '/auth/mail/mail_1/sms', {
      method: 'POST',
      headers: { 'X-API-Key': 'test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '123456' })
    });
    assert.strictEqual(mailSms.status, 200);
    assert.strictEqual((await mailSms.json()).status, 'confirmed');

    const mailLogout = await fetch(base + '/auth/mail/logout', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(mailLogout.status, 200);

    const netStart = await fetch(base + '/auth/net', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(netStart.status, 200);
    assert.strictEqual((await netStart.json()).taskId, 'net_1');

    const netCaptcha = await fetch(base + '/auth/net/net_1/captcha', { headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(netCaptcha.status, 200);
    assert.strictEqual(netCaptcha.headers.get('content-type'), 'image/png');
    assert.strictEqual(Buffer.from(await netCaptcha.arrayBuffer()).toString(), 'cap-bin');

    const netSubmit = await fetch(base + '/auth/net/net_1/submit', {
      method: 'POST',
      headers: { 'X-API-Key': 'test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '20260001', password: 'pw', verifyCode: 'abcd' })
    });
    assert.strictEqual(netSubmit.status, 200);
    assert.strictEqual((await netSubmit.json()).status, 'sms_required');

    const netSms = await fetch(base + '/auth/net/net_1/sms', {
      method: 'POST',
      headers: { 'X-API-Key': 'test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ smsCode: '654321' })
    });
    assert.strictEqual(netSms.status, 200);
    assert.strictEqual((await netSms.json()).status, 'confirmed');

    const netCancel = await fetch(base + '/auth/net/net_1', {
      method: 'DELETE',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(netCancel.status, 200);
    assert.strictEqual((await netCancel.json()).status, 'cancelled');

    const netMissing = await fetch(base + '/auth/net/missing', {
      method: 'DELETE',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(netMissing.status, 404);

    const wrongMethod = await fetch(base + '/auth/net', {
      method: 'GET',
      headers: { 'X-API-Key': 'test-key' }
    });
    assert.strictEqual(wrongMethod.status, 405);
    assert.strictEqual(wrongMethod.headers.get('allow'), 'POST');

    const netLogout = await fetch(base + '/auth/net/logout', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(netLogout.status, 200);
  });

  assert.deepStrictEqual(calls, [
    'opac-auth',
    'opac-logout',
    'mail-start',
    'mail-sms:mail_1:123456',
    'mail-logout',
    'net-start',
    'net-submit:net_1:abcd',
    'net-sms:net_1:654321',
    'net-cancel:net_1',
    'net-cancel:missing',
    'net-logout'
  ]);
});

test('HTTP 多用户配置：query/header 透传、/profiles 管理与认证任务隔离', async function () {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const store = require('../src/store');
  const { CookieJar } = require('../src/cookies');
  const { createLoginManager } = require('../src/auth/login-manager');

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-srv-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  try {
    const cliCalls = [];
    const manager = createLoginManager({
      renderQrTerminal: function () { return 'qr'; },
      prepareLoginSession: async function () { return null; },
      loginWithWechat: async function (opts) {
        await opts.onQrCode({
          confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=u1',
          imageBuffer: Buffer.from('qr-bin'),
          imageMimeType: 'image/png',
          refreshed: false
        });
        const jar = new CookieJar();
        jar.setCookie('CASTGC=TGT-HTTP; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/callback');
        return { jar: jar, warnings: [] };
      }
    });

    const handler = createHandler({
      key: 'test-key',
      log: false,
      authManager: manager,
      runCli: async function (argv, opts) {
        cliCalls.push({ argv: argv, profile: opts.profile || null });
        return { code: 0, stdout: JSON.stringify({ ok: true, argv: argv, profile: opts.profile || null }), stderr: '' };
      }
    });

    await withServer(handler, async function (base) {
      // 查询参数 ?profile= 与请求头 X-CUC-Profile 透传
      const rQuery = await fetch(base + '/tt/today?profile=alice', { headers: { 'X-API-Key': 'test-key' } });
      assert.strictEqual(rQuery.status, 200);

      const rHeader = await fetch(base + '/tt/today', {
        headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'bob' }
      });
      assert.strictEqual(rHeader.status, 200);

      const rBadHeader = await fetch(base + '/tt/today', {
        headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': '../evil' }
      });
      assert.strictEqual(rBadHeader.status, 400);

      assert.deepStrictEqual(cliCalls, [
        { argv: ['tt', 'today', '--profile', 'alice', '--json'], profile: null },
        { argv: ['tt', 'today', '--json'], profile: 'bob' }
      ]);

      // /profiles 创建、切换、列表、删除
      const createRes = await fetch(base + '/profiles', {
        method: 'POST',
        headers: { 'X-API-Key': 'test-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'alice' })
      });
      assert.strictEqual(createRes.status, 200);
      assert.deepStrictEqual(await createRes.json(), { created: true, name: 'alice', active: false });

      const useRes = await fetch(base + '/profiles/use', {
        method: 'POST',
        headers: { 'X-API-Key': 'test-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'alice' })
      });
      assert.strictEqual(useRes.status, 200);
      assert.deepStrictEqual(await useRes.json(), { switched: true, active: 'alice' });

      // 针对 bob 发起扫码并等待完成
      const startBob = await fetch(base + '/auth/login/wechat', {
        method: 'POST',
        headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'bob' }
      });
      assert.strictEqual(startBob.status, 200);
      const bobTask = await startBob.json();
      assert.strictEqual(bobTask.profile, 'bob');

      // 跨配置查询任务返回 404
      const crossPoll = await fetch(base + '/auth/login/wechat/' + bobTask.taskId + '?profile=alice', {
        headers: { 'X-API-Key': 'test-key' }
      });
      assert.strictEqual(crossPoll.status, 404);

      const okPoll = await fetch(base + '/auth/login/wechat/' + bobTask.taskId + '?wait=1&profile=bob', {
        headers: { 'X-API-Key': 'test-key' }
      });
      assert.strictEqual(okPoll.status, 200);
      assert.strictEqual((await okPoll.json()).status, 'confirmed');
      assert.ok(store.runWithProfile('bob', function () { return store.loadSession(); }));
      assert.strictEqual(store.runWithProfile('alice', function () { return store.loadSession(); }), null);

      const listRes = await fetch(base + '/profiles', { headers: { 'X-API-Key': 'test-key' } });
      assert.strictEqual(listRes.status, 200);
      const listBody = await listRes.json();
      assert.strictEqual(listBody.active, 'alice');
      assert.ok(listBody.profiles.some(function (p) { return p.name === 'bob' && p.loggedIn === true; }));

      const delRes = await fetch(base + '/profiles/bob', {
        method: 'DELETE',
        headers: { 'X-API-Key': 'test-key' }
      });
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual((await delRes.json()).deleted, true);
    });
    manager.dispose();
  } finally {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('HTTP 多租户强隔离模式：禁用 /profiles、拒绝 ?profile=、强制要求 X-CUC-Profile', async function () {
  const cliCalls = [];
  const handler = createHandler({
    key: 'test-key',
    log: false,
    multiTenant: true,
    runCli: async function (argv, opts) {
      cliCalls.push({ argv: argv, profile: opts.profile || null });
      return { code: 0, stdout: JSON.stringify({ ok: true, profile: opts.profile || null }), stderr: '' };
    }
  });

  await withServer(handler, async function (base) {
    const indexRes = await fetch(base + '/', { headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(indexRes.status, 200);

    const profilesRes = await fetch(base + '/profiles', { headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'alice' } });
    assert.strictEqual(profilesRes.status, 403);

    const missingHeader = await fetch(base + '/tt/today', { headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(missingHeader.status, 400);

    const missingAuthHeader = await fetch(base + '/auth/logout', { method: 'POST', headers: { 'X-API-Key': 'test-key' } });
    assert.strictEqual(missingAuthHeader.status, 400);

    const queryAttempt = await fetch(base + '/tt/today?profile=bob', {
      headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'alice' }
    });
    assert.strictEqual(queryAttempt.status, 400);

    const okRes = await fetch(base + '/tt/today', {
      headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'alice' }
    });
    assert.strictEqual(okRes.status, 200);
    assert.deepStrictEqual(await okRes.json(), { ok: true, profile: 'alice' });
  });

  assert.deepStrictEqual(cliCalls, [{ argv: ['tt', 'today', '--json'], profile: 'alice' }]);
});

test('runInProcess 进程内并发调度隔离 profile、强制脱敏并映射错误码', async function () {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const store = require('../src/store');
  const privacy = require('../src/privacy');
  const { CookieJar } = require('../src/cookies');

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-inproc-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  privacy.setRaw(true);
  try {
    store.runWithProfile('alice', function () {
      const jar = new CookieJar();
      jar.add({ name: 'CASTGC', value: 'TGT-A', domain: 'sso.cuc.edu.cn', hostOnly: true, path: '/', expires: null });
      store.saveSession(jar, { source: 'wechat', username: '20260001' });
      store.saveMailSession(jar, { source: 'sso', email: '20260001@mails.cuc.edu.cn', origin: 'https://mail.qiye.163.com', sid: 'sid-a' });
    });

    // 直接测试 runInProcess：未登录用户触发 AUTH_REQUIRED (退出码 2)
    const unauth = await runInProcess(['tt', 'today', '--json'], { profile: 'bob' });
    assert.strictEqual(unauth.code, 2);
    assert.match(unauth.stderr, /未登录/);

    // 已登录用户查询 mail status，且即使全局 raw=true，runInProcess 内也强制脱敏
    const mailRes = await runInProcess(['mail', 'status', '--json'], { profile: 'alice' });
    assert.strictEqual(mailRes.code, 0);
    const mailJson = JSON.parse(mailRes.stdout);
    assert.strictEqual(mailJson.loggedIn, true);
    assert.strictEqual(mailJson.email, '20***@mails.cuc.edu.cn');
    assert.strictEqual(privacy.isRaw(), true);

    // 默认 createHandler 不传 runCli 时直接走 runInProcess，并发隔离不同用户
    const handler = createHandler({ key: 'test-key', log: false, multiTenant: true });
    await withServer(handler, async function (base) {
      const [rAlice, rBob, authAlice, authBob] = await Promise.all([
        fetch(base + '/mail/status', { headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'alice' } }),
        fetch(base + '/tt/today', { headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'bob' } }),
        fetch(base + '/auth/status', { headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'alice' } }),
        fetch(base + '/auth/status', { headers: { 'X-API-Key': 'test-key', 'X-CUC-Profile': 'bob' } })
      ]);

      assert.strictEqual(rAlice.status, 200);
      assert.strictEqual((await rAlice.json()).loggedIn, true);

      assert.strictEqual(rBob.status, 401);
      assert.strictEqual((await rBob.json()).exitCode, 2);

      assert.strictEqual(authAlice.status, 200);
      const stAlice = await authAlice.json();
      assert.strictEqual(stAlice.profile, 'alice');
      assert.strictEqual(stAlice.sso.loggedIn, true);
      assert.strictEqual(stAlice.mail.loggedIn, true);
      assert.strictEqual(stAlice.mail.email, '20***@mails.cuc.edu.cn');
      assert.strictEqual(stAlice.net.loggedIn, false);
      assert.strictEqual(stAlice.opac.loggedIn, false);

      assert.strictEqual(authBob.status, 200);
      const stBob = await authBob.json();
      assert.strictEqual(stBob.profile, 'bob');
      assert.strictEqual(stBob.sso.loggedIn, false);
      assert.strictEqual(stBob.mail.loggedIn, false);
    });
  } finally {
    privacy.setRaw(false);
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
