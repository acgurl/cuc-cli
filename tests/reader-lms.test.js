'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CookieJar } = require('../src/cookies');
const store = require('../src/store');
const { OpacClient } = require('../src/library-opac');
const { withOpacAutoAuth } = require('../src/opac-auth');
const { LmsClient } = require('../src/lms');
const { LibraryClient } = require('../src/library');
const { PortalClient, CARDS } = require('../src/portal');
const { buildArgv, runInProcess } = require('../src/server');
const { buildRequest } = require('../mcp/src/tools');

const lib = 'https://lib.cuc.edu.cn';
const sso = 'https://sso.cuc.edu.cn/authserver/login';
const lms = 'https://courses.cuc.edu.cn';
const redirect = location => new Response(null, { status: 302, headers: { location } });

function session(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-reader-lms-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });
  store.runWithProfile('reader', () => {
    const main = new CookieJar();
    main.setCookie('CASTGC=mock; Path=/; Secure', sso);
    store.saveSession(main);
    const opac = new CookieJar();
    opac.setCookie('wengine_new_ticket=test; Path=/', lib);
    store.saveOpacCookies(opac);
  });
}

async function call(tool, input) {
  const spec = buildRequest(tool, input, { multiTenant: true });
  const url = new URL(spec.path, 'http://localhost');
  url.search = new URLSearchParams(spec.query);
  const result = await runInProcess(buildArgv(url), { profile: 'reader' });
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('OPAC 读者：MCP → HTTP → CLI，限制 CAS 跳转、升级明文回跳并隔离 Cookie', async t => {
  session(t);
  for (const action of ['my', 'history']) {
    const endpoint = action === 'my' ? '/reader-borrowinfo' : '/reader-history';
    const requests = [];
    const mock = t.mock.method(global, 'fetch', async (url, init) => {
      requests.push([url, init]);
      if (url === lib + '/caslogin.html') return redirect(sso);
      if (url === sso) return redirect('http://lib.cuc.edu.cn/caslogin.html?ticket=ST-test');
      if (url === lib + '/caslogin.html?ticket=ST-test') {
        return new Response('ok', { headers: { 'set-cookie': 'JSESSIONID=reader; Path=/' } });
      }
      return Response.json({ result: { code: '0' }, pageNo: '2', total: '25', totalPage: 2, data: [
        null, {}, { recCtrlId: 'abc1', title: ' 编程 ', isn: 'isbn', bookSearchNo: 'TP', bookBarcode: 'b',
          depName: '借阅室', statusDesc: '在借', mydate: '2026-12-15', guoqi: '2' }
      ] });
    });
    const data = await call('cuc_library_book', { action, page: 2, size: 20 });
    mock.mock.restore();
    assert.deepEqual(requests.map(r => r[0]), [lib + '/caslogin.html', sso, lib + '/caslogin.html?ticket=ST-test', lib + endpoint + '.json']);
    assert.equal(requests[1][1].headers.get('cookie'), 'CASTGC=mock');
    const init = requests[3][1];
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.get('referer'), lib + endpoint + '.html');
    assert.equal(init.headers.get('cookie'), 'wengine_new_ticket=test; JSESSIONID=reader');
    assert.equal(init.body, 'pageNo=2&pageSize=20');
    assert.deepEqual(data, { page: 2, total: 25, totalPages: 2, items: [{ recCtrlId: 'abc1', title: '编程',
      isbn: 'isbn', callNo: 'TP', barcode: 'b', department: '借阅室', status: '在借', dueDate: '2026-12-15', overdue: true }] });
  }
  store.runWithProfile('reader', () => {
    assert.equal(store.loadOpacCookies().jar.headerFor(sso), '');
    assert.equal(store.loadSession().jar.headerFor(lib), '');
  });
  assert.throws(() => buildRequest('cuc_library_book', { action: 'my', size: 21 }), /20/);
  assert.equal(buildRequest('cuc_library_book', { action: 'search', keyword: 'test', size: 100 }).query.size, 100);
});

test('OPAC：人机验证刷新后仍有统一认证，统一认证失效不触发刷新', async t => {
  const readerJar = new CookieJar();
  readerJar.setCookie('CASTGC=sample; Path=/', sso);
  let refreshed = 0;
  const options = { readerJar, loadCookies: () => null, refresh: async opts => {
    assert.equal(opts.readerJar, undefined);
    refreshed++;
    const jar = new CookieJar();
    jar.setCookie('wengine_new_ticket=fresh; Path=/', lib);
    return jar;
  } };
  const previous = process.env.CUC_OPAC_AUTO_AUTH;
  process.env.CUC_OPAC_AUTO_AUTH = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.CUC_OPAC_AUTO_AUTH;
    else process.env.CUC_OPAC_AUTO_AUTH = previous;
  });
  const run = client => client.borrowPage();
  const mock = t.mock.method(global, 'fetch', async (url, init) => {
    if (url === sso) return new Response('认证已过期');
    if (!init.headers.get('cookie')) return new Response('<html>真人检测中</html>');
    return redirect(sso);
  });
  await assert.rejects(withOpacAutoAuth(run, options), { code: 'AUTH_REQUIRED' });
  assert.equal(refreshed, 1);
  assert.equal(mock.mock.calls.at(-1).arguments[1].headers.get('cookie'), 'CASTGC=sample');
  mock.mock.mockImplementation(async () => redirect('https://other.example.org/'));
  await assert.rejects(new OpacClient().borrowPage(), /未知地址/);
  await assert.rejects(new OpacClient().borrowPage({ size: 21 }), { code: 'INVALID_PARAM' });
});

test('畅课：从待办读取正文和附件，解析临时链接但不请求文件', async t => {
  session(t);
  const urls = [];
  t.mock.method(global, 'fetch', async url => {
    urls.push(url);
    if (url === lms + '/login?next=/user/index') return redirect('/user/index');
    if (url === lms + '/user/index') return new Response('ok');
    if (url === lms + '/api/activities/42') return Response.json({ id: 42, course_id: 17, title: '实验',
      data: { description: '<p>说明</p>', score_percentage: '15', submit_times: 3 }, submit_by_group: false,
      user_submit_count: 0, deadline: '2026-10-31', uploads: [null, { id: 8 }, { id: 9, name: '示例.txt', size: 0 },
        { id: 10, name: '只读', allow_download: false }] });
    if (url === lms + '/api/uploads/9/blob') return redirect('/files/sample?expires=60');
    throw new Error('意外请求');
  });
  const detail = await call('cuc_lms', { action: 'activity', id: '42', course: '17' });
  assert.equal(detail.description, '说明');
  assert.equal(detail.scorePercentage, 15);
  assert.equal(detail.userSubmitCount, 0);
  assert.equal(detail.submitTimes, 3);
  assert.equal(detail.submitByGroup, false);
  assert.equal(detail.uploadCount, 2);
  assert.equal(detail.uploads[1].allowDownload, false);
  assert.deepEqual(await call('cuc_lms', { action: 'upload', id: '9' }), { id: '9', url: lms + '/files/sample?expires=60' });
  assert.equal(urls.at(-1), lms + '/api/uploads/9/blob');
});

test('畅课：考试与普通活动按所属课程查询，认证失败不回退', async () => {
  const client = new LmsClient(null);
  client.request = async path => {
    if (path === '/api/courses/7/exams') return { exams: [{ id: 2, description: '<b>考试</b>' }] };
    if (path === '/api/activities/2') throw Object.assign(new Error('无详情'), { code: 'UPSTREAM_ERROR' });
    if (path === '/api/courses/7/activities?page=1&page_size=100') {
      return { activities: Array.from({ length: 100 }, (_, i) => ({ id: i + 10 })) };
    }
    assert.equal(path, '/api/courses/7/activities?page=2&page_size=100');
    return { activities: [{ id: 2, title: '回退' }] };
  };
  assert.equal((await client.activity('2', { courseId: 7, type: 'exam' })).description, '考试');
  assert.equal((await client.activity('2', { courseId: 7 })).title, '回退');
  await assert.rejects(client.activity('2', { type: 'exam' }), { code: 'INVALID_PARAM' });
  await assert.rejects(client.uploadLink('../1'), { code: 'INVALID_PARAM' });
  let count = 0;
  client.request = async () => { count++; throw Object.assign(new Error('过期'), { code: 'AUTH_REQUIRED' }); };
  await assert.rejects(client.activity(2, { courseId: 7 }), { code: 'AUTH_REQUIRED' });
  assert.equal(count, 1);
});

test('畅课附件：登录跳转只重试一次，拒绝非 HTTPS、无跳转和直接文件响应', async t => {
  const client = new LmsClient(null);
  let logins = 0;
  client.login = async () => { logins++; };
  const fetch = t.mock.method(global, 'fetch', async () => redirect(sso));
  await assert.rejects(client.uploadLink(1), { code: 'AUTH_REQUIRED' });
  assert.equal(logins, 2);
  assert.equal(fetch.mock.callCount(), 2);
  fetch.mock.mockImplementation(async () => redirect('javascript:alert(1)'));
  await assert.rejects(client.uploadLink(1), /不安全/);
  let cancelled = false;
  fetch.mock.mockImplementation(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await assert.rejects(client.uploadLink(1), /HTTP 200/);
  assert.equal(cancelled, true);
});

test('图书馆 engine2 兼容扁平数据、原始字符串；门户兼容二次 JSON 和单项去重', async () => {
  const library = new LibraryClient();
  library.moduleData = async () => ({ data: { datas: [{ 1: '7/20', 102: '资讯' }], totalRecords: 1 } });
  assert.deepEqual(await library.moduleRatio('test'), { current: 7, total: 20 });
  const news = await library.news();
  assert.equal(news.items[0].title, '资讯');
  assert.equal(news.total, 1);
  const portal = new PortalClient(null);
  portal.ensureLogin = async () => {};
  portal.execCard = async card => {
    if (card === CARDS.TODOTASK) return JSON.stringify({ title: '审批' });
    if (card === CARDS.TODOTASK_LIST) return { tasks: JSON.stringify([null, {}, { taskName: '审批' }, { taskId: 2, subject: '登记' }]) };
    return {};
  };
  const result = await portal.todos();
  assert.deepEqual(result.admin.items.map(item => item.title), ['审批', '登记']);
  assert.equal(result.totalCount, 2);
});

test('knowledge tree is restricted to enrolled courses and exposes only learning hierarchy', async t => {
  session(t);
  const urls = [];
  let exists = true;
  t.mock.method(global, 'fetch', async url => {
    urls.push(url);
    if (url === lms + '/login?next=/user/index') return redirect('/user/index');
    if (url === lms + '/user/index') return new Response('ok');
    if (url === lms + '/api/my-courses') return Response.json({ courses: [{ id: 17, name: 'Linear algebra' }] });
    if (url === lms + '/api/course/17/knowledge-nodes/exists') return Response.json({ exists });
    if (url === lms + '/api/course/17/knowledge-nodes') return Response.json({ items: [
      { id: 1, name: 'Matrices', mastery_rank: 4, completeness_rate: 90, student_id: 'synthetic',
        cognitive_dimension: 'understand', children: [{ id: 2, name: '<b>Determinants</b>', children: [] }] }
    ] });
    throw new Error('unexpected request');
  });
  const result = await call('cuc_lms', { action: 'knowledge', course: '17' });
  assert.deepEqual(result, { courseId: '17', exists: true, items: [
    { id: '1', name: 'Matrices', cognitiveDimension: 'understand', children: [
      { id: '2', name: 'Determinants', cognitiveDimension: null, children: [] }
    ] }
  ] });
  exists = false;
  const before = urls.filter(u => u.endsWith('/knowledge-nodes')).length;
  assert.deepEqual(await call('cuc_lms', { action: 'knowledge', course: '17' }), { courseId: '17', exists: false, items: [] });
  assert.equal(urls.filter(u => u.endsWith('/knowledge-nodes')).length, before);
  const client = new LmsClient(null);
  client.allCourses = async () => [{ id: 17 }];
  client.request = async () => { throw new Error('must not query an unenrolled course'); };
  await assert.rejects(client.knowledgeNodes(18), { code: 'INVALID_PARAM' });
});

test('seat layout via MCP and HTTP returns only geometry for a listed room', async t => {
  session(t);
  store.runWithProfile('reader', () => {
    const mockSession = store.loadSession();
    store.saveSession(mockSession.jar, { tokens: { libSeat: { token: 'mock', hmac: 0 } } });
  });
  const urls = [];
  const base = 'https://wxlib.cuc.edu.cn/jsq';
  const ok = data => Response.json({ status: true, code: 200, data });
  t.mock.method(global, 'fetch', async url => {
    urls.push(url);
    if (url === base + '/static/frontApi/res/buildingFloorDate') {
      return ok({ buildings: [{ id: 'b1', name: 'Library' }], dates: ['2026-12-26'] });
    }
    if (url === base + '/static/frontApi/res/findRoomDuration/b1/2026-12-26') {
      return ok({ pageList: [{ id: 'r2', name: 'Reading room', floorName: '2F', seatTotal: 1 }] });
    }
    if (url === base + '/static/frontApi/res/querySeatLayout/r2/0') {
      return ok(JSON.stringify({ objects: [
        { type: 'image', left: 3, top: 4, width: 5, height: 6, scaleX: 2, angle: 30, src: 'https://example.invalid/',
          seat: { label: 'A{1}', direction: 'N', power: true, id: 'internal', userName: 'synthetic' } },
        { type: 'image', src: 'https://example.invalid/background' }
      ], backgroundImage: { src: 'https://example.invalid/' } }) + '_trailer_{}');
    }
    throw new Error('unexpected request');
  });
  const result = await call('cuc_library_seat', { action: 'layout', id: 'r2' });
  assert.deepEqual(result, { area: { id: 'r2', name: 'Reading room', floorName: '2F', totalSeats: 1 },
    objectCount: 2, seats: [{ label: 'A{1}', direction: 'N', left: 3, top: 4, width: 5, height: 6,
      scaleX: 2, scaleY: 1, angle: 30, power: true }] });
  assert.equal(urls.at(-1), base + '/static/frontApi/res/querySeatLayout/r2/0');
  const { LibrarySeatClient } = require('../src/library-seat');
  const client = new LibrarySeatClient({});
  client.areas = async () => ({ items: [{ id: 'r2', enabled: true, name: 'Reading room' }] });
  client.post = async () => { throw new Error('must not query unknown area'); };
  await assert.rejects(client.layout('r3'), { code: 'INVALID_PARAM' });
  client.post = async () => '{"objects":[';
  await assert.rejects(client.layout('r2'), { code: 'UPSTREAM_ERROR' });
});
