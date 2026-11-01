'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeMessageApp,
  normalizeMessage,
  normalizeMessageDetail
} = require('../src/normalize');
const { MessageClient, listParams, findApp } = require('../src/message');
const { buildQuery } = require('../src/util');
const { jarSignature } = require('../src/auth/session');
const { CookieJar } = require('../src/cookies');

test('消息列表参数：默认全部应用，支持未读与收藏过滤', function () {
  assert.deepEqual(listParams({}), {
    current: 1,
    size: 20,
    sendType: -1,
    appId: '-1'
  });
  assert.deepEqual(listParams({ appId: '1018', page: 3, size: 5, search: '考试' }), {
    current: 3,
    size: 5,
    sendType: -1,
    appId: '1018',
    searchContent: '考试'
  });
  assert.deepEqual(listParams({ filter: 'unread', appId: '1018' }), {
    current: 1,
    size: 20,
    sendType: -1,
    appId: '1018',
    unread: 0
  });
  assert.deepEqual(listParams({ filter: 'collected' }), {
    current: 1,
    size: 20,
    sendType: -1,
    collected: 1
  });
});

test('消息应用匹配：ID 与名称，忽略大小写', function () {
  const apps = [
    { appId: '-1', name: '全部消息' },
    { appId: '1018', name: '通知公告' },
    { appId: '964309399356846080', name: '畅课教学平台' }
  ];
  assert.equal(findApp(apps, '1018').name, '通知公告');
  assert.equal(findApp(apps, '通知公告').appId, '1018');
  assert.equal(findApp(apps, ' 畅课教学平台 ').appId, '964309399356846080');
  assert.equal(findApp(apps, '不存在'), null);
});

test('消息查询串编码中文并去掉空值', function () {
  assert.equal(buildQuery({ appId: '1018', searchContent: '考试', empty: '' }), '?appId=1018&searchContent=' + encodeURIComponent('考试'));
  assert.equal(buildQuery(null), '');
});

test('消息条目归一化：高亮去除、appId 从链接补全', function () {
  const item = normalizeMessage({
    id: '1280635492644012',
    msgId: '1280635492639744',
    appName: '畅课教学平台',
    msgTitle: '测试<span class="primary-color">开放</span>答题',
    msgContent: '课程 &amp; 测试<br/>请按时完成',
    msgSendDate: '2026-10-24 14:00:15',
    isReaded: 0,
    collected: 1,
    msgType: 0,
    inboxUrl: 'https://i.cuc.edu.cn/message_pocket_web/inboxpc/pc.html#/messageDetail?id=1&msgId=2&appId=964309399356846080'
  });
  assert.equal(item.appId, '964309399356846080');
  assert.equal(item.title, '测试开放答题');
  assert.equal(item.content, '课程 & 测试\n请按时完成');
  assert.equal(item.read, false);
  assert.equal(item.collected, true);
});

test('消息应用归一化：未读数与最近一条消息', function () {
  const app = normalizeMessageApp({
    appId: 1018,
    appName: '通知公告',
    tagId: 1018,
    total: 22,
    unReadMsgCount: 12,
    unexpiredUnreadNum: 0,
    latestMsgSendDate: '2026-10-20 09:30:47',
    lastMessage: {
      msgId: 1277822468157440,
      subject: '关于领取银行卡的通知',
      content: '来自: 财务处',
      isRead: 0
    }
  });
  assert.equal(app.appId, '1018');
  assert.equal(app.total, 22);
  assert.equal(app.unread, 12);
  assert.equal(app.lastMessage.msgId, '1277822468157440');
  assert.equal(app.lastMessage.read, false);
  assert.equal(app.latestTime, '2026-10-20 09:30:47');
});

test('消息详情归一化：正文、接收方式与附件', function () {  const detail = normalizeMessageDetail({
    msgId: '1277822468157440',
    appName: '通知公告',
    msgTitle: '通知公告-关于催促领取建设银行卡的通知',
    msgContent: '来自: 财务处\n\n各位同学：',
    msgSendDate: '2026-10-16 15:14:30',
    sendType: ['2', '5', '9'],
    pcRedirectUrl: 'https://example.edu.cn/detail',
    attachments: [
      { id: 7, originalFileName: '名单.xlsx', fileSize: 2048, fileType: 'excel' },
      { id: 8, originalFileName: '说明.pdf', fileSize: 1048576, fileType: 'pdf' }
    ]
  });
  assert.equal(detail.msgId, '1277822468157440');
  assert.equal(detail.content, '来自: 财务处\n各位同学：');
  assert.deepEqual(detail.sendTypes.map(function (type) { return type.label; }), ['中传APP', '企业微信', '9']);
  assert.equal(detail.attachments[0].name, '名单.xlsx');
  assert.equal(detail.attachments[1].size, 1048576);
  assert.equal(detail.pcUrl, 'https://example.edu.cn/detail');
});

test('会话签名忽略网关路由 Cookie', function () {
  function jar(route) {
    const value = new CookieJar();
    value.add({ name: 'mcsessionid', value: 'session-a', domain: 'i.cuc.edu.cn', hostOnly: true, path: '/', secure: false, httpOnly: true, expires: null });
    value.add({ name: 'gwroute-casp-mc', value: route, domain: 'i.cuc.edu.cn', hostOnly: true, path: '/', secure: false, httpOnly: false, expires: null });
    value.add({ name: 'route', value: route, domain: 'i.cuc.edu.cn', hostOnly: true, path: '/', secure: false, httpOnly: false, expires: null });
    return value;
  }
  assert.equal(jarSignature(jar('backend-1')), jarSignature(jar('backend-2')));
  const changed = jar('backend-1');
  changed.add({ name: 'mcsessionid', value: 'session-b', domain: 'i.cuc.edu.cn', hostOnly: true, path: '/', secure: false, httpOnly: true, expires: null });
  assert.notEqual(jarSignature(jar('backend-1')), jarSignature(changed));
});

test('按 ID 定位消息：逐页查找并在末页停止', async function () {
  const client = new MessageClient({});
  const pages = [];
  client.request = async function (path, params) {
    pages.push(params.current);
    if (params.current === 1) return { pages: 2, records: [{ id: '1', msgId: 'a' }] };
    return { pages: 2, records: [{ id: '2', msgId: 'b', title: '目标' }] };
  };
  const found = await client.find('b');
  assert.equal(found.id, '2');
  assert.deepEqual(pages, [1, 2]);
  assert.equal(await client.find('missing'), null);
});
