'use strict';

const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { CUCError, CODES } = require('./errors');

function promptText(question) {
  return new Promise(function (resolve, reject) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    let settled = false;
    rl.on('SIGINT', function () {
      if (!settled) {
        settled = true;
        rl.close();
        reject(new CUCError(CODES.CANCELLED, '已取消'));
      }
    });
    rl.question(question, function (answer) {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(answer);
    });
  });
}

function promptHidden(question) {
  return new Promise(function (resolve, reject) {
    if (!process.stdin.isTTY) {
      reject(new CUCError(CODES.INVALID_PARAM, '当前不是交互终端，请用 --password-stdin 或环境变量 CUC_PASSWORD 提供密码'));
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    let value = '';
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    function cleanup() {
      stdin.removeListener('data', onData);
      stdin.setRawMode(!!wasRaw);
      stdin.pause();
      process.stdout.write('\n');
    }

    function onData(chunk) {
      const text = String(chunk);
      for (let i = 0; i < text.length; i++) {
        const ch = text.charAt(i);
        if (ch === '\u0003') {
          cleanup();
          reject(new CUCError(CODES.CANCELLED, '已取消'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    }

    stdin.on('data', onData);
  });
}

function isTermux(env, platform) {
  const e = env || process.env;
  const p = platform || process.platform;
  if (p === 'android') return true;
  if (e.TERMUX_VERSION || e.TERMUX_APK_RELEASE) return true;
  return typeof e.PREFIX === 'string' && e.PREFIX.indexOf('com.termux') !== -1;
}

function isWsl(env, platform) {
  const e = env || process.env;
  const p = platform || process.platform;
  return p === 'linux' && Boolean(e.WSL_DISTRO_NAME || e.WSL_INTEROP);
}

function hasGraphicalDisplay(env, platform) {
  const e = env || process.env;
  const p = platform || process.platform;
  if (isTermux(e, p)) return false;
  if (p === 'win32') return true;
  if (p === 'darwin') return !e.SSH_CONNECTION && !e.SSH_TTY;
  return Boolean(e.DISPLAY || e.WAYLAND_DISPLAY);
}

function openCandidates(target, options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const isUrl = opts.isUrl !== undefined ? !!opts.isUrl : /^https?:\/\//i.test(String(target || ''));

  if (isTermux(env, platform)) {
    if (isUrl) {
      return [
        { command: 'termux-open-url', args: [target] },
        { command: 'am', args: ['start', '-a', 'android.intent.action.VIEW', '-d', target] },
        { command: 'termux-open', args: [target] }
      ];
    }
    return [
      { command: 'termux-open', args: [target] },
      { command: 'xdg-open', args: [target] }
    ];
  }

  if (platform === 'win32') {
    return [{ command: 'cmd', args: ['/c', 'start', '', target] }];
  }
  if (platform === 'darwin') {
    return [{ command: 'open', args: [target] }];
  }

  const list = [];
  if (isWsl(env, platform)) {
    list.push({ command: 'wslview', args: [target] });
    list.push({ command: 'cmd.exe', args: ['/c', 'start', '', target] });
  }
  list.push({ command: 'xdg-open', args: [target] });
  return list;
}

function trySpawnDetached(command, args, spawnImpl) {
  const runner = spawnImpl || spawn;
  return new Promise(function (resolve) {
    let settled = false;
    function finish(ok) {
      if (settled) return;
      settled = true;
      resolve(ok);
    }
    let child;
    try {
      child = runner(command, args, { detached: true, stdio: 'ignore' });
    } catch (error) {
      finish(false);
      return;
    }
    if (!child || typeof child.on !== 'function') {
      finish(true);
      return;
    }
    child.on('error', function () { finish(false); });
    child.on('spawn', function () {
      if (typeof child.unref === 'function') child.unref();
      finish(true);
    });
  });
}

async function openTarget(target, options) {
  const opts = options || {};
  const candidates = openCandidates(target, opts);
  for (let i = 0; i < candidates.length; i++) {
    const ok = await trySpawnDetached(candidates[i].command, candidates[i].args, opts.spawn);
    if (ok) return { opened: true, command: candidates[i].command };
  }
  return { opened: false, command: null };
}

function openUrl(url, options) {
  return openTarget(url, Object.assign({}, options || {}, { isUrl: true }));
}

function openFile(filePath, options) {
  return openTarget(filePath, Object.assign({}, options || {}, { isUrl: false }));
}

module.exports = {
  promptText,
  promptHidden,
  openFile,
  openUrl,
  openTarget,
  openCandidates,
  isTermux,
  isWsl,
  hasGraphicalDisplay
};
