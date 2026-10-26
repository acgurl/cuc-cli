'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  OpacClient,
  FIELD_MAP,
  AUTH_MESSAGE,
  looksLikeChallenge
} = require('../src/library-opac');
const {
  parseOpacDetailHtml,
  normalizeOpacDetail,
  normalizeOpacBook
} = require('../src/normalize/library');
const { toHostJar } = require('../src/auth/browser');
const { bookAvailability } = require('../src/commands/library');

const DETAIL_HTML = `
<div class="col-md-3 col-sm-3">
  <img src="pages/i/default.gif"/>
  <div>
    <span>借阅：<span>3</span>人</span>
    <span>收藏：<span>1</span>人</span>
  </div>
</div>
<div class="col-md-9 col-sm-9">
  <h3>网络新闻评论</h3>
  <p>ISBN/ISSN：<span
      class="space">978-7-5774-1355-6</span></p>
  <p>价格：<span class="space">CNY49.00</span></p>
  <p>出版：<span class="space">成都 :西南交通大学出版社 ,2026</span></p>
  <p>载体形态：<span class="space">262页 :图 ;26cm</span></p>
  <p>丛编：<span class="space">传播学系列丛书</span></p>
  <p>附注：<span class="space">西南交通大学规划教材</span></p>
  <p>简介：<span class="space">本书共九章。</span></p>
  <p>中图分类号：<span class="space">G210.7</span></p>
  <p>责任者：<span class="space">梅红 主编</span></p>
  <ul class="list-inline catogary">
    <li>互联网络</li>
    <li>--新闻学</li>
    <li>互联网络</li>
  </ul>
  <table>
    <tbody id="guancanglist">
      <tr><td>A</td><td>流通部</td><td>1603706</td><td>G210.7/MH</td><td>1603706</td><td></td><td>在架可借</td></tr>
      <tr><td>A</td><td>库本库</td><td>1603705</td><td>G210.7/MH</td><td>1603705</td><td></td><td>在库阅览</td></tr>
    </tbody>
  </table>
</div>`;

function response(status, body, url) {
  return {
    status: status,
    url: url,
    headers: { get: function () { return null; } },
    text: async function () { return typeof body === 'string' ? body : JSON.stringify(body); }
  };
}

function searchRow(overrides) {
  return Object.assign({
    recCtrlId: '01h0445426',
    title: '网络新闻评论 : 智媒体版',
    authors: '梅红',
    isn: '9787577413556',
    publisher: '西南交通大学出版社',
    pubdateDate: '2026',
    guancangCount: 2,
    kejieCount: 1,
    bookSearchNo: 'G210.7/MH',
    commentCount: 0,
    imgUrl: 'pages/i/default.gif'
  }, overrides || {});
}

test('馆藏检索结果归一化', function () {
  const item = normalizeOpacBook(searchRow());
  assert.equal(item.recCtrlId, '01h0445426');
  assert.equal(item.title, '网络新闻评论 : 智媒体版');
  assert.equal(item.isbn, '9787577413556');
  assert.equal(item.year, '2026');
  assert.equal(item.holdingsCount, 2);
  assert.equal(item.availableCount, 1);
  assert.equal(item.cover, 'https://lib.cuc.edu.cn/pages/i/default.gif');
  assert.equal(item.url, 'https://lib.cuc.edu.cn/bookInfo_01h0445426.html');
});

test('书目详情 HTML 解析：字段、主题与馆藏', function () {
  const parsed = parseOpacDetailHtml(DETAIL_HTML);
  assert.equal(parsed.title, '网络新闻评论');
  assert.equal(parsed.isbn, '978-7-5774-1355-6');
  assert.equal(parsed.price, 'CNY49.00');
  assert.equal(parsed.publication, '成都 :西南交通大学出版社 ,2026');
  assert.equal(parsed.physical, '262页 :图 ;26cm');
  assert.equal(parsed.series, '传播学系列丛书');
  assert.equal(parsed.notes, '西南交通大学规划教材');
  assert.equal(parsed.summary, '本书共九章。');
  assert.equal(parsed.classNo, 'G210.7');
  assert.equal(parsed.responsibility, '梅红 主编');
  assert.equal(parsed.borrowCount, 3);
  assert.equal(parsed.favoriteCount, 1);
  assert.deepEqual(parsed.subjects, ['互联网络', '--新闻学']);
  assert.equal(parsed.holdings.length, 2);
  assert.deepEqual(parsed.holdings[0], {
    branch: 'A',
    department: '流通部',
    barcode: '1603706',
    callNo: 'G210.7/MH',
    loginNo: '1603706',
    volume: null,
    status: '在架可借'
  });

  const detail = normalizeOpacDetail(parsed, {
    recCtrlId: '01h0445426',
    borrowTrend: [{ operateDate: '2026', bcount: '3' }]
  });
  assert.equal(detail.authors, '梅红');
  assert.equal(detail.publisher, '西南交通大学出版社');
  assert.equal(detail.year, '2026');
  assert.deepEqual(detail.borrowTrend, [{ year: '2026', count: 3 }]);
  assert.equal(detail.url, 'https://lib.cuc.edu.cn/bookInfo_01h0445426.html');
});

test('馆藏检索客户端发送表单并归一化结果', async function () {
  const client = new OpacClient();
  let captured = null;
  client.http = {
    request: async function (url, options) {
      captured = { url: url, options: options };
      return response(200, {
        result: { code: 0, msg: 'success' },
        data: [searchRow()],
        pageNo: 1,
        totalPage: 1,
        total: 1
      }, url);
    }
  };

  const data = await client.search({ keyword: '传播学', field: 'title', page: 1, size: 5 });
  assert.equal(captured.url, 'https://lib.cuc.edu.cn/search-full-result.json');
  assert.equal(captured.options.method, 'POST');
  assert.match(captured.options.body, /keyword=%E4%BC%A0%E6%92%AD%E5%AD%A6/);
  assert.match(captured.options.body, /solrType=TITLE/);
  assert.match(captured.options.body, /pageSize=5/);
  assert.equal(data.total, 1);
  assert.equal(data.items[0].recCtrlId, '01h0445426');
  assert.equal(FIELD_MAP.title, 'TITLE');
});

test('馆藏检索遇到人机检测时提示先运行 auth', async function () {
  const client = new OpacClient();
  client.http = {
    request: async function (url) {
      return response(200, '<html><body><div class="lds-roller"></div>真人检测中</body></html>', url);
    }
  };
  await assert.rejects(client.search({ keyword: '传播学' }), function (error) {
    return error.code === 'UNSUPPORTED' && error.message === AUTH_MESSAGE;
  });
  assert.equal(looksLikeChallenge('<script src="/wengine-auth/human-detect.js?token=x"></script>'), true);
  assert.equal(looksLikeChallenge('{"result":{"code":0}}'), false);
});

test('书目详情客户端解析馆藏并忽略借阅趋势失败', async function () {
  const client = new OpacClient();
  client.http = {
    request: async function (url) {
      if (url.indexOf('/bookBorrow.json') !== -1) {
        return response(500, { message: '借阅趋势不可用' }, url);
      }
      return response(200, DETAIL_HTML, url);
    }
  };
  const detail = await client.detail('01h0445426');
  assert.equal(detail.title, '网络新闻评论');
  assert.equal(detail.holdings.length, 2);
  assert.equal(detail.borrowTrend.length, 0);
  assert.match(detail.warnings[0], /借阅趋势读取失败/);
});

test('书目详情遇到人机检测时提示先运行 auth', async function () {
  const client = new OpacClient();
  client.http = {
    request: async function (url) {
      return response(200, '<html>自动检测请求</html>', url);
    }
  };
  await assert.rejects(client.detail('01h0445426'), function (error) {
    return error.code === 'UNSUPPORTED' && error.message === AUTH_MESSAGE;
  });
});

test('Cookie 过滤只保留目标站点', function () {
  const jar = toHostJar([
    { name: 'wengine_new_ticket', value: 'a', domain: 'lib.cuc.edu.cn', path: '/', session: true },
    { name: 'JSESSIONID', value: 'b', domain: 'lib.cuc.edu.cn', path: '/', session: true },
    { name: 'CASTGC', value: 'c', domain: 'sso.cuc.edu.cn', path: '/authserver', session: true },
    { name: 'other', value: 'd', domain: '.cuc.edu.cn', path: '/', session: true }
  ], 'lib.cuc.edu.cn');
  assert.deepEqual(jar.cookies.map(function (cookie) { return cookie.name; }), ['wengine_new_ticket', 'JSESSIONID']);
});

test('馆藏状态与 ID 校验', function () {
  assert.equal(bookAvailability({ availableCount: 1, holdingsCount: 2 }), '可借');
  assert.equal(bookAvailability({ availableCount: 0, holdingsCount: 2 }), '已借完');
  assert.equal(bookAvailability({ availableCount: 0, holdingsCount: 0 }), '无馆藏');
  assert.equal(bookAvailability({ availableCount: null, holdingsCount: 2 }), '馆藏');
  assert.equal(bookAvailability({ availableCount: null, holdingsCount: null }), '-');
  const client = new OpacClient();
  return assert.rejects(client.detail('../x'), /书目 ID 格式不正确/);
});
