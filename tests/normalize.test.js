'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/normalize');
const { parseWeekBits, formatWeekList } = require('../src/util');

test('周次位串转数组', function () {
  assert.deepEqual(parseWeekBits('0000111111111111100'), [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual(parseWeekBits('1010'), [1, 3]);
  assert.equal(parseWeekBits('abc'), null);
});

test('连续周次格式化', function () {
  assert.equal(formatWeekList([5, 6, 7, 8, 12]), '5-8,12周');
  assert.equal(formatWeekList([]), '');
});

test('课表行归一化', function () {
  const slot = N.normalizeScheduleRow({
    KCH: '0001',
    KCM: '示例课程',
    KXH: '01',
    TYXMDM_DISPLAY: null,
    XF: '5',
    XS: '80',
    SKXQ: '1',
    KSJC: '1',
    JSJC: '2',
    SKZC: '0000111111111111100',
    ZCMC: '5-17周',
    JASMC: '四十八教101',
    SKJS: '教师甲,教师乙丙',
    SKBJ: '智能1班,智能2班',
    ISTK: 0,
    SFZFXB: '01',
    XNXQDM: '2026-2027-1'
  });
  assert.equal(slot.displayName, '示例课程');
  assert.equal(slot.weekday, 1);
  assert.equal(slot.credits, 5);
  assert.deepEqual(slot.teachers, ['教**', '教***']);
  assert.equal(slot.isMinor, false);
  assert.equal(slot.weeks.length, 13);
});

test('体育课展示名带项目名', function () {
  const slot = N.normalizeScheduleRow({ KCM: '体育', TYXMDM_DISPLAY: '篮球', KCH: '1', KXH: '1' });
  assert.equal(slot.displayName, '体育(篮球)');
});

test('校园卡账户归一化为元并隐藏敏感字段', function () {
  const account = N.normalizeAccount({
    accountinfo: {
      balance: 4250,
      accstatus: '1',
      cardUserinfo: { username: '张三', idserial: 'SECRET' }
    },
    cardinfos: [{ cardid: 'CARD', effectdate: '2030-07-01 00:00:00' }],
    qrcodeinfo: {},
    qrypasswd: 'x',
    identityno: 'y'
  });
  assert.equal(account.balance, 42.5);
  assert.equal(account.status.label, '正常');
  assert.equal(account.validUntil, '2030-07-01');
  assert.equal(account.holderName, '张*');
  assert.equal(JSON.stringify(account).includes('SECRET'), false);
});

test('账单字符串金额转为元', function () {
  const bills = N.normalizeBills(['0', '1234', '567'], ['2026-08', '2026-09', '2026-10']);
  assert.deepEqual(bills.months, [
    { month: '2026-08', amount: 0 },
    { month: '2026-09', amount: 12.34 },
    { month: '2026-10', amount: 5.67 }
  ]);
});

test('流水分页归一化', function () {
  const page = N.normalizeTransactionPage({
    total: 12,
    rows: [{
      mername: '某餐厅POS',
      txname: 'NFC卡消费',
      txamt: -650,
      balance: 9933,
      txdate: 1767225600000,
      txcode: '2239'
    }]
  }, 1, 10);
  assert.equal(page.totalPages, 2);
  assert.equal(page.pageSum, -6.5);
  assert.equal(page.items[0].amount, -6.5);
  assert.equal(page.items[0].balance, 99.33);
  assert.equal(page.items[0].direction, 'out');
  assert.equal(JSON.stringify(page).includes('cardno'), false);
});

test('节次配置归一化', function () {
  const result = N.normalizePeriods(
    [{ DM: '1', MC: '第1节', KSSJ: '08:00', JSSJ: '08:50' }],
    [{ DJDM: '1-2', KSJC: '1', JSJC: '2', KSJCMC: '第1节', JSJCMC: '第2节' }],
    { SFJJ: '4', XFJJ: '4', WSJJ: '4', ZZC: '19', ZJXZC: '17', XQKSRQ: '2026-09-07 00:00:00' }
  );
  assert.equal(result.periods[0].start, '08:00');
  assert.equal(result.config.totalPeriods, 12);
  assert.equal(result.config.termStart, '2026-09-07');
  assert.equal(result.sections[0].code, '1-2');
});
