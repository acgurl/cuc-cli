'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

const MAX_BODY_BYTES = 1024 * 1024;
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26'];

function hashKey(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function readKey(req, url) {
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match) return match[1].trim();
  }
  // EventSource 无法自定义请求头，旧版 SSE 客户端可以用 ?key=。
  const query = url && url.searchParams.get('key');
  if (query) return query.trim();
  return '';
}

function isAuthorized(req, url, expectedKey) {
  const provided = readKey(req, url);
  if (!provided || !expectedKey) return false;
  return crypto.timingSafeEqual(hashKey(provided), hashKey(expectedKey));
}

function sendJson(res, status, body, extraHeaders) {
  if (res.writableEnded || res.destroyed) return;
  const text = JSON.stringify(body);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store'
  }, extraHeaders || {}));
  res.end(text);
}

function sendRpcError(res, status, code, message, extraHeaders) {
  sendJson(res, status, {
    jsonrpc: '2.0',
    id: null,
    error: { code: code, message: message }
  }, extraHeaders);
}

function isRequest(message) {
  return !!message && message.id !== undefined && message.id !== null;
}

function sseHead(res, extraHeaders) {
  res.writeHead(200, Object.assign({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  }, extraHeaders || {}));
}

function sendEvent(res, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write('event: message\ndata: ' + JSON.stringify(payload) + '\n\n');
}

function sendComment(res, text) {
  if (res.writableEnded || res.destroyed) return;
  res.write(': ' + text + '\n\n');
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;
    req.on('data', function (chunk) {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        const error = new Error('请求体超过 1MB');
        error.status = 413;
        reject(error);
        return;
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (error) {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function parseMessages(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    const failure = new Error('JSON 解析失败');
    failure.status = 400;
    failure.rpc = -32700;
    throw failure;
  }
  const batch = Array.isArray(data);
  const messages = batch ? data : [data];
  if (!messages.length || messages.some(function (message) { return !message || typeof message !== 'object'; })) {
    const failure = new Error('无效的 JSON-RPC 请求');
    failure.status = 400;
    failure.rpc = -32600;
    throw failure;
  }
  return { batch: batch, messages: messages };
}

function setCorsHeaders(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  if (origin !== '*') res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', [
    'Content-Type', 'X-API-Key', 'Authorization', 'MCP-Protocol-Version', 'Mcp-Session-Id'
  ].join(', '));
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  res.setHeader('Access-Control-Max-Age', '600');
}

function createHttpServer(options) {
  const opts = options || {};
  if (typeof opts.handle !== 'function') throw new Error('createHttpServer 需要 handle 函数');
  if (!opts.key) throw new Error('createHttpServer 需要 API Key');

  const handle = opts.handle;
  const key = opts.key;
  const origins = opts.origins || [];
  const allowAnyOrigin = origins.indexOf('*') !== -1;
  const heartbeatMs = opts.heartbeatMs || 15000;
  const sessionTtlMs = opts.sessionTtlMs || 30 * 60 * 1000;
  const logging = opts.log !== false;

  const sessions = new Map();

  function createSession(kind) {
    const now = Date.now();
    return {
      id: crypto.randomUUID(),
      kind: kind,
      createdAt: now,
      lastSeen: now,
      controller: null,
      controllers: new Set(),
      res: null
    };
  }

  function closeSession(session) {
    if (session.controller) session.controller.abort();
    for (const controller of session.controllers) controller.abort();
    if (session.res && !session.res.destroyed) session.res.end();
    sessions.delete(session.id);
  }

  const sweeper = setInterval(function () {
    const now = Date.now();
    for (const session of sessions.values()) {
      // 旧版 SSE 会话与连接同生命周期，不按空闲时间清理。
      if (session.kind === 'sse') continue;
      if (now - session.lastSeen > sessionTtlMs) closeSession(session);
    }
  }, 60000);
  if (typeof sweeper.unref === 'function') sweeper.unref();

  function sessionFromHeader(req) {
    const value = req.headers['mcp-session-id'];
    return typeof value === 'string' ? value.trim() : '';
  }

  async function streamablePost(req, res, url) {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
      return sendJson(res, 415, { error: 'Content-Type 必须是 application/json' });
    }

    let raw;
    try {
      raw = await readBody(req);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message || '无法读取请求体' });
    }

    let parsed;
    try {
      parsed = parseMessages(raw);
    } catch (error) {
      return sendRpcError(res, error.status || 400, error.rpc || -32600, error.message);
    }
    const messages = parsed.messages;

    const version = req.headers['mcp-protocol-version'];
    if (version && SUPPORTED_VERSIONS.indexOf(String(version)) === -1) {
      return sendRpcError(res, 400, -32600, '不支持的 MCP 协议版本：' + version);
    }

    const initialize = messages.find(function (message) { return message.method === 'initialize'; });
    const sessionId = sessionFromHeader(req);
    let session;

    if (initialize) {
      if (sessionId && sessions.has(sessionId)) {
        session = sessions.get(sessionId);
      } else {
        session = createSession('streamable');
        sessions.set(session.id, session);
      }
    } else {
      if (!sessionId) {
        return sendRpcError(res, 400, -32600, '缺少 Mcp-Session-Id 请求头');
      }
      session = sessions.get(sessionId);
      if (!session || session.kind !== 'streamable') {
        return sendRpcError(res, 404, -32600, '会话不存在或已过期');
      }
    }
    session.lastSeen = Date.now();

    const responseHeaders = initialize ? { 'Mcp-Session-Id': session.id } : {};
    const accept = String(req.headers.accept || '');
    const useSse = accept.indexOf('text/event-stream') !== -1;
    const requests = messages.filter(isRequest);

    const controller = new AbortController();
    session.controllers.add(controller);
    res.on('close', function () {
      session.controllers.delete(controller);
      if (!res.writableEnded) controller.abort();
    });
    const context = {
      emit: useSse ? function (payload) { sendEvent(res, payload); } : function () {},
      signal: controller.signal
    };

    // 通知先行处理，保证同一批里的 notifications/cancelled 能中止请求。
    messages.filter(function (message) { return !isRequest(message); }).forEach(function (message) {
      handle(message, context).catch(logFailure);
    });

    if (!requests.length) {
      res.writeHead(202, responseHeaders);
      res.end();
      return;
    }

    if (!useSse) {
      const responses = [];
      for (const message of requests) {
        const response = await handle(message, context);
        if (response) responses.push(response);
      }
      if (!responses.length) {
        res.writeHead(202, responseHeaders);
        res.end();
        return;
      }
      return sendJson(res, 200, parsed.batch ? responses : responses[0], responseHeaders);
    }

    sseHead(res, responseHeaders);
    sendComment(res, 'connected');
    const heartbeat = setInterval(function () {
      session.lastSeen = Date.now();
      sendComment(res, 'ping');
    }, heartbeatMs);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();

    try {
      for (const message of requests) {
        const response = await handle(message, context);
        if (response) sendEvent(res, response);
      }
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  }

  function streamableGet(req, res) {
    const accept = String(req.headers.accept || '');
    if (accept.indexOf('text/event-stream') === -1) {
      return sendJson(res, 406, { error: 'GET /mcp 需要 Accept: text/event-stream' });
    }
    const sessionId = sessionFromHeader(req);
    if (!sessionId) return sendRpcError(res, 400, -32600, '缺少 Mcp-Session-Id 请求头');
    const session = sessions.get(sessionId);
    if (!session || session.kind !== 'streamable') {
      return sendRpcError(res, 404, -32600, '会话不存在或已过期');
    }
    session.lastSeen = Date.now();

    sseHead(res, { 'Mcp-Session-Id': session.id });
    sendComment(res, 'connected');
    const heartbeat = setInterval(function () {
      session.lastSeen = Date.now();
      sendComment(res, 'ping');
    }, heartbeatMs);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
    res.on('close', function () { clearInterval(heartbeat); });
  }

  function streamableDelete(req, res) {
    const sessionId = sessionFromHeader(req);
    if (!sessionId) return sendRpcError(res, 400, -32600, '缺少 Mcp-Session-Id 请求头');
    const session = sessions.get(sessionId);
    if (!session) return sendRpcError(res, 404, -32600, '会话不存在或已过期');
    closeSession(session);
    res.writeHead(204).end();
  }

  function legacySse(req, res) {
    const session = createSession('sse');
    session.res = res;
    session.controller = new AbortController();
    sessions.set(session.id, session);

    sseHead(res);
    res.write('event: endpoint\ndata: /messages?sessionId=' + encodeURIComponent(session.id) + '\n\n');
    sendComment(res, 'connected');
    const heartbeat = setInterval(function () {
      session.lastSeen = Date.now();
      sendComment(res, 'ping');
    }, heartbeatMs);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();

    req.on('close', function () {
      clearInterval(heartbeat);
      closeSession(session);
    });
  }

  async function legacyPost(req, res, url) {
    const sessionId = String(url.searchParams.get('sessionId') || '').trim();
    if (!sessionId) return sendRpcError(res, 400, -32600, '缺少 sessionId 查询参数');
    const session = sessions.get(sessionId);
    if (!session || session.kind !== 'sse') {
      return sendRpcError(res, 404, -32600, '会话不存在或已关闭');
    }
    session.lastSeen = Date.now();

    let raw;
    try {
      raw = await readBody(req);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message || '无法读取请求体' });
    }

    let parsed;
    try {
      parsed = parseMessages(raw);
    } catch (error) {
      return sendRpcError(res, error.status || 400, error.rpc || -32600, error.message);
    }

    res.writeHead(202);
    res.end('Accepted');

    const context = {
      emit: function (payload) { sendEvent(session.res, payload); },
      signal: session.controller.signal
    };

    Promise.all(parsed.messages.map(function (message) {
      return handle(message, context);
    })).then(function (responses) {
      const output = responses.filter(function (item) { return item; });
      if (!output.length) return;
      sendEvent(session.res, parsed.batch ? output : output[0]);
    }).catch(logFailure);
  }

  async function route(req, res, url) {
    const origin = req.headers.origin;
    if (origin) {
      if (!allowAnyOrigin && origins.indexOf(origin) === -1) {
        return sendJson(res, 403, { error: '不允许的 Origin：' + origin });
      }
      setCorsHeaders(res, allowAnyOrigin ? '*' : origin);
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (pathname === '/health') {
      return sendJson(res, 200, { ok: true, sessions: sessions.size, uptime: process.uptime() });
    }
    if (!isAuthorized(req, url, key)) {
      return sendJson(res, 401, { error: '未授权：缺少或错误的 API Key' });
    }

    if (pathname === '/') {
      const base = 'http://' + (req.headers.host || '127.0.0.1');
      return sendJson(res, 200, {
        name: 'cuc-cli-mcp',
        auth: 'X-API-Key 或 Authorization: Bearer <key>（EventSource 可用 ?key=）',
        endpoints: {
          streamableHttp: base + '/mcp',
          sse: base + '/sse',
          messages: base + '/messages?sessionId=<id>',
          health: base + '/health'
        },
        note: 'POST /mcp 在 Accept 含 text/event-stream 时返回 SSE 流；工具调用支持进度通知与取消'
      });
    }

    if (pathname === '/mcp') {
      if (req.method === 'POST') return streamablePost(req, res, url);
      if (req.method === 'GET') return streamableGet(req, res);
      if (req.method === 'DELETE') return streamableDelete(req, res);
      res.setHeader('Allow', 'GET, POST, DELETE');
      return sendJson(res, 405, { error: '只支持 GET / POST / DELETE' });
    }

    if (pathname === '/sse') {
      if (req.method === 'GET') return legacySse(req, res);
      res.setHeader('Allow', 'GET');
      return sendJson(res, 405, { error: '只支持 GET' });
    }

    if (pathname === '/messages') {
      if (req.method === 'POST') return legacyPost(req, res, url);
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: '只支持 POST' });
    }

    return sendJson(res, 404, { error: '未知路径：' + pathname });
  }

  function logFailure(error) {
    process.stderr.write('cuc-mcp 处理失败：' + (error && error.message ? error.message : String(error)) + '\n');
  }

  const server = http.createServer(function (req, res) {
    const started = Date.now();
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch (error) {
      return sendJson(res, 400, { error: '非法 URL' });
    }

    if (logging) {
      res.on('finish', function () {
        process.stderr.write('[cuc-mcp] ' + req.method + ' ' + url.pathname + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms\n');
      });
    }

    route(req, res, url).catch(function (error) {
      logFailure(error);
      if (!res.headersSent) sendJson(res, 500, { error: '内部错误' });
      else if (!res.writableEnded) res.end();
    });
  });

  server.closeAllSessions = function () {
    for (const session of Array.from(sessions.values())) closeSession(session);
  };
  server.on('close', function () {
    clearInterval(sweeper);
    server.closeAllSessions();
  });

  return server;
}

module.exports = {
  createHttpServer,
  isAuthorized,
  readKey,
  MAX_BODY_BYTES
};
