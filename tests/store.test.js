'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  loadConfig, loadSession, configPath, sessionPath,
  opacPath, loadOpacCookies, saveOpacCookies, clearOpacCookies,
  mailPath, loadMailSession, saveMailSession, clearMailSession
} = require('../src/store');
const { CookieJar } = require('../src/cookies');

function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-store-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  try {
    fn(home);
  } finally {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('缺失配置与会话返回空值', function () {
  withHome(function () {
    assert.deepEqual(loadConfig(), {});
    assert.equal(loadSession(), null);
  });
});

test('损坏的会话文件给出明确错误而不是静默登出', function () {
  withHome(function () {
    fs.writeFileSync(sessionPath(), '{ not json', 'utf8');
    assert.throws(loadSession, function (error) {
      return error.code === 'INTERNAL' && /配置文件格式错误/.test(error.message) && error.message.includes('session.json');
    });
  });
});

test('损坏的配置文件给出明确错误', function () {
  withHome(function () {
    fs.writeFileSync(configPath(), '', 'utf8');
    assert.throws(loadConfig, function (error) {
      return error.code === 'INTERNAL' && /配置文件格式错误/.test(error.message) && error.message.includes('config.json');
    });
  });
});

test('旧会话文件中的明文账号与令牌用户名在加载时脱敏并回写', function () {
  withHome(function () {
    const jar = new CookieJar();
    jar.add({ name: 'CASTGC', value: 'TGT', domain: 'sso.cuc.edu.cn', hostOnly: true, path: '/', secure: true, httpOnly: true, expires: null });
    fs.writeFileSync(sessionPath(), JSON.stringify({
      version: 1,
      source: 'password',
      username: '209999999999',
      updatedAt: '2026-10-27T00:00:00.000Z',
      tokens: { activity: { access: 'a', refresh: 'r', username: '209999999999' } },
      cookies: jar.toJSON()
    }), 'utf8');

    const session = loadSession();
    assert.equal(session.username, '2099******99');
    assert.equal(session.tokens.activity.username, undefined);

    const saved = JSON.parse(fs.readFileSync(sessionPath(), 'utf8'));
    assert.equal(saved.username, '2099******99');
    assert.equal(saved.tokens.activity.username, undefined);
  });
});

test('馆藏检索 Cookie 独立保存与清除', function () {
  withHome(function () {
    assert.equal(loadOpacCookies(), null);
    const jar = new CookieJar();
    jar.add({
      name: 'wengine_new_ticket',
      value: 'ticket',
      domain: 'lib.cuc.edu.cn',
      hostOnly: true,
      path: '/',
      expires: null
    });
    const saved = saveOpacCookies(jar);
    assert.equal(saved.version, 1);
    assert.ok(saved.updatedAt);
    assert.ok(fs.existsSync(opacPath()));

    const loaded = loadOpacCookies();
    assert.ok(loaded);
    assert.equal(loaded.jar.cookies.length, 1);
    assert.equal(loaded.jar.cookies[0].name, 'wengine_new_ticket');
    assert.equal(loaded.updatedAt, saved.updatedAt);

    assert.equal(clearOpacCookies(), true);
    assert.equal(loadOpacCookies(), null);
    assert.equal(clearOpacCookies(), false);
  });
});

test('损坏的馆藏检索 Cookie 文件提示重新 auth', function () {
  withHome(function () {
    fs.writeFileSync(opacPath(), '{ not json', 'utf8');
    assert.throws(loadOpacCookies, /Cookie 文件损坏，请运行 cuc lib book auth/);
  });
});

test('校内邮箱会话独立保存、脱敏与清除', function () {
  withHome(function () {
    assert.equal(loadMailSession(), null);
    const jar = new CookieJar();
    jar.add({
      name: 'Coremail.sid',
      value: 'FAKE_SID_TOKEN',
      domain: 'mail.qiye.163.com',
      hostOnly: true,
      path: '/',
      expires: null
    });
    const saved = saveMailSession(jar, {
      source: 'sms',
      email: '209999999999@mails.cuc.edu.cn',
      origin: 'https://mail.qiye.163.com',
      sid: 'FAKE_SID_TOKEN'
    });
    assert.equal(saved.version, 1);
    assert.equal(saved.email, '20***@mails.cuc.edu.cn');
    assert.ok(fs.existsSync(mailPath()));

    const raw = JSON.parse(fs.readFileSync(mailPath(), 'utf8'));
    assert.equal(raw.email, '20***@mails.cuc.edu.cn');

    const loaded = loadMailSession();
    assert.ok(loaded);
    assert.equal(loaded.source, 'sms');
    assert.equal(loaded.email, '20***@mails.cuc.edu.cn');
    assert.equal(loaded.origin, 'https://mail.qiye.163.com');
    assert.equal(loaded.sid, 'FAKE_SID_TOKEN');
    assert.equal(loaded.jar.cookies.length, 1);

    assert.equal(clearMailSession(), true);
    assert.equal(loadMailSession(), null);
    assert.equal(clearMailSession(), false);
  });
});

test('损坏的校内邮箱会话文件提示重新 auth', function () {
  withHome(function () {
    fs.writeFileSync(mailPath(), '{ not json', 'utf8');
    assert.throws(loadMailSession, /校内邮箱会话文件损坏，请运行 cuc mail auth/);
  });
});
