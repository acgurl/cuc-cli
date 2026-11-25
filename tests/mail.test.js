'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CookieJar } = require('../src/cookies');
const privacy = require('../src/privacy');
const { MailClient } = require('../src/mail');
const {
  normalizeMailAddress,
  normalizeMailFolder,
  normalizeMailSummary,
  normalizeMailDetail
} = require('../src/normalize');

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise(function (resolve) { server.listen(0, '127.0.0.1', resolve); });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(base);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(function (resolve) { server.close(resolve); });
  }
}

test('normalizeMailAddress 对学工号与收件人默认脱敏，支持 --show-pii 还原', function () {
  privacy.setRaw(false);
  try {
    assert.equal(
      normalizeMailAddress('"信息中心" <it@cuc.edu.cn>'),
      '信息中心 <it@cuc.edu.cn>'
    );
    assert.equal(
      normalizeMailAddress('209999999999 <209999999999@mails.cuc.edu.cn>'),
      '2099******99 <20***@mails.cuc.edu.cn>'
    );
    assert.equal(
      normalizeMailAddress('"测试同学" <209999999999@mails.cuc.edu.cn>', { maskAll: true }),
      '测*** <20***@mails.cuc.edu.cn>'
    );
    privacy.setRaw(true);
    assert.equal(
      normalizeMailAddress('209999999999 <209999999999@mails.cuc.edu.cn>', { maskAll: true }),
      '209999999999 <209999999999@mails.cuc.edu.cn>'
    );
  } finally {
    privacy.setRaw(false);
  }
});

test('normalizeMailDetail 优先取 text 正文，回退 HTML 时清理 style/script 并归一化附件', function () {
  const fromText = normalizeMailDetail({
    id: 'MSG_1',
    fid: 1,
    subject: '测试主题',
    from: ['"教务处" <jwc@cuc.edu.cn>'],
    to: ['209999999999 <209999999999@mails.cuc.edu.cn>'],
    sentDate: '2026-11-20 10:00:00',
    text: { content: '纯文本正文\n第二行' },
    html: { content: '<style>body{color:red}</style><p>HTML正文</p>' },
    attachments: [{ id: '2', filename: 'notice.pdf', contentType: 'application/pdf', estimateSize: 2048, inlined: false }]
  });
  assert.equal(fromText.content, '纯文本正文\n第二行');
  assert.deepStrictEqual(fromText.to, ['2099******99 <20***@mails.cuc.edu.cn>']);
  assert.deepStrictEqual(fromText.attachments, [{
    id: '2',
    name: 'notice.pdf',
    contentType: 'application/pdf',
    size: 2048,
    inline: false
  }]);

  const fromHtml = normalizeMailDetail({
    id: 'MSG_2',
    fid: 1,
    subject: 'HTML邮件',
    from: ['admin@cuc.edu.cn'],
    to: ['209999999999@mails.cuc.edu.cn'],
    html: { content: '<html><head><title>标题</title><style>.a{display:none}</style></head><body><script>alert(1)</script><p>第一段</p><p>第二段</p></body></html>' },
    attachments: []
  });
  assert.equal(fromHtml.content, '第一段\n第二段');
});

test('normalizeMailFolder 与 normalizeMailSummary 归一化文件夹和列表项', function () {
  assert.deepStrictEqual(normalizeMailFolder({
    id: 1,
    name: '收件箱',
    parent: 0,
    flags: { system: true },
    stats: { messageCount: 33, unreadMessageCount: 2, messageSize: 1024 }
  }), {
    id: 1,
    name: '收件箱',
    parent: 0,
    system: true,
    total: 33,
    unread: 2,
    size: 1024
  });

  const summary = normalizeMailSummary({
    id: 'AL6AQgAdKoTxe8hghmp-I4qp',
    fid: 1,
    subject: '通知',
    from: '"信息中心" <it@cuc.edu.cn>',
    to: '209999999999@mails.cuc.edu.cn',
    sentDate: '2026-11-12 16:32:41',
    receivedDate: '2026-11-12 16:33:49',
    flags: { read: false, attached: true },
    priority: 3,
    size: 6051
  });
  assert.equal(summary.read, false);
  assert.equal(summary.hasAttachment, true);
  assert.deepStrictEqual(summary.to, ['20***@mails.cuc.edu.cn']);
});

test('MailClient 查询文件夹、未读数、列表筛选与只读正文（markRead=false）', async function () {
  const calls = [];
  await withServer(function (req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    const func = u.searchParams.get('func');
    const chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () {
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      calls.push({ func: func, sid: u.searchParams.get('sid'), payload: payload });

      res.writeHead(200, { 'Content-Type': 'text/x-json; charset=utf-8' });
      if (func === 'mbox:getAllFolders') {
        res.end(JSON.stringify({
          code: 'S_OK',
          var: [
            { id: 1, name: '收件箱', parent: 0, flags: { system: true }, stats: { messageCount: 3, unreadMessageCount: 1, messageSize: 500 } },
            { id: 3, name: '已发送', parent: 0, flags: { system: true }, stats: { messageCount: 2, unreadMessageCount: 0, messageSize: 300 } }
          ]
        }));
        return;
      }
      if (func === 'mbox:listMessages') {
        const allItems = [
          {
            id: 'M1', fid: 1, subject: '未读重要通知', from: '"教务处" <jwc@cuc.edu.cn>',
            to: '209999999999@mails.cuc.edu.cn', sentDate: '2026-11-25 09:00:00',
            receivedDate: '2026-11-25 09:00:05', flags: { read: false }, priority: 3, size: 100
          },
          {
            id: 'M2', fid: 1, subject: '已读普通邮件', from: 'admin@cuc.edu.cn',
            to: '209999999999@mails.cuc.edu.cn', sentDate: '2026-11-20 08:00:00',
            receivedDate: '2026-11-20 08:00:02', flags: { read: true }, priority: 3, size: 200
          }
        ];
        const filtered = payload.filter && payload.filter.flags && payload.filter.flags.read === false
          ? allItems.filter(function (i) { return !i.flags.read; })
          : allItems;
        res.end(JSON.stringify({
          code: 'S_OK',
          var: filtered.slice(payload.start || 0, (payload.start || 0) + (payload.limit || 20)),
          total: filtered.length
        }));
        return;
      }
      if (func === 'mbox:readMessage') {
        res.end(JSON.stringify({
          code: 'S_OK',
          var: {
            id: payload.id,
            fid: 1,
            subject: '未读重要通知',
            from: ['"教务处" <jwc@cuc.edu.cn>'],
            to: ['209999999999@mails.cuc.edu.cn'],
            sentDate: '2026-11-25 09:00:00',
            text: { content: '正文内容' },
            attachments: []
          }
        }));
        return;
      }
      res.end(JSON.stringify({ code: 'FA_UNKNOWN' }));
    });
  }, async function (base) {
    const client = new MailClient({
      jar: new CookieJar(),
      origin: base,
      sid: 'SID_OK'
    });

    const unread = await client.unread();
    assert.equal(unread.inboxUnread, 1);
    assert.equal(unread.inboxTotal, 3);
    assert.equal(unread.totalUnread, 1);

    const unreadList = await client.list({ unread: true, page: 1, size: 10 });
    assert.equal(unreadList.total, 1);
    assert.equal(unreadList.items[0].id, 'M1');

    const searched = await client.list({ folder: 'inbox', search: '重要' });
    assert.equal(searched.total, 1);
    assert.equal(searched.items[0].subject, '未读重要通知');

    const detail = await client.show('M1');
    assert.equal(detail.content, '正文内容');
    const readCall = calls.find(function (c) { return c.func === 'mbox:readMessage'; });
    assert.equal(readCall.payload.markRead, false);
  });
});

test('MailClient 遇到 FA_INVALID_SESSION 时经 SSO 静默续期并重试一次', async function () {
  let updated = null;
  let attempt = 0;
  await withServer(function (req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    attempt++;
    res.writeHead(200, { 'Content-Type': 'text/x-json; charset=utf-8' });
    if (u.searchParams.get('sid') === 'EXPIRED_SID') {
      res.end(JSON.stringify({ code: 'FA_INVALID_SESSION' }));
      return;
    }
    res.end(JSON.stringify({
      code: 'S_OK',
      var: [{ id: 1, name: '收件箱', parent: 0, flags: { system: true }, stats: { messageCount: 1, unreadMessageCount: 0, messageSize: 10 } }]
    }));
  }, async function (base) {
    const client = new MailClient({
      jar: new CookieJar(),
      origin: base,
      sid: 'EXPIRED_SID',
      ssoJar: new CookieJar(),
      ssoLogin: async function () {
        return {
          status: 'ok',
          origin: base,
          sid: 'FRESH_SID',
          jar: new CookieJar()
        };
      },
      onSessionUpdate: function (next) { updated = next; }
    });

    const folders = await client.folders();
    assert.equal(attempt, 2);
    assert.equal(folders.length, 1);
    assert.equal(updated.sid, 'FRESH_SID');
  });
});

test('MailClient 静默续期遇到 sms_required 时抛出 AUTH_REQUIRED', async function () {
  await withServer(function (_req, res) {
    res.writeHead(200, { 'Content-Type': 'text/x-json; charset=utf-8' });
    res.end(JSON.stringify({ code: 'FA_INVALID_SESSION' }));
  }, async function (base) {
    const client = new MailClient({
      jar: new CookieJar(),
      origin: base,
      sid: 'EXPIRED_SID',
      ssoJar: new CookieJar(),
      ssoLogin: async function () {
        return { status: 'sms_required' };
      }
    });

    await assert.rejects(
      client.folders(),
      function (error) { return error.code === 'AUTH_REQUIRED'; }
    );
  });
});
