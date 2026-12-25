'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { CUCError, CODES } = require('./errors');
const { captureSiteCookies } = require('./auth/browser');
const { OpacClient, SEARCH_URL, AUTH_MESSAGE } = require('./library-opac');
const { homeDir, ensureHome, loadOpacCookies, saveOpacCookies, withProfileLock } = require('./store');
const { sleep } = require('./util');
const { CookieJar } = require('./cookies');

const LOCK_STALE_MS = 120000;
const REFRESH_TIMEOUT_MS = 60000;

function opacAutoAuthEnabled() {
  const value = String(process.env.CUC_OPAC_AUTO_AUTH || '').toLowerCase();
  return value !== '0' && value !== 'false';
}

function isOpacAuthError(error) {
  return !!error && error.code === CODES.UNSUPPORTED && error.message === AUTH_MESSAGE;
}

function lockPath() {
  return path.join(homeDir(), 'opac-auth.lock');
}

async function acquireLock(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  ensureHome();
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockPath(), 'wx', 0o600);
      try {
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
      } finally {
        fs.closeSync(fd);
      }
      return { path: lockPath() };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const stat = fs.statSync(lockPath());
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(lockPath());
          continue;
        }
      } catch (ignore) {
        // 锁文件可能刚被其他进程释放
      }
      await sleep(500);
    }
  }
  return null;
}

function releaseLock(lock) {
  try {
    fs.unlinkSync(lock.path);
  } catch (error) {
    // 已被其他进程清理
  }
}

async function waitForFreshCookies(startedAt, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const stored = loadOpacCookies();
      if (stored && stored.updatedAt) {
        const time = Date.parse(stored.updatedAt);
        if (Number.isFinite(time) && time >= startedAt - 1000) return stored;
      }
    } catch (error) {
      // 另一个进程可能正在写入，继续等待
    }
    await sleep(500);
  }
  return null;
}

async function verifyOpacCookies(jar) {
  const client = new OpacClient({ jar: jar });
  await client.search({ keyword: '传播学', field: 'all', page: 1, size: 1 });
}

async function refreshOpacCookies(options) {
  return withProfileLock('opac', async function () {
    const opts = options || {};
    const capture = opts.capture || captureSiteCookies;
    const verify = opts.verify || verifyOpacCookies;
    const notify = opts.onStatus || function () {};
    const startedAt = Date.now();
    const deadline = startedAt + (opts.waitTimeoutMs || REFRESH_TIMEOUT_MS);

    while (Date.now() < deadline) {
      const lock = await acquireLock(Math.min(5000, deadline - Date.now()));
      if (lock) {
        try {
          const captured = await capture({
            url: SEARCH_URL,
            host: 'lib.cuc.edu.cn',
            headless: opts.headless !== false,
            keep: !!opts.keep,
            cdpUrl: opts.cdpUrl,
            waitForCookies: ['wengine_new_ticket', 'JSESSIONID'],
            settleMs: opts.settleMs === undefined ? 1000 : opts.settleMs,
            timeoutMs: opts.timeoutMs || 30000,
            onStatus: notify
          });
          await verify(captured.jar);
          const saved = saveOpacCookies(captured.jar);
          return { jar: captured.jar, updatedAt: saved.updatedAt };
        } finally {
          releaseLock(lock);
        }
      }

      const fresh = await waitForFreshCookies(startedAt, Math.min(5000, deadline - Date.now()));
      if (fresh) return fresh;
    }

    throw new CUCError(CODES.TIMEOUT, '馆藏检索 Cookie 刷新超时，请稍后重试');
  });
}

async function withOpacAutoAuth(run, options) {
  const opts = options || {};
  const load = opts.loadCookies || loadOpacCookies;
  const refresh = opts.refresh || refreshOpacCookies;
  let stored = null;
  try {
    stored = load();
  } catch (error) {
    if (!opacAutoAuthEnabled()) throw error;
  }

  function clientFor(jar) {
    if (!opts.readerJar) return new OpacClient({ jar: jar });
    // 临时组合当前 profile 的统一认证和馆藏 Cookie，不把 CAS 凭据写进 OPAC 文件。
    const combined = new CookieJar(opts.readerJar.toJSON());
    combined.clear('lib.cuc.edu.cn');
    if (jar) {
      for (const cookie of jar.toJSON()) {
        if (cookie.domain === 'lib.cuc.edu.cn') combined.add(cookie);
      }
    }
    return new OpacClient({ jar: combined });
  }

  try {
    return await run(clientFor(stored ? stored.jar : null));
  } catch (error) {
    if (!isOpacAuthError(error) || !opacAutoAuthEnabled()) throw error;
    if (opts.onStatus) opts.onStatus('馆藏检索 Cookie 已失效，正在后台刷新…');
    const { readerJar, ...refreshOptions } = opts;
    const refreshed = await refresh(refreshOptions);
    const jar = refreshed && refreshed.jar ? refreshed.jar : refreshed;
    return run(clientFor(jar));
  }
}

module.exports = {
  opacAutoAuthEnabled,
  isOpacAuthError,
  refreshOpacCookies,
  withOpacAutoAuth
};
