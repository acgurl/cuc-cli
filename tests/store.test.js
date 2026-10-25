'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig, loadSession, configPath, sessionPath } = require('../src/store');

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
