'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LibraryClient,
  ENGINE_IDS,
  matchesDatabaseType,
  matchesDatabaseSearch,
  mergeDatabaseRaw
} = require('../src/library');
const {
  normalizeDatabase,
  normalizeDatabaseDetail,
  normalizeNewsItem,
  normalizeLibraryStatus,
  normalizeRatio
} = require('../src/normalize/library');
const { ratioText, listText } = require('../src/commands/library');

function response(status, body, url) {
  return {
    status: status,
    url: url,
    headers: { get: function () { return null; } },
    text: async function () { return typeof body === 'string' ? body : JSON.stringify(body); }
  };
}

function databaseRow(overrides) {
  return Object.assign({
    id: 6,
    dbName: 'CNKI中国知网',
    dbAliases: 'CNKI/知网',
    languagesNames: '中文',
    procurementModesNames: '已购',
    resTypeNames: '期刊,学位论文',
    disciplineNames: '人文社科,理工',
    trialStatus: 0,
    newSign: 1,
    click: 273314,
    dbLogo: '/db/uploads/logo.jpg'
  }, overrides || {});
}

test('数据库列表字段归一化', function () {
  const item = normalizeDatabase(databaseRow());
  assert.equal(item.id, 6);
  assert.equal(item.name, 'CNKI中国知网');
  assert.deepEqual(item.aliases, ['CNKI/知网']);
  assert.deepEqual(item.languages, ['中文']);
  assert.deepEqual(item.procurement, ['已购']);
  assert.equal(item.isTrial, false);
  assert.deepEqual(item.resourceTypes, ['期刊', '学位论文']);
  assert.equal(item.clicks, 273314);
  assert.equal(item.logo, 'https://ilib.cuc.edu.cn/db/uploads/logo.jpg');
  assert.equal(item.url, 'https://ilib.cuc.edu.cn/db/detail?id=6');

  const trial = normalizeDatabase(databaseRow({
    id: 160,
    trialStatus: 1,
    procurementModesNames: '试用',
    trialStartTime: '2026-09-28 00:00:00',
    trialEndTime: '2027-01-31 00:00:00'
  }));
  assert.equal(trial.isTrial, true);
  assert.equal(trial.trialStart, '2026-09-28');
  assert.equal(trial.trialEnd, '2027-01-31');
});

test('数据库详情正文与访问入口归一化', function () {
  const detail = normalizeDatabaseDetail({
    id: 6,
    dbName: 'CNKI中国知网',
    dbIntro: {
      dbIntro: '<p>数据库简介</p>',
      importantNotification: '<p>重要通知</p>',
      instructions: '<p>使用说明</p>'
    },
    insertTime: '2025-05-06 10:39:35',
    updateTime: '2025-11-25 14:06:47.0'
  }, [
    { title: '第二个入口', dbUrl: 'https://example.com/b', type: 0, sortNum: 2 },
    { title: '统一入口', dbUrl: 'https://elib.cuc.edu.cn/go?id=1', type: 0, sortNum: 1 },
    { title: '无效入口', dbUrl: '', type: 0, sortNum: 3 }
  ]);
  assert.equal(detail.intro, '数据库简介');
  assert.equal(detail.importantNotice, '重要通知');
  assert.equal(detail.instructions, '使用说明');
  assert.equal(detail.createdAt, '2025-05-06 10:39');
  assert.equal(detail.updatedAt, '2025-11-25 14:06');
  assert.deepEqual(detail.accessUrls.map(function (item) { return item.title; }), ['统一入口', '第二个入口']);
});

test('新闻条目字段归一化', function () {
  const item = normalizeNewsItem({
    101: { value: 'https://mp.weixin.qq.com/s/abc' },
    102: { value: '新闻标题' },
    103: { value: '中传大阅城' },
    104: { value: '2026-10-20 10:00' },
    105: { value: '/imgs/cover.jpg' }
  });
  assert.equal(item.title, '新闻标题');
  assert.equal(item.url, 'https://mp.weixin.qq.com/s/abc');
  assert.equal(item.account, '中传大阅城');
  assert.equal(item.publishedAt, '2026-10-20 10:00');
  assert.equal(item.cover, 'https://ilib.cuc.edu.cn/imgs/cover.jpg');
});

test('图书馆实时状态归一化', function () {
  assert.deepEqual(normalizeRatio('642/1214'), { current: 642, total: 1214 });
  assert.deepEqual(normalizeRatio({ current: '123', total: '3028' }), { current: 123, total: 3028 });
  assert.equal(normalizeRatio('bad'), null);
  const status = normalizeLibraryStatus({
    inLibrary: '642/1214',
    seats: { current: 123, total: 3028 },
    temperature: '22.57',
    unreadMessages: 0,
    errors: {}
  });
  assert.deepEqual(status.inLibrary, { current: 642, total: 1214 });
  assert.deepEqual(status.seats, { current: 123, total: 3028 });
  assert.equal(status.temperature, 22.57);
  assert.equal(status.unreadMessages, 0);
});

test('LibraryClient 汇总实时状态', async function () {
  const client = new LibraryClient();
  const urls = [];
  client.http = {
    request: async function (url) {
      urls.push(url);
      if (url.indexOf(ENGINE_IDS.inLibrary) !== -1) {
        return response(200, { code: 1, data: { datas: { datas: [{ 1: { value: '642/1214' } }] } } }, url);
      }
      if (url.indexOf(ENGINE_IDS.seats) !== -1) {
        return response(200, { code: 1, data: { datas: { datas: [{ 1: { value: '123/3028' } }] } } }, url);
      }
      if (url.indexOf('/app/zcwlw/avg-temperature') !== -1) {
        return response(200, { code: 1, data: { results: [{ fields: [{ key: '平均温度', value: '22.57' }] }] } }, url);
      }
      return response(200, { code: 1, data: { results: [{ fields: [{ key: '未读消息总数', value: 0 }] }] } }, url);
    }
  };

  const status = await client.status();
  assert.deepEqual(status.inLibrary, { current: 642, total: 1214 });
  assert.deepEqual(status.seats, { current: 123, total: 3028 });
  assert.equal(status.temperature, 22.57);
  assert.equal(status.unreadMessages, 0);
  assert.deepEqual(status.errors, {});
  assert.equal(urls.length, 4);
});

test('实时状态部分接口失败时返回其余数据', async function () {
  const client = new LibraryClient();
  client.http = {
    request: async function (url) {
      if (url.indexOf(ENGINE_IDS.inLibrary) !== -1) {
        return response(200, { code: 0, message: '接口请求错误' }, url);
      }
      if (url.indexOf(ENGINE_IDS.seats) !== -1) {
        return response(200, { code: 1, data: { datas: { datas: [{ 1: { value: '123/3028' } }] } } }, url);
      }
      if (url.indexOf('/app/zcwlw/avg-temperature') !== -1) {
        return response(200, { code: 1, data: { results: [{ fields: [{ key: '平均温度', value: 22 }] }] } }, url);
      }
      return response(200, { code: 1, data: { results: [{ fields: [{ key: '未读消息总数', value: 1 }] }] } }, url);
    }
  };

  const status = await client.status();
  assert.equal(status.inLibrary, null);
  assert.deepEqual(status.seats, { current: 123, total: 3028 });
  assert.equal(status.errors.inLibrary, '接口请求错误');
});

test('库表过滤、检索与分页', async function () {
  const client = new LibraryClient();
  let calls = 0;
  client.http = {
    request: async function (url) {
      calls++;
      return response(200, {
        code: 1000,
        data: [
          databaseRow({ id: 6, dbName: 'CNKI中国知网', dbAliases: 'CNKI/知网' }),
          databaseRow({ id: 32, dbName: 'Web of Science', dbAliases: 'WoS', languagesNames: '外文' }),
          databaseRow({ id: 160, dbName: '51CTO学堂', dbAliases: '', languagesNames: '中文', trialStatus: 1, procurementModesNames: '试用' })
        ]
      }, url);
    }
  };

  assert.ok(matchesDatabaseType({ languages: ['中文'], isTrial: false }, 'chinese'));
  assert.ok(matchesDatabaseSearch({ id: 6, name: 'CNKI', aliases: ['知网'], languages: [], procurement: [], resourceTypes: [], disciplines: [] }, '知网'));

  const trial = await client.databases({ type: 'trial' });
  assert.equal(trial.total, 1);
  assert.equal(trial.items[0].id, 160);

  const searched = await client.databases({ search: '知网' });
  assert.equal(searched.total, 1);
  assert.equal(searched.items[0].id, 6);

  const chinese = await client.databases({ type: 'chinese', page: 2, size: 1 });
  assert.equal(chinese.total, 2);
  assert.equal(chinese.items[0].id, 160);
  assert.equal(calls, 1);
});

test('数据库详情合并库表元数据与访问入口', async function () {
  const client = new LibraryClient();
  client.http = {
    request: async function (url) {
      if (url.indexOf('/db/api/newDbsList') !== -1) {
        return response(200, { code: 1000, data: [databaseRow()] }, url);
      }
      if (url.indexOf('/db/api/getDbById') !== -1) {
        return response(200, { code: 1000, data: { id: 6, dbName: 'CNKI中国知网', dbIntro: { dbIntro: '<p>简介</p>' } } }, url);
      }
      return response(200, {
        code: 1000,
        data: [{ title: '校内外统一访问入口', dbUrl: 'https://elib.cuc.edu.cn/go?id=1', type: 0, sortNum: 1 }]
      }, url);
    }
  };

  const detail = await client.database(6);
  assert.deepEqual(detail.languages, ['中文']);
  assert.deepEqual(detail.procurement, ['已购']);
  assert.equal(detail.intro, '简介');
  assert.equal(detail.accessUrls.length, 1);
  assert.deepEqual(detail.warnings, []);
});

test('访问入口失败时保留数据库详情并返回警告', async function () {
  const client = new LibraryClient();
  client.http = {
    request: async function (url) {
      if (url.indexOf('/db/api/newDbsList') !== -1) {
        return response(200, { code: 1000, data: [databaseRow()] }, url);
      }
      if (url.indexOf('/db/api/getDbById') !== -1) {
        return response(200, { code: 1000, data: { id: 6, dbName: 'CNKI中国知网' } }, url);
      }
      return response(500, { message: '接口请求错误' }, url);
    }
  };
  const detail = await client.database(6);
  assert.equal(detail.name, 'CNKI中国知网');
  assert.equal(detail.accessUrls.length, 0);
  assert.match(detail.warnings[0], /访问入口读取失败/);
});

test('新闻分页参数与结果归一化', async function () {
  const client = new LibraryClient();
  let requested = null;
  client.http = {
    request: async function (url) {
      requested = url;
      return response(200, {
        code: 1,
        data: {
          datas: {
            datas: [{ 102: { value: '标题' }, 104: { value: '2026-10-20 10:00' } }],
            totalRecords: 1361,
            totalPage: 137,
            pageNum: 2
          }
        }
      }, url);
    }
  };

  const data = await client.news({ page: 2, size: 5 });
  assert.match(requested, /e=c76e2c123a1a0311ef28b098df0b9aa9dda0/);
  assert.match(requested, /ap=5/);
  assert.match(requested, /p2=5/);
  assert.match(requested, /p=2/);
  assert.equal(data.items.length, 1);
  assert.equal(data.total, 1361);
  assert.equal(data.page, 2);
  assert.equal(data.totalPages, 137);
});

test('上游错误码转换为 CUCError', async function () {
  const client = new LibraryClient();
  client.http = {
    request: async function (url) {
      return response(200, { code: 0, message: '接口请求错误' }, url);
    }
  };
  await assert.rejects(client.status(), function (error) {
    return error.code === 'UPSTREAM_ERROR' && error.message === '接口请求错误';
  });
});

test('合并库表数据时优先保留详情中的非空字段', function () {
  const merged = mergeDatabaseRaw(
    { id: 6, dbName: 'CNKI', languagesNames: '', resTypeNames: '' },
    { id: 6, dbName: '旧名称', languagesNames: '中文', resTypeNames: '期刊' }
  );
  assert.equal(merged.dbName, 'CNKI');
  assert.equal(merged.languagesNames, '中文');
  assert.equal(merged.resTypeNames, '期刊');
});

test('CLI 展示辅助函数', function () {
  assert.equal(ratioText({ current: 642, total: 1214 }), '642/1214');
  assert.equal(ratioText(null), '-');
  assert.equal(listText(['中文', '外文']), '中文/外文');
  assert.equal(listText(['a', 'b', 'c'], 2), 'a/b…');
  assert.equal(listText([]), '-');
});
