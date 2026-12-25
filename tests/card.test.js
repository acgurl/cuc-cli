'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CardClient } = require('../src/card');
const { CookieJar } = require('../src/cookies');

function makeClient(total) {
  const client = new CardClient(null);
  client.context = { openid: 'openid', idserial: 'idserial', publicKey: 'key', typeOptions: {} };
  const calls = [];
  client.postJson = async function (path, body) {
    calls.push(body.pageNumber);
    const start = body.pageNumber * body.pageSize;
    const count = Math.max(0, Math.min(body.pageSize, total - start));
    const rows = [];
    for (let i = 0; i < count; i++) {
      rows.push({ txamt: -100, balance: 10000 - i, txdate: 1767225600000 + i, mername: '测试商户', txname: '消费' });
    }
    return {
      currentPage: body.pageNumber,
      size: count,
      total: total,
      totalpage: total === 0 ? 0 : Math.ceil(total / body.pageSize),
      rows: rows
    };
  };
  return { client: client, calls: calls };
}

test('流水默认取单页', async function () {
  const made = makeClient(13);
  const result = await made.client.transactions({ from: '2026-10-17', to: '2026-10-24', pageSize: 10, all: false });
  assert.deepEqual(made.calls, [0]);
  assert.equal(result.items.length, 10);
  assert.equal(result.all, false);
});

test('流水 all 自动翻页并合并金额', async function () {
  const made = makeClient(13);
  const result = await made.client.transactions({ from: '2026-10-17', to: '2026-10-24', pageSize: 10, all: true });
  assert.deepEqual(made.calls, [0, 1]);
  assert.equal(result.items.length, 13);
  assert.equal(result.total, 13);
  assert.equal(result.totalPages, 2);
  assert.equal(result.fetchedPages, 2);
  assert.equal(result.pageSum, -13);
  assert.equal(result.all, true);
});

test('流水为空时只请求一次且不进入翻页', async function () {
  const made = makeClient(0);
  const result = await made.client.transactions({ from: '2026-10-17', to: '2026-10-24', pageSize: 10, all: true });
  assert.deepEqual(made.calls, [0]);
  assert.equal(result.items.length, 0);
  assert.equal(result.fetchedPages, 0);
});

test('按月汇总流水净额与笔数', async function () {
  const client = new CardClient(null);
  let range = null;
  client.transactions = async function (options) {
    range = options;
    return {
      items: [
        { time: '2026-08-03 10:00:00', amount: -20 },
        { time: '2026-09-01 10:00:00', amount: -5 },
        { time: '2026-09-02 10:00:00', amount: -0.5 },
        { time: '2026-10-01 10:00:00', amount: -10 },
        { time: '2026-10-02 10:00:00', amount: 1.23, title: '消费退款' },
        { time: '2026-10-02 10:00:00', amount: -8, title: '转出' },
        { time: '2026-10-02 10:00:00', amount: 8, title: '充值' },
        { time: '2026-10-02 10:00:00', amount: 8, merchant: '餐补' },
        { time: '2026-07-31 10:00:00', amount: -99 }
      ]
    };
  };
  const result = await client.monthlyTotals(['2026-08', '2026-09', '2026-10']);
  assert.equal(range.from, '2026-08-01');
  assert.equal(range.to, '2026-10-31');
  assert.equal(range.type, 'all');
  assert.equal(range.all, true);
  assert.deepEqual(result.months, [
    { month: '2026-08', amount: 20, count: 1 },
    { month: '2026-09', amount: 5.5, count: 2 },
    { month: '2026-10', amount: 8.77, count: 2 }
  ]);
  assert.equal(result.source, 'transactions');
});

test('上游账单标记来源', async function () {
  const client = new CardClient(null);
  client.context = { openid: 'o', idserial: 'i', publicKey: 'k', typeOptions: {} };
  client.postJson = async function () { return ['0', '1234', '0']; };
  const result = await client.bills(3);
  assert.equal(result.source, 'bills');
  assert.deepEqual(result.months.map(function (item) { return item.amount; }), [0, 12.34, 0]);
});

test('校园卡会话过期时经统一认证重建并重试一次', async function () {
  const client = new CardClient(null);
  let loginCalls = 0;
  let targetCalls = 0;
  let saved = 0;
  client.onJarChange = function () { saved++; };
  client.http = {
    jar: new CookieJar(),
    getPage: async function (url) {
      if (url.indexOf('/casClient/login') !== -1) {
        loginCalls++;
        return { status: 200, url: 'https://pcard.cuc.edu.cn/servicehall/index', html: '<html>ok</html>' };
      }
      targetCalls++;
      if (targetCalls === 1) {
        return { status: 200, url: 'https://sso.cuc.edu.cn/authserver/login?service=x', html: '<title>统一身份认证</title>' };
      }
      return { status: 200, url: url, html: '<html>ok</html>' };
    }
  };

  const page = await client.fetchPage('/ykt/myaccount?code=5');

  assert.equal(page.status, 200);
  assert.equal(loginCalls, 1);
  assert.equal(targetCalls, 2);
  assert.equal(saved, 1);
});

test('统一认证过期时校园卡直接报登录失效', async function () {
  const client = new CardClient(null);
  client.http = {
    jar: new CookieJar(),
    getPage: async function (url) {
      return { status: 200, url: 'https://sso.cuc.edu.cn/authserver/login?service=x', html: '<title>统一身份认证</title>' };
    }
  };

  await assert.rejects(client.fetchPage('/ykt/myaccount?code=5'), function (error) {
    return error.code === 'AUTH_REQUIRED' && /统一认证会话已过期/.test(error.message);
  });
});

test('指定页码且 all 时从该页取到末页', async function () {
  const made = makeClient(13);
  const result = await made.client.transactions({ from: '2026-10-17', to: '2026-10-24', pageSize: 10, page: 2, all: true });
  assert.deepEqual(made.calls, [1]);
  assert.equal(result.items.length, 3);
  assert.equal(result.fetchedPages, 1);
});
