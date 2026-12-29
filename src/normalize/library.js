'use strict';

const { htmlToText } = require('../util');
const privacy = require('../privacy');
const { numberOrNull, stringOrNull, textOrNull } = require('./common');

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

function engineField(raw, key) {
  const field = raw && raw[key];
  return typeof field === 'object' ? field?.value ?? null : field ?? null;
}

function normalizeNewsItem(raw) {
  const row = raw || {};
  const url = stringOrNull(engineField(row, '101')) || stringOrNull(row.url);
  return {
    title: stringOrNull(engineField(row, '102')) || stringOrNull(row.content) || '',
    url: absoluteLibraryUrl(url),
    account: stringOrNull(engineField(row, '103')),
    publishedAt: formatDateTime(engineField(row, '104')),
    cover: absoluteLibraryUrl(engineField(row, '105'))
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

function normalizeOpacBorrow(row) {
  const title = textOrNull(row && row.title);
  if (!title) return null;
  return {
    recCtrlId: textOrNull(row.recCtrlId),
    title: title,
    isbn: textOrNull(row.isn),
    barcode: textOrNull(row.bookBarcode),
    callNo: textOrNull(row.bookSearchNo),
    department: textOrNull(row.depName),
    status: textOrNull(row.statusDesc),
    dueDate: textOrNull(row.mydate),
    overdue: Number(row.guoqi) > 0
  };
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

const SEAT_STATUS_LABELS = {
  CHECK_IN: '履约中',
  LEAVE_EARLY: '早退',
  AWAY: '暂离',
  RESERVE: '预约',
  STOP: '已结束',
  MISS: '失约',
  CANCEL: '已取消',
  NO_STOP: '未签退'
};

const SPACE_STATUS_LABELS = {
  '-4': '失约不计违约',
  '-3': '失约',
  '-2': '审核未通过',
  '-1': '取消',
  '0': '预约成功',
  '1': '待审核',
  '2': '已结束',
  '3': '已完成',
  '4': '使用中',
  '5': '暂离'
};

/**
 * 将距离当天 00:00 的分钟数格式化为 HH:MM，支持 1440 表示 24:00。
 */
function minutesToHHMM(minutes) {
  const value = numberOrNull(minutes);
  if (value === null || value < 0 || value > 2880) return null;
  const mins = Math.round(value);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  return (hh < 10 ? '0' + hh : String(hh)) + ':' + (mm < 10 ? '0' + mm : String(mm));
}

function normalizeIntervals(openTime, closeTime, disableTime) {
  if (!Array.isArray(disableTime)) return [];
  const intervals = [];
  for (let i = 0; i < disableTime.length; i++) {
    const pair = disableTime[i];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const rawStart = numberOrNull(pair[0]);
    const rawEnd = numberOrNull(pair[1]);
    if (rawStart === null || rawEnd === null) continue;
    const start = Math.max(openTime, rawStart);
    const end = Math.min(closeTime, rawEnd);
    if (end > start) intervals.push([start, end]);
  }
  intervals.sort(function (a, b) {
    return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
  });
  const merged = [];
  for (let i = 0; i < intervals.length; i++) {
    const cur = intervals[i];
    const last = merged[merged.length - 1];
    if (last && cur[0] <= last[1]) {
      if (cur[1] > last[1]) last[1] = cur[1];
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

function makeSlot(startMinute, endMinute) {
  return {
    start: minutesToHHMM(startMinute),
    end: minutesToHHMM(endMinute),
    startMinute: startMinute,
    endMinute: endMinute,
    durationMinutes: endMinute - startMinute
  };
}

/**
 * 根据开放区间与禁用/已约区间计算可预约时段列表。
 */
function computeFreeSlots(openTime, closeTime, disableTime, minMinutes) {
  const open = numberOrNull(openTime);
  const close = numberOrNull(closeTime);
  if (open === null || close === null || close <= open) return [];
  const minLen = Math.max(1, numberOrNull(minMinutes) || 1);
  const merged = normalizeIntervals(open, close, disableTime);
  const free = [];
  let cursor = open;
  for (let i = 0; i < merged.length; i++) {
    const start = merged[i][0];
    const end = merged[i][1];
    if (start - cursor >= minLen) free.push(makeSlot(cursor, start));
    if (end > cursor) cursor = end;
  }
  if (close - cursor >= minLen) free.push(makeSlot(cursor, close));
  return free;
}

function normalizeBookedSlots(openTime, closeTime, disableTime) {
  const open = numberOrNull(openTime);
  const close = numberOrNull(closeTime);
  if (open === null || close === null || close <= open) return [];
  return normalizeIntervals(open, close, disableTime).map(function (pair) {
    return makeSlot(pair[0], pair[1]);
  });
}

/**
 * 归一化图书馆座位区域与实时空座统计。
 */
function normalizeSeatArea(raw) {
  const row = raw || {};
  const totalSeats = numberOrNull(row.seatTotal);
  const freeSeats = numberOrNull(row.seatFree);
  const lockedSeats = numberOrNull(row.seatLock);
  let usedSeats = null;
  if (totalSeats !== null && freeSeats !== null) {
    usedSeats = Math.max(0, totalSeats - freeSeats - (lockedSeats || 0));
  }
  return {
    id: stringOrNull(row.id),
    buildingId: stringOrNull(row.buildingId),
    buildingName: textOrNull(row.buildingName),
    floorId: stringOrNull(row.floorId),
    floorName: textOrNull(row.floorName),
    floorCode: textOrNull(row.floorNameE),
    name: textOrNull(row.name) || '',
    type: textOrNull(row.type),
    totalSeats: totalSeats,
    freeSeats: freeSeats,
    lockedSeats: lockedSeats,
    usedSeats: usedSeats,
    powerSeats: numberOrNull(row.seatPower),
    windowSeats: numberOrNull(row.seatWindows),
    computerSeats: numberOrNull(row.seatComputer),
    enabled: row.enabled === undefined ? true : Number(row.enabled) === 1
  };
}

function formatSeatTimeRange(raw) {
  const actual = textOrNull(raw.actualStr);
  if (actual) return actual.replace(/_/g, '~');
  const begin = textOrNull(raw.makeBeginStr);
  const end = textOrNull(raw.makeEndStr);
  if (begin && end) return begin + '~' + end;
  return begin || end || null;
}

/**
 * 归一化本人座位预约记录（当前生效、最近预约、历史预约）。
 */
function normalizeSeatRecord(raw) {
  const row = raw || {};
  const status = textOrNull(row.status);
  return {
    id: stringOrNull(row.id),
    receipt: textOrNull(row.receipt),
    location: textOrNull(row.location),
    seatLabel: textOrNull(row.seatLabel),
    date: textOrNull(row.makeDateStr),
    timeRange: formatSeatTimeRange(row),
    actualRange: textOrNull(row.actualStr) ? String(row.actualStr).replace(/_/g, '~') : null,
    awayRange: textOrNull(row.awayRange),
    status: status,
    statusLabel: (status && SEAT_STATUS_LABELS[status]) || status || null
  };
}

/**
 * 归一化座位违约记录。
 */
function normalizeSeatBreach(raw) {
  const row = raw || {};
  const status = textOrNull(row.status);
  const reason = textOrNull(row.breachReason) || textOrNull(row.reason) ||
    (status && SEAT_STATUS_LABELS[status]) || status || null;
  return {
    id: stringOrNull(row.id),
    location: textOrNull(row.location),
    seatLabel: textOrNull(row.seatLabel),
    date: textOrNull(row.makeDateStr),
    timeRange: formatSeatTimeRange(row),
    reason: reason,
    expired: row.isExpire === undefined ? null : !!row.isExpire
  };
}

function pickSliceForDate(slices, date) {
  if (!Array.isArray(slices) || !slices.length) return null;
  if (date) {
    const exact = slices.find(function (item) { return item && item.date === date; });
    if (exact) return exact;
  }
  return slices[0];
}

/**
 * 归一化空间预约房间信息与可预约时段。
 */
function normalizeSpaceRoom(raw, context) {
  const row = raw || {};
  const ctx = context || {};
  const policy = row.bookPolicy || {};
  const timeType = textOrNull(row.timeType) || 'SLICE';
  const minDuration = numberOrNull(policy.minTime);
  const slice = pickSliceForDate(row.roomTimeSliceDtoList, ctx.date);
  const fixedList = Array.isArray(row.roomTimeFixedDtoList) ? row.roomTimeFixedDtoList : [];

  let openTime = slice ? minutesToHHMM(slice.openTime) : null;
  let closeTime = slice ? minutesToHHMM(slice.closeTime) : null;
  let freeSlots = [];
  let bookedSlots = [];

  if (timeType === 'FIXED' && fixedList.length) {
    freeSlots = fixedList
      .filter(function (item) { return item && item.status; })
      .map(function (item) {
        return makeSlot(numberOrNull(item.startMinute) || 0, numberOrNull(item.endMinute) || 0);
      });
    bookedSlots = fixedList
      .filter(function (item) { return item && !item.status; })
      .map(function (item) {
        return makeSlot(numberOrNull(item.startMinute) || 0, numberOrNull(item.endMinute) || 0);
      });
    const firstStart = numberOrNull(fixedList[0].startMinute);
    const lastEnd = numberOrNull(fixedList[fixedList.length - 1].endMinute);
    if (!openTime && firstStart !== null) openTime = minutesToHHMM(firstStart);
    if (!closeTime && lastEnd !== null) closeTime = minutesToHHMM(lastEnd);
  } else if (slice) {
    freeSlots = computeFreeSlots(slice.openTime, slice.closeTime, slice.disableTime, minDuration);
    bookedSlots = normalizeBookedSlots(slice.openTime, slice.closeTime, slice.disableTime);
  }

  const availableMinutes = freeSlots.reduce(function (sum, slot) {
    return sum + (slot.durationMinutes || 0);
  }, 0);

  return {
    id: stringOrNull(row.id),
    name: textOrNull(row.name) || '',
    venueId: stringOrNull(row.venue) || stringOrNull(ctx.venueId),
    venueName: textOrNull(ctx.venueName),
    roomTypeId: stringOrNull(row.roomType) || stringOrNull(ctx.roomTypeId),
    roomTypeName: textOrNull(ctx.roomTypeName),
    floor: textOrNull(row.floor),
    address: textOrNull(row.address),
    capacity: numberOrNull(row.galleryful),
    area: numberOrNull(row.area),
    timeType: timeType,
    openTime: openTime,
    closeTime: closeTime,
    timeSlice: slice ? numberOrNull(slice.timeSlice) : null,
    minDuration: minDuration,
    maxDuration: numberOrNull(policy.maxTime),
    minUsers: numberOrNull(policy.minUser),
    maxUsers: numberOrNull(policy.maxUser),
    needApproval: policy.isCheck === undefined ? null : Number(policy.isCheck) === 1,
    freeSlots: freeSlots,
    bookedSlots: bookedSlots,
    availableMinutes: availableMinutes
  };
}

function maskSpaceParticipant(item) {
  if (!item || typeof item !== 'object') return null;
  const name = privacy.displayName(item.fullName || item.name || item.userName);
  const studentId = privacy.displayStudentId(item.username || item.userId || item.studentId);
  if (!name && !studentId) return null;
  return {
    name: name,
    studentId: studentId,
    isMaster: item.master === undefined ? null : Number(item.master) === 1
  };
}

/**
 * 归一化空间预约记录；同伴与申请人字段默认脱敏。
 */
function normalizeSpaceReservation(raw) {
  const row = raw || {};
  const status = numberOrNull(row.status);
  const statusKey = status === null ? null : String(status);
  const rawParticipants = Array.isArray(row.otherReservationList) ? row.otherReservationList : [];
  return {
    id: stringOrNull(row.id),
    roomId: stringOrNull(row.room),
    roomName: textOrNull(row.roomName),
    seatNo: textOrNull(row.seatNo),
    date: textOrNull(row.onDate) ? String(row.onDate).slice(0, 10) : null,
    startTime: minutesToHHMM(row.begin),
    endTime: minutesToHHMM(row.end),
    status: status,
    statusLabel: (statusKey && SPACE_STATUS_LABELS[statusKey]) || textOrNull(row.statusDes) || null,
    signStatus: textOrNull(row.signDesc),
    participants: rawParticipants.map(maskSpaceParticipant).filter(Boolean)
  };
}

/**
 * 归一化空间预约违约记录。
 */
function normalizeSpaceBreach(raw) {
  const row = raw || {};
  const breachType = numberOrNull(row.breachType);
  return {
    id: stringOrNull(row.id),
    reservationId: stringOrNull(row.reservation),
    roomName: textOrNull(row.roomName),
    date: textOrNull(row.onDate) ? String(row.onDate).slice(0, 10) : null,
    startTime: minutesToHHMM(row.begin),
    endTime: minutesToHHMM(row.end),
    createdAt: textOrNull(row.createdDate),
    reason: breachType === 0 ? '失约' : breachType === 1 ? '签到人数不足' : textOrNull(row.reason)
  };
}

/**
 * 归一化空间预约黑名单记录。
 */
function normalizeSpaceBlacklist(raw) {
  const row = raw || {};
  return {
    id: stringOrNull(row.id),
    createdAt: textOrNull(row.createdDate),
    endDate: textOrNull(row.endDate),
    reason: textOrNull(row.reason)
  };
}

// The upstream data can be a JSON object followed by a non-JSON trailer.
// Scan the first balanced object without evaluating any text or following image URLs.
function normalizeSeatLayout(raw) {
  let layout = raw;
  if (typeof raw === 'string') {
    const source = raw.trimStart();
    if (source[0] !== '{' || source.length > 16 * 1024 * 1024) return null;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    let end = -1;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) { end = i + 1; break; }
    }
    if (end < 0) return null;
    try { layout = JSON.parse(source.slice(0, end)); } catch (_) { return null; }
  }
  if (!layout || !Array.isArray(layout.objects)) return null;
  const seats = layout.objects.filter(item => item && item.seat && typeof item.seat === 'object' &&
      [item.left, item.top, item.width, item.height].every(Number.isFinite) &&
      item.width > 0 && item.height > 0)
    .map(item => ({
      label: textOrNull(item.seat.label) || textOrNull(item.seat.name),
      direction: textOrNull(item.seat.direction),
      left: item.left,
      top: item.top,
      width: item.width,
      height: item.height,
      scaleX: Number.isFinite(item.scaleX) ? item.scaleX : 1,
      scaleY: Number.isFinite(item.scaleY) ? item.scaleY : 1,
      angle: Number.isFinite(item.angle) ? item.angle : 0,
      power: typeof item.seat.power === 'boolean' ? item.seat.power : null
    }));
  return { objectCount: layout.objects.length, seats };
}

module.exports = {
  OPAC_ORIGIN,
  SEAT_STATUS_LABELS,
  SPACE_STATUS_LABELS,
  normalizeRatio,
  normalizeDatabase,
  normalizeDatabaseDetail,
  engineField,
  normalizeNewsItem,
  normalizeLibraryStatus,
  normalizeOpacBook,
  normalizeOpacBorrow,
  parseOpacDetailHtml,
  normalizeOpacDetail,
  minutesToHHMM,
  computeFreeSlots,
  normalizeSeatArea,
  normalizeSeatLayout,
  normalizeSeatRecord,
  normalizeSeatBreach,
  normalizeSpaceRoom,
  normalizeSpaceReservation,
  normalizeSpaceBreach,
  normalizeSpaceBlacklist
};
