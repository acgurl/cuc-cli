'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLoginPage, extractLoginError } = require('../src/auth/cas');
const { extractOpenid, extractIdserial, extractPublicKey, extractTypeOptions, isCardLoginHtml } = require('../src/card');
const { extractStudentId } = require('../src/timetable');
const { isLoginHtml } = require('../src/http');
const { hasLoginCookie, hasSiteCookie, isCampusCookie, __test } = require('../src/auth/browser');

test('CAS 登录页解析 execution、盐和验证码开关', function () {
  const html = [
    '<input type="hidden" id="pwdEncryptSalt" value="zF2mjEInRMTd0mQM" />',
    '<input type="hidden" id="execution" name="execution" value="e1s1" />',
    '<script>var captchaSwitch = "2";</script>'
  ].join('');
  assert.deepEqual(parseLoginPage(html), {
    execution: 'e1s1',
    salt: 'zF2mjEInRMTd0mQM',
    captchaSwitch: '2'
  });
});

test('CAS 登录错误提示清洗 HTML', function () {
  const html = '<div id="showErrorTip" class="form-error"><span>用户名或密码错误</span></div>';
  assert.equal(extractLoginError(html), '用户名或密码错误');
  assert.equal(extractLoginError('<div></div>'), null);
});

test('从 URL 和 HTML 提取 openid', function () {
  assert.equal(extractOpenid('https://pcard.cuc.edu.cn/servicehall/home/openHomePage?openid=abc%2F1', ''), 'abc/1');
  assert.equal(extractOpenid('https://pcard.cuc.edu.cn/', '<input id="openid" value="xyz" />'), 'xyz');
  assert.equal(extractOpenid('https://pcard.cuc.edu.cn/', '<script>var openid = "q1";</script>'), 'q1');
});

test('提取 idserial', function () {
  assert.equal(extractIdserial('<input type="hidden" id="idserial" value="ID123" />'), 'ID123');
  assert.equal(extractIdserial('<input type="hidden" id="idserials" value="ID456" />'), 'ID456');
  assert.equal(extractIdserial('<div></div>'), null);
});

test('提取裸 Base64 RSA 公钥并还原转义斜杠', function () {
  const base64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A' + 'A'.repeat(120);
  const escaped = base64.slice(0, 40) + '\\/\\/' + base64.slice(42);
  const html = '<script>sessionStorage.setItem(\'rasPublicKey\', "' + escaped + '")</script>';
  const key = extractPublicKey(html);
  assert.ok(key);
  assert.ok(!key.includes('\\/'));
  assert.ok(key.length >= 100);
});

test('解析流水类型下拉框', function () {
  const html = '<select id="tradetype"><option value="-1">全部</option><option value="1">消费流水</option></select>';
  assert.deepEqual(extractTypeOptions(html), { '全部': '-1', '消费流水': '1' });
});

test('识别校园卡登录页', function () {
  assert.equal(isCardLoginHtml('<title>用户登录</title>'), true);
  assert.equal(isCardLoginHtml('<title>校园卡服务大厅</title>'), false);
});

test('从课表应用外壳提取学号', function () {
  assert.equal(extractStudentId('<script>var XH = "209999999999";</script>'), '209999999999');
  assert.equal(extractStudentId('学号：209999999999'), '209999999999');
  assert.equal(extractStudentId('nothing'), null);
});

test('登录页判断只看表单和标题，避免普通页面里的登录链接误判', function () {
  assert.equal(isLoginHtml('<form id="loginFromId" action="/authserver/login"></form>'), true);
  assert.equal(isLoginHtml('<title>统一身份认证</title>'), true);
  assert.equal(isLoginHtml('<html><body><a href="https://sso.cuc.edu.cn/authserver/login">登录</a></body></html>'), false);
});

test('网页登录的 Cookie 判定与转换', function () {
  const cookies = [
    { name: 'CASTGC', value: 'TGT', domain: '.cuc.edu.cn', path: '/', session: true },
    { name: 'JSESSIONID', value: 'B', domain: 'bkjw.cuc.edu.cn', path: '/', session: true },
    { name: 'OTHER', value: 'X', domain: 'example.com', path: '/', session: true }
  ];
  assert.equal(hasLoginCookie(cookies), true);
  assert.equal(hasLoginCookie([{ name: 'CASTGC', domain: '.example.com' }]), false);
  assert.equal(hasSiteCookie(cookies, 'bkjw.cuc.edu.cn'), true);
  assert.equal(hasSiteCookie(cookies, 'pcard.cuc.edu.cn'), false);
  assert.equal(isCampusCookie(cookies[0]), true);
  assert.equal(isCampusCookie(cookies[2]), false);

  const jar = __test.toJar(cookies);
  assert.match(jar.headerFor('https://bkjw.cuc.edu.cn/'), /CASTGC=TGT/);
  assert.match(jar.headerFor('https://bkjw.cuc.edu.cn/'), /JSESSIONID=B/);
  assert.equal(jar.headerFor('https://example.com/'), '');
});
