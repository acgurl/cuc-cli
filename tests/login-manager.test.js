'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CookieJar } = require('../src/cookies');
const { CUCError, CODES } = require('../src/errors');
const { createLoginManager } = require('../src/auth/login-manager');

function defer() {
  let resolve;
  let reject;
  const promise = new Promise(function (res, rej) {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('LoginManager：发起扫码返回二维码，长轮询 pending -> scanned -> confirmed 并保存会话', async function () {
  const gate = defer();
  const saved = [];
  const prepared = [];

  const manager = createLoginManager({
    loadConfig: function () { return { username: '20260001' }; },
    renderQrTerminal: function (url) { return 'QR:' + url; },
    prepareLoginSession: async function (result, opts) {
      prepared.push(result);
      opts.onWarning('畅课会话未建立：mock');
      return { activity: { token: 'act1' } };
    },
    saveSession: function (jar, opts) {
      saved.push({ jar, opts });
    },
    loginWithWechat: async function (opts) {
      await opts.onQrCode({
        confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=u1',
        imageUrl: 'https://open.weixin.qq.com/connect/qrcode/u1',
        imageBuffer: Buffer.from('png-bytes'),
        imageMimeType: 'image/png',
        refreshed: false
      });
      await gate.promise;
      opts.onStatus('已扫码，请在手机微信上点击确认登录…');
      await new Promise(function (resolve) { setTimeout(resolve, 15); });
      const jar = new CookieJar();
      jar.setCookie('CASTGC=TGT-1; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/callback');
      return { jar: jar, warnings: ['校园卡会话未建立'] };
    }
  });

  const started = await manager.startWechatLogin();
  assert.equal(started.status, 'pending');
  assert.equal(started.confirmUrl, 'https://open.weixin.qq.com/connect/confirm?uuid=u1');
  assert.equal(started.qrMimeType, 'image/png');
  assert.equal(started.qrBase64, Buffer.from('png-bytes').toString('base64'));
  assert.equal(started.qrText, 'QR:https://open.weixin.qq.com/connect/confirm?uuid=u1');
  assert.equal(started.qrPath, '/auth/login/wechat/' + started.taskId + '/qr');

  const img = manager.getQrImage(started.taskId);
  assert.equal(img.mimeType, 'image/png');
  assert.deepEqual(img.buffer, Buffer.from('png-bytes'));

  const pollScanned = manager.waitForTask(started.taskId, { timeoutMs: 2000 });
  gate.resolve();
  const scanned = await pollScanned;
  assert.equal(scanned.status, 'scanned');
  assert.match(scanned.message, /已扫码/);
  assert.equal(scanned.qrBase64, undefined);

  const confirmed = await manager.waitForTask(started.taskId, { timeoutMs: 2000 });
  assert.equal(confirmed.status, 'confirmed');
  assert.deepEqual(confirmed.warnings, ['校园卡会话未建立', '畅课会话未建立：mock']);
  assert.equal(prepared.length, 1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].opts.source, 'wechat');
  assert.equal(saved[0].opts.username, '20260001');
  assert.deepEqual(saved[0].opts.tokens, { activity: { token: 'act1' } });
});

test('LoginManager：二维码刷新时更新图片并在长轮询中附带新 qrBase64', async function () {
  const gate = defer();
  const finish = defer();
  const manager = createLoginManager({
    renderQrTerminal: function (url) { return url; },
    prepareLoginSession: async function () { return null; },
    saveSession: function () {},
    loginWithWechat: async function (opts) {
      await opts.onQrCode({
        confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=v1',
        imageUrl: 'https://open.weixin.qq.com/connect/qrcode/v1',
        imageBuffer: Buffer.from('img-v1'),
        imageMimeType: 'image/jpeg',
        refreshed: false
      });
      await gate.promise;
      await opts.onQrCode({
        confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=v2',
        imageUrl: 'https://open.weixin.qq.com/connect/qrcode/v2',
        imageBuffer: Buffer.from('img-v2'),
        imageMimeType: 'image/jpeg',
        refreshed: true
      });
      await finish.promise;
      return { jar: new CookieJar(), warnings: [] };
    }
  });

  const started = await manager.startWechatLogin();
  const waitRefresh = manager.waitForTask(started.taskId, { timeoutMs: 2000 });
  gate.resolve();
  const refreshed = await waitRefresh;
  assert.equal(refreshed.status, 'pending');
  assert.equal(refreshed.refreshed, true);
  assert.equal(refreshed.confirmUrl, 'https://open.weixin.qq.com/connect/confirm?uuid=v2');
  assert.equal(refreshed.qrBase64, Buffer.from('img-v2').toString('base64'));
  finish.resolve();
  await manager.waitForTask(started.taskId, { timeoutMs: 2000 });
});

test('LoginManager：取消、超时、失败、并发限制与 logout/dispose', async function () {
  let abortedCount = 0;
  let clearedCount = 0;
  const blockers = [];

  const manager = createLoginManager({
    maxTasks: 2,
    renderQrTerminal: function () { return 'qr'; },
    clearSession: function () { clearedCount++; return true; },
    loginWithWechat: async function (opts) {
      const d = defer();
      blockers.push({ opts, d });
      opts.signal.addEventListener('abort', function () {
        abortedCount++;
        d.reject(new CUCError(CODES.CANCELLED, '已取消微信扫码登录'));
      }, { once: true });
      await opts.onQrCode({
        confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=' + blockers.length,
        imageBuffer: Buffer.from('qr'),
        imageMimeType: 'image/jpeg',
        refreshed: false
      });
      return d.promise;
    }
  });

  const t1 = await manager.startWechatLogin();
  const t2 = await manager.startWechatLogin();
  // 第 3 个任务触发并发上限，自动取消最早的 t1
  const t3 = await manager.startWechatLogin();
  assert.equal(abortedCount, 1);
  assert.equal(manager.getTask(t1.taskId).status, 'cancelled');

  // 主动取消 t2
  const cancelled = manager.cancelTask(t2.taskId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(abortedCount, 2);

  // t3 模拟超时过期
  blockers[2].d.reject(new CUCError(CODES.TIMEOUT, '等待微信扫码超时'));
  const expired = await manager.waitForTask(t3.taskId, { timeoutMs: 1000 });
  assert.equal(expired.status, 'expired');

  // logout
  assert.deepEqual(manager.logout(), { loggedOut: true, cleared: true, profile: 'default' });
  assert.equal(clearedCount, 1);

  // 失败任务
  const t4 = await manager.startWechatLogin();
  blockers[3].d.reject(new CUCError(CODES.AUTH_FAILED, '微信号未绑定'));
  const failed = await manager.waitForTask(t4.taskId, { timeoutMs: 1000 });
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /未绑定/);

  // dispose 清理所有任务
  const t5 = await manager.startWechatLogin();
  manager.dispose();
  assert.equal(manager.getTask(t5.taskId), null);
});

test('LoginManager：馆藏 OPAC 刷新与注销', async function () {
  let refreshedOpts = null;
  let cleared = 0;
  const manager = createLoginManager({
    refreshOpacCookies: async function (opts) {
      refreshedOpts = opts;
      return { jar: new CookieJar(), updatedAt: '2026-11-26T06:00:00.000Z' };
    },
    clearOpacCookies: function () {
      cleared++;
      return true;
    }
  });

  const authRes = await manager.authOpac();
  assert.deepEqual(refreshedOpts, { headless: true });
  assert.equal(authRes.authenticated, true);
  assert.equal(authRes.updatedAt, '2026-11-26T06:00:00.000Z');
  assert.deepEqual(manager.logoutOpac(), { loggedOut: true, cleared: true, profile: 'default' });
  assert.equal(cleared, 1);
});

test('LoginManager：校内邮箱 SSO 直连与短信两步认证（含重试）及注销', async function () {
  const savedMails = [];
  let ssoStep = { status: 'ok', origin: 'https://mail.qiye.163.com', sid: 's1', email: '20260001@mails.cuc.edu.cn', jar: new CookieJar() };
  let clearedMail = 0;
  let smsAttempts = 0;

  const manager = createLoginManager({
    requireSession: function () { return { jar: new CookieJar() }; },
    loadMailSession: function () { return null; },
    saveMailSession: function (jar, opts) { savedMails.push(opts); },
    clearMailSession: function () { clearedMail++; return true; },
    ssoMailLogin: async function () { return ssoStep; },
    sendMailSmsCode: async function () { return { sent: true, message: '短信验证码已发送至 138****0000' }; },
    submitMailSmsCode: async function (jar, challenge, code) {
      smsAttempts++;
      if (code === '000000') throw new CUCError(CODES.AUTH_FAILED, '短信验证码错误，请重试');
      return { origin: 'https://mail.qiye.163.com', sid: 's2', email: '20260001@mails.cuc.edu.cn', jar: jar };
    }
  });

  const direct = await manager.startMailAuth();
  assert.equal(direct.status, 'confirmed');
  assert.equal(direct.source, 'sso');
  assert.equal(direct.email, '20***@mails.cuc.edu.cn');

  ssoStep = {
    status: 'sms_required',
    jar: new CookieJar(),
    challenge: { mobile: '13800001111', domain: 'mails.cuc.edu.cn', accountName: '20260001' }
  };
  const started = await manager.startMailAuth();
  assert.equal(started.status, 'sms_required');
  assert.equal(started.mobile, '138****1111');

  await assert.rejects(manager.submitMailSms(started.taskId, '000000'), /验证码错误/);
  // 错误重试时任务仍保留
  const confirmed = await manager.submitMailSms(started.taskId, '123456');
  assert.equal(smsAttempts, 2);
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.source, 'sms');
  assert.equal(await manager.submitMailSms(started.taskId, '123456'), null);

  assert.deepEqual(manager.logoutMail(), { loggedOut: true, cleared: true, profile: 'default' });
  assert.equal(clearedMail, 1);
  assert.equal(savedMails.length, 2);
});

test('LoginManager：校园网验证码登录（直通、短信两步、取消与注销）', async function () {
  let clearedInet = 0;
  let credMode = 'ok';
  const ssoJar = new CookieJar();
  ssoJar.setCookie('CASTGC=TGT-NET; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/login');
  const seenStartOpts = [];
  const manager = createLoginManager({
    loadConfig: function () { return { username: '20260001' }; },
    loadSession: function () { return { jar: ssoJar }; },
    clearInetSession: function () { clearedInet++; return true; },
    startInetLoginSession: async function (opts) {
      seenStartOpts.push(opts);
      return {
        jar: new CookieJar(),
        origin: 'https://inet.cuc.edu.cn',
        form: { csrfToken: 'c', publicKey: 'p' },
        captchaBuffer: Buffer.from('cap-png'),
        captchaMimeType: 'image/png'
      };
    },
    submitInetCredentials: async function (session, opts) {
      assert.equal(opts.username, '20260001');
      if (credMode === 'sms') {
        return {
          status: 'sms_required',
          message: '请输入短信验证码',
          username: opts.username,
          encryptedPassword: 'enc',
          verifyCode: opts.verifyCode
        };
      }
      return { status: 'ok', jar: session.jar, source: 'password', username: opts.username };
    },
    submitInetSms: async function (session, opts) {
      assert.equal(opts.smsCode, '888999');
      return { status: 'ok', jar: session.jar, source: 'password', username: opts.username };
    }
  });

  // 直通成功
  const n1 = await manager.startNetLogin();
  assert.equal(seenStartOpts.length, 1);
  assert.equal(seenStartOpts[0].ssoJar, ssoJar);
  assert.equal(n1.status, 'captcha_required');
  assert.equal(n1.captchaBase64, Buffer.from('cap-png').toString('base64'));
  assert.equal(manager.getNetCaptchaImage(n1.taskId).mimeType, 'image/png');
  const r1 = await manager.submitNetLogin(n1.taskId, { password: 'pw', verifyCode: 'abcd' });
  assert.equal(r1.status, 'confirmed');
  assert.equal(r1.username, '2026**01');
  assert.equal(manager.getNetCaptchaImage(n1.taskId), null);

  // 需要短信两步
  credMode = 'sms';
  const n2 = await manager.startNetLogin();
  const step2 = await manager.submitNetLogin(n2.taskId, { password: 'pw', verifyCode: 'efgh' });
  assert.equal(step2.status, 'sms_required');
  const r2 = await manager.submitNetSms(n2.taskId, '888999');
  assert.equal(r2.status, 'confirmed');

  // 取消与注销
  const n3 = await manager.startNetLogin();
  const cancelled = manager.cancelNetTask(n3.taskId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(manager.cancelNetTask(n3.taskId), null);
  assert.deepEqual(manager.logoutNet(), { loggedOut: true, cleared: true, profile: 'default' });
  assert.equal(clearedInet, 1);
});

test('LoginManager：多用户并发扫码各自保存到对应配置目录且任务隔离', async function () {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const store = require('../src/store');

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-lm-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  try {
    store.createProfile('alice');
    store.createProfile('bob');

    const gates = {};
    const manager = createLoginManager({
      renderQrTerminal: function () { return 'qr'; },
      prepareLoginSession: async function () { return null; },
      loginWithWechat: async function (opts) {
        const idx = Object.keys(gates).length + 1;
        const g = defer();
        gates[idx] = g;
        await opts.onQrCode({
          confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=' + idx,
          imageBuffer: Buffer.from('qr-' + idx),
          imageMimeType: 'image/png',
          refreshed: false
        });
        await g.promise;
        const jar = new CookieJar();
        jar.setCookie('CASTGC=TGT-' + idx + '; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/callback');
        return { jar: jar, warnings: [] };
      }
    });

    const tAlice = await store.runWithProfile('alice', function () { return manager.startWechatLogin(); });
    const tBob = await store.runWithProfile('bob', function () { return manager.startWechatLogin(); });
    assert.equal(tAlice.profile, 'alice');
    assert.equal(tBob.profile, 'bob');

    // 跨配置查询、取二维码与取消均不可见
    assert.equal(manager.getTask(tAlice.taskId, { profile: 'bob' }), null);
    assert.equal(manager.getQrImage(tAlice.taskId, { profile: 'bob' }), null);
    assert.equal(manager.cancelTask(tAlice.taskId, { profile: 'bob' }), null);

    gates[1].resolve();
    gates[2].resolve();
    const resAlice = await manager.waitForTask(tAlice.taskId, { profile: 'alice', timeoutMs: 2000 });
    const resBob = await manager.waitForTask(tBob.taskId, { profile: 'bob', timeoutMs: 2000 });
    assert.equal(resAlice.status, 'confirmed');
    assert.equal(resBob.status, 'confirmed');

    const aliceJar = store.runWithProfile('alice', function () { return store.loadSession().jar; });
    const bobJar = store.runWithProfile('bob', function () { return store.loadSession().jar; });
    assert.equal(aliceJar.cookies[0].value, 'TGT-1');
    assert.equal(bobJar.cookies[0].value, 'TGT-2');
    assert.equal(store.loadSession(), null);
  } finally {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('LoginManager：单用户并发淘汰不跨用户取消，达到全局上限返回 429', async function () {
  const blockers = [];
  const manager = createLoginManager({
    maxTasksPerProfile: 1,
    maxGlobalTasks: 2,
    renderQrTerminal: function () { return 'qr'; },
    loginWithWechat: async function (opts) {
      const d = defer();
      blockers.push(d);
      opts.signal.addEventListener('abort', function () {
        d.reject(new CUCError(CODES.CANCELLED, '已取消微信扫码登录'));
      }, { once: true });
      await opts.onQrCode({
        confirmUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=' + blockers.length,
        imageBuffer: Buffer.from('qr'),
        imageMimeType: 'image/jpeg',
        refreshed: false
      });
      return d.promise;
    }
  });

  const store = require('../src/store');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-lm-limit-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  try {
    store.createProfile('alice');
    store.createProfile('bob');
    store.createProfile('carol');

    const tAlice1 = await store.runWithProfile('alice', function () { return manager.startWechatLogin(); });
    const tBob1 = await store.runWithProfile('bob', function () { return manager.startWechatLogin(); });
    assert.equal(manager.getTask(tAlice1.taskId).status, 'pending');
    assert.equal(manager.getTask(tBob1.taskId).status, 'pending');

    // carol 触发全局上限 2，应拒绝而不取消 alice/bob
    assert.throws(function () {
      store.runWithProfile('carol', function () { return manager.startWechatLogin(); });
    }, function (error) {
      return error.status === 429;
    });
    assert.equal(manager.getTask(tAlice1.taskId).status, 'pending');
    assert.equal(manager.getTask(tBob1.taskId).status, 'pending');

    // alice 再开新任务只淘汰 alice 自己的 tAlice1，不影响 bob
    const tAlice2 = await store.runWithProfile('alice', function () { return manager.startWechatLogin(); });
    assert.equal(manager.getTask(tAlice1.taskId).status, 'cancelled');
    assert.equal(manager.getTask(tBob1.taskId).status, 'pending');
    assert.equal(manager.getTask(tAlice2.taskId).status, 'pending');
    manager.dispose();
  } finally {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
