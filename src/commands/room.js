'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { ClassroomClient } = require('../classroom');
const { ROOM_STATUS_LABELS } = require('../normalize');
const { isDateString, todayLocal } = require('../util');
const { jarClientFor, pickSubcommand } = require('./helpers');

const ROOM_USAGE = [
  '  cuc room show ROOM [--date DATE] [--period SPEC]    指定教室各节次状态',
  '  cuc room free [--date DATE] [--building TEXT] [--period SPEC] [--room TEXT]',
  '                                                     列出空闲教室',
  '    ROOM/--room 为教室名称关键词，如 一教104、48教512',
  '    --building 按楼栋/分组过滤，如 一教、48教',
  '    --period 为节次，如 5、5-8、5,6,7；free 不传时列出各教室全天空闲节次'
];

function roomHelpText() {
  return ['空闲教室命令（workflow.cuc.edu.cn 预约系统）：'].concat(ROOM_USAGE).join('\n') + '\n';
}

function roomDate(flags) {
  const date = flags.date || todayLocal();
  if (!isDateString(date)) throw new CUCError(CODES.INVALID_PARAM, '--date 应为有效日期，格式 YYYY-MM-DD');
  return date;
}

function parsePeriods(value) {
  if (value === undefined) return null;
  const selected = new Set();
  String(value).split(',').forEach(function (part) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!match) throw new CUCError(CODES.INVALID_PARAM, '--period 应为节次，如 5、5-8、5,6,7');
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < start || end > 99) {
      throw new CUCError(CODES.INVALID_PARAM, '--period 节次范围无效');
    }
    for (let i = start; i <= end; i++) selected.add(i);
  });
  return Array.from(selected).sort(function (a, b) { return a - b; });
}

// 名称里“一教/四十八教”与口头简称“1教/48教”互通，避免只能精确输入。
function searchable(text) {
  return String(text || '').replace(/\s+/g, '').replace(/四十八教/g, '48教').replace(/一教/g, '1教').toLowerCase();
}

function matchRoom(room, keyword) {
  if (!keyword) return true;
  const word = searchable(keyword);
  return searchable(room.name).indexOf(word) !== -1 || searchable(room.building).indexOf(word) !== -1;
}

function matchBuilding(room, keyword) {
  if (!keyword) return true;
  return searchable(room.building).indexOf(searchable(keyword)) !== -1;
}

function pickPeriods(room, indexes) {
  if (!indexes) return room.periods;
  const wanted = new Set(indexes);
  return room.periods.filter(function (period) { return wanted.has(period.index); });
}

function trimRoom(room, indexes) {
  return Object.assign({}, room, { periods: pickPeriods(room, indexes) });
}

function summarize(room) {
  const counts = {};
  room.periods.forEach(function (period) {
    const key = period.status || 'unknown';
    counts[key] = (counts[key] || 0) + 1;
  });
  return Object.keys(counts).map(function (key) {
    return (ROOM_STATUS_LABELS[key] || key) + ' ' + counts[key];
  }).join(' · ');
}

async function showRoom(client, positionals, flags) {
  const keyword = positionals[2] || flags.room;
  if (!keyword) throw new CUCError(CODES.INVALID_PARAM, '请提供教室名称关键词，如 cuc room show 一教104');
  const date = roomDate(flags);
  const periods = parsePeriods(flags.period);
  const data = await client.availability(date);
  const rooms = data.rooms.filter(function (room) { return matchRoom(room, keyword); });
  if (!rooms.length) throw new CUCError(CODES.INVALID_PARAM, '没有匹配的教室：' + keyword);
  const result = { date: date, rooms: rooms.map(function (room) { return trimRoom(room, periods); }) };
  if (flags.json) return Out.printJson(result);

  rooms.forEach(function (room) {
    Out.printTitle('空闲教室 · ' + Out.orDash(room.name) + ' · ' + date);
    Out.printKeyValues([
      ['楼栋', Out.orDash(room.building)],
      ['容量', room.capacity ? String(room.capacity) : '-'],
      ['状态', summarize(room)]
    ]);
    Out.printTable(
      ['节次', '时间', '状态'],
      pickPeriods(room, periods).map(function (period) {
        return [String(period.index), Out.orDash(period.label), Out.orDash(period.statusLabel)];
      }),
      { aligns: ['right', 'left', 'left'] }
    );
  });
}

async function freeRooms(client, positionals, flags) {
  const date = roomDate(flags);
  const periods = parsePeriods(flags.period);
  const data = await client.availability(date);
  const wanted = periods || data.periods.map(function (period) { return period.index; });
  const rooms = data.rooms.filter(function (room) {
    if (!matchBuilding(room, flags.building)) return false;
    if (!matchRoom(room, flags.room)) return false;
    return pickPeriods(room, wanted).every(function (period) { return period.status === 'free'; });
  });
  const result = {
    date: date,
    periods: data.periods.filter(function (period) { return wanted.indexOf(period.index) !== -1; }),
    rooms: rooms.map(function (room) { return trimRoom(room, wanted); })
  };
  if (flags.json) return Out.printJson(result);

  const periodText = periods ? periods.map(function (index) { return '第' + index + '节'; }).join('、') : '全天';
  Out.printTitle('空闲教室 · ' + date + ' · ' + periodText);
  if (!rooms.length) {
    Out.printStatus('没有符合条件的空闲教室');
    return;
  }
  Out.printTable(
    ['教室', '楼栋', '容量', '空闲时段'],
    rooms.map(function (room) {
      const free = pickPeriods(room, wanted).filter(function (period) { return period.status === 'free'; });
      return [
        Out.orDash(room.name),
        Out.orDash(room.building),
        room.capacity ? String(room.capacity) : '-',
        free.map(function (period) { return period.label || ('第' + period.index + '节'); }).join(' ')
      ];
    })
  );
  Out.printKeyValues([['教室数', String(rooms.length)]]);
}

async function handleRoom(positionals, flags) {
  const actions = { show: showRoom, free: freeRooms };
  const action = pickSubcommand(positionals, actions, roomHelpText, '空闲教室');
  if (!action) return null;
  const session = requireSession();
  const client = jarClientFor(ClassroomClient, session);
  return action(client, positionals, flags);
}

module.exports = { handleRoom, ROOM_USAGE };
