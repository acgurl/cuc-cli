'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'bin', 'cuc.js');

function run(args, home) {
  const env = Object.assign({}, process.env, {
    CUC_CLI_HOME: home,
    NO_COLOR: '1'
  });
  try {
    const stdout = execFileSync(process.execPath, [CLI].concat(args), {
      encoding: 'utf8',
      env: env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { code: 0, stdout: stdout, stderr: '' };
  } catch (error) {
    return {
      code: typeof error.status === 'number' ? error.status : 1,
      stdout: String(error.stdout || ''),
      stderr: String(error.stderr || '')
    };
  }
}

test('CLI 冒烟：版本、总帮助与子命令帮助', function () {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-smoke-'));
  try {
    assert.equal(run(['--version'], home).stdout, 'cuc-cli 0.1.0\n');

    const help = run(['--help'], home);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /用法：cuc <命令> \[选项\]/);
    assert.match(help.stdout, /访客门户/);

    const timetable = run(['tt'], home);
    assert.equal(timetable.code, 0);
    assert.match(timetable.stdout, /课表命令/);

    const jw = run(['jw'], home);
    assert.equal(jw.code, 0);
    assert.match(jw.stdout, /教务命令/);

    const card = run(['card'], home);
    assert.equal(card.code, 0);
    assert.match(card.stdout, /校园卡命令/);

    const activity = run(['activity'], home);
    assert.equal(activity.code, 0);
    assert.match(activity.stdout, /活动平台命令/);

    const message = run(['msg'], home);
    assert.equal(message.code, 0);
    assert.match(message.stdout, /消息中心命令/);

    const visitor = run(['visitor'], home);
    assert.equal(visitor.code, 0);
    assert.match(visitor.stdout, /访客门户命令/);

    const lms = run(['lms'], home);
    assert.equal(lms.code, 0);
    assert.match(lms.stdout, /畅课命令/);

    const notice = run(['notice'], home);
    assert.equal(notice.code, 0);
    assert.match(notice.stdout, /校园公告命令/);

    const portal = run(['portal'], home);
    assert.equal(portal.code, 0);
    assert.match(portal.stdout, /信息门户命令/);

    const qrcode = run(['qrcode'], home);
    assert.equal(qrcode.code, 0);
    assert.match(qrcode.stdout, /校园身份二维码命令/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('CLI 冒烟：未登录状态与未知命令退出码', function () {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-cli-smoke-'));
  try {
    const status = run(['status', '--json'], home);
    assert.equal(status.code, 0);
    assert.deepEqual(JSON.parse(status.stdout), { loggedIn: false, profileName: 'default' });

    const profileHelp = run(['profile'], home);
    assert.equal(profileHelp.code, 0);
    assert.match(profileHelp.stdout, /多用户配置管理命令/);

    const created = run(['profile', 'create', 'alice', '--json'], home);
    assert.equal(created.code, 0);
    assert.deepEqual(JSON.parse(created.stdout), { created: true, name: 'alice', active: false });

    const switched = run(['profile', 'use', 'alice', '--json'], home);
    assert.equal(switched.code, 0);
    assert.deepEqual(JSON.parse(switched.stdout), { switched: true, active: 'alice' });

    const aliceStatus = run(['status', '--json'], home);
    assert.equal(aliceStatus.code, 0);
    assert.deepEqual(JSON.parse(aliceStatus.stdout), { loggedIn: false, profileName: 'alice' });

    const overrideStatus = run(['status', '--profile', 'default', '--json'], home);
    assert.equal(overrideStatus.code, 0);
    assert.deepEqual(JSON.parse(overrideStatus.stdout), { loggedIn: false, profileName: 'default' });

    const unknown = run(['nope'], home);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /未知命令：nope/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
