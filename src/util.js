'use strict';

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatDateLocal(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function todayLocal() {
  return formatDateLocal(new Date());
}

function parseLocalDate(value) {
  const parts = String(value).split('-').map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
}

function weekdayOf(dateStr) {
  const day = parseLocalDate(dateStr).getDay();
  return day === 0 ? 7 : day;
}

function addDays(dateStr, delta) {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + delta);
  return formatDateLocal(d);
}

// month 为 1-12；返回该月首末日期（YYYY-MM-DD）。
function monthBounds(year, month) {
  const lastDay = new Date(year, month, 0).getDate();
  const prefix = year + '-' + pad2(month) + '-';
  return { startDate: prefix + '01', endDate: prefix + pad2(lastDay) };
}

function lastMonths(count) {
  const months = [];
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - (count - 1));
  for (let i = 0; i < count; i++) {
    months.push(d.getFullYear() + '-' + pad2(d.getMonth() + 1));
    d.setMonth(d.getMonth() + 1);
  }
  return months;
}

function splitTerm(code) {
  const match = /^(\d{4})-(\d{4})-([12])$/.exec(code || '');
  if (!match) return null;
  return { xn: match[1] + '-' + match[2], xq: match[3] };
}

function parseWeekBits(bits) {
  if (typeof bits !== 'string' || !/^[01]+$/.test(bits)) return null;
  const weeks = [];
  for (let i = 0; i < bits.length; i++) {
    if (bits.charAt(i) === '1') weeks.push(i + 1);
  }
  return weeks;
}

function splitList(value) {
  if (typeof value !== 'string') return [];
  return value.split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean);
}

function toNumber(value) {
  const n = Number(value);
  return isFinite(n) ? n : null;
}

function fenToYuan(value) {
  const n = Number(value);
  if (!isFinite(n)) return 0;
  return Math.round(n) / 100;
}

function fenSumToYuan(values) {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += Number(values[i]) || 0;
  return Math.round(total) / 100;
}

function formatLocalTime(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return value;
  const ts = typeof value === 'number' ? value : Number(value);
  const d = isFinite(ts) ? new Date(ts) : new Date(String(value));
  if (isNaN(d.getTime())) return null;
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, function (_, hex) { return String.fromCharCode(parseInt(hex, 16)); })
    .replace(/&#(\d+);/g, function (_, num) { return String.fromCharCode(Number(num)); });
}

function stripTags(text) {
  return String(text || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function htmlTitle(html) {
  const match = /<title[^>]*>([\s\S]{0,160}?)<\/title>/i.exec(html || '');
  return match ? decodeHtmlEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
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

function isDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const parts = value.split('-').map(Number);
  const date = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2];
}

function isSsoUrl(url) {
  try {
    return new URL(url).hostname === 'sso.cuc.edu.cn';
  } catch (e) {
    return false;
  }
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function weekdayName(n) {
  return WEEKDAY_NAMES[n] || '';
}

function formatWeekList(weeks) {
  if (!Array.isArray(weeks) || !weeks.length) return '';
  const ranges = [];
  let start = weeks[0];
  let prev = weeks[0];
  for (let i = 1; i < weeks.length; i++) {
    if (weeks[i] === prev + 1) {
      prev = weeks[i];
      continue;
    }
    ranges.push(start === prev ? String(start) : start + '-' + prev);
    start = prev = weeks[i];
  }
  ranges.push(start === prev ? String(start) : start + '-' + prev);
  return ranges.join(',') + '周';
}

function compact(params) {
  const output = {};
  Object.keys(params || {}).forEach(function (key) {
    const value = params[key];
    if (value === undefined || value === null || value === '') return;
    output[key] = value;
  });
  return output;
}

function buildQuery(params) {
  const search = new URLSearchParams();
  const values = compact(params);
  Object.keys(values).forEach(function (key) {
    search.set(key, String(values[key]));
  });
  const text = search.toString();
  return text ? '?' + text : '';
}

async function collectPages(fetchPage, options) {
  const opts = options || {};
  const maxPages = opts.maxPages || 100;
  const items = [];
  let total = 0;
  let pages = 0;
  for (let page = 1; page <= maxPages; page++) {
    const batch = await fetchPage(page);
    const rows = Array.isArray(batch.items) ? batch.items : [];
    total = Number(batch.total) || total;
    pages++;
    for (let i = 0; i < rows.length; i++) items.push(rows[i]);
    if (!rows.length || items.length >= total) break;
  }
  return { total: total || items.length, pages: pages, items: items };
}

// 以固定并发度依次处理 items，结果顺序与输入一致。
function mapLimit(items, limit, fn) {
  const list = items || [];
  const results = new Array(list.length);
  let next = 0;
  const workers = Math.min(Math.max(1, limit || 1), list.length || 1);
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= list.length) return;
      results[index] = await fn(list[index], index);
    }
  }
  return Promise.all(Array.from({ length: workers }, worker)).then(function () { return results; });
}

async function findInPages(fetchPage, predicate, options) {
  const opts = options || {};
  const maxPages = opts.maxPages || 100;
  for (let page = 1; page <= maxPages; page++) {
    const batch = await fetchPage(page);
    const items = Array.isArray(batch.items) ? batch.items : [];
    const found = items.find(predicate);
    if (found) return found;
    if (!items.length || batch.last) break;
  }
  return null;
}

module.exports = {
  todayLocal,
  weekdayOf,
  addDays,
  monthBounds,
  lastMonths,
  splitTerm,
  parseWeekBits,
  splitList,
  toNumber,
  fenToYuan,
  fenSumToYuan,
  formatLocalTime,
  decodeHtmlEntities,
  stripTags,
  htmlTitle,
  htmlToText,
  isDateString,
  isSsoUrl,
  sleep,
  weekdayName,
  formatWeekList,
  compact,
  buildQuery,
  collectPages,
  mapLimit,
  findInPages
};
