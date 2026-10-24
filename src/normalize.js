'use strict';

const {
  parseWeekBits,
  splitList,
  toNumber,
  fenToYuan,
  fenSumToYuan,
  formatLocalTime
} = require('./util');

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

module.exports = {
  STATUS_LABELS,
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
