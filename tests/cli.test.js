'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs } = require('../src/cli');
const { formatMove, slotTime, slotPeriods, periodMap } = require('../src/commands/timetable');

test('参数解析：位置参数、布尔开关、带值选项', function () {
  const parsed = parseArgs(['tt', 'week', '--week', '7', '--json', '--term=2026-2027-1', '--all', '--show-pii']);
  assert.deepEqual(parsed.positionals, ['tt', 'week']);
  assert.equal(parsed.flags.week, '7');
  assert.equal(parsed.flags.json, true);
  assert.equal(parsed.flags.term, '2026-2027-1');
  assert.equal(parsed.flags.all, true);
  assert.equal(parsed.flags['show-pii'], true);
});

test('短选项与密码 stdin', function () {
  const parsed = parseArgs(['login', '--password-stdin', '-h']);
  assert.equal(parsed.flags['password-stdin'], true);
  assert.equal(parsed.flags.help, true);

  const prof1 = parseArgs(['tt', 'today', '-p', 'alice']);
  assert.equal(prof1.flags.profile, 'alice');
  assert.deepEqual(prof1.positionals, ['tt', 'today']);

  const prof2 = parseArgs(['status', '--profile=bob']);
  assert.equal(prof2.flags.profile, 'bob');

  assert.throws(function () { parseArgs(['status', '-p']); }, /选项 -p 缺少值/);
  assert.throws(function () { parseArgs(['status', '-p', '--json']); }, /选项 -p 缺少值/);

  const web = parseArgs(['login', '--web', '--headless', '--no-open', '--cdp-url', 'http://127.0.0.1:9222']);
  assert.equal(web.flags.web, true);
  assert.equal(web.flags.headless, true);
  assert.equal(web.flags['no-open'], true);
  assert.equal(web.flags['cdp-url'], 'http://127.0.0.1:9222');

  const qr = parseArgs(['login', '--qr', '--open']);
  assert.equal(qr.flags.qr, true);
  assert.equal(qr.flags.open, true);

  const pwd = parseArgs(['login', '--password', '--user', '20260001']);
  assert.equal(pwd.flags.password, true);
  assert.equal(pwd.flags.user, '20260001');
});

test('带值选项缺少值时报错，而不是把 true 当数字', function () {
  assert.throws(function () { parseArgs(['card', 'bills', '--months']); }, function (error) {
    return error.code === 'INVALID_PARAM' && /--months 缺少值/.test(error.message);
  });
  assert.throws(function () { parseArgs(['card', 'bills', '--months', '--json']); }, /缺少值/);
  assert.equal(parseArgs(['card', 'bills', '--months', '3']).flags.months, '3');
});

test('调课安排格式化', function () {
  const text = formatMove({
    weekday: 5,
    startPeriod: 11,
    endPeriod: 11,
    weekText: '7周',
    weeks: [7],
    location: '一教101'
  });
  assert.equal(text, '周五 第11节 7周 一教101');
});

test('节次时间与节次范围', function () {
  const periods = [
    { index: 1, start: '08:00', end: '08:50' },
    { index: 2, start: '09:00', end: '09:50' }
  ];
  assert.equal(slotTime({ startPeriod: 1, endPeriod: 2 }, periods), '08:00-09:50');
  assert.equal(slotPeriods({ startPeriod: 1, endPeriod: 2 }), '1-2');
  assert.equal(slotPeriods({ startPeriod: 3, endPeriod: 3 }), '3');
  assert.deepEqual(Object.keys(periodMap(periods)), ['1', '2']);
});
