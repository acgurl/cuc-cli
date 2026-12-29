'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { listTools, buildRequest } = require('../src/tools');
const { createMcp, loadConfig } = require('../src/index');
const { createClient } = require('../src/client');

test('工具列表覆盖全部命令', function () {
  const tools = listTools();
  assert.deepStrictEqual(
    tools.map(function (tool) { return tool.name; }),
    ['cuc_status', 'cuc_auth', 'cuc_profile', 'cuc_timetable', 'cuc_jw', 'cuc_card', 'cuc_activity', 'cuc_message', 'cuc_notice', 'cuc_portal', 'cuc_visitor', 'cuc_lms', 'cuc_library', 'cuc_library_book', 'cuc_library_seat', 'cuc_library_space', 'cuc_room', 'cuc_lab', 'cuc_net', 'cuc_mail', 'cuc_qrcode', 'cuc_request']
  );

  const expected = {
    cuc_auth: [
      'login', 'poll', 'cancel', 'logout',
      'opac-auth', 'opac-logout',
      'mail-auth', 'mail-sms', 'mail-logout',
      'net-start', 'net-submit', 'net-sms', 'net-cancel', 'net-logout'
    ],
    cuc_profile: ['list', 'current', 'create', 'use', 'delete'],
    cuc_timetable: ['current', 'today', 'week', 'terms', 'periods', 'adjust', 'unscheduled'],
    cuc_jw: ['exams', 'scores', 'progress', 'plan', 'profile'],
    cuc_card: ['balance', 'bills', 'tx', 'dict'],
    cuc_activity: ['list', 'home', 'show', 'categories', 'my', 'favorites', 'tickets', 'calendar'],
    cuc_message: ['list', 'show', 'apps'],
    cuc_notice: ['list', 'show', 'columns'],
    cuc_portal: ['summary', 'todo', 'schedule', 'services', 'profile'],
    cuc_visitor: ['my', 'pending', 'show', 'info'],
    cuc_lms: ['courses', 'todo', 'activity', 'upload', 'knowledge', 'notices', 'notice', 'scores', 'exams', 'course', 'public'],
    cuc_library: ['status', 'db', 'news'],
    cuc_library_book: ['search', 'show', 'my', 'history'],
    cuc_library_seat: ['list', 'layout', 'my'],
    cuc_library_space: ['list', 'my'],
    cuc_room: ['free', 'show'],
    cuc_net: ['status', 'devices', 'profile', 'mac', 'packages', 'suspension', 'auth-log', 'detail-log', 'pay-log'],
    cuc_mail: ['status', 'unread', 'folders', 'list', 'show'],
    cuc_qrcode: ['show', 'info']
  };

  Object.keys(expected).forEach(function (name) {
    const tool = tools.find(function (item) { return item.name === name; });
    assert.deepStrictEqual(tool.inputSchema.properties.action.enum, expected[name]);
  });

  const status = tools.find(function (tool) { return tool.name === 'cuc_status'; });
  assert.deepStrictEqual(Object.keys(status.inputSchema.properties), ['profile']);
  const raw = tools.find(function (tool) { return tool.name === 'cuc_request'; });
  assert.deepStrictEqual(raw.inputSchema.required, ['path']);
});

test('buildRequest 映射课表与校园卡参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_timetable', { action: 'today', date: '2026-10-24' }),
    { path: '/tt/today', query: { date: '2026-10-24' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_timetable', { action: 'week', week: '7', all: '1' }),
    { path: '/tt/week', query: { week: 7, all: true } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_card', {
      action: 'tx', from: '2026-10-01', to: '2026-10-24', type: 'consumption', page: 2, size: 10, all: true
    }),
    {
      path: '/card/tx',
      query: { from: '2026-10-01', to: '2026-10-24', type: 'consumption', page: 2, size: 10, all: true }
    }
  );
});

test('buildRequest 映射教务参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_jw', { action: 'exams', term: '2026-2027-1' }),
    { path: '/jw/exams', query: { term: '2026-2027-1' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_jw', { action: 'plan', courses: true }),
    { path: '/jw/plan', query: { courses: true } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_jw', { action: 'profile' }),
    { path: '/jw/profile', query: {} }
  );
});

test('buildRequest 映射活动、消息与访客参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_activity', { action: 'show', id: 53 }),
    { path: '/activity/show', query: { id: '53' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_activity', { action: 'calendar', start: '2026-10-01', end: '2026-10-31' }),
    { path: '/activity/calendar', query: { start: '2026-10-01', end: '2026-10-31' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_message', { action: 'show', id: '1280635492644012', msgId: '1280635492639744' }),
    { path: '/msg/show', query: { id: '1280635492644012', 'msg-id': '1280635492639744' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_notice', { action: 'list', column: '校园公告', unread: true, size: 10 }),
    { path: '/notice/list', query: { column: '校园公告', unread: true, size: 10 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_notice', { action: 'show', id: '60912E0075FCC5B2E063210B10AC76CE' }),
    { path: '/notice/show', query: { id: '60912E0075FCC5B2E063210B10AC76CE' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_portal', { action: 'services', search: '教务', category: '系统' }),
    { path: '/portal/services', query: { search: '教务', category: '系统' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_portal', { action: 'summary' }),
    { path: '/portal/summary', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_visitor', { action: 'my', status: 'pending', all: false }),
    { path: '/visitor/my', query: { status: 'pending' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_status', {}),
    { path: '/status', query: {} }
  );
});

test('buildRequest 映射畅课参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_lms', { action: 'courses', term: '2026-1', size: 10 }),
    { path: '/lms/courses', query: { term: '2026-1', size: 10 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_lms', { action: 'todo', course: '高等数学' }),
    { path: '/lms/todo', query: { course: '高等数学' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_lms', { action: 'course', id: 186957, size: 20 }),
    { path: '/lms/course', query: { id: '186957', size: 20 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_lms', { action: 'notice', course: '高等数学', id: '115629' }),
    { path: '/lms/notice', query: { course: '高等数学', id: '115629' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_lms', { action: 'exams', all: true }),
    { path: '/lms/exams', query: { all: true } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_lms', { action: 'public', search: '竞赛', page: 2 }),
    { path: '/lms/public', query: { search: '竞赛', page: 2 } }
  );
  assert.throws(function () { buildRequest('cuc_lms', { action: 'course' }); }, /需要参数 id/);
  assert.throws(function () { buildRequest('cuc_lms', { action: 'notice', course: 'x' }); }, /需要参数 id/);
  assert.throws(function () { buildRequest('cuc_lms', { action: 'todo', id: 1 }); }, /不支持参数/);
});

test('buildRequest 映射图书馆参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_library', { action: 'status' }),
    { path: '/lib/status', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library', { action: 'db', type: 'chinese', search: '知网', page: 2, size: 10 }),
    { path: '/lib/db', query: { type: 'chinese', search: '知网', page: 2, size: 10 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library', { action: 'db', id: 6 }),
    { path: '/lib/db', query: { id: '6' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library', { action: 'news', page: 2, size: 20 }),
    { path: '/lib/news', query: { page: 2, size: 20 } }
  );
  assert.throws(function () { buildRequest('cuc_library', { action: 'db', type: 'bad' }); }, /type 应为/);
});

test('buildRequest 映射馆藏检索参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_library_book', { action: 'search', keyword: '传播学', field: 'title', page: 2, size: 10 }),
    { path: '/lib/book/search', query: { keyword: '传播学', field: 'title', page: 2, size: 10 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library_book', { action: 'show', id: '01h0445426' }),
    { path: '/lib/book/show', query: { id: '01h0445426' } }
  );
  assert.throws(function () { buildRequest('cuc_library_book', { action: 'search' }); }, /需要参数 keyword/);
  assert.throws(function () { buildRequest('cuc_library_book', { action: 'show' }); }, /需要参数 id/);
  assert.throws(function () { buildRequest('cuc_library_book', { action: 'search', keyword: 'x', field: 'bad' }); }, /field 应为/);
});

test('buildRequest 映射图书馆座位与空间参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_library_seat', { action: 'list', date: '2026-11-26', floor: '5' }),
    { path: '/lib/seats/list', query: { date: '2026-11-26', floor: '5' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library_seat', { action: 'my', type: 'history', page: 2, size: 5 }),
    { path: '/lib/seats/my', query: { type: 'history', page: 2, size: 5 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library_space', { action: 'list', date: '2026-11-27', venue: '图书馆', type: '研讨间', free: true }),
    { path: '/lib/spaces/list', query: { date: '2026-11-27', venue: '图书馆', type: '研讨间', free: true } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_library_space', { action: 'my', type: 'reservations', page: 1, size: 10 }),
    { path: '/lib/spaces/my', query: { type: 'reservations', page: 1, size: 10 } }
  );
  assert.throws(function () { buildRequest('cuc_library_seat', { action: 'my', type: 'bad' }); }, /type 应为/);
  assert.throws(function () { buildRequest('cuc_library_space', { action: 'my', type: 'bad' }); }, /type 应为/);
});

test('buildRequest 映射空闲教室参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_room', { action: 'free', date: '2026-11-04', building: '一教', period: '5-8' }),
    { path: '/room/free', query: { date: '2026-11-04', building: '一教', period: '5-8' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_room', { action: 'show', room: '一教104', date: '2026-11-04' }),
    { path: '/room/show', query: { room: '一教104', date: '2026-11-04' } }
  );
  assert.throws(function () { buildRequest('cuc_room', { action: 'show' }); }, /需要参数 room/);
});

test('buildRequest 映射校园网参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_net', { action: 'status' }),
    { path: '/net/status', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_net', { action: 'detail-log', from: '2026-10-01', to: '2026-10-24', page: 2, size: 20, all: true }),
    { path: '/net/detail-log', query: { from: '2026-10-01', to: '2026-10-24', page: 2, size: 20, all: true } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_net', { action: 'pay-log', type: 'package' }),
    { path: '/net/pay-log', query: { type: 'package' } }
  );
  assert.throws(function () { buildRequest('cuc_net', { action: 'pay-log', type: 'bad' }); }, /type 应为/);
});

test('buildRequest 映射校内邮箱参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_mail', { action: 'unread' }),
    { path: '/mail/unread', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_mail', { action: 'list', folder: 'inbox', unread: true, search: '通知', page: 2, size: 10 }),
    { path: '/mail/list', query: { folder: 'inbox', unread: true, search: '通知', page: 2, size: 10 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_mail', { action: 'show', id: 'AL6AQgAdKoTxe8hghmp-I4qp' }),
    { path: '/mail/show', query: { id: 'AL6AQgAdKoTxe8hghmp-I4qp' } }
  );
  assert.throws(function () { buildRequest('cuc_mail', { action: 'show' }); }, /需要参数 id/);
});

test('buildRequest 映射校园身份二维码参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_qrcode', { action: 'show' }),
    { path: '/qrcode/show', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_qrcode', { action: 'show', scene: '1167033975810387968' }),
    { path: '/qrcode/show', query: { scene: '1167033975810387968' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_qrcode', { action: 'info' }),
    { path: '/qrcode/info', query: {} }
  );
  assert.throws(function () { buildRequest('cuc_qrcode', { action: 'info', scene: 'x' }); }, /不支持参数/);
});

test('buildRequest 映射认证与扫码参数', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'login' }),
    { method: 'POST', path: '/auth/login/wechat', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'poll', taskId: 'task_1' }),
    { method: 'GET', path: '/auth/login/wechat/task_1', query: { wait: true } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'poll', taskId: 'task_1', wait: false, timeout: 10000 }),
    { method: 'GET', path: '/auth/login/wechat/task_1', query: { timeout: 10000 } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'cancel', taskId: 'task_1' }),
    { method: 'DELETE', path: '/auth/login/wechat/task_1', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'logout' }),
    { method: 'POST', path: '/auth/logout', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'opac-auth' }),
    { method: 'POST', path: '/auth/lib/book', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'opac-logout' }),
    { method: 'POST', path: '/auth/lib/book/logout', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'mail-auth' }),
    { method: 'POST', path: '/auth/mail', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'mail-sms', taskId: 'mail_1', code: '123456' }),
    { method: 'POST', path: '/auth/mail/mail_1/sms', query: {}, body: { code: '123456' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'mail-logout' }),
    { method: 'POST', path: '/auth/mail/logout', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'net-start' }),
    { method: 'POST', path: '/auth/net', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'net-submit', taskId: 'net_1', username: 'u1', password: 'p1', verifyCode: 'v1' }),
    { method: 'POST', path: '/auth/net/net_1/submit', query: {}, body: { username: 'u1', password: 'p1', verifyCode: 'v1' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'net-sms', taskId: 'net_1', smsCode: '654321' }),
    { method: 'POST', path: '/auth/net/net_1/sms', query: {}, body: { smsCode: '654321' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'net-cancel', taskId: 'net_1' }),
    { method: 'DELETE', path: '/auth/net/net_1', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'net-logout' }),
    { method: 'POST', path: '/auth/net/logout', query: {} }
  );
  assert.throws(function () { buildRequest('cuc_auth', { action: 'poll' }); }, /需要参数 taskId/);
  assert.throws(function () { buildRequest('cuc_auth', { action: 'poll', taskId: '../etc' }); }, /taskId 格式非法/);
  assert.throws(function () { buildRequest('cuc_auth', { action: 'mail-sms', taskId: 'mail_1' }); }, /需要参数 code/);
  assert.throws(function () { buildRequest('cuc_auth', { action: 'net-submit', taskId: 'net_1', password: 'pw' }); }, /需要参数 verifyCode/);
});

test('buildRequest 拒绝非法工具、参数与取值', function () {
  assert.throws(function () { buildRequest('cuc_unknown', {}); }, /未知工具/);
  assert.throws(function () { buildRequest('cuc_timetable', {}); }, /action 应为/);
  assert.throws(function () { buildRequest('cuc_timetable', { action: 'nope' }); }, /action 应为/);
  assert.throws(function () { buildRequest('cuc_timetable', { action: 'today', foo: 1 }); }, /不支持参数/);
  assert.throws(function () { buildRequest('cuc_activity', { action: 'show' }); }, /需要参数 id/);
  assert.throws(function () { buildRequest('cuc_card', { action: 'bills', source: 'bad' }); }, /source 应为/);
  assert.throws(function () { buildRequest('cuc_timetable', { action: 'week', week: 31 }); }, /不能大于 30/);
  assert.throws(function () { buildRequest('cuc_timetable', { action: 'week', all: 'maybe' }); }, /布尔值/);
  assert.throws(function () { buildRequest('cuc_status', { x: 1 }); }, /不接受参数/);
  assert.throws(function () { buildRequest('cuc_timetable', []); }, /arguments 必须是对象/);
});

test('buildRequest 支持原始只读请求', function () {
  assert.deepStrictEqual(
    buildRequest('cuc_request', { path: '/tt/today', query: { date: '2026-10-24', all: true } }),
    { path: '/tt/today', query: { date: '2026-10-24', all: true } }
  );
  assert.throws(function () { buildRequest('cuc_request', { path: 'tt/today' }); }, /path 必须/);
  assert.throws(function () { buildRequest('cuc_request', { path: '/tt/../x' }); }, /path 必须/);
  assert.throws(function () { buildRequest('cuc_request', { path: '/tt/today', query: { msgId: '1' } }); }, /非法查询参数/);
});

test('initialize 回显协议版本并声明工具能力', async function () {
  const handle = createMcp({ request: async function () { return {}; } });
  const response = await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', clientInfo: { name: 'test', version: '1' } }
  });
  assert.strictEqual(response.result.protocolVersion, '2025-06-18');
  assert.deepStrictEqual(response.result.capabilities.tools, { listChanged: false });
  assert.strictEqual(response.result.serverInfo.name, 'cuc-cli-mcp');
  assert.deepStrictEqual(response.result.serverInfo.version, require('../package.json').version);
});

test('tools/list 返回全部工具，ping 返回空结果', async function () {
  const handle = createMcp({ request: async function () { return {}; } });
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.strictEqual(list.result.tools.length, 22);
  const ping = await handle({ jsonrpc: '2.0', id: 3, method: 'ping' });
  assert.deepStrictEqual(ping.result, {});
});

test('tools/call 调用 cuc_qrcode(show) 返回二维码 image 与文本摘要，info 仅返回文本', async function () {
  const calls = [];
  const handle = createMcp({
    request: async function (path, query) {
      calls.push({ path: path, query: query });
      if (path === '/qrcode/show') {
        return {
          enabled: true,
          validTime: 15,
          qrMimeType: 'image/png',
          qrBase64: 'aWRxckJhc2U2NA=='
        };
      }
      return { enabled: true, scenes: [{ id: '1', name: '通行·消费·就医' }] };
    }
  });

  const showRes = await handle({
    jsonrpc: '2.0',
    id: 43,
    method: 'tools/call',
    params: { name: 'cuc_qrcode', arguments: { action: 'show', scene: '通行' } }
  });
  assert.strictEqual(showRes.result.content.length, 2);
  assert.deepStrictEqual(showRes.result.content[0], { type: 'image', data: 'aWRxckJhc2U2NA==', mimeType: 'image/png' });
  const summary = JSON.parse(showRes.result.content[1].text);
  assert.strictEqual(summary.validTime, 15);
  assert.strictEqual(summary.qrBase64, undefined);

  const infoRes = await handle({
    jsonrpc: '2.0',
    id: 44,
    method: 'tools/call',
    params: { name: 'cuc_qrcode', arguments: { action: 'info' } }
  });
  assert.strictEqual(infoRes.result.content.length, 1);
  assert.strictEqual(JSON.parse(infoRes.result.content[0].text).enabled, true);
  assert.deepStrictEqual(calls, [
    { path: '/qrcode/show', query: { scene: '通行' } },
    { path: '/qrcode/info', query: {} }
  ]);
});

test('tools/call 调用 cuc_auth(login) 返回二维码 image 与文本摘要', async function () {
  let captured = null;
  const handle = createMcp({
    request: async function (path, query, opts) {
      captured = { path: path, query: query, method: opts.method };
      return {
        taskId: 't1',
        status: 'pending',
        qrMimeType: 'image/png',
        qrBase64: 'cG5n'
      };
    }
  });

  const response = await handle({
    jsonrpc: '2.0',
    id: 40,
    method: 'tools/call',
    params: { name: 'cuc_auth', arguments: { action: 'login' } }
  });

  assert.deepStrictEqual(captured, { path: '/auth/login/wechat', query: {}, method: 'POST' });
  assert.strictEqual(response.result.content.length, 2);
  assert.deepStrictEqual(response.result.content[0], { type: 'image', data: 'cG5n', mimeType: 'image/png' });
  const summary = JSON.parse(response.result.content[1].text);
  assert.strictEqual(summary.taskId, 't1');
  assert.strictEqual(summary.qrBase64, undefined);
});

test('tools/call 调用 cuc_auth(net-start) 返回验证码 image，调用 net-submit 透传 JSON body', async function () {
  const calls = [];
  const handle = createMcp({
    request: async function (path, query, opts) {
      calls.push({ path: path, query: query, method: opts.method, body: opts.body });
      if (path === '/auth/net') {
        return {
          taskId: 'net_1',
          status: 'captcha_required',
          captchaMimeType: 'image/png',
          captchaBase64: 'Y2Fw'
        };
      }
      return { taskId: 'net_1', status: 'confirmed' };
    }
  });

  const startRes = await handle({
    jsonrpc: '2.0',
    id: 41,
    method: 'tools/call',
    params: { name: 'cuc_auth', arguments: { action: 'net-start' } }
  });
  assert.strictEqual(startRes.result.content.length, 2);
  assert.deepStrictEqual(startRes.result.content[0], { type: 'image', data: 'Y2Fw', mimeType: 'image/png' });
  const summary = JSON.parse(startRes.result.content[1].text);
  assert.strictEqual(summary.taskId, 'net_1');
  assert.strictEqual(summary.captchaBase64, undefined);

  const submitRes = await handle({
    jsonrpc: '2.0',
    id: 42,
    method: 'tools/call',
    params: {
      name: 'cuc_auth',
      arguments: { action: 'net-submit', taskId: 'net_1', password: 'pw', verifyCode: 'abcd' }
    }
  });
  assert.strictEqual(JSON.parse(submitRes.result.content[0].text).status, 'confirmed');
  assert.deepStrictEqual(calls, [
    { path: '/auth/net', query: {}, method: 'POST', body: undefined },
    { path: '/auth/net/net_1/submit', query: {}, method: 'POST', body: { password: 'pw', verifyCode: 'abcd' } }
  ]);
});

test('tools/call 返回 CLI JSON 文本', async function () {
  let captured = null;
  const handle = createMcp({
    request: async function (path, query) {
      captured = { path: path, query: query };
      return { items: [{ title: '高等数学' }] };
    }
  });

  const response = await handle({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'cuc_timetable', arguments: { action: 'today' } }
  });

  assert.deepStrictEqual(captured, { path: '/tt/today', query: {} });
  assert.strictEqual(response.result.isError, undefined);
  assert.deepStrictEqual(JSON.parse(response.result.content[0].text), { items: [{ title: '高等数学' }] });
});

test('tools/call 把服务错误转为 isError 结果', async function () {
  const handle = createMcp({
    request: async function () {
      const error = new Error('会话已过期，请重新登录');
      error.status = 401;
      throw error;
    }
  });

  const response = await handle({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'cuc_status', arguments: {} }
  });

  assert.strictEqual(response.result.isError, true);
  assert.match(response.result.content[0].text, /HTTP 401/);
  assert.match(response.result.content[0].text, /会话已过期/);
});

test('协议层返回正确的 JSON-RPC 错误', async function () {
  const handle = createMcp({ request: async function () { return {}; } });

  const unknownMethod = await handle({ jsonrpc: '2.0', id: 6, method: 'resources/list' });
  assert.strictEqual(unknownMethod.error.code, -32601);

  const unknownTool = await handle({
    jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'cuc_missing', arguments: {} }
  });
  assert.strictEqual(unknownTool.error.code, -32602);

  const invalidArgs = await handle({
    jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'cuc_activity', arguments: { action: 'show' } }
  });
  assert.strictEqual(invalidArgs.error.code, -32602);

  const malformed = await handle({ jsonrpc: '1.0', id: 9, method: 'ping' });
  assert.strictEqual(malformed.error.code, -32600);

  const notification = await handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.strictEqual(notification, null);
});

test('loadConfig 校验服务地址与 Key', function () {
  assert.throws(function () { loadConfig({}); }, /缺少 CUC_SERVER_KEY/);
  assert.throws(function () { loadConfig({ CUC_SERVER_KEY: 'k', CUC_SERVER_URL: 'not a url' }); }, /不是有效地址/);
  assert.throws(function () { loadConfig({ CUC_SERVER_KEY: 'k', CUC_SERVER_URL: 'ftp://example.com' }); }, /http/);
  assert.deepStrictEqual(loadConfig({ CUC_SERVER_KEY: 'k' }), {
    url: 'http://127.0.0.1:8787',
    key: 'k',
    timeout: 90000
  });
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

test('HTTP 客户端携带 Key 与查询参数，并支持 POST/DELETE', async function () {
  const seen = [];
  await withServer(function (req, res) {
    seen.push({ method: req.method, url: req.url, key: req.headers['x-api-key'] });
    res.setHeader('Content-Type', 'application/json');
    res.end('{"ok":true}');
  }, async function (base) {
    const client = createClient({ url: base, key: 'secret', timeout: 5000 });
    const data = await client('/tt/today', { date: '2026-10-24', all: true, size: 10, empty: '' });
    assert.deepStrictEqual(data, { ok: true });
    await client('/auth/login/wechat', {}, { method: 'POST' });
    await client('/auth/login/wechat/t1', {}, { method: 'DELETE' });
    assert.deepStrictEqual(seen, [
      { method: 'GET', url: '/tt/today?date=2026-10-24&all=1&size=10', key: 'secret' },
      { method: 'POST', url: '/auth/login/wechat', key: 'secret' },
      { method: 'DELETE', url: '/auth/login/wechat/t1', key: 'secret' }
    ]);
  });
});

test('HTTP 客户端把服务错误转为异常', async function () {
  await withServer(function (req, res) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json');
    res.end('{"error":"未授权：缺少或错误的 API Key"}');
  }, async function (base) {
    const client = createClient({ url: base, key: 'wrong', timeout: 5000 });
    await assert.rejects(client('/status', {}), function (error) {
      assert.strictEqual(error.status, 401);
      assert.match(error.message, /未授权/);
      return true;
    });
  });
});

test('HTTP 客户端在超时时给出明确错误', async function () {
  await withServer(function () {
    // 不响应，等待客户端超时
  }, async function (base) {
    const client = createClient({ url: base, key: 'k', timeout: 50 });
    await assert.rejects(client('/status', {}), /超时/);
  });
});

test('协议版本未提供时使用默认版本', async function () {
  const handle = createMcp({ request: async function () { return {}; } });
  const response = await handle({ jsonrpc: '2.0', id: 10, method: 'initialize', params: {} });
  assert.strictEqual(response.result.protocolVersion, '2025-06-18');
});

test('tools/call 在带 progressToken 时发送进度通知', async function () {
  const notes = [];
  const handle = createMcp({
    request: async function () {
      await new Promise(function (resolve) { setTimeout(resolve, 45); });
      return { ok: true };
    },
    progressIntervalMs: 10
  });

  const response = await handle({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'cuc_status', arguments: {}, _meta: { progressToken: 'p1' } }
  }, { emit: function (note) { notes.push(note); } });

  assert.strictEqual(response.result.isError, undefined);
  assert.ok(notes.length >= 2, '至少发送开始与一次周期进度');
  assert.strictEqual(notes[0].method, 'notifications/progress');
  assert.strictEqual(notes[0].params.progressToken, 'p1');
  assert.match(notes[0].params.message, /正在查询/);
  assert.ok(notes.every(function (note) { return typeof note.params.progress === 'number'; }));
});

test('没有 progressToken 时不发送进度通知', async function () {
  const notes = [];
  const handle = createMcp({ request: async function () { return { ok: true }; } });
  await handle({
    jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'cuc_status', arguments: {} }
  }, { emit: function (note) { notes.push(note); } });
  assert.deepStrictEqual(notes, []);
});

test('notifications/cancelled 中止进行中的工具调用', async function () {
  let aborted = false;
  const handle = createMcp({
    request: function (path, query, options) {
      return new Promise(function (resolve, reject) {
        options.signal.addEventListener('abort', function () {
          aborted = true;
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    }
  });

  const pending = handle({
    jsonrpc: '2.0', id: 'abc', method: 'tools/call', params: { name: 'cuc_status', arguments: {} }
  });
  await new Promise(function (resolve) { setTimeout(resolve, 10); });

  const cancelled = await handle({
    jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'abc' }
  });
  assert.strictEqual(cancelled, null);

  const response = await pending;
  assert.strictEqual(response.error.code, -32800);
  assert.strictEqual(aborted, true);
});

test('未知协议版本回落到最新版本', async function () {
  const handle = createMcp({ request: async function () { return {}; } });
  const response = await handle({
    jsonrpc: '2.0', id: 13, method: 'initialize', params: { protocolVersion: '1999-01-01' }
  });
  assert.strictEqual(response.result.protocolVersion, '2025-06-18');
});

test('loadHttpConfig 校验 Key、端口与来源', function () {
  const { loadHttpConfig } = require('../src/index');
  assert.throws(function () { loadHttpConfig({}); }, /CUC_MCP_KEY/);
  assert.deepStrictEqual(loadHttpConfig({ CUC_MCP_KEY: 'm' }), {
    host: '127.0.0.1',
    port: 8788,
    key: 'm',
    origins: [],
    heartbeatMs: 15000,
    sessionTtlMs: 1800000
  });
  assert.deepStrictEqual(
    loadHttpConfig({
      CUC_SERVER_KEY: 'fallback',
      CUC_MCP_PORT: '9999',
      CUC_MCP_ORIGINS: 'http://a.test, http://b.test',
      CUC_MCP_HEARTBEAT_MS: '1000'
    }),
    {
      host: '127.0.0.1',
      port: 9999,
      key: 'fallback',
      origins: ['http://a.test', 'http://b.test'],
      heartbeatMs: 1000,
      sessionTtlMs: 1800000
    }
  );
  assert.throws(function () { loadHttpConfig({ CUC_MCP_KEY: 'm', CUC_MCP_PORT: 'abc' }); }, /端口/);
  assert.throws(function () { loadHttpConfig({ CUC_MCP_KEY: 'm', CUC_MCP_PORT: '70000' }); }, /端口/);
});

test('多用户配置：cuc_profile 映射、工具 profile 参数、CUC_PROFILE 与 X-CUC-Profile 请求头', async function () {
  assert.deepStrictEqual(
    buildRequest('cuc_profile', { action: 'list' }),
    { method: 'GET', path: '/profiles', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_profile', { action: 'current' }),
    { method: 'GET', path: '/profiles', query: {} }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_profile', { action: 'create', name: 'alice' }),
    { method: 'POST', path: '/profiles', query: {}, body: { name: 'alice' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_profile', { action: 'use', name: 'alice' }),
    { method: 'POST', path: '/profiles/use', query: {}, body: { name: 'alice' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_profile', { action: 'delete', name: 'alice' }),
    { method: 'DELETE', path: '/profiles/alice', query: {} }
  );
  assert.throws(function () { buildRequest('cuc_profile', { action: 'create' }); }, /需要参数 name/);
  assert.throws(function () { buildRequest('cuc_profile', { action: 'create', name: '../bad' }); }, /profile 格式非法/);

  assert.deepStrictEqual(
    buildRequest('cuc_status', { profile: 'alice' }),
    { path: '/status', query: { profile: 'alice' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_timetable', { action: 'today', profile: 'bob' }),
    { path: '/tt/today', query: { profile: 'bob' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_auth', { action: 'login', profile: 'alice' }),
    { method: 'POST', path: '/auth/login/wechat', query: { profile: 'alice' } }
  );
  assert.deepStrictEqual(
    buildRequest('cuc_request', { path: '/tt/today', query: { date: '2026-10-24' }, profile: 'alice' }),
    { path: '/tt/today', query: { date: '2026-10-24', profile: 'alice' } }
  );
  assert.throws(function () { buildRequest('cuc_timetable', { action: 'today', profile: '-bad' }); }, /profile 格式非法/);

  assert.strictEqual(loadConfig({ CUC_SERVER_KEY: 'k', CUC_PROFILE: 'alice' }).profile, 'alice');
  assert.throws(function () { loadConfig({ CUC_SERVER_KEY: 'k', CUC_PROFILE: '../bad' }); }, /CUC_PROFILE/);

  const seen = [];
  await withServer(function (req, res) {
    seen.push({ url: req.url, profile: req.headers['x-cuc-profile'] || null });
    res.setHeader('Content-Type', 'application/json');
    res.end('{"ok":true}');
  }, async function (base) {
    const client = createClient({ url: base, key: 'secret', profile: 'alice', timeout: 5000 });
    await client('/status', {});
    await client('/tt/today', {}, { profile: 'bob' });
    await client('/tt/today', { profile: 'carol' });
    assert.deepStrictEqual(seen, [
      { url: '/status', profile: 'alice' },
      { url: '/tt/today', profile: 'bob' },
      { url: '/tt/today?profile=carol', profile: null }
    ]);
  });
});

test('多租户强隔离：隐藏 cuc_auth/cuc_profile/cuc_request、移除 schema profile、拒绝覆盖并按 sessionId 隔离 inflight', async function () {
  const tools = listTools({ multiTenant: true });
  const names = tools.map(function (tool) { return tool.name; });
  assert.strictEqual(names.includes('cuc_auth'), false);
  assert.strictEqual(names.includes('cuc_profile'), false);
  assert.strictEqual(names.includes('cuc_request'), false);
  assert.strictEqual(tools.length, 19);
  tools.forEach(function (tool) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(tool.inputSchema.properties, 'profile'), false);
  });

  assert.throws(function () { buildRequest('cuc_auth', { action: 'login' }, { multiTenant: true }); }, /禁用工具/);
  assert.throws(function () { buildRequest('cuc_profile', { action: 'list' }, { multiTenant: true }); }, /禁用工具/);
  assert.throws(function () { buildRequest('cuc_request', { path: '/status' }, { multiTenant: true }); }, /禁用工具/);
  assert.throws(function () { buildRequest('cuc_status', { profile: 'bob' }, { multiTenant: true }); }, /不允许/);

  const calls = [];
  const handle = createMcp({
    multiTenant: true,
    request: async function (path, query, opts) {
      calls.push({ path: path, query: query, profile: opts.profile });
      return { ok: true };
    }
  });

  const listRes = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.strictEqual(listRes.result.tools.length, 19);

  const authBlocked = await handle({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'cuc_auth', arguments: { action: 'login' } }
  }, { profile: 'alice', sessionId: 's1' });
  assert.strictEqual(authBlocked.error.code, -32602);

  const missingProfile = await handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'cuc_status', arguments: {} }
  });
  assert.strictEqual(missingProfile.error.code, -32602);

  const spoofProfile = await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'cuc_timetable', arguments: { action: 'today', profile: 'bob' } }
  }, { profile: 'alice', sessionId: 's1' });
  assert.strictEqual(spoofProfile.error.code, -32602);

  const okRes = await handle({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'cuc_timetable', arguments: { action: 'today' } }
  }, { profile: 'alice', sessionId: 's1' });
  assert.strictEqual(okRes.result.isError, undefined);
  assert.deepStrictEqual(calls, [{ path: '/tt/today', query: {}, profile: 'alice' }]);

  // 并发不同 sessionId 使用相同 JSON-RPC id: 1，取消 s1 不应误杀 s2
  const aborted = [];
  const concurrentHandle = createMcp({
    multiTenant: true,
    request: function (path, query, options) {
      return new Promise(function (resolve, reject) {
        if (options.profile === 'bob') {
          setTimeout(function () { resolve({ user: 'bob' }); }, 40);
          return;
        }
        options.signal.addEventListener('abort', function () {
          aborted.push(options.profile);
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    }
  });

  const p1 = concurrentHandle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'cuc_status', arguments: {} } },
    { profile: 'alice', sessionId: 's1' }
  );
  const p2 = concurrentHandle(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'cuc_status', arguments: {} } },
    { profile: 'bob', sessionId: 's2' }
  );
  await new Promise(function (resolve) { setTimeout(resolve, 10); });
  await concurrentHandle(
    { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } },
    { profile: 'alice', sessionId: 's1' }
  );
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.strictEqual(r1.error.code, -32800);
  assert.deepStrictEqual(JSON.parse(r2.result.content[0].text), { user: 'bob' });
  assert.deepStrictEqual(aborted, ['alice']);
});

test('多租户模式：initialize 指引与 401 错误提示网页端登录卡片', async function () {
  const handle = createMcp({
    multiTenant: true,
    request: async function () {
      const error = new Error('未登录或登录已过期');
      error.status = 401;
      throw error;
    }
  });

  const initRes = await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' }
  });
  assert.match(initRes.result.instructions, /登录卡片/);

  const callRes = await handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'cuc_timetable', arguments: { action: 'today' } }
  }, { profile: 'alice', sessionId: 's1' });
  assert.strictEqual(callRes.result.isError, true);
  assert.match(callRes.result.content[0].text, /HTTP 401/);
  assert.match(callRes.result.content[0].text, /登录卡片/);
});
