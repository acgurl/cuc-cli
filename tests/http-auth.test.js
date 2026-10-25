'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readKey, matchesKey, authorize } = require('../src/http-auth');

test('共享鉴权支持请求头、Bearer 与可选 query key', function () {
  const url = new URL('http://localhost/?key=query-key');
  assert.equal(readKey({ headers: { 'x-api-key': ' header-key ' } }, url), 'header-key');
  assert.equal(readKey({ headers: { authorization: 'Bearer bearer-key' } }, url), 'bearer-key');
  assert.equal(readKey({ headers: {} }, url), '');
  assert.equal(readKey({ headers: {} }, url, { allowQuery: true }), 'query-key');
});

test('共享鉴权使用恒定时比较并拒绝空 Key', function () {
  assert.equal(matchesKey('same', 'same'), true);
  assert.equal(matchesKey('same', 'other'), false);
  assert.equal(matchesKey('', 'other'), false);
  assert.equal(matchesKey('same', ''), false);
  assert.equal(authorize({ headers: { authorization: 'Bearer k' } }, null, 'k'), true);
});
