'use strict';

const { htmlToText } = require('../util');
const { numberOrNull, stringOrNull } = require('./common');

const LIBRARY_ORIGIN = 'https://ilib.cuc.edu.cn';
const OPAC_ORIGIN = 'https://lib.cuc.edu.cn';

function splitList(value) {
  if (value === null || value === undefined || value === '') return [];
  return String(value).split(',').map(function (item) {
    return item.trim();
  }).filter(Boolean);
}

function absoluteLibraryUrl(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  return LIBRARY_ORIGIN + (text.charAt(0) === '/' ? '' : '/') + text;
}

function formatDateTime(value) {
  if (value === null || value === undefined || value === '') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(String(value));
  if (!match) return String(value);
  if (!match[2] || match[2] === '00:00') return match[1];
  return match[1] + ' ' + match[2];
}

function normalizeRatio(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && value.current !== undefined && value.total !== undefined) {
    return { current: numberOrNull(value.current), total: numberOrNull(value.total) };
  }
  const match = /^(\d+)\s*\/\s*(\d+)$/.exec(String(value).trim());
  if (!match) return null;
  return { current: Number(match[1]), total: Number(match[2]) };
}

function normalizeDatabase(raw) {
  const row = raw || {};
  const id = numberOrNull(row.id);
  const procurement = splitList(row.procurementModesNames);
  return {
    id: id,
    name: row.dbName || '',
    aliases: splitList(row.dbAliases),
    languages: splitList(row.languagesNames),
    procurement: procurement,
    isTrial: Number(row.trialStatus) === 1 || procurement.indexOf('试用') !== -1,
    trialStart: formatDateTime(row.trialStartTime),
    trialEnd: formatDateTime(row.trialEndTime),
    resourceTypes: splitList(row.resTypeNames),
    disciplines: splitList(row.disciplineNames),
    firstLetter: stringOrNull(row.firstLetter),
    isNew: Number(row.newSign) === 1,
    clicks: numberOrNull(row.click),
    logo: absoluteLibraryUrl(row.dbLogo),
    url: id === null ? null : LIBRARY_ORIGIN + '/db/detail?id=' + id
  };
}

function normalizeDatabaseDetail(raw, accessRows) {
  const row = raw || {};
  const intro = row.dbIntro;
  const introHtml = typeof intro === 'string' ? intro : intro && intro.dbIntro;
  const noticeHtml = typeof intro === 'string' ? null : intro && intro.importantNotification;
  const instructionsHtml = typeof intro === 'string' ? null : intro && intro.instructions;
  const access = Array.isArray(accessRows) ? accessRows : [];
  return Object.assign(normalizeDatabase(row), {
    intro: htmlToText(introHtml),
    importantNotice: htmlToText(noticeHtml),
    instructions: htmlToText(instructionsHtml),
    createdAt: formatDateTime(row.insertTime),
    updatedAt: formatDateTime(row.updateTime),
    accessUrls: access.map(function (item) {
      return {
        title: item.title || '',
        url: absoluteLibraryUrl(item.dbUrl),
        type: numberOrNull(item.type),
        sort: numberOrNull(item.sortNum)
      };
    }).filter(function (item) { return item.url; }).sort(function (a, b) {
      return (a.sort === null ? 0 : a.sort) - (b.sort === null ? 0 : b.sort);
    })
  });
}

function newsField(raw, key) {
  const field = raw && raw[key];
  if (!field || field.value === undefined || field.value === null) return null;
  return field.value;
}

function normalizeNewsItem(raw) {
  const row = raw || {};
  const url = stringOrNull(newsField(row, '101')) || stringOrNull(row.url);
  return {
    title: stringOrNull(newsField(row, '102')) || stringOrNull(row.content) || '',
    url: absoluteLibraryUrl(url),
    account: stringOrNull(newsField(row, '103')),
    publishedAt: formatDateTime(newsField(row, '104')),
    cover: absoluteLibraryUrl(newsField(row, '105'))
  };
}

function normalizeLibraryStatus(raw) {
  const row = raw || {};
  return {
    inLibrary: normalizeRatio(row.inLibrary),
    seats: normalizeRatio(row.seats),
    temperature: numberOrNull(row.temperature),
    unreadMessages: numberOrNull(row.unreadMessages),
    errors: row.errors || {}
  };
}

function absoluteOpacImageUrl(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (text.indexOf('//') === 0) return 'https:' + text;
  if (text.charAt(0) === '/') {
    const first = text.slice(1).split('/')[0];
    return first.indexOf('.') === -1 ? OPAC_ORIGIN + text : 'https:' + text;
  }
  if (/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}\//.test(text)) return 'https://' + text;
  return OPAC_ORIGIN + '/' + text;
}

function opacBookUrl(recCtrlId) {
  if (!recCtrlId) return null;
  return OPAC_ORIGIN + '/bookInfo_' + encodeURIComponent(recCtrlId) + '.html';
}

function normalizeOpacBook(raw) {
  const row = raw || {};
  return {
    recCtrlId: stringOrNull(row.recCtrlId),
    title: row.title || '',
    authors: stringOrNull(row.authors),
    isbn: stringOrNull(row.isn),
    publisher: stringOrNull(row.publisher),
    year: stringOrNull(row.pubdateDate),
    holdingsCount: numberOrNull(row.guancangCount),
    availableCount: numberOrNull(row.kejieCount),
    callNo: stringOrNull(row.bookSearchNo),
    comments: numberOrNull(row.commentCount),
    cover: absoluteOpacImageUrl(row.imgUrl),
    url: opacBookUrl(row.recCtrlId)
  };
}

function parseOpacHoldings(html) {
  const section = /<tbody[^>]*id="guancanglist"[^>]*>([\s\S]*?)<\/tbody>/i.exec(html || '');
  if (!section) return [];
  const rows = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row;
  while ((row = rowRe.exec(section[1]))) {
    const cells = [];
    const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cell;
    while ((cell = cellRe.exec(row[1]))) cells.push(htmlToText(cell[1]) || '');
    if (cells.length < 7) continue;
    rows.push({
      branch: cells[0] || null,
      department: cells[1] || null,
      barcode: cells[2] || null,
      callNo: cells[3] || null,
      loginNo: cells[4] || null,
      volume: cells[5] || null,
      status: cells[6] || null
    });
  }
  return rows;
}

function parseOpacSubjects(html) {
  const section = /<ul[^>]*class="[^"]*catogary[^"]*"[^>]*>([\s\S]*?)<\/ul>/i.exec(html || '');
  if (!section) return [];
  const items = [];
  const itemRe = /<li[^>]*>([\s\S]*?)<\/li>/gi;
  let item;
  while ((item = itemRe.exec(section[1]))) {
    const text = htmlToText(item[1]);
    if (text && items.indexOf(text) === -1) items.push(text);
  }
  return items;
}

function cleanResponsibility(value) {
  if (!value) return null;
  const text = String(value).replace(/\s*(主编|编著|著|编|译|校|等)\s*$/g, '').trim();
  return text || null;
}

function parseOpacDetailHtml(html) {
  const source = String(html || '');
  const titleMatch = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(source);
  const fields = {};
  const fieldRe = /<p>\s*([^<：]{1,30})：\s*<span[^>]*class="space"[^>]*>([\s\S]*?)<\/span>/gi;
  let field;
  while ((field = fieldRe.exec(source))) {
    fields[field[1].trim()] = htmlToText(field[2]);
  }
  const borrow = /借阅：\s*<span>(\d+)<\/span>\s*人/.exec(source);
  const favorite = /收藏：\s*<span>(\d+)<\/span>\s*人/.exec(source);
  const coverBlock = /<div class="col-md-3 col-sm-3">([\s\S]*?)<\/div>/i.exec(source);
  const coverMatch = coverBlock ? /<img[^>]+src="([^"]+)"/i.exec(coverBlock[1]) : null;
  return {
    title: htmlToText(titleMatch ? titleMatch[1] : ''),
    isbn: fields['ISBN/ISSN'] || null,
    price: fields['价格'] || null,
    publication: fields['出版'] || null,
    physical: fields['载体形态'] || null,
    series: fields['丛编'] || null,
    notes: fields['附注'] || null,
    summary: fields['简介'] || null,
    classNo: fields['中图分类号'] || null,
    responsibility: fields['责任者'] || null,
    borrowCount: borrow ? Number(borrow[1]) : null,
    favoriteCount: favorite ? Number(favorite[1]) : null,
    cover: coverMatch ? absoluteOpacImageUrl(coverMatch[1]) : null,
    subjects: parseOpacSubjects(source),
    holdings: parseOpacHoldings(source)
  };
}

function normalizeOpacDetail(raw, options) {
  const row = raw || {};
  const opts = options || {};
  const recCtrlId = stringOrNull(opts.recCtrlId) || stringOrNull(row.recCtrlId);
  const publication = row.publication || null;
  let publisher = row.publisher || null;
  let year = row.year || null;
  if (publication) {
    const match = /^(.*?)\s*:\s*(.*?)(?:\s*,\s*(\d{4}))?$/.exec(publication);
    if (match) {
      if (!publisher) publisher = match[2] ? match[2].trim() : null;
      if (!year) year = match[3] || null;
    }
  }
  return {
    recCtrlId: recCtrlId,
    title: row.title || '',
    authors: cleanResponsibility(row.responsibility) || row.authors || null,
    responsibility: row.responsibility || null,
    isbn: row.isbn || null,
    price: row.price || null,
    publication: publication,
    publisher: publisher,
    year: year,
    physical: row.physical || null,
    series: row.series || null,
    notes: row.notes || null,
    summary: row.summary || null,
    classNo: row.classNo || null,
    subjects: row.subjects || [],
    borrowCount: numberOrNull(row.borrowCount),
    favoriteCount: numberOrNull(row.favoriteCount),
    cover: row.cover || null,
    holdings: row.holdings || [],
    borrowTrend: (opts.borrowTrend || []).map(function (item) {
      return {
        year: stringOrNull(item.operateDate),
        count: numberOrNull(item.bcount)
      };
    }),
    url: opacBookUrl(recCtrlId)
  };
}

module.exports = {
  LIBRARY_ORIGIN,
  OPAC_ORIGIN,
  splitList,
  absoluteLibraryUrl,
  formatDateTime,
  normalizeRatio,
  normalizeDatabase,
  normalizeDatabaseDetail,
  normalizeNewsItem,
  normalizeLibraryStatus,
  absoluteOpacImageUrl,
  normalizeOpacBook,
  parseOpacHoldings,
  parseOpacSubjects,
  parseOpacDetailHtml,
  normalizeOpacDetail
};
