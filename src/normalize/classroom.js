'use strict';

const ROOM_STATUS = {
  0: 'free',
  1: 'closed',
  2: 'expired',
  3: 'booked',
  4: 'disabled'
};

const ROOM_STATUS_LABELS = {
  free: '可预约',
  closed: '未开放',
  expired: '已过期',
  booked: '约满',
  disabled: '已禁用'
};

// 资源名形如“一教104@座位数量65”，座位数来自名称后缀。
function parseRoomName(raw) {
  const text = String(raw || '').trim();
  const match = /^(.*?)@座位数量(\d+)$/.exec(text);
  return {
    name: (match ? match[1] : text) || null,
    capacity: match ? Number(match[2]) : null
  };
}

function groupLabel(name) {
  return String(name || '').replace(/^教室借用（/, '').replace(/）$/, '') || null;
}

function normalizePeriods(times) {
  return (Array.isArray(times) ? times : []).map(function (row, index) {
    return {
      id: row.id,
      index: index + 1,
      label: row.str_time || null,
      start: row.start_time || null,
      end: row.end_time || null
    };
  });
}

function normalizeCalendar(calendar, group) {
  const periods = normalizePeriods(calendar && calendar.time);
  const periodById = new Map(periods.map(function (period) { return [period.id, period]; }));
  const rooms = (calendar && calendar.resource || []).map(function (row) {
    const parsed = parseRoomName(row.name);
    return {
      id: row.id,
      name: parsed.name,
      capacity: parsed.capacity,
      building: groupLabel(group && group.name),
      periods: []
    };
  });
  const roomById = new Map(rooms.map(function (room) { return [room.id, room]; }));

  const rows = calendar && calendar.data || [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const room = roomById.get(row.resource_id);
    const period = periodById.get(row.time_id);
    if (!room || !period) continue;
    const status = ROOM_STATUS[row.status] || null;
    room.periods.push({
      index: period.index,
      label: period.label,
      start: period.start,
      end: period.end,
      status: status,
      statusLabel: status ? ROOM_STATUS_LABELS[status] : null,
      amount: row.amount === undefined ? null : row.amount
    });
  }

  rooms.forEach(function (room) {
    room.periods.sort(function (a, b) { return a.index - b.index; });
  });

  return { periods: periods, rooms: rooms };
}

function mergeCalendars(results) {
  const periods = (results[0] && results[0].periods) || [];
  const rooms = [];
  results.forEach(function (item) {
    if (item && Array.isArray(item.rooms)) rooms.push.apply(rooms, item.rooms);
  });
  return { periods: periods, rooms: rooms };
}

module.exports = {
  ROOM_STATUS,
  ROOM_STATUS_LABELS,
  parseRoomName,
  normalizeCalendar,
  mergeCalendars
};
