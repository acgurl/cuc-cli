'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CookieJar, parseSetCookie } = require('../src/cookies');

test('解析 Domain/Path/Secure/HttpOnly/Max-Age', function () {
  const cookie = parseSetCookie(
    'CASTGC=TGT-abc; Path=/authserver; Domain=.cuc.edu.cn; Secure; HttpOnly; Max-Age=3600',
    'https://sso.cuc.edu.cn/authserver/login'
  );
  assert.equal(cookie.name, 'CASTGC');
  assert.equal(cookie.value, 'TGT-abc');
  assert.equal(cookie.domain, 'cuc.edu.cn');
  assert.equal(cookie.hostOnly, false);
  assert.equal(cookie.path, '/authserver');
  assert.equal(cookie.secure, true);
  assert.equal(cookie.httpOnly, true);
  assert.ok(cookie.expires > Date.now());
});

test('按域名和路径匹配 Cookie', function () {
  const jar = new CookieJar();
  jar.setCookie('CASTGC=abc; Path=/authserver; Domain=.cuc.edu.cn', 'https://sso.cuc.edu.cn/authserver/login');
  assert.match(jar.headerFor('https://sso.cuc.edu.cn/authserver/oidc/profile'), /CASTGC=abc/);
  assert.equal(jar.headerFor('https://bkjw.cuc.edu.cn/'), '');
  assert.equal(jar.headerFor('https://example.com/authserver'), '');
});

test('默认 Host-only Cookie 不下发给其他子域', function () {
  const jar = new CookieJar();
  jar.setCookie('JSESSIONID=xyz; Path=/', 'https://bkjw.cuc.edu.cn/dtjwapp/');
  assert.match(jar.headerFor('https://bkjw.cuc.edu.cn/dtjwapp/x'), /JSESSIONID=xyz/);
  assert.equal(jar.headerFor('https://pcard.cuc.edu.cn/servicehall'), '');
});

test('过期 Cookie 不写入也不下发', function () {
  const jar = new CookieJar();
  assert.equal(jar.setCookie('a=1; Path=/; Max-Age=0', 'https://sso.cuc.edu.cn/'), null);
  jar.setCookie('b=2; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'https://sso.cuc.edu.cn/');
  assert.equal(jar.headerFor('https://sso.cuc.edu.cn/'), '');
});

test('同名 Cookie 更新而不是重复', function () {
  const jar = new CookieJar();
  jar.setCookie('a=1; Path=/', 'https://bkjw.cuc.edu.cn/');
  jar.setCookie('a=2; Path=/', 'https://bkjw.cuc.edu.cn/');
  assert.equal(jar.headerFor('https://bkjw.cuc.edu.cn/'), 'a=2');
});

test('序列化与恢复', function () {
  const jar = new CookieJar();
  jar.setCookie('a=1; Path=/; Domain=.cuc.edu.cn; Max-Age=3600', 'https://sso.cuc.edu.cn/');
  const restored = CookieJar.fromJSON(jar.toJSON());
  assert.match(restored.headerFor('https://pcard.cuc.edu.cn/'), /a=1/);
});
