'use strict';

const {
  parseWeekBits,
  splitList,
  toNumber,
  fenToYuan,
  fenSumToYuan,
  formatLocalTime,
  decodeHtmlEntities
} = require('./util');

const ACTIVITY_APP = 'https://apps.cuc.edu.cn';

const STATUS_LABELS = {
  '1': '正常',
  '2': '挂失',
  '3': '冻结',
  '4': '注销',
  '5': '预售',
  '6': '人工冻结'
};

const ADJUSTMENT_LABELS = {
  adjust: '调课',
  cancel: '停课',
  makeup: '补课'
};

function normalizeTermRow(row) {
  return {
    code: row.DM,
    name: row.MC,
    academicYear: row.XNDM || null,
    semester: row.XQDM ? Number(row.XQDM) : null
  };
}

function normalizePeriodRow(row) {
  return {
    index: Number(row.DM),
    name: row.MC || row.MCJC || String(row.DM),
    start: row.KSSJ || null,
    end: row.JSSJ || null
  };
}

function normalizeSectionRow(row) {
  return {
    code: row.DJDM,
    startPeriod: Number(row.KSJC),
    endPeriod: Number(row.JSJC),
    startName: row.KSJCMC || null,
    endName: row.JSJCMC || null
  };
}

function normalizeScheduleRow(row) {
  const subItem = row.TYXMDM_DISPLAY || null;
  const displayName = subItem ? row.KCM + '(' + subItem + ')' : row.KCM;
  return {
    key: [row.KCH, row.KXH, row.SKXQ, row.KSJC, row.JSJC, row.SKZC, row.JASMC].join('|'),
    courseCode: row.KCH || null,
    sectionNumber: row.KXH || null,
    courseName: row.KCM || null,
    displayName: displayName || null,
    subItem: subItem,
    credits: toNumber(row.XF),
    hours: toNumber(row.XS),
    weekday: toNumber(row.SKXQ),
    startPeriod: toNumber(row.KSJC),
    endPeriod: toNumber(row.JSJC),
    weeks: parseWeekBits(row.SKZC),
    weekText: row.ZCMC || null,
    location: row.JASMC || null,
    campus: row.XXXQDM_DISPLAY || null,
    building: row.JXLDM_DISPLAY || null,
    teachers: splitList(row.SKJS),
    classes: splitList(row.SKBJ),
    category: row.KCLBDM_DISPLAY || null,
    nature: row.KCXZDM_DISPLAY || null,
    isAdjusted: Number(row.ISTK) !== 0,
    isMinor: !!(row.SFZFXB && ['01', '1'].indexOf(String(row.SFZFXB)) === -1),
    teachingClassId: row.JXBID || null,
    term: row.XNXQDM || null
  };
}

function compareSlots(a, b) {
  if (a.weekday !== b.weekday) return (a.weekday || 0) - (b.weekday || 0);
  if (a.startPeriod !== b.startPeriod) return (a.startPeriod || 0) - (b.startPeriod || 0);
  return String(a.displayName || '').localeCompare(String(b.displayName || ''), 'zh-CN');
}

function dedupeSlots(slots) {
  const seen = {};
  const out = [];
  for (let i = 0; i < slots.length; i++) {
    if (seen[slots[i].key]) continue;
    seen[slots[i].key] = true;
    out.push(slots[i]);
  }
  return out;
}

function groupCourses(slots) {
  const groups = {};
  const order = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const key = String(slot.courseCode) + '|' + String(slot.sectionNumber);
    if (!groups[key]) {
      groups[key] = {
        courseCode: slot.courseCode,
        sectionNumber: slot.sectionNumber,
        courseName: slot.courseName,
        displayName: slot.displayName,
        credits: slot.credits,
        hours: slot.hours,
        teachers: slot.teachers,
        category: slot.category,
        nature: slot.nature,
        slots: []
      };
      order.push(key);
    }
    groups[key].slots.push(slot);
  }
  order.sort(function (a, b) {
    return String(groups[a].displayName || '').localeCompare(String(groups[b].displayName || ''), 'zh-CN');
  });
  return order.map(function (key) { return groups[key]; });
}

function normalizeAdjustment(row) {
  const type = row.TKLXDM === '01' ? 'adjust' : (row.TKLXDM === '02' ? 'cancel' : 'makeup');
  return {
    key: row.WID || null,
    courseCode: row.KCH || null,
    courseName: row.KCM || null,
    sectionNumber: row.KXH || null,
    teachingClassId: row.JXBID || null,
    type: type,
    typeLabel: ADJUSTMENT_LABELS[type],
    appliedAt: row.SQSJ || null,
    from: {
      weekday: toNumber(row.SKXQ),
      weeks: parseWeekBits(row.SKZC),
      weekText: row.ZCMC || null,
      startPeriod: toNumber(row.KSJC),
      endPeriod: toNumber(row.JSJC),
      location: row.JASMC || null,
      teachers: splitList(row.YSKJS)
    },
    to: {
      weekday: toNumber(row.XSKXQ),
      weeks: parseWeekBits(row.XSKZC),
      weekText: row.XZCMC || null,
      startPeriod: toNumber(row.XKSJC),
      endPeriod: toNumber(row.XJSJC),
      location: row.XJASMC || null,
      teachers: splitList(row.XSKJS)
    }
  };
}

function normalizeUnscheduled(row) {
  return {
    courseCode: row.KCH || null,
    courseName: row.KCM || null,
    displayName: row.KCM || null,
    sectionNumber: row.KXH || null,
    credits: toNumber(row.XF),
    hours: toNumber(row.XS),
    weekText: row.SKZC || null,
    teachers: splitList(row.SKJS),
    teachingClassId: row.JXBID || null
  };
}

function normalizePeriods(jcRows, sectionRows, configRow) {
  const periods = (jcRows || []).map(normalizePeriodRow).sort(function (a, b) { return a.index - b.index; });
  const sections = (sectionRows || []).map(normalizeSectionRow);
  const morning = Number(configRow && configRow.SFJJ) || 4;
  const afternoon = Number(configRow && configRow.XFJJ) || 4;
  const evening = Number(configRow && configRow.WSJJ) || 4;
  return {
    periods: periods,
    sections: sections,
    config: {
      morningPeriods: morning,
      afternoonPeriods: afternoon,
      eveningPeriods: evening,
      totalPeriods: morning + afternoon + evening,
      totalWeeks: configRow && configRow.ZZC ? Number(configRow.ZZC) : null,
      teachingWeeks: configRow && configRow.ZJXZC ? Number(configRow.ZJXZC) : null,
      termStart: configRow && configRow.XQKSRQ ? String(configRow.XQKSRQ).slice(0, 10) : null
    }
  };
}

function normalizeAccount(resultData) {
  const data = resultData || {};
  const account = data.accountinfo || {};
  const user = account.cardUserinfo || {};
  const cards = Array.isArray(data.cardinfos) ? data.cardinfos : [];
  const card = cards.length ? cards[0] : null;
  const qr = data.qrcodeinfo || null;
  const statusCode = account.accstatus === undefined || account.accstatus === null ? '' : String(account.accstatus);
  const validUntil = (card && card.effectdate) || (qr && qr.effectdate) || null;
  return {
    holderName: user.username || null,
    balance: fenToYuan(account.balance),
    currency: 'CNY',
    status: {
      code: statusCode,
      label: STATUS_LABELS[statusCode] || '未知'
    },
    validUntil: validUntil ? String(validUntil).split(' ')[0] : null,
    hasPhysicalCard: cards.length > 0,
    hasVirtualCard: !!qr
  };
}

function normalizeBills(resultData, months) {
  const values = Array.isArray(resultData) ? resultData : [];
  return {
    currency: 'CNY',
    months: months.map(function (month, index) {
      return { month: month, amount: fenToYuan(values[index] || 0) };
    })
  };
}

function normalizeTransaction(row) {
  const amount = fenToYuan(row.txamt);
  const timestamp = Number(row.txdate);
  return {
    merchant: row.mername || null,
    title: row.txname || null,
    amount: amount,
    currency: 'CNY',
    direction: amount < 0 ? 'out' : (amount > 0 ? 'in' : 'none'),
    balance: row.balance === null || row.balance === undefined ? null : fenToYuan(row.balance),
    time: formatLocalTime(row.txdate),
    timestamp: isFinite(timestamp) ? timestamp : null,
    code: row.txcode || null
  };
}

function normalizeTransactionPage(resultData, page, pageSize) {
  const data = resultData || {};
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const total = Number(data.total) || 0;
  const items = rows.map(normalizeTransaction);
  const amounts = rows.map(function (row) { return row.txamt; });
  return {
    total: total,
    page: page,
    pageSize: pageSize,
    totalPages: total > 0 ? Math.ceil(total / pageSize) : 0,
    pageSum: fenSumToYuan(amounts),
    currency: 'CNY',
    items: items
  };
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return isFinite(n) ? n : null;
}

function absoluteCampusUrl(value) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return ACTIVITY_APP + (value.charAt(0) === '/' ? value : '/' + value);
}

function formatActivityTime(value) {
  if (value === null || value === undefined || value === '') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(String(value));
  if (!match) return String(value);
  if (!match[2] || match[2] === '00:00') return match[1];
  return match[1] + ' ' + match[2];
}

function htmlToText(html) {
  if (!html) return null;
  const text = decodeHtmlEntities(
    String(html)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6]|tr|section|blockquote)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return text || null;
}

function normalizeActivity(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    title: r.title || null,
    url: r.id === undefined || r.id === null ? null : ACTIVITY_APP + '/activity/' + r.id,
    categoryId: r.category === undefined ? null : r.category,
    categoryName: r.category_name || null,
    cover: absoluteCampusUrl(r.cover),
    banner: absoluteCampusUrl(r.banner_image),
    summary: r.summary || null,
    location: r.location || null,
    startTime: formatActivityTime(r.start_time),
    endTime: formatActivityTime(r.end_time),
    registrationStart: formatActivityTime(r.registration_start),
    registrationEnd: formatActivityTime(r.registration_end),
    maxParticipants: numberOrNull(r.max_participants),
    currentParticipants: numberOrNull(r.current_participants),
    availableSlots: numberOrNull(r.available_slots),
    status: {
      code: r.status === undefined ? null : r.status,
      label: r.status_label || null
    },
    effectiveStatus: {
      code: r.effective_status === undefined ? null : r.effective_status,
      label: r.effective_status_label || r.status_label || null
    },
    hasCredit: !!r.has_credit,
    organizer: r.organizer_dept_name || null,
    tags: Array.isArray(r.tags) ? r.tags : [],
    registrationType: r.registration_type === undefined ? null : r.registration_type,
    attachmentRequired: !!r.attachment_required,
    isFeatured: !!r.is_featured,
    isFavorited: !!r.is_favorited,
    myRegistrationStatus: r.user_registration_status === undefined ? null : r.user_registration_status
  };
}

function normalizeActivitySession(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    name: r.name || null,
    startTime: formatActivityTime(r.start_time),
    endTime: formatActivityTime(r.end_time)
  };
}

function normalizeActivityDetail(row) {
  const r = row || {};
  return Object.assign(normalizeActivity(r), {
    description: htmlToText(r.description),
    content: htmlToText(r.content),
    contactPerson: r.contact_person || null,
    targetAudience: r.target_audience || null,
    cancelDeadlineHours: numberOrNull(r.cancel_deadline_hrs),
    requireCheckin: !!r.require_checkin,
    requireCheckout: !!r.require_checkout,
    allowAlumni: !!r.allow_alumni,
    createTime: formatActivityTime(r.create_datetime),
    updateTime: formatActivityTime(r.update_datetime),
    sessions: Array.isArray(r.sessions) ? r.sessions.map(normalizeActivitySession) : []
  });
}

function normalizeActivityCategory(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    name: r.name || null,
    code: r.code || null,
    icon: r.icon || null,
    sort: numberOrNull(r.sort),
    active: r.is_active !== false
  };
}

function normalizeActivityStats(row) {
  const r = row || {};
  return {
    totalActivities: numberOrNull(r.total_activities),
    myRegistrations: numberOrNull(r.my_registrations),
    myWaitlist: numberOrNull(r.my_waitlist),
    myFavorites: numberOrNull(r.my_favorites),
    myCredits: numberOrNull(r.my_credits)
  };
}

function normalizeActivityRegistration(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    activityId: r.activity === undefined ? null : r.activity,
    title: r.activity_title || null,
    cover: absoluteCampusUrl(r.activity_cover),
    startTime: formatActivityTime(r.activity_start_time),
    endTime: formatActivityTime(r.activity_end_time),
    location: r.activity_location || null,
    status: r.status === undefined ? null : r.status,
    statusLabel: r.status_label || null,
    waitlistPosition: r.waitlist_position === undefined ? null : r.waitlist_position,
    registeredAt: formatActivityTime(r.create_datetime),
    sessions: Array.isArray(r.sessions) ? r.sessions.map(normalizeActivitySession) : []
  };
}

function normalizeActivityFavorite(row) {
  const r = row || {};
  return {
    id: r.activity === undefined ? r.id : r.activity,
    title: r.activity_title || r.title || null,
    cover: absoluteCampusUrl(r.activity_cover || r.cover),
    startTime: formatActivityTime(r.activity_start_time || r.start_time),
    endTime: formatActivityTime(r.activity_end_time || r.end_time),
    location: r.activity_location || r.location || null,
    categoryName: r.category_name || null,
    favoritedAt: formatActivityTime(r.create_datetime)
  };
}

function normalizeActivityTicket(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    ticketNo: r.ticket_no || null,
    title: r.activity_title || r.title || null,
    cover: absoluteCampusUrl(r.activity_cover || r.cover),
    startTime: formatActivityTime(r.activity_start_time || r.start_time),
    endTime: formatActivityTime(r.activity_end_time || r.end_time),
    location: r.activity_location || r.location || null,
    sessionName: r.session_name || null,
    checkinStatus: r.checkin_status_label || null
  };
}

function normalizeActivityCalendarEvent(row) {
  const r = row || {};
  const id = r.activity_id === undefined ? r.id : r.activity_id;
  return {
    id: id === undefined ? null : (isFinite(Number(id)) ? Number(id) : id),
    title: r.title || null,
    location: r.location || null,
    startTime: formatActivityTime(r.start_time),
    endTime: formatActivityTime(r.end_time),
    categoryName: r.category || null,
    cover: absoluteCampusUrl(r.cover),
    registrationStatus: r.registration_status === undefined ? null : r.registration_status
  };
}

const MESSAGE_SEND_TYPE_LABELS = {
  '2': '中传APP',
  '3': '邮箱',
  '4': '短信',
  '5': '企业微信',
  '7': '微信服务号'
};

function messageHtmlText(value) {
  const text = htmlToText(value);
  return text ? text.replace(/\s+/g, ' ') : null;
}

function messageTitle(value) {
  if (!value) return null;
  const text = decodeHtmlEntities(String(value).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  return text || null;
}

function stringOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function messageAppId(row) {
  if (row.appId !== null && row.appId !== undefined && row.appId !== '') return String(row.appId);
  const source = row.inboxUrl || row.urlDesc || '';
  const match = /[?&#]appId=([^&#]+)/.exec(source);
  return match ? match[1] : null;
}

function normalizeMessageApp(row) {
  const r = row || {};
  const last = r.lastMessage || null;
  return {
    appId: stringOrNull(r.appId),
    tagId: r.tagId === undefined ? null : r.tagId,
    name: r.appName || null,
    total: numberOrNull(r.total),
    unread: numberOrNull(r.unReadMsgCount),
    unexpiredUnread: numberOrNull(r.unexpiredUnreadNum),
    latestTime: r.latestMsgSendDate || null,
    latestContent: messageHtmlText(r.latestMsgContent),
    lastMessage: last ? {
      msgId: stringOrNull(last.msgId),
      subject: messageTitle(last.subject),
      content: htmlToText(last.content),
      read: Number(last.isRead) === 1
    } : null
  };
}

function normalizeMessage(row) {
  const r = row || {};
  return {
    id: stringOrNull(r.id),
    msgId: stringOrNull(r.msgId),
    appId: messageAppId(r),
    appName: r.appName || null,
    title: messageTitle(r.msgTitle),
    content: htmlToText(r.msgContent),
    sendTime: r.msgSendDate || null,
    read: Number(r.isReaded) === 1,
    collected: Number(r.collected) === 1,
    msgType: numberOrNull(r.msgType),
    pcUrl: r.pcUrl || null,
    mobileUrl: r.mobileUrl || null,
    inboxUrl: r.inboxUrl || null
  };
}

function normalizeMessageAttachment(row) {
  const r = row || {};
  return {
    id: stringOrNull(r.id),
    name: r.originalFileName || r.fileName || null,
    size: numberOrNull(r.fileSize),
    type: r.fileType || null
  };
}

function normalizeMessageDetail(row) {
  const r = row || {};
  return {
    msgId: stringOrNull(r.msgId),
    appName: r.appName || null,
    title: messageTitle(r.msgTitle),
    content: htmlToText(r.msgContent),
    sendTime: r.msgSendDate || null,
    sendTypes: (Array.isArray(r.sendType) ? r.sendType : []).map(function (code) {
      return {
        code: String(code),
        label: MESSAGE_SEND_TYPE_LABELS[String(code)] || String(code)
      };
    }),
    pcUrl: r.pcRedirectUrl || null,
    mobileUrl: r.mobileRedirectUrl || null,
    urlDesc: r.urlDesc || null,
    attachments: (Array.isArray(r.attachments) ? r.attachments : []).map(normalizeMessageAttachment)
  };
}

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
  STATUS_LABELS,
  numberOrNull,
  absoluteCampusUrl,
  formatActivityTime,
  htmlToText,
  normalizeActivity,
  normalizeActivitySession,
  normalizeActivityDetail,
  normalizeActivityCategory,
  normalizeActivityStats,
  normalizeActivityRegistration,
  normalizeActivityFavorite,
  normalizeActivityTicket,
  normalizeActivityCalendarEvent,
  MESSAGE_SEND_TYPE_LABELS,
  normalizeMessageApp,
  normalizeMessage,
  normalizeMessageAttachment,
  normalizeMessageDetail,
  VISITOR_STATUS_LABELS,
  VISITOR_SOURCE_LABELS,
  VISITOR_PERIOD_LABELS,
  maskIdNumber,
  maskPhone,
  normalizeVisitorAppointment,
  normalizeVisitorInviteConfig,
  normalizeTermRow,
  normalizePeriodRow,
  normalizeSectionRow,
  normalizeScheduleRow,
  compareSlots,
  dedupeSlots,
  groupCourses,
  normalizeAdjustment,
  normalizeUnscheduled,
  normalizePeriods,
  normalizeAccount,
  normalizeBills,
  normalizeTransaction,
  normalizeTransactionPage
};
