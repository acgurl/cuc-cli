'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TimetableClient } = require('../src/timetable');
const { CookieJar } = require('../src/cookies');

const API = 'https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb/modules/jshkcb/dqxnxq.do';
const SHELL = 'https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb/*default/index.do';

function jsonResponse(url, status, body) {
  return { status: status, url: url, text: async function () { return JSON.stringify(body); } };
}

function scriptedClient(statuses) {
  const calls = [];
  let moduleCalls = 0;
  const client = new TimetableClient(null);
  client.http = {
    getPage: async function () {
      return { status: 200, url: SHELL, html: 'APPID: "4770397878132218"' };
    },
    request: async function (url) {
      calls.push(url);
      if (url.indexOf('/modules/') !== -1) {
        const status = statuses[Math.min(moduleCalls, statuses.length - 1)];
        moduleCalls++;
        return jsonResponse(url, status, { code: '0', datas: { dqxnxq: { rows: [{ DM: '2026-2027-1', MC: '秋季学期' }] } } });
      }
      if (url.indexOf('getAppConfig') !== -1) {
        return jsonResponse(url, 200, { HEADER: { dropMenu: [{ id: 'role-1', text: '本科学生组', active: true }] } });
      }
      if (url.indexOf('changeAppRole') !== -1) {
        return jsonResponse(url, 200, { success: true });
      }
      throw new Error('unexpected request: ' + url);
    }
  };
  return { client: client, calls: calls };
}

test('课表接口 403 时选中应用角色、回写会话并重试', async function () {
  const scripted = scriptedClient([403, 200]);
  let saved = 0;
  scripted.client.onJarChange = function () { saved++; };
  const data = await scripted.client.post('/modules/jshkcb/dqxnxq.do', {}, 'dqxnxq');

  assert.equal(data.rows[0].DM, '2026-2027-1');
  assert.equal(saved, 1);
  assert.ok(scripted.calls[1].indexOf('getAppConfig/wdkb-4770397878132218.do') !== -1);
  assert.ok(scripted.calls[2].indexOf('changeAppRole/wdkb/role-1.do') !== -1);
  assert.equal(scripted.calls[3], API);
});

test('角色选中后仍 403 时报上游错误而不是登录失效', async function () {
  const scripted = scriptedClient([403]);
  await assert.rejects(scripted.client.post('/modules/jshkcb/dqxnxq.do', {}, 'dqxnxq'), function (error) {
    return error.code === 'UPSTREAM_ERROR' && /403/.test(error.message);
  });
  assert.equal(scripted.calls.filter(function (url) { return url.indexOf('/modules/') !== -1; }).length, 2);
});

test('课表会话过期时经统一认证静默重建并重试一次', async function () {
  const loginUrl = 'https://sso.cuc.edu.cn/authserver/login?service=' + encodeURIComponent(SHELL);
  const client = new TimetableClient(null);
  const calls = [];
  let moduleCalls = 0;
  let shellCalls = 0;
  let saved = 0;
  client.onJarChange = function () { saved++; };
  client.http = {
    jar: new CookieJar(),
    request: async function (url) {
      calls.push(url);
      moduleCalls++;
      if (moduleCalls === 1) {
        return jsonResponse(url, 200, { code: '1', loginURL: loginUrl });
      }
      return jsonResponse(url, 200, { code: '0', datas: { dqxnxq: { rows: [{ DM: '2026-2027-1' }] } } });
    },
    getPage: async function (url) {
      shellCalls++;
      assert.equal(url, SHELL);
      return { status: 200, url: SHELL, html: 'APPID: "4770397878132218"' };
    }
  };

  const data = await client.post('/modules/jshkcb/dqxnxq.do', {}, 'dqxnxq');

  assert.equal(data.rows[0].DM, '2026-2027-1');
  assert.equal(calls.length, 2);
  assert.equal(shellCalls, 1);
  assert.equal(saved, 1);
});

test('统一认证也过期时提示重新登录，不再盲目重试', async function () {
  const loginUrl = 'https://sso.cuc.edu.cn/authserver/login?service=' + encodeURIComponent(SHELL);
  const client = new TimetableClient(null);
  let moduleCalls = 0;
  client.http = {
    jar: new CookieJar(),
    request: async function (url) {
      moduleCalls++;
      return jsonResponse(url, 200, { code: '1', loginURL: loginUrl });
    },
    getPage: async function () {
      return { status: 200, url: 'https://sso.cuc.edu.cn/authserver/login', html: '<title>统一身份认证</title>' };
    }
  };

  await assert.rejects(client.post('/modules/jshkcb/dqxnxq.do', {}, 'dqxnxq'), function (error) {
    return error.code === 'AUTH_REQUIRED' && /统一认证会话已过期/.test(error.message);
  });
  assert.equal(moduleCalls, 1);
});

test('学生信息：缺少 *_DISPLAY 字段时回退到名称字段', async function () {
  const client = new TimetableClient(null);
  client.studentId = '209999999999';
  client.http = {
    request: async function (url) {
      assert.ok(url.indexOf('cxxsjbxx') !== -1);
      return jsonResponse(url, 200, {
        code: '0',
        datas: {
          cxxsjbxx: {
            rows: [{
              XH: '209999999999',
              XM: '测试学生',
              YXDM_DISPLAY: '数据科学与智能媒体学院',
              ZYMC: '智能科学与技术',
              BJMC: '2026智能科学与技术2班'
            }]
          }
        }
      });
    }
  };
  const profile = await client.profile();
  assert.deepEqual(profile, {
    studentId: '209999999999',
    name: '测试学生',
    college: '数据科学与智能媒体学院',
    major: '智能科学与技术',
    className: '2026智能科学与技术2班'
  });
});
