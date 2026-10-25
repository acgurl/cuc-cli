'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  maskIdNumber,
  maskPhone,
  normalizeVisitorAppointment,
  normalizeVisitorInviteConfig
} = require('../src/normalize');
const { isAuthError } = require('../src/apps-portal');
const { resolveVisitorStatus, STATUS_LABELS } = require('../src/visitor');

test('访客手机号与证件号脱敏：已脱敏保持原样', function () {
  assert.equal(maskPhone('13800000000'), '131****6789');
  assert.equal(maskPhone('131****4397'), '131****4397');
  assert.equal(maskPhone(null), null);
  assert.equal(maskIdNumber('110101200001011234'), '430****1988****03');
  assert.equal(maskIdNumber('430****1988****03'), '430****1988****03');
  assert.equal(maskIdNumber(''), null);
});

test('访客预约归一化：顶部脱敏字段优先，状态与来源带标签', function () {
  const item = normalizeVisitorAppointment({
    id: 2061549,
    visitor_name: '测试访客',
    visitor_phone_masked: '131****4397',
    visitor_id_number_masked: '430****1988****03',
    visitor_detail: { name: '测试访客', phone: '13800000000', id_number: '110101200001011234' },
    host_name: '测试学生',
    host_no: '209999999999',
    host_dept: '数据科学与智能媒体学院',
    visit_date: '2026-09-06',
    visit_period: 'full',
    period_label: '全天',
    stay_days: 0,
    valid_until: '2026-09-06',
    reason: '家长来访',
    has_car: false,
    status: 6,
    status_label: '已过期',
    source: 'invite',
    create_datetime: '2026-09-06 08:38:05'
  });
  assert.equal(item.visitorPhone, '131****4397');
  assert.equal(item.visitorIdNumber, '430****1988****03');
  assert.equal(item.hostDept, '数据科学与智能媒体学院');
  assert.equal(item.periodLabel, '全天');
  assert.deepEqual(item.status, { code: 6, label: '已过期' });
  assert.deepEqual(item.source, { code: 'invite', label: '被访人邀请' });
});

test('待审核条目只有完整 visitor_detail 时也会脱敏', function () {
  const item = normalizeVisitorAppointment({
    id: 1,
    visit_date: '2026-10-25',
    visit_period: 'am',
    visitor_detail: { name: '张三', phone: '13800001111', id_number: '110101200001011234' },
    status: 0,
    source: 'wechat_self'
  });
  assert.equal(item.visitorName, '张三');
  assert.equal(item.visitorPhone, '138****1111');
  assert.equal(item.visitorIdNumber, '110****2000****34');
  assert.equal(item.periodLabel, '上午');
  assert.deepEqual(item.status, { code: 0, label: '待审核' });
  assert.deepEqual(item.source, { code: 'wechat_self', label: '公众号自助' });
});

test('邀请配置归一化', function () {
  assert.deepEqual(
    normalizeVisitorInviteConfig({ can_invite: true, allow_vehicle: false, daily_limit: 3, monthly_limit: 30 }),
    { canInvite: true, allowVehicle: false, dailyLimit: 3, monthlyLimit: 30 }
  );
  assert.deepEqual(normalizeVisitorInviteConfig(null), {
    canInvite: false,
    allowVehicle: false,
    dailyLimit: null,
    monthlyLimit: null
  });
});

test('状态筛选支持名称、别名与数字', function () {
  assert.equal(resolveVisitorStatus(undefined), null);
  assert.equal(resolveVisitorStatus('all'), null);
  assert.equal(resolveVisitorStatus('pending'), 0);
  assert.equal(resolveVisitorStatus('checkedin'), 4);
  assert.equal(resolveVisitorStatus('已拒绝'), 2);
  assert.equal(resolveVisitorStatus('6'), 6);
  assert.equal(Object.keys(STATUS_LABELS).length, 7);
  assert.throws(function () { resolveVisitorStatus('unknown'); }, /--status/);
  assert.throws(function () { resolveVisitorStatus('9'); }, /--status/);
});

test('访客接口鉴权错误与权限错误区分', function () {
  assert.equal(isAuthError({ status: 401, json: {} }), true);
  assert.equal(isAuthError({ status: 200, json: { code: 401 } }), true);
  assert.equal(isAuthError({ status: 200, json: { code: 4000, msg: '身份认证信息未提供。' } }), true);
  assert.equal(isAuthError({ status: 200, json: { code: 4000, msg: '访客身份校验失败或已过期' } }), true);
  assert.equal(isAuthError({ status: 200, json: { code: 4000, msg: '您没有执行该操作的权限。' } }), false);
  assert.equal(isAuthError({ status: 200, json: { code: 2000 } }), false);
});
