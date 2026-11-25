'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CookieJar } = require('../src/cookies');
const {
  isMailDomain,
  extractMailCookies,
  extractMailSessionFromUrl,
  extractMailSessionFromHtml,
  parseSmsChallenge,
  ssoMailLogin,
  completeSms2fa,
  __test
} = require('../src/mail-auth');
const { wantsBrowserMailAuth } = require('../src/commands/mail');

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise(function (resolve) { server.listen(0, '127.0.0.1', resolve); });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(base);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(function (resolve) { server.close(resolve); });
  }
}

test('parseSmsChallenge 解析网易企业邮短信二次验证 URL', function () {
  const challenge = parseSmsChallenge(
    'https://entry.qiye.163.com/static/login/sms/index.html?hl=zh_CN&webmailhost=mail.qiye.163.com&uid=209999999999@mails.cuc.edu.cn&domain=mails.cuc.edu.cn&account_name=209999999999&force2fa=false&mobile=138****0000&webHost=mail.qiye.163.com'
  );
  assert.deepStrictEqual(challenge, {
    domain: 'mails.cuc.edu.cn',
    accountName: '209999999999',
    mobile: '138****0000',
    force2fa: false,
    webHost: 'mail.qiye.163.com',
    uid: '209999999999@mails.cuc.edu.cn',
    search: '?hl=zh_CN&webmailhost=mail.qiye.163.com&uid=209999999999@mails.cuc.edu.cn&domain=mails.cuc.edu.cn&account_name=209999999999&force2fa=false&mobile=138****0000&webHost=mail.qiye.163.com',
    url: 'https://entry.qiye.163.com/static/login/sms/index.html?hl=zh_CN&webmailhost=mail.qiye.163.com&uid=209999999999@mails.cuc.edu.cn&domain=mails.cuc.edu.cn&account_name=209999999999&force2fa=false&mobile=138****0000&webHost=mail.qiye.163.com'
  });
  assert.equal(parseSmsChallenge('https://mail.qiye.163.com/js6/main.jsp?sid=FAKE'), null);
});

test('extractMailSessionFromUrl 与 extractMailSessionFromHtml 提取邮箱站点与 sid', function () {
  const fromUrl = extractMailSessionFromUrl('https://mailhz.qiye.163.com/js6/main.jsp?sid=FAKE_SID_123');
  assert.deepStrictEqual(fromUrl, {
    origin: 'https://mailhz.qiye.163.com',
    sid: 'FAKE_SID_123',
    url: 'https://mailhz.qiye.163.com/js6/main.jsp?sid=FAKE_SID_123'
  });
  assert.equal(extractMailSessionFromUrl('https://entry.qiye.163.com/login?sid=NOPE'), null);

  const fromHtml = extractMailSessionFromHtml(
    '<script>window.location.href="https://mail.qiye.163.com/js6/main.jsp?sid=HTML_SID_456";</script>',
    'https://entry.qiye.163.com/login/mobileLogin'
  );
  assert.deepStrictEqual(fromHtml, {
    origin: 'https://mail.qiye.163.com',
    sid: 'HTML_SID_456',
    url: 'https://mail.qiye.163.com/js6/main.jsp?sid=HTML_SID_456'
  });
});

test('isMailDomain 与 extractMailCookies 仅保留邮箱相关域 Cookie', function () {
  assert.equal(isMailDomain('.qiye.163.com'), true);
  assert.equal(isMailDomain('mail.qiye.163.com'), true);
  assert.equal(isMailDomain('sso.cuc.edu.cn'), false);

  const jar = new CookieJar();
  jar.add({ name: 'CASTGC', value: 'TGT', domain: 'sso.cuc.edu.cn', hostOnly: true, path: '/' });
  jar.add({ name: 'QIYE_URS', value: 'urs', domain: 'qiye.163.com', hostOnly: false, path: '/' });
  const extracted = extractMailCookies(jar);
  assert.deepStrictEqual(extracted.toJSON().map(function (c) { return c.name; }), ['QIYE_URS']);
});

test('ssoMailLogin 直连成功进入邮箱并返回 ok', async function () {
  await withServer(function (req, res) {
    if (req.url === '/sso/go/mail') {
      res.writeHead(302, {
        Location: '/js6/main.jsp?sid=DIRECT_SID_001',
        'Set-Cookie': 'Coremail.sid=DIRECT_SID_001; Path=/'
      });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>Mail Home</body></html>');
  }, async function (base) {
    const result = await ssoMailLogin(new CookieJar(), {
      ssoUrl: base + '/sso/go/mail',
      mailOrigin: base,
      isMailCookie: function (c) { return c.name === 'Coremail.sid'; }
    });
    assert.equal(result.status, 'ok');
    assert.equal(result.origin, base);
    assert.equal(result.sid, 'DIRECT_SID_001');
    assert.deepStrictEqual(result.jar.toJSON().map(function (c) { return c.name; }), ['Coremail.sid']);
  });
});

test('ssoMailLogin 遇到短信验证返回 sms_required', async function () {
  await withServer(function (req, res) {
    if (req.url === '/sso/go/mail') {
      res.writeHead(302, {
        Location: '/static/login/sms/index.html?domain=mails.cuc.edu.cn&account_name=209999999999&mobile=138****0000&force2fa=false&webHost=mail.qiye.163.com',
        'Set-Cookie': 'QIYE_SESSIONID=SESS_1; Path=/'
      });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<title>短信验证</title>');
  }, async function (base) {
    const result = await ssoMailLogin(new CookieJar(), {
      ssoUrl: base + '/sso/go/mail',
      entryOrigin: base
    });
    assert.equal(result.status, 'sms_required');
    assert.equal(result.challenge.accountName, '209999999999');
    assert.equal(result.challenge.domain, 'mails.cuc.edu.cn');
    assert.equal(result.challenge.mobile, '138****0000');
  });
});

test('ssoMailLogin 遇到 CAS 登录页 HTML 抛出 AUTH_REQUIRED', async function () {
  await withServer(function (req, res) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<title>统一身份认证</title><input id="pwdEncryptSalt" value="salt">');
  }, async function (base) {
    await assert.rejects(
      ssoMailLogin(new CookieJar(), { ssoUrl: base + '/sso/go/mail' }),
      function (error) { return error.code === 'AUTH_REQUIRED'; }
    );
  });
});

test('completeSms2fa 发送验证码并提交验证，保存信任设备会话', async function () {
  let submittedBody = null;
  await withServer(function (req, res) {
    if (req.url.indexOf('/login/sms/send_code.jsp') === 0) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('0');
      return;
    }
    if (req.url.indexOf('/login/mobileLogin') === 0 && req.method === 'POST') {
      const chunks = [];
      req.on('data', function (chunk) { chunks.push(chunk); });
      req.on('end', function () {
        submittedBody = Buffer.concat(chunks).toString('utf8');
        res.writeHead(302, {
          Location: '/js6/main.jsp?sid=VERIFIED_SID_789',
          'Set-Cookie': 'Coremail.sid=VERIFIED_SID_789; Path=/'
        });
        res.end();
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>Inbox</body></html>');
  }, async function (base) {
    const challenge = {
      domain: 'mails.cuc.edu.cn',
      accountName: '209999999999',
      mobile: '138****0000',
      force2fa: false,
      webHost: 'mail.qiye.163.com',
      uid: '209999999999@mails.cuc.edu.cn',
      search: '?domain=mails.cuc.edu.cn&account_name=209999999999',
      url: base + '/static/login/sms/index.html?domain=mails.cuc.edu.cn&account_name=209999999999'
    };
    const result = await completeSms2fa(new CookieJar(), challenge, {
      entryOrigin: base,
      mailOrigin: base,
      isMailCookie: function (c) { return c.name === 'Coremail.sid'; },
      onCode: async function () { return '123456'; }
    });
    const params = new URLSearchParams(submittedBody);
    assert.equal(params.get('code'), '123456');
    assert.equal(params.get('pass_2fa'), '1');
    assert.equal(params.get('domain'), 'mails.cuc.edu.cn');
    assert.equal(params.get('account_name'), '209999999999');
    assert.equal(result.sid, 'VERIFIED_SID_789');
    assert.equal(result.origin, base);
    assert.equal(result.email, '209999999999@mails.cuc.edu.cn');
    assert.deepStrictEqual(result.jar.toJSON().map(function (c) { return c.name; }), ['Coremail.sid']);
  });
});

test('completeSms2fa 验证码错误时抛出 AUTH_FAILED', async function () {
  await withServer(function (req, res) {
    if (req.url.indexOf('/login/sms/send_code.jsp') === 0) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('0');
      return;
    }
    if (req.url.indexOf('/login/mobileLogin') === 0 && req.method === 'POST') {
      res.writeHead(302, {
        Location: '/static/login/sms/index.html?domain=mails.cuc.edu.cn&account_name=209999999999&msg=wrongcode'
      });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<title>短信验证</title>');
  }, async function (base) {
    const challenge = {
      domain: 'mails.cuc.edu.cn',
      accountName: '209999999999',
      mobile: '138****0000',
      force2fa: false,
      webHost: 'mail.qiye.163.com',
      uid: null,
      search: '?domain=mails.cuc.edu.cn&account_name=209999999999',
      url: base + '/static/login/sms/index.html?domain=mails.cuc.edu.cn&account_name=209999999999'
    };
    await assert.rejects(
      completeSms2fa(new CookieJar(), challenge, {
        entryOrigin: base,
        onCode: async function () { return '654321'; }
      }),
      function (error) { return error.code === 'AUTH_FAILED' && /验证码错误/.test(error.message); }
    );
  });
});

test('browser login 完成判定仅在出现 webmail 会话 Cookie 时通过', function () {
  const onlyEntry = [
    { name: 'QIYE_SESSIONID', value: 'abc', domain: 'entry.qiye.163.com', path: '/' },
    { name: 'QIYE_URS', value: 'def', domain: '.qiye.163.com', path: '/' }
  ];
  assert.equal(__test.isBrowserMailLoggedIn(onlyEntry), null);

  const loggedIn = onlyEntry.concat([
    { name: 'Coremail.sid', value: 'SID_999', domain: 'mail.qiye.163.com', path: '/' }
  ]);
  const jar = __test.isBrowserMailLoggedIn(loggedIn);
  assert.ok(jar);
  assert.equal(jar.cookies.length, 3);
});

test('wantsBrowserMailAuth 识别浏览器认证选项', function () {
  assert.equal(wantsBrowserMailAuth({}), false);
  assert.equal(wantsBrowserMailAuth({ web: true }), true);
  assert.equal(wantsBrowserMailAuth({ headless: true }), true);
  assert.equal(wantsBrowserMailAuth({ show: true }), true);
});
