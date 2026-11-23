'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  isTermux,
  isWsl,
  hasGraphicalDisplay,
  openCandidates,
  openUrl,
  openFile
} = require('../src/prompt');

test('环境检测：Termux、WSL 与图形桌面', function () {
  assert.equal(isTermux({ TERMUX_VERSION: '0.118.0' }, 'linux'), true);
  assert.equal(isTermux({ PREFIX: '/data/data/com.termux/files/usr' }, 'linux'), true);
  assert.equal(isTermux({}, 'android'), true);
  assert.equal(isTermux({}, 'linux'), false);

  assert.equal(isWsl({ WSL_DISTRO_NAME: 'Ubuntu' }, 'linux'), true);
  assert.equal(isWsl({ WSL_DISTRO_NAME: 'Ubuntu' }, 'win32'), false);

  assert.equal(hasGraphicalDisplay({ TERMUX_VERSION: '0.118.0', DISPLAY: ':0' }, 'linux'), false);
  assert.equal(hasGraphicalDisplay({}, 'linux'), false);
  assert.equal(hasGraphicalDisplay({ DISPLAY: ':0' }, 'linux'), true);
  assert.equal(hasGraphicalDisplay({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux'), true);
  assert.equal(hasGraphicalDisplay({}, 'win32'), true);
  assert.equal(hasGraphicalDisplay({}, 'darwin'), true);
  assert.equal(hasGraphicalDisplay({ SSH_TTY: '/dev/ttys001' }, 'darwin'), false);
});

test('打开命令候选链：Termux 优先 termux-open-url 与 am start', function () {
  const urlList = openCandidates('http://127.0.0.1:9999/s/tok', {
    env: { TERMUX_VERSION: '0.118.0' },
    platform: 'linux'
  });
  assert.deepEqual(urlList.map(function (item) { return item.command; }), ['termux-open-url', 'am', 'termux-open']);
  assert.deepEqual(urlList[1].args, ['start', '-a', 'android.intent.action.VIEW', '-d', 'http://127.0.0.1:9999/s/tok']);

  const fileList = openCandidates('/tmp/captcha.png', {
    env: { TERMUX_VERSION: '0.118.0' },
    platform: 'linux'
  });
  assert.deepEqual(fileList.map(function (item) { return item.command; }), ['termux-open', 'xdg-open']);

  const wslList = openCandidates('http://127.0.0.1:9999/s/tok', {
    env: { WSL_DISTRO_NAME: 'Ubuntu' },
    platform: 'linux'
  });
  assert.deepEqual(wslList.map(function (item) { return item.command; }), ['wslview', 'cmd.exe', 'xdg-open']);

  assert.equal(openCandidates('http://127.0.0.1:1/a', { env: {}, platform: 'win32' })[0].command, 'cmd');
  assert.equal(openCandidates('http://127.0.0.1:1/a', { env: {}, platform: 'darwin' })[0].command, 'open');
});

test('openUrl 与 openFile：命令失败时顺序回退且不抛出未捕获错误', async function () {
  const tried = [];
  function fakeSpawn(cmd) {
    tried.push(cmd);
    const emitter = new EventEmitter();
    emitter.unref = function () {};
    process.nextTick(function () {
      if (cmd === 'am') emitter.emit('spawn');
      else emitter.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });
    return emitter;
  }

  const ok = await openUrl('http://127.0.0.1:8888/s/abc', {
    env: { TERMUX_VERSION: '0.118.0' },
    platform: 'linux',
    spawn: fakeSpawn
  });
  assert.deepEqual(tried, ['termux-open-url', 'am']);
  assert.deepEqual(ok, { opened: true, command: 'am' });

  const fail = await openFile('/tmp/x.png', {
    env: {},
    platform: 'linux',
    spawn: function () {
      const emitter = new EventEmitter();
      process.nextTick(function () { emitter.emit('error', new Error('ENOENT')); });
      return emitter;
    }
  });
  assert.deepEqual(fail, { opened: false, command: null });
});
