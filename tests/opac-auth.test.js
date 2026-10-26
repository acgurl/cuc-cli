'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  opacAutoAuthEnabled,
  isOpacAuthError,
  withOpacAutoAuth,
  refreshOpacCookies
} = require('../src/opac-auth');
const { AUTH_MESSAGE } = require('../src/library-opac');
const { CUCError, CODES } = require('../src/errors');
const { CookieJar } = require('../src/cookies');
const { loadOpacCookies } = require('../src/store');

async function withEnv(value, fn) {
  const previous = process.env.CUC_OPAC_AUTO_AUTH;
  if (value === undefined) delete process.env.CUC_OPAC_AUTO_AUTH;
  else process.env.CUC_OPAC_AUTO_AUTH = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.CUC_OPAC_AUTO_AUTH;
    else process.env.CUC_OPAC_AUTO_AUTH = previous;
  }
}

async function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-opac-auth-'));
  const previous = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = home;
  try {
    return await fn(home);
  } finally {
    if (previous === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('自动刷新开关与鉴权错误判断', async function () {
  await withEnv(undefined, function () { assert.equal(opacAutoAuthEnabled(), true); });
  await withEnv('1', function () { assert.equal(opacAutoAuthEnabled(), true); });
  await withEnv('0', function () { assert.equal(opacAutoAuthEnabled(), false); });
  await withEnv('false', function () { assert.equal(opacAutoAuthEnabled(), false); });
  await withEnv('FALSE', function () { assert.equal(opacAutoAuthEnabled(), false); });
  assert.equal(isOpacAuthError(new CUCError(CODES.UNSUPPORTED, AUTH_MESSAGE)), true);
  assert.equal(isOpacAuthError(new CUCError(CODES.UNSUPPORTED, '其他错误')), false);
  assert.equal(isOpacAuthError(new CUCError(CODES.UPSTREAM_ERROR, AUTH_MESSAGE)), false);
});

test('首次请求遇到 WAF 后刷新一次并重试', async function () {
  const firstJar = { name: 'old' };
  let refreshed = false;
  const result = await withOpacAutoAuth(async function (client) {
    if (!refreshed) {
      refreshed = true;
      assert.equal(client.http.jar, firstJar);
      throw new CUCError(CODES.UNSUPPORTED, AUTH_MESSAGE);
    }
    assert.deepEqual(client.http.jar, { name: 'new' });
    return 'ok';
  }, {
    loadCookies: function () { return { jar: firstJar }; },
    refresh: async function () { return { jar: { name: 'new' } }; }
  });
  assert.equal(result, 'ok');
  assert.equal(refreshed, true);
});

test('自动刷新关闭或非鉴权错误时不重试', async function () {
  let refreshCalls = 0;
  await assert.rejects(withOpacAutoAuth(async function () {
    throw new CUCError(CODES.UNSUPPORTED, AUTH_MESSAGE);
  }, {
    loadCookies: function () { return null; },
    refresh: async function () { refreshCalls++; return { jar: {} }; }
  }), function (error) { return error.message === AUTH_MESSAGE; });
  assert.equal(refreshCalls, 1);

  await withEnv('0', async function () {
    let calls = 0;
    await assert.rejects(withOpacAutoAuth(async function () {
      throw new CUCError(CODES.UNSUPPORTED, AUTH_MESSAGE);
    }, {
      loadCookies: function () { return null; },
      refresh: async function () { calls++; return { jar: {} }; }
    }), function (error) { return error.message === AUTH_MESSAGE; });
    assert.equal(calls, 0);
  });

  let calls = 0;
  await assert.rejects(withOpacAutoAuth(async function () {
    throw new CUCError(CODES.UPSTREAM_ERROR, '上游错误');
  }, {
    loadCookies: function () { return null; },
    refresh: async function () { calls++; return { jar: {} }; }
  }), /上游错误/);
  assert.equal(calls, 0);
});

test('损坏的本地 Cookie 文件会触发一次刷新', async function () {
  let refreshed = false;
  const result = await withOpacAutoAuth(async function () {
    if (!refreshed) {
      refreshed = true;
      throw new CUCError(CODES.UNSUPPORTED, AUTH_MESSAGE);
    }
    return 'ok';
  }, {
    loadCookies: function () { throw new Error('bad json'); },
    refresh: async function () { return { jar: { name: 'new' } }; }
  });
  assert.equal(result, 'ok');
});

test('refreshOpacCookies 保存 Cookie 并清理锁文件', async function () {
  await withHome(async function (home) {
    const jar = new CookieJar();
    jar.add({
      name: 'wengine_new_ticket',
      value: 'ticket',
      domain: 'lib.cuc.edu.cn',
      hostOnly: true,
      path: '/',
      expires: null
    });
    const result = await refreshOpacCookies({
      headless: true,
      capture: async function () { return { jar: jar }; },
      verify: async function () {}
    });
    assert.equal(result.jar.cookies.length, 1);
    assert.ok(result.updatedAt);
    assert.equal(loadOpacCookies().jar.cookies.length, 1);
    assert.equal(fs.existsSync(path.join(home, 'opac-auth.lock')), false);
  });
});
