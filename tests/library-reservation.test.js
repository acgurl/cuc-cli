'use strict';

const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { CookieJar } = require('../src/cookies');
const {
  LibrarySeatClient,
  aesDecryptKey,
  buildHmacHeaders,
  matchesFloorFilter
} = require('../src/library-seat');
const { LibrarySpaceClient } = require('../src/library-space');
const {
  minutesToHHMM,
  computeFreeSlots,
  normalizeSeatArea,
  normalizeSeatRecord,
  normalizeSeatBreach,
  normalizeSpaceRoom,
  normalizeSpaceReservation,
  normalizeSpaceBreach,
  normalizeSpaceBlacklist
} = require('../src/normalize/library');
const privacy = require('../src/privacy');

function response(status, body, url) {
  return {
    status: status,
    url: url,
    headers: { get: function () { return null; } },
    text: async function () { return typeof body === 'string' ? body : JSON.stringify(body); }
  };
}

function aesEncrypt(plaintext, keyStr, ivStr) {
  const key = Buffer.from(keyStr, 'utf8');
  const iv = Buffer.from(ivStr, 'utf8');
  const algo = key.length === 16 ? 'aes-128-cbc' : key.length === 24 ? 'aes-192-cbc' : 'aes-256-cbc';
  const cipher = crypto.createCipheriv(algo, key, iv);
  return Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]).toString('base64');
}

test('AES 解密与 HMAC-SHA256 请求头签名', function () {
  const key = '1234567890123456';
  const iv = '6543210987654321';
  const encrypted = aesEncrypt('secret-hmac-key', key, iv);
  assert.equal(aesDecryptKey(encrypted, key, iv), 'secret-hmac-key');

  const headers = buildHmacHeaders('post', 'secret-hmac-key', {
    requestId: 'req-uuid-1',
    requestDate: 1700000000000
  });
  assert.equal(headers['X-request-id'], 'req-uuid-1');
  assert.equal(headers['X-request-date'], '1700000000000');
  const expected = crypto.createHmac('sha256', 'secret-hmac-key')
    .update('seat::req-uuid-1::1700000000000::POST')
    .digest('hex');
  assert.equal(headers['X-hmac-request-key'], expected);
});

test('minutesToHHMM 与 computeFreeSlots 计算可预约时段', function () {
  assert.equal(minutesToHHMM(480), '08:00');
  assert.equal(minutesToHHMM(1320), '22:00');
  assert.equal(minutesToHHMM(1440), '24:00');
  assert.equal(minutesToHHMM(-1), null);
  assert.equal(minutesToHHMM(null), null);

  // 08:00-22:00 扣除重叠、超界与相邻禁用区间，且过滤小于 60 分钟的碎片时段
  const slots = computeFreeSlots(480, 1320, [
    [450, 540],   // 裁剪为 480-540
    [600, 720],   // 中间空闲 540-600 (60m)
    [690, 780],   // 与上段重叠合并为 600-780
    [780, 810],   // 与上段相邻合并为 600-810
    [840, 1290]   // 810-840 只有 30m 被过滤；1290-1320 只有 30m 被过滤
  ], 60);
  assert.deepEqual(slots, [
    { start: '09:00', end: '10:00', startMinute: 540, endMinute: 600, durationMinutes: 60 }
  ]);
  assert.deepEqual(computeFreeSlots(480, 1320, [], 60), [
    { start: '08:00', end: '22:00', startMinute: 480, endMinute: 1320, durationMinutes: 840 }
  ]);
});

test('座位区域、记录与违约归一化', function () {
  const area = normalizeSeatArea({
    id: '1933103723503624192',
    buildingId: 'b1',
    buildingName: '图书馆',
    floorId: 'f2',
    floorName: '二层',
    floorNameE: '2F',
    name: '二层阅览区',
    type: 'NORMAL',
    seatTotal: 828,
    seatFree: 584,
    seatLock: 243,
    seatPower: 828,
    seatWindows: 82,
    seatComputer: 0,
    enabled: 1
  });
  assert.equal(area.usedSeats, 1);
  assert.equal(area.freeSeats, 584);
  assert.equal(area.floorCode, '2F');
  assert.ok(matchesFloorFilter(area, '2'));
  assert.ok(matchesFloorFilter(area, '2F'));
  assert.ok(matchesFloorFilter(area, '二层'));
  assert.ok(matchesFloorFilter(area, '阅览'));
  assert.ok(!matchesFloorFilter(area, '5'));

  const record = normalizeSeatRecord({
    id: 'r1',
    receipt: 'RCPT-0001',
    location: '二层阅览区',
    seatLabel: '042',
    makeDateStr: '2026-11-26',
    makeBeginStr: '08:00',
    makeEndStr: '12:00',
    actualStr: '08:05_11:50',
    awayRange: '10:00~10:20',
    status: 'STOP'
  });
  assert.equal(record.timeRange, '08:05~11:50');
  assert.equal(record.statusLabel, '已结束');

  const breach = normalizeSeatBreach({
    id: 'b1',
    location: '三层阅览区',
    seatLabel: '015',
    makeDateStr: '2026-11-20',
    makeBeginStr: '14:00',
    makeEndStr: '18:00',
    status: 'MISS',
    isExpire: false
  });
  assert.equal(breach.reason, '失约');
  assert.equal(breach.expired, false);
});

test('空间房间（SLICE 与 FIXED）与预约记录归一化及脱敏', function () {
  const sliceRoom = normalizeSpaceRoom({
    id: '1563075345094230016',
    name: '205研讨间',
    floor: '2',
    address: '图书馆2层',
    galleryful: '6',
    area: 15,
    timeType: 'SLICE',
    bookPolicy: { minTime: 60, maxTime: 180, minUser: 3, maxUser: 6, isCheck: 0 },
    roomTimeSliceDtoList: [{
      date: '2026-11-27',
      openTime: 480,
      closeTime: 1320,
      disableTime: [[480, 660], [840, 1320]],
      timeSlice: 30
    }]
  }, { venueName: '图书馆', roomTypeName: '研讨间', date: '2026-11-27' });
  assert.equal(sliceRoom.capacity, 6);
  assert.equal(sliceRoom.openTime, '08:00');
  assert.equal(sliceRoom.closeTime, '22:00');
  assert.equal(sliceRoom.availableMinutes, 180);
  assert.deepEqual(sliceRoom.freeSlots, [
    { start: '11:00', end: '14:00', startMinute: 660, endMinute: 840, durationMinutes: 180 }
  ]);

  const fixedRoom = normalizeSpaceRoom({
    id: 'f1',
    name: '固定时段房间',
    timeType: 'FIXED',
    roomTimeFixedDtoList: [
      { startMinute: 480, endMinute: 600, status: false },
      { startMinute: 600, endMinute: 720, status: true }
    ]
  }, { venueName: '图书馆', roomTypeName: '视听间', date: '2026-11-27' });
  assert.equal(fixedRoom.freeSlots.length, 1);
  assert.equal(fixedRoom.freeSlots[0].start, '10:00');
  assert.equal(fixedRoom.bookedSlots.length, 1);

  privacy.setRaw(false);
  const res = normalizeSpaceReservation({
    id: 'sr1',
    room: '1563075345094230016',
    roomName: '205研讨间',
    onDate: '2026-11-27 00:00:00',
    begin: 660,
    end: 780,
    status: 0,
    signDesc: '未签到',
    otherReservationList: [
      { fullName: '张三', username: '209999999999', master: 1 },
      { fullName: '李四', username: '000000000000', master: 0 }
    ]
  });
  assert.equal(res.statusLabel, '预约成功');
  assert.equal(res.startTime, '11:00');
  assert.equal(res.endTime, '13:00');
  assert.equal(res.participants[0].name, '张*');
  assert.equal(res.participants[0].studentId, '2099******99');
  assert.equal(res.participants[1].studentId, '0000******00');
  assert.equal(res.participants[0].isMaster, true);

  const br = normalizeSpaceBreach({
    id: 'sb1', reservation: 'sr1', roomName: '205研讨间',
    onDate: '2026-11-20', begin: 480, end: 600, createdDate: '2026-11-20 08:30:00', breachType: 0
  });
  assert.equal(br.reason, '失约');
  const bl = normalizeSpaceBlacklist({
    id: 'bl1', createdDate: '2026-11-20', endDate: '2026-11-27', reason: '违约满3次'
  });
  assert.equal(bl.endDate, '2026-11-27');
});

test('LibrarySeatClient 完成 CAS 换票、HMAC 请求、20003 过期重试与楼层过滤', async function () {
  const key = '1234567890123456';
  const iv = '6543210987654321';
  const sysEnc = aesEncrypt('sys-hmac', key, iv);
  const userEnc = aesEncrypt('user-hmac', key, iv);

  let savedTokens = null;
  let authCount = 0;
  let bfdCount = 0;
  const seenHeaders = [];

  const client = new LibrarySeatClient({
    jar: new CookieJar(),
    onTokens: function (tokens) { savedTokens = tokens; },
    http: {
      request: async function (url, opts) {
        seenHeaders.push({ url: url, headers: opts.headers || {} });
        if (url.indexOf('/static/public/cg/getSysSet/PC') !== -1) {
          return response(200, {
            status: true,
            code: 200,
            data: {
              hmac: 1,
              hmacKey: sysEnc,
              makePrefix: key,
              makeSuffix: iv,
              vueConfig: { CASSSERVICE: 'https://wxlib.cuc.edu.cn/rem', VUESERVICE: 'https://wxlib.cuc.edu.cn/jsq-v' }
            }
          }, url);
        }
        if (url.indexOf('/static/sso/login') !== -1) {
          return response(200, '', 'https://wxlib.cuc.edu.cn/jsq-v/?token=cas-tok-' + (++authCount));
        }
        if (url.indexOf('/static/public/auth/cas/') !== -1) {
          return response(200, {
            status: true,
            code: 200,
            data: { token: 'seat-tok-' + authCount, userInfoRes: { hmacKey: userEnc } }
          }, url);
        }
        if (url.indexOf('/static/frontApi/res/buildingFloorDate') !== -1) {
          bfdCount++;
          if (bfdCount === 1) {
            return response(200, { status: false, code: '20003', message: 'token expired' }, url);
          }
          return response(200, {
            status: true,
            code: 200,
            data: {
              buildings: [{ id: 'b1', name: '图书馆', floors: [] }],
              dates: ['2026-11-26', '2026-11-27']
            }
          }, url);
        }
        if (url.indexOf('/static/frontApi/res/findRoomDuration/b1/2026-11-26') !== -1) {
          return response(200, {
            status: true,
            code: 200,
            data: {
              pageList: [
                { id: 'a2', buildingName: '图书馆', floorName: '二层', floorNameE: '2F', name: '二层阅览区', seatTotal: 800, seatFree: 500, seatLock: 10 },
                { id: 'a5', buildingName: '图书馆', floorName: '五层', floorNameE: '5F', name: '五层自习区', seatTotal: 300, seatFree: 120, seatLock: 0 }
              ]
            }
          }, url);
        }
        if (url.indexOf('/static/frontApi/user/currentUseMake') !== -1) {
          return response(200, { status: true, code: 200, data: '' }, url);
        }
        if (url.indexOf('/static/frontApi/user/lastMake') !== -1) {
          return response(200, { status: true, code: 200, data: [] }, url);
        }
        if (url.indexOf('/static/frontApi/user/history/') !== -1) {
          return response(200, { status: true, code: 200, data: { count: 1, list: [{ id: 'h1', location: '五层自习区', seatLabel: '12', makeDateStr: '2026-11-25', makeBeginStr: '09:00', makeEndStr: '12:00', status: 'STOP' }] } }, url);
        }
        if (url.indexOf('/static/frontApi/user/breach/') !== -1) {
          return response(200, { status: true, code: 200, data: { count: 0, list: [] } }, url);
        }
        throw new Error('unexpected url ' + url);
      }
    }
  });

  const areas = await client.areas({ floor: '5' });
  assert.equal(authCount, 2, '20003 过期后应自动重新 CAS 换票并重试');
  assert.equal(savedTokens.token, 'seat-tok-2');
  assert.equal(areas.items.length, 1);
  assert.equal(areas.items[0].name, '五层自习区');
  assert.equal(areas.summary.freeSeats, 120);
  const bfdCall = seenHeaders.find(function (item) { return item.url.indexOf('findRoomDuration') !== -1; });
  assert.ok(bfdCall.headers['X-hmac-request-key']);

  const records = await client.records({ type: 'all' });
  assert.equal(records.current, null);
  assert.equal(records.history.total, 1);
  assert.equal(records.history.items[0].statusLabel, '已结束');
});

test('LibrarySeatClient 在 SSO 未登录时抛出 AUTH_REQUIRED', async function () {
  const client = new LibrarySeatClient({
    jar: new CookieJar(),
    http: {
      request: async function (url) {
        if (url.indexOf('/getSysSet/PC') !== -1) {
          return response(200, {
            status: true,
            code: 200,
            data: { hmac: 0, vueConfig: { CASSSERVICE: 'https://wxlib.cuc.edu.cn/rem', VUESERVICE: 'https://wxlib.cuc.edu.cn/jsq-v' } }
          }, url);
        }
        return response(200, '', 'https://sso.cuc.edu.cn/authserver/login');
      }
    }
  });
  await assert.rejects(client.areas(), function (err) {
    return err.code === 'AUTH_REQUIRED';
  });
});

test('LibrarySpaceClient 换票、401 重试、空间筛选与记录查询', async function () {
  let ssoCount = 0;
  let venueCalls = 0;
  let savedTokens = null;

  const client = new LibrarySpaceClient({
    jar: new CookieJar(),
    onTokens: function (tokens) { savedTokens = tokens; },
    http: {
      request: async function (url, opts) {
        if (url.indexOf('/remote/static/sso/login') !== -1) {
          ssoCount++;
          return response(200, '', 'https://rc.cuc.edu.cn/#/login?token=rc-cas-' + ssoCount);
        }
        if (url.indexOf('/static/public/api/remoteCasLogin') !== -1) {
          return response(200, { status: true, code: 200, data: { token: 'rc-tok-' + ssoCount } }, url);
        }
        if (url.indexOf('/static/api/book/getVenueList') !== -1) {
          venueCalls++;
          if (venueCalls === 1) return response(401, { status: false, code: 401, message: '未登录' }, url);
          return response(200, {
            status: true,
            code: 200,
            data: [
              { id: 'v1', name: '图书馆', nameEn: 'Library' },
              { id: 'v2', name: '中蓝宿舍区', nameEn: 'Dorm' }
            ]
          }, url);
        }
        if (url.indexOf('/static/api/book/getRoomTypeList') !== -1) {
          return response(200, {
            status: true,
            code: 200,
            data: [
              { id: 't1', name: '研讨间', nameEn: 'Meeting' },
              { id: 't2', name: '静音舱', nameEn: 'Cabin' }
            ]
          }, url);
        }
        if (url.indexOf('/static/api/book/getOpenDateList') !== -1) {
          return response(200, { status: true, code: 200, data: ['2026-11-26', '2026-11-27'] }, url);
        }
        if (url.indexOf('/static/api/book/getRoomList') !== -1) {
          const body = JSON.parse(opts.body);
          assert.equal(body.selectDate, '2026-11-27');
          assert.equal(body.currentPage, 1);
          return response(200, {
            status: true,
            code: 200,
            data: {
              pageList: [
                {
                  id: 'r205',
                  name: '205研讨间',
                  floor: '2',
                  address: '图书馆2层',
                  galleryful: '6',
                  timeType: 'SLICE',
                  bookPolicy: { minTime: 60, maxTime: 180, minUser: 3, maxUser: 6, isCheck: 0 },
                  roomTimeSliceDtoList: [{ date: '2026-11-27', openTime: 480, closeTime: 1320, disableTime: [[480, 1200]], timeSlice: 30 }]
                },
                {
                  id: 'r206',
                  name: '206研讨间',
                  floor: '2',
                  address: '图书馆2层',
                  galleryful: '6',
                  timeType: 'SLICE',
                  bookPolicy: { minTime: 60, maxTime: 180, minUser: 3, maxUser: 6, isCheck: 0 },
                  roomTimeSliceDtoList: [{ date: '2026-11-27', openTime: 480, closeTime: 1320, disableTime: [[480, 1320]], timeSlice: 30 }]
                }
              ]
            }
          }, url);
        }
        if (url.indexOf('/static/api/user/getUserReservationList') !== -1) {
          return response(200, {
            status: true,
            code: 200,
            data: {
              totalCount: 1,
              currentPage: 1,
              pageSize: 10,
              totalPage: 1,
              pageList: [{ id: 'res1', roomName: '205研讨间', onDate: '2026-11-27', begin: 1200, end: 1320, status: 0, signDesc: '未签到', otherReservationList: [] }]
            }
          }, url);
        }
        if (url.indexOf('/static/api/user/getUserBreachRecordList') !== -1) {
          return response(200, { status: true, code: 200, data: { totalCount: 0, currentPage: 1, pageSize: 10, totalPage: 0, pageList: [] } }, url);
        }
        if (url.indexOf('/static/api/user/getUserBlackRecordList') !== -1) {
          return response(200, { status: true, code: 200, data: { totalCount: 0, currentPage: 1, pageSize: 10, totalPage: 0, pageList: [] } }, url);
        }
        throw new Error('unexpected url ' + url);
      }
    }
  });

  const spaces = await client.spaces({ date: '2026-11-27', type: '研讨间', freeOnly: true });
  assert.equal(ssoCount, 2, '401 后应重新换票重试');
  assert.equal(savedTokens.token, 'rc-tok-2');
  assert.equal(spaces.total, 1);
  assert.equal(spaces.items[0].name, '205研讨间');
  assert.equal(spaces.items[0].freeSlots[0].start, '20:00');

  const rec = await client.records({ type: 'all' });
  assert.equal(rec.reservations.total, 1);
  assert.equal(rec.reservations.items[0].statusLabel, '预约成功');
  assert.equal(rec.breach.total, 0);
  assert.equal(rec.black.total, 0);
});
