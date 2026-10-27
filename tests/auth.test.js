'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { statusPayload } = require('../src/commands/auth');

test('status 输出不包含登录用户名与门户用户对象', function () {
  const payload = statusPayload(
    { source: 'password', username: '209999999999', updatedAt: '2026-10-27T00:00:00.000Z' },
    {
      sso: true,
      timetable: true,
      card: true,
      lms: true,
      activity: true,
      message: true,
      visitor: true,
      activityUser: { username: '209999999999', name: '测试用户' },
      messageUser: { name: '209999999999' },
      visitorInfo: { canInvite: true },
      errors: {}
    },
    { studentId: '2099******99', name: '测***', college: '数据科学与智能媒体学院' }
  );

  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'username'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'activityUser'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'messageUser'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'visitorInfo'), false);
  assert.deepEqual(payload.profile, {
    studentId: '2099******99',
    name: '测***',
    college: '数据科学与智能媒体学院'
  });
});
