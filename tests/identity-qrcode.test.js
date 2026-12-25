'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { CookieJar } = require('../src/cookies');
const privacy = require('../src/privacy');
const { encodeQr, decodePngQrMatrix } = require('../src/qrcode');
const {
  PAGE_URL,
  parseIdentityQrPage,
  parseDataUrl,
  resolveScene,
  IdentityQrCodeClient
} = require('../src/identity-qrcode');

const SAMPLE_HTML = [
  '<!DOCTYPE html><html><head><title>校园身份二维码</title></head><body>',
  '<div id="bodyContent"></div>',
  '<script>',
  'var app = new Vue({',
  '  el: "#bodyContent",',
  '  data() {',
  '    return {',
  '      enable: "1",',
  '      // enable: "0",',
  '      userName: "测试甲",',
  '      userId: "209999999999",',
  '      userOrg: "学生/本专科生/测试学院",',
  '      helpDesc: "中国传媒大学校园码",',
  '      configDesc: "用于学校大门、宿舍门、及图书馆门禁通行",',
  '      sex: "0",',
  '      contextPathHtl: "/authserver/identityQrCode/getExIdentityQrCodePhoto.htl",',
  '      categoryName: "本专科生",',
  '      tabList: \'[{&quot;callbackField&quot;:&quot;code&quot;,&quot;operator&quot;:&quot;管理员&quot;,&quot;qrcodeType&quot;:&quot;identity&quot;,&quot;sceneDesc&quot;:&quot;可用于学校大门通行&quot;,&quot;sceneDescList&quot;:[&quot;可用于学校大门通行&quot;,&quot;可用于学校食堂消费&quot;],&quot;sceneName&quot;:&quot;通行·消费·就医&quot;,&quot;status&quot;:1,&quot;wid&quot;:&quot;1167033975810387968&quot;},{&quot;qrcodeType&quot;:&quot;library&quot;,&quot;sceneDesc&quot;:&quot;图书馆入馆码&quot;,&quot;sceneDescList&quot;:[&quot;图书馆门禁通行&quot;],&quot;sceneName&quot;:&quot;图书馆&quot;,&quot;status&quot;:0,&quot;wid&quot;:&quot;2000000000000000002&quot;}]\',',
  '      usageLogEnable: "0"',
  '    }',
  '  }',
  '})',
  '</script></body></html>'
].join('\n');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildQrPngBuffer(qr, options) {
  const opts = options || {};
  const scale = opts.scale || 8;
  const quiet = opts.quiet || 0;
  const width = (qr.size + quiet * 2) * scale;
  const height = width;
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));

  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = opts.filter === 'sub' ? 1 : 0;
    const mr = Math.floor(y / scale) - quiet;
    let prevR = 0;
    let prevG = 0;
    let prevB = 0;
    for (let x = 0; x < width; x++) {
      const mc = Math.floor(x / scale) - quiet;
      const dark = mr >= 0 && mc >= 0 && mr < qr.size && mc < qr.size && qr.modules[mr][mc] === 1;
      const val = dark ? 0 : 255;
      const p = rowOff + 1 + x * 3;
      if (opts.filter === 'sub') {
        raw[p] = (val - prevR) & 0xff;
        raw[p + 1] = (val - prevG) & 0xff;
        raw[p + 2] = (val - prevB) & 0xff;
        prevR = prevG = prevB = val;
      } else {
        raw[p] = val;
        raw[p + 1] = val;
        raw[p + 2] = val;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function makeFakeHttp(routes) {
  return {
    async getPage(url) {
      const res = await this.request(url, { method: 'GET' });
      const html = await res.text();
      return { status: res.status, url: res.url, html: html };
    },
    async request(url, opts) {
      const handler = routes[url];
      if (!handler) throw new Error('未预期的请求：' + url);
      const out = typeof handler === 'function' ? await handler(opts || {}) : handler;
      const bodyText = out.text !== undefined ? out.text : JSON.stringify(out.json || {});
      return {
        status: out.status || 200,
        url: out.url || url,
        async text() { return bodyText; }
      };
    }
  };
}

test('parseIdentityQrPage 解析 Vue 内联字段并忽略注释行', function () {
  const parsed = parseIdentityQrPage(SAMPLE_HTML);
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.userName, '测试甲');
  assert.equal(parsed.userId, '209999999999');
  assert.equal(parsed.userOrg, '学生/本专科生/测试学院');
  assert.equal(parsed.categoryName, '本专科生');
  assert.equal(parsed.sex, '0');
  assert.equal(parsed.photoPath, '/authserver/identityQrCode/getExIdentityQrCodePhoto.htl');
  assert.equal(parsed.usageLogEnabled, false);
  assert.equal(parsed.tabList.length, 2);
  assert.equal(parsed.tabList[0].wid, '1167033975810387968');

  const disabledHtml = SAMPLE_HTML.replace('enable: "1"', 'enable: "0"');
  assert.equal(parseIdentityQrPage(disabledHtml).enabled, false);

  assert.throws(function () {
    parseIdentityQrPage('<html><body><div>已改版</div></body></html>');
  }, function (error) {
    return error.code === 'UPSTREAM_ERROR' && /无法解析校园身份二维码页面/.test(error.message);
  });
});

test('parseDataUrl 校验 data URI 并拒绝空或 null 图片', function () {
  assert.deepEqual(
    parseDataUrl('data:image/PNG;base64, aGVs\nbG8= '),
    { mimeType: 'image/png', base64: 'aGVsbG8=' }
  );
  assert.equal(parseDataUrl('data:image/png;base64,null'), null);
  assert.equal(parseDataUrl('data:image/png;base64,'), null);
  assert.equal(parseDataUrl('not-a-data-url'), null);
});

test('resolveScene 支持默认首选、ID、名称与描述匹配', function () {
  const scenes = [
    { id: '10', name: '禁用场景', type: 'disabled', description: '停用', descriptions: [], status: 0 },
    { id: '20', name: '通行·消费·就医', type: 'identity', description: '学校大门', descriptions: ['可用于学校食堂消费'], status: 1 }
  ];
  assert.equal(resolveScene(scenes).id, '20');
  assert.equal(resolveScene(scenes, '10').id, '10');
  assert.equal(resolveScene(scenes, 'IDENTITY').id, '20');
  assert.equal(resolveScene(scenes, '食堂消费').id, '20');
  assert.throws(function () {
    resolveScene(scenes, '不存在');
  }, function (error) {
    return error.code === 'INVALID_PARAM' && /未找到匹配的二维码场景/.test(error.message);
  });
});

test('IdentityQrCodeClient：info 与 qrCode 默认脱敏且 --show-pii 可显示原文，不泄露 operator', async function () {
  const calls = [];
  const fakePngBase64 = Buffer.from('fake-png-bytes').toString('base64');
  const http = makeFakeHttp({
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do': {
      text: SAMPLE_HTML
    },
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCodePhoto.htl': function (opts) {
      calls.push({ method: opts.method, body: opts.body, headers: opts.headers });
      return {
        json: {
          errcode: '0',
          validTime: 15,
          qrCodeImageBase64: 'data:image/png;base64,' + fakePngBase64
        }
      };
    }
  });

  let jarChanged = 0;
  const client = new IdentityQrCodeClient({
    jar: new CookieJar(),
    http: http,
    onJarChange: function () { jarChanged++; }
  });

  const info = await client.info();
  assert.equal(jarChanged, 1);
  assert.equal(info.enabled, true);
  assert.equal(info.user.name, '测**');
  assert.equal(info.user.studentId, '2099******99');
  assert.equal(info.user.sex, 'male');
  assert.equal(info.scenes.length, 2);
  assert.equal(info.scenes[0].operator, undefined);

  const nowMs = Date.UTC(2026, 11, 3, 10, 0, 0);
  const qr = await client.qrCode({ now: nowMs });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, 'sceneWid=1167033975810387968');
  assert.equal(calls[0].headers.Referer, PAGE_URL);
  assert.equal(qr.scene.id, '1167033975810387968');
  assert.equal(qr.validTime, 15);
  assert.equal(qr.generatedAt, '2026-12-03T10:00:00.000Z');
  assert.equal(qr.expiresAt, '2026-12-03T10:00:15.000Z');
  assert.equal(qr.qrMimeType, 'image/png');
  assert.equal(qr.qrBase64, fakePngBase64);

  const rawQr = await privacy.runWithPrivacy(true, function () {
    return client.qrCode({ scene: '图书馆', now: nowMs });
  });
  assert.equal(rawQr.user.name, '测试甲');
  assert.equal(rawQr.user.studentId, '209999999999');
  assert.equal(rawQr.scene.id, '2000000000000000002');
});

test('IdentityQrCodeClient：正确区分 CAS 未登录跳转与业务错误', async function () {
  const expiredHttp = makeFakeHttp({
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do': {
      status: 200,
      url: 'https://sso.cuc.edu.cn/authserver/login?service=https%3A%2F%2Fsso.cuc.edu.cn%2Fauthserver%2FidentityQrCode%2FgetExIdentityQrCode.do',
      text: '<html><title>统一身份认证</title><form action="/authserver/login"><input id="pwdEncryptSalt" value="x"></form></html>'
    }
  });
  await assert.rejects(
    new IdentityQrCodeClient({ jar: new CookieJar(), http: expiredHttp }).info(),
    function (error) { return error.code === 'AUTH_REQUIRED'; }
  );

  const disabledHttp = makeFakeHttp({
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do': {
      text: SAMPLE_HTML.replace('enable: "1"', 'enable: "0"')
    }
  });
  await assert.rejects(
    new IdentityQrCodeClient({ jar: new CookieJar(), http: disabledHttp }).qrCode(),
    function (error) { return error.code === 'UPSTREAM_ERROR' && /未启用/.test(error.message); }
  );

  const err666Http = makeFakeHttp({
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do': { text: SAMPLE_HTML },
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCodePhoto.htl': {
      json: { errcode: '666', validTime: 15, qrCodeImageBase64: 'data:image/png;base64,null' }
    }
  });
  await assert.rejects(
    new IdentityQrCodeClient({ jar: new CookieJar(), http: err666Http }).qrCode(),
    function (error) { return error.code === 'UPSTREAM_ERROR' && /errcode=666/.test(error.message); }
  );

  const err999DirectHttp = makeFakeHttp({
    'https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCodePhoto.htl': {
      json: { errcode: '999' }
    }
  });
  await assert.rejects(
    new IdentityQrCodeClient({ jar: new CookieJar(), http: err999DirectHttp }).photo('1167033975810387968'),
    function (error) { return error.code === 'AUTH_REQUIRED'; }
  );
});

test('decodePngQrMatrix：从无静区与带静区 RGB PNG 精确还原二维码矩阵', function () {
  const qr = encodeQr('https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do');

  for (const opts of [{ scale: 8, quiet: 0 }, { scale: 6, quiet: 2, filter: 'sub' }]) {
    const png = buildQrPngBuffer(qr, opts);
    const decoded = decodePngQrMatrix(png);
    assert.ok(decoded, '应成功解码 PNG 二维码');
    assert.equal(decoded.version, qr.version);
    assert.equal(decoded.size, qr.size);
    for (let r = 0; r < qr.size; r++) {
      assert.deepEqual(Array.from(decoded.modules[r]), Array.from(qr.modules[r]));
    }
  }

  assert.equal(decodePngQrMatrix(Buffer.from('not-a-png')), null);
  assert.equal(decodePngQrMatrix(Buffer.alloc(0)), null);
});
