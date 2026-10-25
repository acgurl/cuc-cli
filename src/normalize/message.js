'use strict';

const { decodeHtmlEntities, htmlToText } = require('../util');
const { numberOrNull, stringOrNull } = require('./common');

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

module.exports = {
  MESSAGE_SEND_TYPE_LABELS,
  normalizeMessageApp,
  normalizeMessage,
  normalizeMessageAttachment,
  normalizeMessageDetail
};
