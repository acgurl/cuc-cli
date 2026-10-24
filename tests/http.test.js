'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { HttpClient } = require('../src/http');
const { CookieJar } = require('../src/cookies');

function listen(handler) {
  return new Promise(function (resolve) {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', function () {
      resolve({ server: server, base: 'http://127.0.0.1:' + server.address().port });
    });
  });
}

test('跟随 302、保存 Set-Cookie 并在后续请求回放', async function (t) {
  const seen = {};
  const started = await listen(function (req, res) {
    seen[req.url] = req.headers.cookie || '';
    if (req.url === '/start') {
      res.writeHead(302, { Location: '/next', 'Set-Cookie': 'sid=abc; Path=/; HttpOnly' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('cookie=' + (req.headers.cookie || ''));
  });
  t.after(function () { started.server.close(); });

  const jar = new CookieJar();
  const client = new HttpClient({ jar: jar });
  const response = await client.request(started.base + '/start');
  assert.equal(response.url, started.base + '/next');
  assert.equal(await response.text(), 'cookie=sid=abc');
  assert.equal(seen['/next'], 'sid=abc');
});

test('storeCookies:false 仍发送现有 Cookie，但不写入新的 Set-Cookie', async function (t) {
  let seenCookie = '';
  const started = await listen(function (req, res) {
    seenCookie = req.headers.cookie || '';
    res.writeHead(200, { 'Set-Cookie': 'new=1; Path=/', 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  t.after(function () { started.server.close(); });

  const jar = new CookieJar();
  jar.add({ name: 'keep', value: '1', domain: '127.0.0.1', hostOnly: true, path: '/' });
  const client = new HttpClient({ jar: jar });
  await (await client.request(started.base + '/index', { storeCookies: false })).text();

  assert.equal(seenCookie, 'keep=1');
  assert.equal(jar.headerFor(started.base + '/'), 'keep=1');
});

test('302 把 POST 改为 GET，307 保留 POST', async function (t) {
  let last = null;
  const started = await listen(function (req, res) {
    if (req.url === '/to-get') {
      res.writeHead(302, { Location: '/echo' });
      res.end();
      return;
    }
    if (req.url === '/to-keep') {
      res.writeHead(307, { Location: '/echo' });
      res.end();
      return;
    }
    let body = '';
    req.on('data', function (chunk) { body += chunk; });
    req.on('end', function () {
      last = { method: req.method, body: body };
      res.end('ok');
    });
  });
  t.after(function () { started.server.close(); });

  const client = new HttpClient({});
  await (await client.request(started.base + '/to-get', { method: 'POST', body: 'a=1' })).text();
  assert.deepEqual(last, { method: 'GET', body: '' });

  await (await client.request(started.base + '/to-keep', { method: 'POST', body: 'a=2' })).text();
  assert.deepEqual(last, { method: 'POST', body: 'a=2' });
});
