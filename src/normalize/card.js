'use strict';

const { fenToYuan, fenSumToYuan, formatLocalTime } = require('../util');
const privacy = require('../privacy');

const STATUS_LABELS = {
  '1': '正常',
  '2': '挂失',
  '3': '冻结',
  '4': '注销',
  '5': '预售',
  '6': '人工冻结'
};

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
    holderName: privacy.displayName(user.username),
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
  normalizeAccount,
  normalizeBills,
  normalizeTransaction,
  normalizeTransactionPage
};
