'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CookieJar } = require('../src/cookies');
const {
  loginWithWechat,
  fetchWechatQr,
  parseQrConnectUrl,
  parseWechatQrPage,
  parsePollResult,
  extractJsRedirect,
  hasSsoLoginCookie,
  buildCallbackUrl
} = require('../src/auth/wechat');

function makeResponse(options) {
  const opts = options || {};
  const headers = new Headers(opts.headers || {});
  const body = opts.body || '';
  return {
    status: opts.status || 200,
    ok: (opts.status || 200) >= 200 && (opts.status || 200) < 300,
    url: opts.url || '',
    headers: headers,
    text: async function () { return body; },
    buffer: async function () { return Buffer.from(body); }
  };
}

test('微信扫码解析：qrconnect URL、页面 UUID、轮询脚本与 JS 跳转', function () {
  const meta = parseQrConnectUrl(
    'https://open.weixin.qq.com/connect/qrconnect?appid=wx123&redirect_uri=https://sso.cuc.edu.cn/authserver/callback&response_type=code&scope=snsapi_login&state=abc999'
  );
  assert.equal(meta.appid, 'wx123');
  assert.equal(meta.redirectUri, 'https://sso.cuc.edu.cn/authserver/callback');
  assert.equal(meta.state, 'abc999');

  const qr = parseWechatQrPage('<img class="qrcode" src="/connect/qrcode/021TestUuid99"/>', meta);
  assert.equal(qr.uuid, '021TestUuid99');
  assert.equal(qr.confirmUrl, 'https://open.weixin.qq.com/connect/confirm?uuid=021TestUuid99');
  assert.equal(qr.imageUrl, 'https://open.weixin.qq.com/connect/qrcode/021TestUuid99');
  assert.equal(qr.pollOrigin, 'https://lp.open.weixin.qq.com');

  assert.deepEqual(parsePollResult("window.wx_errcode=408;window.wx_code='';"), { errcode: 408, code: '' });
  assert.deepEqual(parsePollResult("window.wx_errcode=405;window.wx_code='code_xyz';"), { errcode: 405, code: 'code_xyz' });

  assert.equal(
    extractJsRedirect('<script>window.top.location="https://bkjw.cuc.edu.cn/app";</script>', 'https://sso.cuc.edu.cn/authserver/callback'),
    'https://bkjw.cuc.edu.cn/app'
  );
  assert.equal(
    buildCallbackUrl('https://sso.cuc.edu.cn/authserver/callback', 'c1', 's1'),
    'https://sso.cuc.edu.cn/authserver/callback?code=c1&state=s1'
  );
});

test('微信扫码完整流程：408 -> 404 -> 405 回调并建立课表与校园卡会话', async function () {
  const jar = new CookieJar();
  const statuses = [];
  const qrEvents = [];
  const pollQueue = [
    "window.wx_errcode=408;window.wx_code='';",
    "window.wx_errcode=404;window.wx_code='';",
    "window.wx_errcode=405;window.wx_code='wx_auth_code_1';"
  ];

  const fakeHttp = {
    getPage: async function (url) {
      if (url.includes('/authserver/login')) {
        jar.setCookie('JSESSIONID=sso1; Path=/authserver', url);
        return { url: url, status: 200, html: '<title>统一身份认证</title>' };
      }
      if (url.includes('pcard.cuc.edu.cn')) {
        jar.setCookie('pcard_sid=card1; Path=/', url);
        return { url: 'https://pcard.cuc.edu.cn/servicehall/home', status: 200, html: '<title>校园卡</title>' };
      }
      throw new Error('unexpected getPage: ' + url);
    },
    request: async function (url) {
      if (url.includes('combinedLogin.do?type=weixin')) {
        return makeResponse({
          status: 302,
          url: url,
          headers: {
            location: 'https://open.weixin.qq.com/connect/qrconnect?appid=wx1&redirect_uri=https://sso.cuc.edu.cn/authserver/callback&state=st1'
          }
        });
      }
      if (url.startsWith('https://open.weixin.qq.com/connect/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: '<img src="/connect/qrcode/uuid_flow_1"/>' });
      }
      if (url.startsWith('https://lp.open.weixin.qq.com/connect/l/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: pollQueue.shift() || "window.wx_errcode=408;window.wx_code='';" });
      }
      if (url.startsWith('https://sso.cuc.edu.cn/authserver/callback')) {
        assert.ok(url.includes('code=wx_auth_code_1'));
        assert.ok(url.includes('state=st1'));
        jar.setCookie('CASTGC=TGT-12345; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/callback');
        jar.setCookie('GS_SESSIONID=bkjw1; Domain=bkjw.cuc.edu.cn; Path=/', 'https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb/*default/index.do');
        return makeResponse({
          status: 200,
          url: 'https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb/*default/index.do',
          body: '<title>我的课表</title>'
        });
      }
      throw new Error('unexpected request: ' + url);
    }
  };

  const result = await loginWithWechat({
    jar: jar,
    http: fakeHttp,
    saveImage: false,
    pollIntervalMs: 0,
    sleep: async function () {},
    onStatus: function (msg) { statuses.push(msg); },
    onQrCode: function (qr) { qrEvents.push(qr); }
  });

  assert.equal(qrEvents.length, 1);
  assert.equal(qrEvents[0].uuid, 'uuid_flow_1');
  assert.equal(qrEvents[0].refreshed, false);
  assert.ok(statuses.some(function (s) { return /已扫码/.test(s); }));
  assert.equal(hasSsoLoginCookie(result.jar), true);
  assert.equal(result.jar.has('bkjw.cuc.edu.cn'), true);
  assert.equal(result.cardReady, true);
  assert.deepEqual(result.warnings, []);
});

test('微信扫码：二维码过期（402）时自动刷新并继续等待', async function () {
  const jar = new CookieJar();
  const qrEvents = [];
  let qrSeq = 0;
  const pollQueue = [
    "window.wx_errcode=402;window.wx_code='';",
    "window.wx_errcode=405;window.wx_code='wx_code_2';"
  ];

  const fakeHttp = {
    getPage: async function (url) {
      if (url.includes('pcard.cuc.edu.cn')) {
        jar.setCookie('pcard_sid=c2; Path=/', url);
        return { url: 'https://pcard.cuc.edu.cn/home', status: 200, html: '<title>校园卡</title>' };
      }
      return { url: url, status: 200, html: '<title>统一身份认证</title>' };
    },
    request: async function (url) {
      if (url.includes('combinedLogin.do?type=weixin')) {
        qrSeq++;
        return makeResponse({
          status: 302,
          url: url,
          headers: {
            location: 'https://open.weixin.qq.com/connect/qrconnect?appid=wx1&redirect_uri=https://sso.cuc.edu.cn/authserver/callback&state=st' + qrSeq
          }
        });
      }
      if (url.startsWith('https://open.weixin.qq.com/connect/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: '<img src="/connect/qrcode/uuid_v' + qrSeq + '"/>' });
      }
      if (url.startsWith('https://lp.open.weixin.qq.com/connect/l/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: pollQueue.shift() });
      }
      if (url.startsWith('https://sso.cuc.edu.cn/authserver/callback')) {
        assert.ok(url.includes('state=st2'));
        jar.setCookie('CASTGC=TGT-2; Domain=sso.cuc.edu.cn; Path=/authserver', 'https://sso.cuc.edu.cn/authserver/callback');
        jar.setCookie('GS_SESSIONID=b2; Domain=bkjw.cuc.edu.cn; Path=/', 'https://bkjw.cuc.edu.cn/app');
        return makeResponse({ status: 200, url: 'https://bkjw.cuc.edu.cn/app', body: '<title>课表</title>' });
      }
      throw new Error('unexpected request: ' + url);
    }
  };

  await loginWithWechat({
    jar: jar,
    http: fakeHttp,
    saveImage: false,
    pollIntervalMs: 0,
    sleep: async function () {},
    onQrCode: function (qr) { qrEvents.push(qr); }
  });

  assert.equal(qrEvents.length, 2);
  assert.equal(qrEvents[0].uuid, 'uuid_v1');
  assert.equal(qrEvents[0].refreshed, false);
  assert.equal(qrEvents[1].uuid, 'uuid_v2');
  assert.equal(qrEvents[1].refreshed, true);
});

test('微信扫码：未绑定统一认证时返回明确错误', async function () {
  const jar = new CookieJar();
  const fakeHttp = {
    getPage: async function (url) { return { url: url, status: 200, html: '' }; },
    request: async function (url) {
      if (url.includes('combinedLogin.do?type=weixin')) {
        return makeResponse({
          status: 302,
          url: url,
          headers: {
            location: 'https://open.weixin.qq.com/connect/qrconnect?appid=wx1&redirect_uri=https://sso.cuc.edu.cn/authserver/callback&state=st1'
          }
        });
      }
      if (url.startsWith('https://open.weixin.qq.com/connect/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: '<img src="/connect/qrcode/uuid_unbind"/>' });
      }
      if (url.startsWith('https://lp.open.weixin.qq.com/connect/l/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: "window.wx_errcode=405;window.wx_code='c_unbind';" });
      }
      if (url.startsWith('https://sso.cuc.edu.cn/authserver/callback')) {
        return makeResponse({ status: 200, url: url, body: '<div>请先绑定统一身份认证账号</div>' });
      }
      throw new Error('unexpected request: ' + url);
    }
  };

  await assert.rejects(function () {
    return loginWithWechat({
      jar: jar,
      http: fakeHttp,
      saveImage: false,
      pollIntervalMs: 0,
      sleep: async function () {}
    });
  }, function (error) {
    return error.code === 'AUTH_FAILED' && /未绑定/.test(error.message);
  });
});

test('微信扫码：fetchWechatQr 支持内存图片，loginWithWechat 支持 AbortSignal 取消', async function () {
  const jar = new CookieJar();
  const ac = new AbortController();

  const fakeHttp = {
    getPage: async function (url) { return { url: url, status: 200, html: '' }; },
    request: async function (url, opts) {
      if (url.includes('combinedLogin.do?type=weixin')) {
        return makeResponse({
          status: 302,
          url: url,
          headers: {
            location: 'https://open.weixin.qq.com/connect/qrconnect?appid=wx1&redirect_uri=https://sso.cuc.edu.cn/authserver/callback&state=st1'
          }
        });
      }
      if (url.startsWith('https://open.weixin.qq.com/connect/qrconnect')) {
        return makeResponse({ status: 200, url: url, body: '<img src="/connect/qrcode/uuid_mem"/>' });
      }
      if (url.startsWith('https://open.weixin.qq.com/connect/qrcode/uuid_mem')) {
        return makeResponse({
          status: 200,
          url: url,
          headers: { 'content-type': 'image/png; charset=binary' },
          body: 'fake-png-data'
        });
      }
      if (url.startsWith('https://lp.open.weixin.qq.com/connect/l/qrconnect')) {
        assert.ok(opts.signal);
        ac.abort();
        const err = new Error('请求已取消');
        err.code = 'CANCELLED';
        throw err;
      }
      throw new Error('unexpected request: ' + url);
    }
  };

  const qr = await fetchWechatQr(fakeHttp, 'https://bkjw.cuc.edu.cn/', {
    saveImage: false,
    includeImage: true
  });
  assert.equal(qr.uuid, 'uuid_mem');
  assert.equal(qr.imageMimeType, 'image/png');
  assert.deepEqual(qr.imageBuffer, Buffer.from('fake-png-data'));

  await assert.rejects(function () {
    return loginWithWechat({
      jar: jar,
      http: fakeHttp,
      saveImage: false,
      includeImage: true,
      signal: ac.signal,
      pollIntervalMs: 0,
      sleep: async function () {}
    });
  }, function (error) {
    return error.code === 'CANCELLED';
  });
});
