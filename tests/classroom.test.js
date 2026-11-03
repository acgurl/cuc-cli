'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ROOM_STATUS,
  ROOM_STATUS_LABELS,
  parseRoomName,
  normalizeCalendar,
  mergeCalendars
} = require('../src/normalize');

test('教室名称解析座位数', function () {
  assert.deepStrictEqual(parseRoomName('一教104@座位数量65'), { name: '一教104', capacity: 65 });
  assert.deepStrictEqual(parseRoomName('四十八教1205'), { name: '四十八教1205', capacity: null });
  assert.deepStrictEqual(parseRoomName(null), { name: null, capacity: null });
});

test('预约日历归一化：节次顺序、状态标签与楼栋', function () {
  const calendar = {
    time: [
      { id: 1, str_time: '08:00-08:50', start_time: '08:00:00', end_time: '08:50:00' },
      { id: 2, str_time: '09:00-09:50', start_time: '09:00:00', end_time: '09:50:00' }
    ],
    resource: [
      { id: 10, name: '一教104@座位数量65' },
      { id: 11, name: '一教105@座位数量66' }
    ],
    data: [
      { resource_id: 10, time_id: 1, status: 0, amount: 0 },
      { resource_id: 10, time_id: 2, status: 3, amount: 0 },
      { resource_id: 11, time_id: 1, status: 4, amount: 0 },
      { resource_id: 11, time_id: 2, status: 1, amount: 0 }
    ]
  };
  const result = normalizeCalendar(calendar, { id: 1002, name: '教室借用（立德楼1教1-3层）' });

  assert.equal(result.periods.length, 2);
  assert.deepStrictEqual(result.periods[0].label, '08:00-08:50');
  assert.equal(result.rooms.length, 2);
  assert.equal(result.rooms[0].name, '一教104');
  assert.equal(result.rooms[0].capacity, 65);
  assert.equal(result.rooms[0].building, '立德楼1教1-3层');
  assert.deepStrictEqual(result.rooms[0].periods.map(function (p) { return p.index; }), [1, 2]);
  assert.deepStrictEqual(result.rooms[0].periods.map(function (p) { return p.status; }), ['free', 'booked']);
  assert.deepStrictEqual(result.rooms[0].periods.map(function (p) { return p.statusLabel; }), ['可预约', '约满']);
  assert.equal(result.rooms[1].periods[0].status, 'disabled');
  assert.equal(result.rooms[1].periods[0].statusLabel, '已禁用');
});

test('预约状态覆盖可预约、未开放、过期、约满与禁用', function () {
  assert.deepStrictEqual(
    [0, 1, 2, 3, 4].map(function (code) { return ROOM_STATUS[code]; }),
    ['free', 'closed', 'expired', 'booked', 'disabled']
  );
  assert.deepStrictEqual(
    ['free', 'closed', 'expired', 'booked', 'disabled'].map(function (key) { return ROOM_STATUS_LABELS[key]; }),
    ['可预约', '未开放', '已过期', '约满', '已禁用']
  );
});

test('合并多个分组的教室', function () {
  const merged = mergeCalendars([
    { periods: [{ index: 1 }], rooms: [{ id: 1 }] },
    { periods: [{ index: 1 }], rooms: [{ id: 2 }] }
  ]);
  assert.deepStrictEqual(merged.periods, [{ index: 1 }]);
  assert.deepStrictEqual(merged.rooms.map(function (room) { return room.id; }), [1, 2]);
});
