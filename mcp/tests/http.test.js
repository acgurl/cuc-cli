'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createHttpServer } = require('../src/http');
const { createMcp } = require('../src/index');

const KEY = 'test-key';

function jsonHeaders(extra) {
  return Object.assign({
    'X-API-Key': KEY,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream'
  }, extra || {});
}

function parseSse(text) {
  const events = [];
  for (const block of text.split('\n\n')) {
    if (!block.trim()) continue;
    const event = { comments: [], event: 'message', data: [] };
    for (const line of block.split('\n')) {
      if (line.indexOf(':') === 0) event.comments.push(line.slice(1).trim());
      else if (line.indexOf('event:') === 0) event.event = line.slice(6).trim();
      else if (line.indexOf('data:') === 0) event.data.push(line.slice(5).trim());
    }
    events.push(event);
  }
  return events;
}

function sseMessages(text) {
  return parseSse(text)
    .filter(function (event) { return event.data.length; })
    .map(function (event) { return JSON.parse(event.data.join('\n')); });
}

function readWithTimeout(reader, ms) {
  if (ms <= 0) return Promise.reject(new Error('等待 SSE 事件超时'));
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () { reject(new Error('等待 SSE 事件超时')); }, ms);
    reader.read().then(function (value) {
      clearTimeout(timer);
      resolve(value);
    }, function (error) {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function createSseReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;

  async function next(timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 3000);
    while (true) {
      const index = buffer.indexOf('\n\n');
      if (index !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const event = { event: 'message', data: [] };
        block.split('\n').forEach(function (line) {
          if (line.indexOf('event:') === 0) event.event = line.slice(6).trim();
          else if (line.indexOf('data:') === 0) event.data.push(line.slice(5).trim());
        });
        if (!event.data.length) continue;
        return { event: event.event, data: event.data.join('\n') };
      }
      if (done) throw new Error('SSE 流已结束');
      const chunk = await readWithTimeout(reader, deadline - Date.now());
      if (chunk.done) {
        done = true;
        continue;
      }
      buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, '\n');
    }
  }

  return { next: next, cancel: function () { reader.cancel().catch(function () {}); } };
}

async function withMcpServer(options, run) {
  const opts = options || {};
  const handle = opts.handle || createMcp({
    request: opts.request || async function () { return { ok: true }; },
    progressIntervalMs: opts.progressIntervalMs
  });
  const server = createHttpServer({
    handle: handle,
    key: KEY,
    origins: opts.origins || [],
    heartbeatMs: opts.heartbeatMs || 50,
    sessionTtlMs: 60000,
    maxSessions: opts.maxSessions,
    multiTenant: Boolean(opts.multiTenant),
    log: false
  });

  await new Promise(function (resolve) { server.listen(0, '127.0.0.1', resolve); });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(base, server);
  } finally {
    server.closeAllSessions();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(function (resolve) { server.close(resolve); });
  }
}

async function initialize(base, accept) {
  const response = await fetch(base + '/mcp', {
    method: 'POST',
    headers: jsonHeaders(accept ? { Accept: accept } : {}),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', clientInfo: { name: 'test', version: '1' } }
    })
  });
  const text = await response.text();
  return {
    response: response,
    sessionId: response.headers.get('mcp-session-id'),
    messages: sseMessages(text),
    text: text
  };
}

test('Streamable HTTP：初始化返回会话 ID，并在 SSE 流中返回结果', async function () {
  await withMcpServer({}, async function (base) {
    const init = await initialize(base);
    assert.strictEqual(init.response.status, 200);
    assert.match(init.response.headers.get('content-type'), /text\/event-stream/);
    assert.ok(init.sessionId);
    assert.strictEqual(init.messages[0].result.protocolVersion, '2025-06-18');
    assert.strictEqual(init.messages[0].result.serverInfo.name, 'cuc-cli-mcp');
  });
});

test('Streamable HTTP：显式只要 JSON 时返回普通响应', async function () {
  await withMcpServer({
    request: async function () { return { items: [{ title: '高等数学' }] }; }
  }, async function (base) {
    const init = await initialize(base, 'application/json');
    assert.match(init.response.headers.get('content-type'), /application\/json/);
    assert.deepStrictEqual(JSON.parse(init.text).result.serverInfo.name, 'cuc-cli-mcp');

    const response = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({
        Accept: 'application/json',
        'Mcp-Session-Id': init.sessionId
      }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'cuc_timetable', arguments: { action: 'today' } }
      })
    });
    assert.strictEqual(response.status, 200);
    const body = await response.json();
    assert.deepStrictEqual(JSON.parse(body.result.content[0].text), { items: [{ title: '高等数学' }] });

    const list = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': init.sessionId }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
    });
    assert.strictEqual(list.status, 200);
    assert.strictEqual((await list.json()).result.tools.length, 20);
  });
});

test('Streamable HTTP：工具调用通过 SSE 流式返回进度与结果', async function () {
  await withMcpServer({
    request: async function () {
      await new Promise(function (resolve) { setTimeout(resolve, 90); });
      return { items: [] };
    },
    progressIntervalMs: 20,
    heartbeatMs: 10
  }, async function (base) {
    const init = await initialize(base);
    const response = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': init.sessionId }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'cuc_activity',
          arguments: { action: 'home' },
          _meta: { progressToken: 'progress-1' }
        }
      })
    });
    assert.strictEqual(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const text = await response.text();
    const messages = sseMessages(text);

    const progress = messages.filter(function (message) {
      return message.method === 'notifications/progress';
    });
    assert.ok(progress.length >= 2, '应收到开始与周期进度');
    assert.ok(progress.every(function (message) {
      return message.params.progressToken === 'progress-1';
    }));
    assert.ok(text.indexOf(': ping') !== -1, '长时间调用期间应有心跳注释');

    const result = messages.find(function (message) {
      return message.id === 4 && message.result;
    });
    assert.ok(result, '应收到最终结果');
    assert.deepStrictEqual(JSON.parse(result.result.content[0].text), { items: [] });

    const progressIndex = messages.findIndex(function (message) {
      return message.method === 'notifications/progress';
    });
    assert.ok(progressIndex < messages.indexOf(result));
  });
});

test('Streamable HTTP：通知请求返回 202，取消可中止进行中的调用', async function () {
  await withMcpServer({
    request: function (path, query, options) {
      return new Promise(function (resolve, reject) {
        options.signal.addEventListener('abort', function () {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    }
  }, async function (base) {
    const init = await initialize(base);

    const pending = fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': init.sessionId }),
      body: JSON.stringify({
        jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'cuc_status', arguments: {} }
      })
    }).then(function (response) { return response.text(); });

    await new Promise(function (resolve) { setTimeout(resolve, 30); });

    const cancel = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': init.sessionId }),
      body: JSON.stringify({
        jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 9, reason: 'test' }
      })
    });
    assert.strictEqual(cancel.status, 202);

    const text = await pending;
    const messages = sseMessages(text);
    const cancelled = messages.find(function (message) { return message.id === 9; });
    assert.strictEqual(cancelled.error.code, -32800);
  });
});

test('Streamable HTTP：鉴权、会话、协议版本与请求体校验', async function () {
  await withMcpServer({}, async function (base) {
    const missing = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    });
    assert.strictEqual(missing.status, 401);

    const wrong = await fetch(base + '/sse?key=nope');
    assert.strictEqual(wrong.status, 401);

    const unauthorized = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18' }
      })
    });
    assert.strictEqual(unauthorized.status, 200);
    const sessionId = unauthorized.headers.get('mcp-session-id');
    await unauthorized.text();

    const noSession = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    });
    assert.strictEqual(noSession.status, 400);

    const badSession = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': 'missing' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    });
    assert.strictEqual(badSession.status, 404);

    const badVersion = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': sessionId, 'MCP-Protocol-Version': '1999-01-01' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })
    });
    assert.strictEqual(badVersion.status, 400);

    const badJson = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': sessionId }),
      body: '{not json'
    });
    assert.strictEqual(badJson.status, 400);
    assert.strictEqual((await badJson.json()).error.code, -32700);

    const badType = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { 'X-API-Key': KEY, 'Content-Type': 'text/plain' },
      body: '{}'
    });
    assert.strictEqual(badType.status, 415);

    const removed = await fetch(base + '/mcp', {
      method: 'DELETE',
      headers: { 'X-API-Key': KEY, 'Mcp-Session-Id': sessionId }
    });
    assert.strictEqual(removed.status, 204);

    const expired = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ 'Mcp-Session-Id': sessionId }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })
    });
    assert.strictEqual(expired.status, 404);
  });
});

test('HTTP 接入：Origin 白名单、预检与健康检查', async function () {
  await withMcpServer({ origins: ['http://allowed.test'] }, async function (base) {
    const denied = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Origin: 'http://evil.test', Accept: 'application/json' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    });
    assert.strictEqual(denied.status, 403);

    const preflight = await fetch(base + '/mcp', {
      method: 'OPTIONS',
      headers: { Origin: 'http://allowed.test', 'Access-Control-Request-Method': 'POST' }
    });
    assert.strictEqual(preflight.status, 204);
    assert.strictEqual(preflight.headers.get('access-control-allow-origin'), 'http://allowed.test');

    const allowed = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Origin: 'http://allowed.test', Accept: 'application/json' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    });
    assert.strictEqual(allowed.status, 200);
    assert.strictEqual(allowed.headers.get('access-control-allow-origin'), 'http://allowed.test');

    const health = await fetch(base + '/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual((await health.json()).ok, true);
  });
});

test('HTTP 接入：origins 含 * 时放行任意来源', async function () {
  await withMcpServer({ origins: ['*'] }, async function (base) {
    const preflight = await fetch(base + '/mcp', {
      method: 'OPTIONS',
      headers: { Origin: 'http://any.test', 'Access-Control-Request-Method': 'POST' }
    });
    assert.strictEqual(preflight.status, 204);
    assert.strictEqual(preflight.headers.get('access-control-allow-origin'), '*');

    const allowed = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Origin: 'http://any.test', Accept: 'application/json' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    });
    assert.strictEqual(allowed.status, 200);
    assert.strictEqual(allowed.headers.get('access-control-allow-origin'), '*');
    assert.strictEqual(allowed.headers.get('vary'), null);
  });
});

test('Streamable HTTP：GET /mcp 保持服务端 SSE 流并发送心跳', async function () {
  await withMcpServer({ heartbeatMs: 20 }, async function (base) {
    const init = await initialize(base);
    const controller = new AbortController();
    const response = await fetch(base + '/mcp', {
      headers: {
        'X-API-Key': KEY,
        Accept: 'text/event-stream',
        'Mcp-Session-Id': init.sessionId
      },
      signal: controller.signal
    });
    assert.strictEqual(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    assert.strictEqual(response.headers.get('mcp-session-id'), init.sessionId);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && text.indexOf(': ping') === -1) {
      const chunk = await readWithTimeout(reader, deadline - Date.now());
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    assert.match(text, /: connected/);
    assert.match(text, /: ping/);
    controller.abort();
  });
});

test('旧版 SSE：endpoint 事件引导客户端把请求 POST 到 /messages', async function () {
  await withMcpServer({ heartbeatMs: 20 }, async function (base) {
    const controller = new AbortController();
    const response = await fetch(base + '/sse?key=' + encodeURIComponent(KEY), { signal: controller.signal });
    assert.strictEqual(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);

    const client = createSseReader(response);
    const endpoint = await client.next();
    assert.strictEqual(endpoint.event, 'endpoint');
    const target = new URL(endpoint.data, base);
    const sessionId = target.searchParams.get('sessionId');
    assert.ok(sessionId);

    const post = await fetch(base + '/messages?sessionId=' + encodeURIComponent(sessionId), {
      method: 'POST',
      headers: { 'X-API-Key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })
    });
    assert.strictEqual(post.status, 202);

    const message = await client.next();
    assert.strictEqual(message.event, 'message');
    const payload = JSON.parse(message.data);
    assert.strictEqual(payload.id, 7);
    assert.strictEqual(payload.result.tools.length, 20);

    const notification = await fetch(base + '/messages?sessionId=' + encodeURIComponent(sessionId), {
      method: 'POST',
      headers: { 'X-API-Key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
    });
    assert.strictEqual(notification.status, 202);

    controller.abort();
  });
});

test('旧版 SSE：未知会话返回 404，非 POST 返回 405', async function () {
  await withMcpServer({}, async function (base) {
    const unknown = await fetch(base + '/messages?sessionId=nope', {
      method: 'POST',
      headers: { 'X-API-Key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    });
    assert.strictEqual(unknown.status, 404);

    const wrongMethod = await fetch(base + '/messages?sessionId=nope', {
      headers: { 'X-API-Key': KEY }
    });
    assert.strictEqual(wrongMethod.status, 405);
  });
});

test('多用户配置：Streamable HTTP 与旧版 SSE 支持 X-CUC-Profile 与 ?profile= 会话透传', async function () {
  const seen = [];
  await withMcpServer({
    request: async function (path, query, options) {
      seen.push({ path: path, query: query, profile: options.profile || null });
      return { ok: true };
    }
  }, async function (base) {
    // 1. Streamable HTTP: initialize 绑定 X-CUC-Profile: alice
    const initRes = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'X-CUC-Profile': 'alice' }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', clientInfo: { name: 'test', version: '1' } }
      })
    });
    assert.strictEqual(initRes.status, 200);
    const sid = initRes.headers.get('mcp-session-id');

    // 继承会话 profile=alice
    const call1 = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sid }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'cuc_status', arguments: {} }
      })
    });
    assert.strictEqual(call1.status, 200);

    // 单次请求通过 ?profile=bob 覆盖
    const call2 = await fetch(base + '/mcp?profile=bob', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sid }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'cuc_timetable', arguments: { action: 'today' } }
      })
    });
    assert.strictEqual(call2.status, 200);

    // 工具参数 profile=carol 优先级高于请求头
    const call3 = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sid, 'X-CUC-Profile': 'bob' }),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'cuc_timetable', arguments: { action: 'today', profile: 'carol' } }
      })
    });
    assert.strictEqual(call3.status, 200);

    // 非法 X-CUC-Profile 返回 400
    const badProfile = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sid, 'X-CUC-Profile': '../evil' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'ping' })
    });
    assert.strictEqual(badProfile.status, 400);

    // 2. 旧版 SSE: /sse?profile=dave 绑定会话
    const controller = new AbortController();
    const sseRes = await fetch(base + '/sse?key=' + encodeURIComponent(KEY) + '&profile=dave', { signal: controller.signal });
    assert.strictEqual(sseRes.status, 200);
    const client = createSseReader(sseRes);
    const endpoint = await client.next();
    const target = new URL(endpoint.data, base);
    const sseSessionId = target.searchParams.get('sessionId');

    const post = await fetch(base + '/messages?sessionId=' + encodeURIComponent(sseSessionId), {
      method: 'POST',
      headers: { 'X-API-Key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'cuc_status', arguments: {} }
      })
    });
    assert.strictEqual(post.status, 202);
    await client.next();
    controller.abort();

    assert.deepStrictEqual(seen, [
      { path: '/status', query: {}, profile: 'alice' },
      { path: '/tt/today', query: {}, profile: 'bob' },
      { path: '/tt/today', query: { profile: 'carol' }, profile: null },
      { path: '/status', query: {}, profile: 'dave' }
    ]);
  });
});

test('HTTP 多租户强隔离：忽略 ?profile=、禁止同会话跨用户切换并限制 maxSessions', async function () {
  const seen = [];
  const multiHandle = createMcp({
    multiTenant: true,
    request: async function (path, query, options) {
      seen.push({ path: path, query: query, profile: options.profile || null });
      return { ok: true };
    }
  });

  await withMcpServer({ handle: multiHandle, multiTenant: true, maxSessions: 2 }, async function (base, server) {
    // 1. ?profile=alice 应被忽略，缺少 X-CUC-Profile 时 tools/call 报错
    const initNoHeader = await fetch(base + '/mcp?profile=alice', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    });
    assert.strictEqual(initNoHeader.status, 200);
    const sidNoHeader = initNoHeader.headers.get('mcp-session-id');

    const callMissing = await fetch(base + '/mcp?profile=alice', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sidNoHeader }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'cuc_status', arguments: {} } })
    });
    assert.strictEqual((await callMissing.json()).error.code, -32602);

    // 2. initialize 绑定 X-CUC-Profile: alice，后续同会话切换为 bob 返回 403
    const initAlice = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'X-CUC-Profile': 'alice' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    });
    const sidAlice = initAlice.headers.get('mcp-session-id');

    const crossSwitch = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sidAlice, 'X-CUC-Profile': 'bob' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'cuc_status', arguments: {} } })
    });
    assert.strictEqual(crossSwitch.status, 403);

    const okAlice = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sidAlice }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cuc_status', arguments: {} } })
    });
    assert.strictEqual(okAlice.status, 200);

    const authBlocked = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'Mcp-Session-Id': sidAlice }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cuc_auth', arguments: { action: 'login' } } })
    });
    assert.strictEqual(authBlocked.status, 200);
    assert.strictEqual((await authBlocked.json()).error.code, -32602);

    // 3. 第 3 个 initialize 触发 maxSessions=2 淘汰最老会话
    const initBob = await fetch(base + '/mcp', {
      method: 'POST',
      headers: jsonHeaders({ Accept: 'application/json', 'X-CUC-Profile': 'bob' }),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    });
    assert.strictEqual(initBob.status, 200);

    const healthRes = await fetch(base + '/health');
    assert.strictEqual((await healthRes.json()).sessions, 2);
  });

  assert.deepStrictEqual(seen, [{ path: '/status', query: {}, profile: 'alice' }]);
});
