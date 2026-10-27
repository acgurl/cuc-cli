'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  normalizeActivity,
  normalizeActivityDetail,
  normalizeActivityCategory,
  normalizeActivityStats,
  normalizeActivityRegistration,
  normalizeActivityFavorite,
  normalizeActivityTicket,
  normalizeActivityCalendarEvent,
  formatActivityTime,
  htmlToText
} = require('../src/normalize');
const { decodeJwt, tokenExpiresAt, isTokenFresh } = require('../src/apps-portal');
const { buildQuery } = require('../src/util');
const { filterRegistrations, resolveCalendarRange } = require('../src/activity');
const { activitySlotText, calendarTimeText } = require('../src/commands/activity');
const { CookieJar } = require('../src/cookies');
const { saveSession, loadSession } = require('../src/store');

function jwt(payload) {
  return 'header.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.signature';
}

test('活动条目归一化：时间、绝对链接与状态', function () {
  const item = normalizeActivity({
    id: 53,
    title: '中医药文化进校园',
    category: 8,
    category_name: '运动爱好',
    cover: '/media/files/a.png',
    start_time: '2026-10-24 10:00:00',
    end_time: '2026-10-25 00:00:00',
    max_participants: 500,
    current_participants: 436,
    status: 2,
    status_label: '已发布',
    effective_status: 3,
    effective_status_label: '进行中',
    tags: ['市集']
  });
  assert.equal(item.url, 'https://apps.cuc.edu.cn/activity/53');
  assert.equal(item.cover, 'https://apps.cuc.edu.cn/media/files/a.png');
  assert.equal(item.startTime, '2026-10-24 10:00');
  assert.equal(item.endTime, '2026-10-25');
  assert.equal(item.effectiveStatus.label, '进行中');
  assert.deepEqual(item.tags, ['市集']);
});

test('活动时间零点只显示日期', function () {
  assert.equal(formatActivityTime('2026-11-07 00:00:00'), '2026-11-07');
  assert.equal(formatActivityTime('2026-10-24T10:30:00'), '2026-10-24 10:30');
  assert.equal(formatActivityTime(null), null);
});

test('活动详情：正文转文本、场次与联系方式', function () {
  const detail = normalizeActivityDetail({
    id: 1,
    title: '活动',
    description: '<p>第一段</p><p>第二段 &amp; 补充</p>',
    content: '<div>正文<br/>换行</div>',
    contact_person: '老师',
    contact_phone: '13800000000',
    sessions: [{ id: 3, name: '第一场', start_time: '2026-10-24 10:00:00', end_time: '2026-10-24 16:00:00' }]
  });
  assert.equal(detail.description, '第一段\n第二段 & 补充');
  assert.equal(detail.content, '正文\n换行');
  assert.equal(detail.sessions[0].name, '第一场');
  assert.equal(detail.sessions[0].startTime, '2026-10-24 10:00');
  assert.equal(detail.contactPerson, '老*');
  assert.equal(Object.prototype.hasOwnProperty.call(detail, 'contactPhone'), false);
});

test('HTML 文本化处理实体、块级换行与空白', function () {
  assert.equal(htmlToText('<p>a&nbsp;b</p><p>c</p>'), 'a b\nc');
  assert.equal(htmlToText(''), null);
});

test('分类、统计、报名、想看、票券与日历归一化', function () {
  const category = normalizeActivityCategory({ id: 7, name: '志愿活动', code: 'ZHIYUAN', is_active: true });
  assert.deepEqual(category, { id: 7, name: '志愿活动', code: 'ZHIYUAN', icon: null, sort: null, active: true });

  const stats = normalizeActivityStats({
    total_activities: 19,
    my_registrations: 2,
    my_waitlist: 0,
    my_favorites: 1,
    my_credits: 3
  });
  assert.equal(stats.totalActivities, 19);
  assert.equal(stats.myCredits, 3);

  const registration = normalizeActivityRegistration({
    id: 844,
    activity: 46,
    activity_title: '讲座',
    activity_start_time: '2026-09-16 13:00:00',
    status: 2,
    status_label: '已签到'
  });
  assert.equal(registration.activityId, 46);
  assert.equal(registration.statusLabel, '已签到');
  assert.equal(registration.startTime, '2026-09-16 13:00');

  const favorite = normalizeActivityFavorite({ activity: 46, activity_title: '讲座', activity_start_time: '2026-09-16 13:00:00' });
  assert.equal(favorite.id, 46);
  assert.equal(favorite.title, '讲座');
  assert.deepEqual(Object.keys(favorite), ['id', 'title', 'cover', 'startTime', 'endTime', 'location', 'categoryName', 'favoritedAt']);

  const ticket = normalizeActivityTicket({ id: 1, ticket_no: 'T-001', activity_title: '演出', activity_start_time: '2026-10-24 10:00:00' });
  assert.equal(ticket.ticketNo, 'T-001');
  assert.deepEqual(Object.keys(ticket), ['id', 'ticketNo', 'title', 'cover', 'startTime', 'endTime', 'location', 'sessionName', 'checkinStatus']);

  const event = normalizeActivityCalendarEvent({
    id: '75',
    activity_id: '75',
    title: '志愿活动',
    start_time: '2026-10-24T10:00:00',
    category: '志愿活动'
  });
  assert.equal(event.id, 75);
  assert.equal(event.startTime, '2026-10-24 10:00');
});

test('JWT 解析与有效期判断', function () {
  const token = jwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
  assert.equal(decodeJwt(token).exp, Math.floor(tokenExpiresAt(token) / 1000));
  assert.ok(tokenExpiresAt(token) > Date.now());
  assert.equal(isTokenFresh(token, 0), true);
  assert.equal(isTokenFresh(jwt({ exp: 1 }), 0), false);
  assert.equal(isTokenFresh('bad-token', 0), false);
});

test('查询串去掉空值并编码', function () {
  assert.equal(buildQuery({ page: 1, limit: 12, search: '志愿' }), '?page=1&limit=12&search=' + encodeURIComponent('志愿'));
  assert.equal(buildQuery({ page: 1, search: '', time: null, category: undefined }), '?page=1');
  assert.equal(buildQuery(null), '');
});

test('报名状态过滤', function () {
  const rows = [{ status: 0 }, { status: 1 }, { status: 2 }, { status: 6 }];
  assert.deepEqual(filterRegistrations(rows, 'registered').map(function (r) { return r.status; }), [0, 6]);
  assert.deepEqual(filterRegistrations(rows, 'waitlist').map(function (r) { return r.status; }), [1]);
  assert.deepEqual(filterRegistrations(rows, 'completed').map(function (r) { return r.status; }), [2]);
  assert.equal(filterRegistrations(rows, 'all').length, 4);
});

test('日历范围：月份、自定义区间与默认当月', function () {
  assert.deepEqual(resolveCalendarRange({ month: '2026-02' }), { startDate: '2026-02-01', endDate: '2026-02-28' });
  assert.deepEqual(resolveCalendarRange({ start: '2026-10-01', end: '2026-10-24' }), { startDate: '2026-10-01', endDate: '2026-10-24' });
  const now = new Date();
  const range = resolveCalendarRange({});
  assert.match(range.startDate, /^\d{4}-\d{2}-01$/);
  assert.ok(range.endDate >= range.startDate);

  assert.throws(function () { resolveCalendarRange({ month: '2026-13' }); }, /月份/);
  assert.throws(function () { resolveCalendarRange({ month: '2026/10' }); }, /YYYY-MM/);
  assert.throws(function () { resolveCalendarRange({ start: '2026-10-01' }); }, /同时提供/);
  assert.throws(function () { resolveCalendarRange({ start: '2026-10-24', end: '2026-10-01' }); }, /不能晚于/);
});

test('名额与日历时间显示', function () {
  assert.equal(activitySlotText({ maxParticipants: 500, currentParticipants: 436 }), '436/500');
  assert.equal(activitySlotText({ maxParticipants: 0, currentParticipants: 3 }), '3/不限');
  assert.equal(activitySlotText({ maxParticipants: null, currentParticipants: 0 }), '-');
  assert.equal(calendarTimeText({ startTime: '2026-10-21 13:00', endTime: '2026-10-21 15:00' }), '13:00-15:00');
  assert.equal(calendarTimeText({ startTime: '2026-10-21', endTime: '2026-10-21' }), '全天');
  assert.equal(calendarTimeText({ startTime: '2026-10-21 10:00', endTime: '2026-10-22 16:00' }), '10:00');
});

test('会话文件保存活动平台令牌', function () {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-test-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  try {
    const jar = new CookieJar();
    jar.add({ name: 'CASTGC', value: 'TGT', domain: 'sso.cuc.edu.cn', hostOnly: true, path: '/', secure: true, httpOnly: true, expires: null });
    saveSession(jar, {
      source: 'password',
      username: '209999999999',
      tokens: { activity: { access: 'a', refresh: 'r', username: '209999999999' } }
    });
    const session = loadSession();
    assert.equal(session.username, '2099******99');
    assert.equal(session.tokens.activity.username, undefined);
    assert.equal(session.tokens.activity.access, 'a');
    assert.equal(session.tokens.activity.refresh, 'r');
  } finally {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
