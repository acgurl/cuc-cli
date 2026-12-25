'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const privacy = require('../src/privacy');
const store = require('../src/store');
const { CookieJar } = require('../src/cookies');
const { CUCError, CODES } = require('../src/errors');
const {
  parseTrafficBytes,
  parseAmountYuan,
  parsePagination,
  parseInetHome,
  parseInetCenter,
  parseInetMacAuth,
  parseInetPackages,
  parseInetSuspension,
  parseInetAuthLog,
  parseInetDetailLog,
  parseInetPayLog
} = require('../src/normalize/inet');
const { InetClient, filterInetCookies } = require('../src/inet');
const { startInetLoginSession, loginInetWithPassword } = require('../src/inet-auth');
const { resolveNetLoginMode } = require('../src/commands/net');

const HOME_HTML = `
<div class="wrap home-patch">
  <div class="col-lg-12 query-user">
    <div class="panel panel-default">
      <div class="panel-heading">用户基本信息</div>
      <ul class="list-group">
        <li class="list-group-item"><label class="list-group-label">学工号</label>209999999999</li>
        <li class="list-group-item"><label class="list-group-label">姓名</label>测试用户</li>
        <li class="list-group-item home-field-status"><label class="list-group-label">账户状态</label><a class="btn btn-xs btn-success">正常</a></li>
        <li class="list-group-item home-field-traffic"><label class="list-group-label">总可用流量</label>53.030G</li>
        <li class="list-group-item home-field-mac"><label class="list-group-label">无感知认证</label><span class="home-status-normal">已开启</span></li>
        <li class="list-group-item home-field-online"><label class="list-group-label">在线设备数量</label>1</li>
      </ul>
    </div>
  </div>
  <div class="col-lg-12 query-online">
    <div class="panel panel-default">
      <div class="panel-heading">在线设备信息</div>
      <div id="w1" class="grid-view">
        <div id="w1-container">
          <table class="table home-device-table kv-grid-table">
            <thead><tr><th>IP地址</th><th>上线时间</th><th>已用流量</th><th>产品名称</th><th>MAC地址</th><th>备注</th><th>操作</th></tr></thead>
            <tbody>
              <tr class="w1" data-key="99001">
                <td>10.10.1.2</td>
                <td>2026-11-25 10:00:00</td>
                <td class="device-traffic">1.223G</td>
                <td>本专科生</td>
                <td>AA-BB-CC-DD-EE-FF</td>
                <td><div class="kv-editable"><button>(未设置)</button></div></td>
                <td><a href="/home/delete?id=99001">强制下线</a></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
  <div id="w5-pjax">
    <div id="w5" class="grid-view">
      <div id="w5-container">
        <table class="kv-grid-table table table-hover table-bordered">
          <thead><tr><th>产品ID</th><th>产品名称</th><th>计费策略</th><th>已使用流量</th><th>结算日期</th><th>套餐详情</th></tr></thead>
          <tbody>
            <tr class="w5" data-key="5">
              <td>5</td>
              <td>本专科生</td>
              <td>免费月/每月赠送50GB流量</td>
              <td>98.193G</td>
              <td>2026-12-01</td>
              <td><div class="kv-expand-icon"></div></td>
            </tr>
            <tr class="kv-expand-detail-row">
              <td colspan="6">
                <div id="w7" class="grid-view">
                  <div class="summary">共1个套餐包</div>
                  <div id="w7-container">
                    <table class="kv-grid-table">
                      <thead><tr><th>套餐名称</th><th>剩余流量</th><th>过期时间</th><th>套餐金额</th><th>统计</th></tr></thead>
                      <tbody>
                        <tr class="w7" data-key="8:1364">
                          <td>100GB 暖心流量（赠送）</td>
                          <td>53.030G</td>
                          <td>2026-12-31</td>
                          <td>免费</td>
                          <td><button>总流量：100.000G</button><button>可用流量：53.030G</button><span>53%</span></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <div class="home-billing-explanation-wrap">
      <div class="home-billing-explanation">计费说明: 每月赠送 50GB 免费流量。</div>
    </div>
  </div>
</div>`;

const CENTER_HTML = `
<section class="center-profile-card">
  <div class="center-profile-details">
    <h1>测试用户</h1>
    <p class="center-group">本专科生</p>
    <p>学工号：209999999999</p>
  </div>
</section>
<div class="center-field-grid">
  <div class="center-field-card"><div class="center-field-label">学工号</div><div class="center-field-value">209999999999</div></div>
  <div class="center-field-card"><div class="center-field-label">用户姓名</div><div class="center-field-value">测试用户</div></div>
  <div class="center-field-card"><div class="center-field-label">邮箱</div><div class="center-field-value">student@cuc.edu.cn</div></div>
  <div class="center-field-card"><div class="center-field-label">手机号</div><div class="center-field-value">13800000000</div></div>
</div>
<div class="center-status-grid">
  <div class="center-status-item"><div class="center-status-label">账户状态</div><div class="center-status-value">正常</div></div>
  <div class="center-status-item"><div class="center-status-label">结算日期</div><div class="center-status-value">2026-12-01</div></div>
</div>
<table class="center-package-table">
  <thead><tr><th>套餐名称</th><th>产品名称</th><th>购买时间</th><th>剩余流量</th><th>过期时间</th></tr></thead>
  <tbody>
    <tr><td>100GB 暖心流量（赠送）</td><td>本专科生</td><td>2026-11-01 08:00:00</td><td>53.030G</td><td>2026-12-31 23:59:59</td></tr>
  </tbody>
</table>`;

const MAC_HTML = `
<div class="mac-auth-page">
  <a class="auth-switch" role="switch" aria-checked="true"></a>
  <table class="table auth-device-table">
    <thead><tr><th>设备名称</th><th>MAC地址</th><th>添加时间</th><th>操作</th></tr></thead>
    <tbody>
      <tr class="w0" data-key="0">
        <td><button>router</button></td>
        <td>11:22:33:44:55:66</td>
        <td>—</td>
        <td><a href="/user/unlock-mac?mac=112233445566">解锁</a><a href="/user/delete-mac-auth">删除</a></td>
      </tr>
      <tr class="w0" data-key="1">
        <td><button>(未设置)</button></td>
        <td>AA:BB:CC:DD:EE:FF</td>
        <td>2026-11-20 12:00:00</td>
        <td><a href="/user/lock-mac?mac=AABBCCDDEEFF">锁定</a></td>
      </tr>
    </tbody>
  </table>
</div>`;

const PACKAGES_HTML = `
<div class="current-package-card">
  <div class="pkg-title">当前剩余流量: 53.030G</div>
  <div class="pkg-desc">本专科生</div>
  <span class="metric-box">在线终端: <span id="package-online-count">1</span> / <span id="package-max-online">6</span> 台</span>
</div>
<div class="warning-banner"><span id="package-connection-notice">超出赠送流量后将按套餐扣费</span></div>
<div id="package-cards">
  <label class="pkg-card">
    <input type="radio" name="PackageForm[package][]" value="10">
    <div class="pkg-name">30元包月不限量</div>
    <div class="pkg-price">¥30.00</div>
    <div class="pkg-quota">包月无限流量</div>
    <div class="pkg-extra">支持6终端</div>
  </label>
  <label class="pkg-card">
    <input type="radio" name="PackageForm[package][]" value="11">
    <div class="pkg-name">100GB 流量</div>
    <div class="pkg-price">¥10.00</div>
    <div class="pkg-quota">100GB</div>
  </label>
</div>`;

const SUSPENSION_HTML = `
<section class="suspension-status-card">
  <div class="suspension-status-title">账号正常使用中</div>
  <div class="suspension-status-desc">当前未申请报停</div>
</section>
<table class="suspension-table">
  <thead><tr><th>报停时间</th><th>复通时间</th><th>报停时长</th><th>状态</th></tr></thead>
  <tbody><tr><td colspan="4" class="suspension-empty">暂无报停记录</td></tr></tbody>
</table>`;

const AUTH_LOG_HTML = `
<div class="log-records-page">
  <div class="summary">共 12 条记录</div>
  <table class="records-table">
    <thead><tr><th>认证时间</th><th>IP地址</th><th>MAC地址</th><th>认证结果</th><th>失败原因</th></tr></thead>
    <tbody>
      <tr><td>2026-11-25 10:00:00</td><td>10.10.1.2</td><td>AA-BB-CC-DD-EE-FF</td><td><span class="log-badge success">成功</span></td><td>—</td></tr>
    </tbody>
  </table>
  <div class="log-pagination">
    <ul class="pagination">
      <li class="active"><a href="/log/auth?page=1&per-page=10" data-page="0">1</a></li>
      <li><a href="/log/auth?page=2&per-page=10" data-page="1">2</a></li>
    </ul>
  </div>
</div>`;

const DETAIL_LOG_HTML = `
<div class="log-records-page">
  <div class="summary">共 2 条记录</div>
  <table class="records-table">
    <thead><tr><th>账号</th><th>上线时间</th><th>下线时间</th><th>MAC地址</th><th>设备系统</th><th>IP地址</th><th>IPv6地址</th><th>产品名称</th><th>使用流量</th><th>使用时长</th></tr></thead>
    <tbody>
      <tr><td>209999999999</td><td>2026-11-25 08:00:00</td><td>2026-11-25 11:54:34</td><td>11-22-33-44-55-66</td><td>Windows 10</td><td>10.10.1.2</td><td>::</td><td>本专科生</td><td>1.245G</td><td>3时54分34秒</td></tr>
    </tbody>
  </table>
  <div class="log-pagination"><ul class="pagination"><li class="active"><a href="/log/detail?page=1&per-page=10">1</a></li></ul></div>
</div>`;

const PAY_LOG_HTML = `
<div class="log-records-page">
  <div class="summary">共 1 条记录</div>
  <table class="records-table">
    <thead><tr><th>交易时间</th><th>交易类型</th><th>金额</th><th>支付方式</th><th>状态</th></tr></thead>
    <tbody>
      <tr data-key="888"><td>2026-11-01 09:00:00</td><td>账户充值</td><td>¥30.00</td><td>现金(cash)</td><td>成功</td></tr>
    </tbody>
  </table>
</div>`;

function withTempHome(run) {
  const prev = process.env.CUC_CLI_HOME;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-inet-'));
  process.env.CUC_CLI_HOME = dir;
  return Promise.resolve()
    .then(function () { return run(dir); })
    .finally(function () {
      if (prev === undefined) delete process.env.CUC_CLI_HOME;
      else process.env.CUC_CLI_HOME = prev;
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

async function withHttpServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise(function (resolve) { server.listen(0, '127.0.0.1', resolve); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(origin);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(function (resolve) { server.close(resolve); });
  }
}

test('流量、金额与分页解析', function () {
  assert.equal(parseTrafficBytes('53.030G'), Math.round(53.03 * 1024 ** 3));
  assert.equal(parseTrafficBytes('7.54M'), Math.round(7.54 * 1024 ** 2));
  assert.equal(parseTrafficBytes('512K'), 512 * 1024);
  assert.equal(parseTrafficBytes('0B'), 0);
  assert.equal(parseTrafficBytes('-'), null);

  assert.equal(parseAmountYuan('¥30.00'), 30);
  assert.equal(parseAmountYuan('免费'), 0);
  assert.equal(parseAmountYuan('—'), null);

  assert.deepEqual(parsePagination(AUTH_LOG_HTML, 1, 10), {
    page: 1,
    pageSize: 10,
    total: 12,
    totalPages: 2
  });
});

test('页面解析默认脱敏，显式开启原文后恢复完整值', function () {
  privacy.setRaw(false);
  try {
    const home = parseInetHome(HOME_HTML);
    assert.equal(home.account.studentId, '2099******99');
    assert.equal(home.account.name, '测***');
    assert.equal(home.account.status, '正常');
    assert.equal(home.account.availableTraffic, '53.030G');
    assert.equal(home.account.macAuthEnabled, true);
    assert.equal(home.account.onlineCount, 1);

    assert.equal(home.onlineDevices.length, 1);
    assert.equal(home.onlineDevices[0].sessionId, '99001');
    assert.equal(home.onlineDevices[0].mac, 'AA-BB-**-**-**-FF');
    assert.equal(home.onlineDevices[0].remark, null);

    assert.equal(home.products.length, 1);
    assert.equal(home.products[0].id, 5);
    assert.equal(home.products[0].packages.length, 1);
    assert.equal(home.products[0].packages[0].id, '8:1364');
    assert.equal(home.products[0].packages[0].priceYuan, 0);
    assert.equal(home.products[0].packages[0].totalTraffic, '100.000G');
    assert.equal(home.products[0].packages[0].percent, 53);
    assert.match(home.billingExplanation, /50GB/);

    const center = parseInetCenter(CENTER_HTML);
    assert.equal(center.studentId, '2099******99');
    assert.equal(center.email, 'st***@cuc.edu.cn');
    assert.equal(center.phone, '138****0000');
    assert.equal(center.packages.length, 1);

    const mac = parseInetMacAuth(MAC_HTML);
    assert.equal(mac.enabled, true);
    assert.equal(mac.devices.length, 2);
    assert.equal(mac.devices[0].name, 'router');
    assert.equal(mac.devices[0].mac, '11:22:**:**:**:66');
    assert.equal(mac.devices[0].addedAt, null);
    assert.equal(mac.devices[0].locked, true);
    assert.equal(mac.devices[1].name, null);
    assert.equal(mac.devices[1].locked, false);

    const pkgs = parseInetPackages(PACKAGES_HTML);
    assert.equal(pkgs.remainingTraffic, '53.030G');
    assert.equal(pkgs.onlineCount, 1);
    assert.equal(pkgs.maxOnline, 6);
    assert.equal(pkgs.packages.length, 2);
    assert.equal(pkgs.packages[0].priceYuan, 30);

    const susp = parseInetSuspension(SUSPENSION_HTML);
    assert.equal(susp.status, '账号正常使用中');
    assert.deepEqual(susp.records, []);

    const authLog = parseInetAuthLog(AUTH_LOG_HTML);
    assert.equal(authLog.total, 12);
    assert.equal(authLog.items[0].mac, 'AA-BB-**-**-**-FF');
    assert.equal(authLog.items[0].reason, null);

    const detailLog = parseInetDetailLog(DETAIL_LOG_HTML);
    assert.equal(detailLog.items[0].account, '2099******99');
    assert.equal(detailLog.items[0].ipv6, null);

    const payLog = parseInetPayLog(PAY_LOG_HTML);
    assert.equal(payLog.items[0].id, '888');
    assert.equal(payLog.items[0].amountYuan, 30);

    privacy.setRaw(true);
    const rawCenter = parseInetCenter(CENTER_HTML);
    assert.equal(rawCenter.studentId, '209999999999');
    assert.equal(rawCenter.email, 'student@cuc.edu.cn');
    assert.equal(rawCenter.phone, '13800000000');
  } finally {
    privacy.setRaw(false);
  }
});

test('校园网会话独立保存、读取与清除', async function () {
  await withTempHome(function () {
    assert.equal(store.loadInetSession(), null);
    const jar = new CookieJar();
    jar.setCookie('PHPSESSID=abc123; Path=/; HttpOnly', 'https://inet.cuc.edu.cn/');
    store.saveInetSession(jar, { source: 'password', username: '209999999999' });

    const loaded = store.loadInetSession();
    assert.equal(loaded.source, 'password');
    assert.equal(loaded.username, '2099******99');
    assert.equal(loaded.jar.has('inet.cuc.edu.cn'), true);

    assert.equal(store.clearInetSession(), true);
    assert.equal(store.loadInetSession(), null);

    store.ensureHome();
    fs.writeFileSync(store.inetPath(), '{bad json', 'utf8');
    assert.throws(function () { store.loadInetSession(); }, /校园网会话文件损坏/);
  });
});

test('InetClient 支持查询、自动翻页与登录过期识别', async function () {
  const requests = [];
  await withHttpServer(function (req, res) {
    requests.push(req.url);
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/home') {
      if (req.headers.cookie && req.headers.cookie.indexOf('expired=1') !== -1) {
        res.writeHead(302, { Location: '/login' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(HOME_HTML);
    }
    if (url.pathname === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<form id="login-form"><input name="LoginForm[username]"></form>');
    }
    if (url.pathname === '/log/auth') {
      const page = url.searchParams.get('page') || '1';
      const body = page === '1'
        ? AUTH_LOG_HTML
        : AUTH_LOG_HTML.replace('2026-11-25 10:00:00', '2026-11-24 09:00:00')
            .replace('<li class="active"><a href="/log/auth?page=1&per-page=10" data-page="0">1</a></li>', '<li><a href="/log/auth?page=1&per-page=10" data-page="0">1</a></li>')
            .replace('<li><a href="/log/auth?page=2&per-page=10" data-page="1">2</a></li>', '<li class="active"><a href="/log/auth?page=2&per-page=10" data-page="1">2</a></li>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(body);
    }
    if (url.pathname === '/log/pay') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAY_LOG_HTML);
    }
    res.writeHead(404);
    res.end('not found');
  }, async function (origin) {
    const jar = new CookieJar();
    jar.setCookie('PHPSESSID=ok; Path=/', origin + '/');
    const client = new InetClient(jar, { origin: origin });

    const devices = await client.devices();
    assert.equal(devices.onlineCount, 1);

    const allAuth = await client.authLogs({ all: true, size: 10 });
    assert.equal(allAuth.fetchedPages, 2);
    assert.equal(allAuth.items.length, 2);

    const pay = await client.payLogs({ type: 'package', from: '2026-11-01', to: '2026-11-25' });
    assert.equal(pay.typeLabel, '套餐购买');
    assert.ok(requests.some(function (u) { return u.indexOf('record_type=2') !== -1; }));

    const expiredJar = new CookieJar();
    expiredJar.setCookie('expired=1; Path=/', origin + '/');
    const expiredClient = new InetClient(expiredJar, { origin: origin });
    await assert.rejects(expiredClient.home(), function (err) {
      return err instanceof CUCError && err.code === CODES.AUTH_REQUIRED;
    });
  });
});

test('密码登录流程：RSA 加密、验证码、短信二次验证与错误处理', async function () {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  function readBody(req) {
    return new Promise(function (resolve) {
      let data = '';
      req.on('data', function (c) { data += c; });
      req.on('end', function () { resolve(new URLSearchParams(data)); });
    });
  }

  let requireSms = false;
  await withTempHome(async function () {
    await withHttpServer(async function (req, res) {
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': 'PHPSESSID=init; Path=/'
        });
        return res.end(
          '<meta name="csrf-token" content="csrf-tok">' +
          '<input type="hidden" id="public" value="' + publicKey + '">' +
          '<img id="loginform-verifycode-image" src="/site/captcha?v=1">'
        );
      }
      if (req.method === 'GET' && req.url.indexOf('/site/captcha') === 0) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(Buffer.from('fakepng'));
      }
      if (req.method === 'POST' && req.url === '/site/validate-user') {
        const params = await readBody(req);
        assert.equal(params.get('LoginForm[verifyCode]'), 'ab12');
        // 部分 Node 版本（如 22.4.0）禁止 PKCS#1 v1.5 私钥解密，无填充解密后手动剥离 00 02 … 00 填充。
        const block = crypto.privateDecrypt(
          { key: privateKey, padding: crypto.constants.RSA_NO_PADDING },
          Buffer.from(params.get('LoginForm[password]'), 'base64')
        );
        assert.equal(block[0], 0x00);
        assert.equal(block[1], 0x02);
        const sep = block.indexOf(0x00, 2);
        assert.ok(sep > 2);
        const decrypted = block.subarray(sep + 1).toString('utf8');
        if (decrypted !== 'secret-pass') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: '密码错误' }));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, inputSms: requireSms, message: '短信已发送' }));
      }
      if (req.method === 'POST' && req.url === '/site/validate-smscode') {
        const params = await readBody(req);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: params.get('code') === '654321', message: '短信错误' }));
      }
      if (req.method === 'POST' && req.url === '/') {
        res.writeHead(302, {
          Location: '/home',
          'Set-Cookie': 'PHPSESSID=authed; Path=/'
        });
        return res.end();
      }
      if (req.method === 'GET' && req.url === '/home') {
        if (req.headers.cookie && req.headers.cookie.indexOf('PHPSESSID=authed') !== -1) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(HOME_HTML);
        }
        res.writeHead(302, { Location: '/login' });
        return res.end();
      }
      res.writeHead(404);
      res.end();
    }, async function (origin) {
      requireSms = false;
      const ok = await loginInetWithPassword({
        origin: origin,
        username: '209999999999',
        password: 'secret-pass',
        onCaptcha: async function (ctx) {
          assert.equal(fs.readFileSync(ctx.file, 'utf8'), 'fakepng');
          return 'ab12';
        }
      });
      assert.equal(ok.source, 'password');
      assert.ok(store.loadInetSession().jar.has('127.0.0.1'));

      requireSms = true;
      await loginInetWithPassword({
        origin: origin,
        username: '209999999999',
        password: 'secret-pass',
        onCaptcha: async function () { return 'ab12'; },
        onSms: async function () { return '654321'; }
      });

      await assert.rejects(loginInetWithPassword({
        origin: origin,
        username: '209999999999',
        password: 'wrong-pass',
        onCaptcha: async function () { return 'ab12'; }
      }), /密码错误/);
    });
  });
});

test('校园网登录模式路由', function () {
  assert.equal(resolveNetLoginMode({}, {}), 'web');
  assert.equal(resolveNetLoginMode({ password: true }, {}), 'password');
  assert.equal(resolveNetLoginMode({ user: '209999999999' }, {}), 'password');
  assert.equal(resolveNetLoginMode({}, { CUC_PASSWORD: '123' }), 'password');
  assert.throws(function () {
    resolveNetLoginMode({ web: true, password: true }, {});
  }, /登录方式选项冲突/);
});

test('校外网关重定向：需先绑定统一认证，携带 ssoJar 可穿过网关并过滤掉 sso.cuc.edu.cn Cookie', async function () {
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  await withTempHome(async function () {
    await withHttpServer(async function (req, res) {
      const url = new URL(req.url, 'http://127.0.0.1');
      const cookie = req.headers.cookie || '';

      if (req.method === 'GET' && url.pathname === '/') {
        if (cookie.indexOf('wengine_new_ticket=gw-ok') === -1) {
          res.writeHead(302, { Location: '/wengine-auth/login?id=13&from=/' });
          return res.end();
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': 'PHPSESSID=srun-init; Path=/'
        });
        return res.end(
          '<meta name="csrf-token" content="csrf-gw">' +
          '<input type="hidden" id="public" value="' + publicKey + '">' +
          '<img id="loginform-verifycode-image" src="/site/captcha?v=1">'
        );
      }
      if (req.method === 'GET' && url.pathname === '/wengine-auth/login') {
        if (url.searchParams.get('ticket') === 'ST-OK') {
          res.writeHead(302, {
            Location: '/',
            'Set-Cookie': 'wengine_new_ticket=gw-ok; Path=/; HttpOnly'
          });
          return res.end();
        }
        res.writeHead(302, { Location: '/wengine-auth/sso-login?service=/wengine-auth/login' });
        return res.end();
      }
      if (req.method === 'GET' && url.pathname === '/wengine-auth/sso-login') {
        if (cookie.indexOf('CASTGC=TGT-LOCAL') !== -1) {
          res.writeHead(302, { Location: '/wengine-auth/login?ticket=ST-OK' });
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<html><title>统一身份认证平台</title></html>');
      }
      if (req.method === 'GET' && url.pathname === '/site/captcha') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(Buffer.from('fakepng'));
      }
      if (req.method === 'POST' && url.pathname === '/site/validate-user') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, inputSms: false }));
      }
      if (req.method === 'POST' && url.pathname === '/') {
        res.writeHead(302, {
          Location: '/home',
          'Set-Cookie': 'PHPSESSID=srun-authed; Path=/'
        });
        return res.end();
      }
      if (req.method === 'GET' && url.pathname === '/home') {
        if (cookie.indexOf('wengine_new_ticket=gw-ok') === -1) {
          res.writeHead(302, { Location: '/wengine-auth/login?id=13&from=/home' });
          return res.end();
        }
        if (cookie.indexOf('PHPSESSID=srun-authed') !== -1) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(HOME_HTML);
        }
        res.writeHead(302, { Location: '/login' });
        return res.end();
      }
      res.writeHead(404);
      res.end();
    }, async function (origin) {
      await assert.rejects(startInetLoginSession({ origin: origin }), function (err) {
        return err instanceof CUCError && err.code === CODES.AUTH_REQUIRED && /统一认证/.test(err.message);
      });

      const ssoJar = new CookieJar();
      ssoJar.setCookie('CASTGC=TGT-LOCAL; Path=/wengine-auth', origin + '/wengine-auth/sso-login');
      ssoJar.setCookie('CASTGC=TGT-REAL; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/login');

      const loginRes = await loginInetWithPassword({
        origin: origin,
        ssoJar: ssoJar,
        username: '209999999999',
        password: 'pw',
        onCaptcha: async function () { return 'ab12'; }
      });
      assert.equal(loginRes.status || 'ok', 'ok');

      const saved = store.loadInetSession();
      assert.equal(saved.jar.has('sso.cuc.edu.cn'), false);
      assert.ok(saved.jar.headerFor(origin + '/home').indexOf('PHPSESSID=srun-authed') !== -1);
      assert.ok(saved.jar.headerFor(origin + '/home').indexOf('wengine_new_ticket=gw-ok') !== -1);
    });
  });

  const mixedJar = new CookieJar();
  mixedJar.setCookie('CASTGC=TGT-1; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/login');
  mixedJar.setCookie('PHPSESSID=inet-1; Path=/', 'https://inet.cuc.edu.cn/');
  mixedJar.setCookie('wengine_new_ticket=gw-1; Path=/', 'https://ng1.cuc.edu.cn/wengine-auth/login');
  mixedJar.setCookie('CUC_SHARED=1; Domain=.cuc.edu.cn; Path=/', 'https://i.cuc.edu.cn/');
  mixedJar.setCookie('OTHER=1; Path=/', 'https://bkjw.cuc.edu.cn/');

  const filtered = filterInetCookies(mixedJar, 'https://inet.cuc.edu.cn');
  assert.equal(filtered.has('sso.cuc.edu.cn'), false);
  assert.equal(filtered.has('bkjw.cuc.edu.cn'), false);
  assert.equal(filtered.has('inet.cuc.edu.cn'), true);
  assert.equal(filtered.has('ng1.cuc.edu.cn'), true);
  assert.ok(filtered.headerFor('https://inet.cuc.edu.cn/').indexOf('CUC_SHARED=1') !== -1);
});

test('InetClient：网关 Cookie 过期时未传 ssoJar 报错，传 ssoJar 时自动续期并触发保存', async function () {
  await withHttpServer(function (req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const cookie = req.headers.cookie || '';

    if (url.pathname === '/home') {
      if (cookie.indexOf('wengine_new_ticket=fresh-gw') === -1) {
        res.writeHead(302, { Location: '/wengine-auth/login?id=13&from=/home' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(HOME_HTML);
    }
    if (url.pathname === '/wengine-auth/login') {
      if (cookie.indexOf('CASTGC=TGT-LOCAL') !== -1) {
        res.writeHead(302, {
          Location: '/home',
          'Set-Cookie': 'wengine_new_ticket=fresh-gw; Path=/; HttpOnly'
        });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<html><title>网关登录</title></html>');
    }
    res.writeHead(404);
    res.end();
  }, async function (origin) {
    const inetJar = new CookieJar();
    inetJar.setCookie('PHPSESSID=ok; Path=/', origin + '/');

    const noSsoClient = new InetClient(inetJar, { origin: origin });
    await assert.rejects(noSsoClient.home(), function (err) {
      return err instanceof CUCError && err.code === CODES.AUTH_REQUIRED && /统一认证/.test(err.message);
    });

    const ssoJar = new CookieJar();
    ssoJar.setCookie('CASTGC=TGT-LOCAL; Path=/', origin + '/');
    let changedCount = 0;
    const withSsoClient = new InetClient(inetJar, {
      origin: origin,
      ssoJar: ssoJar,
      onJarChange: function (updatedJar) {
        changedCount++;
        assert.ok(updatedJar.headerFor(origin + '/home').indexOf('wengine_new_ticket=fresh-gw') !== -1);
      }
    });
    const home = await withSsoClient.home();
    assert.equal(home.account.onlineCount, 1);
    assert.equal(changedCount, 1);
  });
});
