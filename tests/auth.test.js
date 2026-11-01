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

test('会话探测：网络全部失败时各站点标记不可用并记录错误，不抛出', async function () {
  const { inspectSession } = require('../src/auth/session');
  const { CookieJar } = require('../src/cookies');
  const originalFetch = global.fetch;
  const hosts = [];
  global.fetch = async function (url) {
    hosts.push(new URL(url).hostname);
    throw new Error('offline');
  };
  try {
    const jar = new CookieJar();
    const result = await inspectSession({ jar: jar, tokens: null });
    assert.equal(result.sso, false);
    ['timetable', 'card', 'lms', 'activity', 'message', 'visitor'].forEach(function (key) {
      assert.equal(result[key], false, key);
      assert.match(result.errors[key], /offline/, key);
    });
    assert.equal(result.tokens, null);
    assert.ok(hosts.indexOf('bkjw.cuc.edu.cn') !== -1);
    assert.ok(hosts.indexOf('courses.cuc.edu.cn') !== -1);
  } finally {
    global.fetch = originalFetch;
  }
});
