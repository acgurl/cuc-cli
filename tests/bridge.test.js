'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startLoginBridge } = require('../src/auth/bridge');

function createMockSession() {
  const calls = [];
  const listeners = new Map();
  return {
    calls: calls,
    send: async function (method, params) {
      calls.push({ method: method, params: params || {} });
      if (method === 'Page.captureScreenshot') {
        return { data: Buffer.from('jpeg-frame').toString('base64') };
      }
      if (method === 'Page.getNavigationHistory') {
        return {
          currentIndex: 1,
          entries: [{ id: 10, url: 'https://sso.cuc.edu.cn/' }, { id: 11, url: 'https://i.cuc.edu.cn/' }]
        };
      }
      return {};
    },
    on: function (method, handler) {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(handler);
    },
    off: function (method, handler) {
      const set = listeners.get(method);
      if (set) set.delete(handler);
    },
    emit: function (method, params) {
      const set = listeners.get(method);
      if (!set) return;
      for (const fn of set) fn(params);
    }
  };
}

test('本地登录桥接服务：鉴权、页面渲染、输入转发、视口与导航', async function () {
  const session = createMockSession();
  const bridge = await startLoginBridge({
    session: session,
    token: 'test-bridge-token-1234',
    viewport: { width: 412, height: 820, mobile: true }
  });

  try {
    assert.match(bridge.url, /^http:\/\/127\.0\.0\.1:\d+\/s\/test-bridge-token-1234$/);
    const origin = new URL(bridge.url).origin;

    // 令牌错误返回 403
    const badPage = await fetch(origin + '/s/wrong-token');
    assert.equal(badPage.status, 403);
    const badApi = await fetch(origin + '/api/frame');
    assert.equal(badApi.status, 403);

    // 正确令牌返回交互页 HTML 与安全响应头
    const page = await fetch(bridge.url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    const html = await page.text();
    assert.match(html, /中国传媒大学统一认证/);

    const authHeaders = {
      'Content-Type': 'application/json',
      'X-Bridge-Token': bridge.token
    };

    // 鼠标拖拽（滑块场景）与文本/按键输入
    const downRes = await fetch(origin + '/api/input', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'mousePressed', x: 100, y: 200, button: 'left', clickCount: 1 })
    });
    assert.equal(downRes.status, 200);

    await fetch(origin + '/api/input', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'mouseMoved', x: 260, y: 202, buttons: 1 })
    });
    await fetch(origin + '/api/input', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'mouseReleased', x: 260, y: 202, button: 'left', clickCount: 1 })
    });
    await fetch(origin + '/api/input', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'text', text: 'hello123' })
    });
    await fetch(origin + '/api/input', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'key', key: 'Enter' })
    });
    await fetch(origin + '/api/input', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ type: 'selectAll' })
    });

    // 视口调整会钳制越界值
    const vpRes = await fetch(origin + '/api/viewport', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ width: 9999, height: 100, mobile: false })
    });
    assert.equal(vpRes.status, 200);
    const vpJson = await vpRes.json();
    assert.deepEqual(vpJson.viewport, { width: 1440, height: 480, mobile: false });

    // 导航动作：后退与刷新
    await fetch(origin + '/api/nav', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'back' })
    });
    await fetch(origin + '/api/nav', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'reload' })
    });

    const methods = session.calls.map(function (c) { return c.method; });
    assert.ok(methods.includes('Page.startScreencast'));
    assert.ok(methods.includes('Input.dispatchMouseEvent'));
    assert.ok(methods.includes('Input.insertText'));
    assert.ok(methods.includes('Input.dispatchKeyEvent'));
    assert.ok(methods.includes('Page.navigateToHistoryEntry'));
    assert.ok(methods.includes('Page.reload'));

    const insertCall = session.calls.find(function (c) { return c.method === 'Input.insertText'; });
    assert.deepEqual(insertCall.params, { text: 'hello123' });
  } finally {
    await bridge.close();
  }

  assert.ok(session.calls.some(function (c) { return c.method === 'Page.stopScreencast'; }));
});

test('本地登录桥接服务：SSE 实时推送 screencast 帧与完成事件', async function () {
  const session = createMockSession();
  const bridge = await startLoginBridge({
    session: session,
    token: 'sse-token-5678'
  });

  try {
    const origin = new URL(bridge.url).origin;
    const controller = new AbortController();
    const res = await fetch(origin + '/api/stream?t=' + bridge.token, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    // 触发一帧 screencast 与完成事件
    session.emit('Page.screencastFrame', {
      sessionId: 42,
      data: 'ZmFrZS1mcmFtZQ==',
      metadata: { deviceWidth: 400, deviceHeight: 800 }
    });
    bridge.setStatus('正在建立站点会话…');
    bridge.finish(true, '登录成功');

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && buffer.indexOf('event: done') === -1) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();

    assert.match(buffer, /event: frame/);
    assert.match(buffer, /ZmFrZS1mcmFtZQ==/);
    assert.match(buffer, /event: status/);
    assert.match(buffer, /正在建立站点会话/);
    assert.match(buffer, /event: done/);
    assert.match(buffer, /登录成功/);

    const ack = session.calls.find(function (c) { return c.method === 'Page.screencastFrameAck'; });
    assert.deepEqual(ack.params, { sessionId: 42 });
  } finally {
    await bridge.close();
  }
});
