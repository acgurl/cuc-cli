'use strict';

const { numberOrNull, stringOrNull } = require('./common');

const VISITOR_STATUS_LABELS = {
  0: '待审核',
  1: '已通过',
  2: '已拒绝',
  3: '已取消',
  4: '已入校',
  5: '已离校',
  6: '已过期'
};

const VISITOR_SOURCE_LABELS = {
  wechat_self: '公众号自助',
  staff_batch: '登记员批量',
  public_day: '开放日',
  activity: '活动预约',
  group: '团体预约',
  invite: '被访人邀请',
  history: '历史导入'
};

const VISITOR_PERIOD_LABELS = {
  am: '上午',
  pm: '下午',
  full: '全天',
  multi: '多日'
};

function maskIdNumber(value) {
  const text = stringOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  if (text.length === 18) return text.slice(0, 3) + '****' + text.slice(6, 10) + '****' + text.slice(16);
  if (text.length > 7) return text.slice(0, 3) + '****' + text.slice(-2);
  return text;
}

function maskPhone(value) {
  const text = stringOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  if (text.length >= 7) return text.slice(0, 3) + '****' + text.slice(-4);
  return text;
}

function normalizeVisitorAppointment(row) {
  const r = row || {};
  const detail = r.visitor_detail || {};
  const statusCode = numberOrNull(r.status);
  const sourceCode = r.source || null;
  const visitPeriod = r.visit_period || null;
  return {
    id: numberOrNull(r.id),
    visitorName: r.visitor_name || detail.name || null,
    visitorPhone: maskPhone(r.visitor_phone_masked || detail.phone),
    visitorIdNumber: maskIdNumber(r.visitor_id_number_masked || detail.id_number),
    hostName: r.host_name || null,
    hostNo: r.host_no || null,
    hostDept: r.host_dept || null,
    visitDate: r.visit_date || null,
    visitPeriod: visitPeriod,
    periodLabel: r.period_label || VISITOR_PERIOD_LABELS[visitPeriod] || null,
    stayDays: numberOrNull(r.stay_days),
    validUntil: r.valid_until || null,
    reason: r.reason || null,
    hasCar: !!r.has_car,
    plateNumber: r.plate_number || null,
    status: {
      code: statusCode,
      label: r.status_label || VISITOR_STATUS_LABELS[statusCode] || null
    },
    source: {
      code: sourceCode,
      label: VISITOR_SOURCE_LABELS[sourceCode] || sourceCode
    },
    reviewRemark: r.review_remark || null,
    reviewedAt: r.review_datetime || null,
    createdAt: r.create_datetime || null,
    notifyChannel: r.notify_channel || null
  };
}

function normalizeVisitorInviteConfig(row) {
  const r = row || {};
  return {
    canInvite: !!r.can_invite,
    allowVehicle: !!r.allow_vehicle,
    dailyLimit: numberOrNull(r.daily_limit),
    monthlyLimit: numberOrNull(r.monthly_limit)
  };
}

module.exports = {
  VISITOR_STATUS_LABELS,
  VISITOR_SOURCE_LABELS,
  VISITOR_PERIOD_LABELS,
  maskIdNumber,
  maskPhone,
  normalizeVisitorAppointment,
  normalizeVisitorInviteConfig
};
