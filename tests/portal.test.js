'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ActivityClient } = require('../src/activity');
const { VisitorClient } = require('../src/visitor');
const { isAuthError } = require('../src/apps-portal');
const { collectPages } = require('../src/util');

test('门户鉴权判断：权限类 4000 不再被当作登录失效', async function () {
  assert.equal(isAuthError({ status: 200, json: { code: 4000, msg: '您没有执行该操作的权限。' } }), false);
  assert.equal(isAuthError({ status: 200, json: { code: 4000, msg: '身份认证信息未提供。' } }), true);

  const client = new ActivityClient({});
  client.ensureTokens = async function () { return { access: 'token' }; };
  client.send = async function () {
    return { status: 200, json: { code: 4000, msg: '您没有执行该操作的权限。' } };
  };
  await assert.rejects(client.request('test/'), function (error) {
    return error.code === 'UPSTREAM_ERROR' && /没有执行该操作的权限/.test(error.message);
  });

  client.send = async function () {
    return { status: 200, json: { code: 4000, msg: '身份认证信息未提供。' } };
  };
  await assert.rejects(client.request('test/'), function (error) {
    return error.code === 'AUTH_REQUIRED';
  });
});

test('门户客户端共享令牌生命周期与请求重试', async function () {
  const activity = new ActivityClient({});
  const visitor = new VisitorClient({});
  assert.equal(typeof activity.request, 'function');
  assert.equal(activity.request, visitor.request);
  assert.equal(typeof activity.ensureTokens, 'function');
  assert.equal(activity.ensureTokens, visitor.ensureTokens);
});

test('翻页收集：按 total 停止并保留空页语义', async function () {
  const pages = [
    { total: 3, items: ['a', 'b'] },
    { total: 3, items: ['c'] }
  ];
  let calls = 0;
  const result = await collectPages(async function (page) {
    calls++;
    return pages[page - 1] || { total: 3, items: [] };
  });
  assert.equal(calls, 2);
  assert.deepEqual(result, { total: 3, pages: 2, items: ['a', 'b', 'c'] });

  const empty = await collectPages(async function () { return { total: 0, items: [] }; });
  assert.deepEqual(empty, { total: 0, pages: 1, items: [] });
});
