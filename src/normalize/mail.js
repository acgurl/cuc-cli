'use strict';

const privacy = require('../privacy');
const { htmlToText, formatLocalTime } = require('../util');
const { numberOrNull, stringOrNull } = require('./common');

function stripHtmlNoise(html) {
  if (!html) return '';
  return String(html)
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ');
}

function splitAddressHeader(value) {
  const text = String(value || '').trim();
  if (!text) return [];
  const items = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '"' && text.charAt(i - 1) !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      if (current.trim()) items.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

function normalizeMailAddress(raw, options) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;

  const opts = options || {};
  const match = /^(?:"([^"]*)"|([^<]*?))?\s*<([^<>]+)>\s*$/.exec(text);
  let name = '';
  let addr = text;
  if (match) {
    name = (match[1] !== undefined ? match[1] : (match[2] || '')).trim();
    addr = match[3].trim();
  }

  const at = addr.indexOf('@');
  const local = at > 0 ? addr.slice(0, at) : '';
  const shouldMaskAddr = !!opts.maskAll || /^\d{6,}$/.test(local);
  const finalAddr = shouldMaskAddr ? privacy.displayEmail(addr) : addr;

  let finalName = name;
  if (finalName) {
    if (/^\d{6,}$/.test(finalName)) {
      finalName = privacy.displayStudentId(finalName);
    } else if (opts.maskAll) {
      finalName = privacy.displayName(finalName);
    }
  }

  if (finalName && finalName !== finalAddr) {
    return finalName + ' <' + finalAddr + '>';
  }
  return finalAddr;
}

function normalizeMailAddressList(value, options) {
  const rawList = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? splitAddressHeader(value) : []);
  return rawList.map(function (item) {
    return normalizeMailAddress(item, options);
  }).filter(Boolean);
}

function normalizeMailFolder(raw) {
  const r = raw || {};
  const flags = r.flags || {};
  const stats = r.stats || {};
  return {
    id: numberOrNull(r.id),
    name: stringOrNull(r.name),
    parent: numberOrNull(r.parent),
    system: !!flags.system,
    total: numberOrNull(stats.messageCount),
    unread: numberOrNull(stats.unreadMessageCount),
    size: numberOrNull(stats.messageSize)
  };
}

function normalizeMailSummary(raw) {
  const r = raw || {};
  const flags = r.flags || {};
  return {
    id: stringOrNull(r.id),
    folderId: numberOrNull(r.fid),
    subject: stringOrNull(r.subject),
    from: normalizeMailAddress(r.from),
    to: normalizeMailAddressList(r.to, { maskAll: true }),
    sentAt: formatLocalTime(r.sentDate),
    receivedAt: formatLocalTime(r.receivedDate),
    read: !!flags.read,
    hasAttachment: !!(flags.attached || flags.inlineAttached),
    flagged: !!flags.flagged,
    priority: numberOrNull(r.priority),
    size: numberOrNull(r.size)
  };
}

function normalizeMailAttachment(raw) {
  const r = raw || {};
  return {
    id: stringOrNull(r.id),
    name: stringOrNull(r.filename || r.name),
    contentType: stringOrNull(r.contentType),
    size: numberOrNull(r.estimateSize !== undefined ? r.estimateSize : r.contentLength),
    inline: !!r.inlined
  };
}

function normalizeMailDetail(raw) {
  const r = raw || {};
  const textBody = r.text && r.text.content ? String(r.text.content).trim() : '';
  const htmlBody = r.html && r.html.content ? htmlToText(stripHtmlNoise(r.html.content)) : null;
  const content = textBody || htmlBody || null;

  return {
    id: stringOrNull(r.id),
    folderId: numberOrNull(r.fid),
    subject: stringOrNull(r.subject),
    from: normalizeMailAddressList(r.from),
    to: normalizeMailAddressList(r.to, { maskAll: true }),
    cc: normalizeMailAddressList(r.cc, { maskAll: true }),
    sentAt: formatLocalTime(r.sentDate),
    receivedAt: formatLocalTime(r.receivedDate),
    priority: numberOrNull(r.priority),
    content: content,
    attachments: (Array.isArray(r.attachments) ? r.attachments : []).map(normalizeMailAttachment)
  };
}

module.exports = {
  stripHtmlNoise,
  normalizeMailAddress,
  normalizeMailAddressList,
  normalizeMailFolder,
  normalizeMailSummary,
  normalizeMailAttachment,
  normalizeMailDetail
};
