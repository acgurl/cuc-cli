'use strict';

const http = require('node:http');
const { authorize: authorizeRequest, readKey: readKeyValue } = require('../../src/http-auth');
const { SessionStore } = require('./session');
const { beginStream, startHeartbeat, stopHeartbeat, sendEvent } = require('./sse');
const { STREAMABLE_HTTP_VERSIONS } = require('./protocol');

const MAX_BODY_BYTES = 1024 * 1024;
const PROFILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function readProfile(req, url, options) {
  const allowQuery = !options || options.allowQuery !== false;
  let raw = null;
  if (allowQuery && url && url.searchParams.has('profile')) {
    raw = url.searchParams.get('profile');
  } else if (typeof req.headers['x-cuc-profile'] === 'string') {
    raw = req.headers['x-cuc-profile'].trim();
    if (!raw) return null;
  } else {
    return null;
  }
  if (!PROFILE_NAME_PATTERN.test(raw)) {
    const error = new Error('非法的配置名称：' + raw);
    error.status = 400;
    throw error;
  }
  return raw;
}

// 鉴权实现与 cuc-server 共用，避免安全逻辑分叉。
function readKey(req, url) {
  return readKeyValue(req, url, { allowQuery: true });
}

function isAuthorized(req, url, expectedKey) {
  return authorizeRequest(req, url, expectedKey, { allowQuery: true });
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

async function readRpcMessages(req, res) {
  let raw;
  try {
    raw = await readBody(req);
  } catch (error) {
    sendJson(res, error.status || 400, { error: error.message || '无法读取请求体' });
    return null;
  }
  try {
    return parseMessages(raw);
  } catch (error) {
    sendRpcError(res, error.status || 400, error.rpc || -32600, error.message);
    return null;
  }
}

function setCorsHeaders(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  if (origin !== '*') res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', [
    'Content-Type', 'X-API-Key', 'Authorization', 'MCP-Protocol-Version', 'Mcp-Session-Id', 'X-CUC-Profile'
  ].join(', '));
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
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
  const maxSessions = opts.maxSessions || 1000;
  const multiTenant = Boolean(opts.multiTenant);
  const logging = opts.log !== false;

  const store = new SessionStore({ ttlMs: sessionTtlMs, maxSessions: maxSessions });

  function sessionFromHeader(req) {
    const value = req.headers['mcp-session-id'];
    return typeof value === 'string' ? value.trim() : '';
  }

  function checkProtocolVersion(req, res) {
    const version = req.headers['mcp-protocol-version'];
    if (version && STREAMABLE_HTTP_VERSIONS.indexOf(String(version)) === -1) {
      sendRpcError(res, 400, -32600, '不支持的 MCP 协议版本：' + version);
      return false;
    }
    return true;
  }

  function resolveStreamableSession(req, res, messages) {
    const initialize = messages.some(function (message) { return message.method === 'initialize'; });
    const sessionId = sessionFromHeader(req);
    let session;

    if (initialize) {
      session = sessionId && store.get(sessionId) ? store.get(sessionId) : store.add(store.create('streamable'));
    } else {
      if (!sessionId) {
        sendRpcError(res, 400, -32600, '缺少 Mcp-Session-Id 请求头');
        return null;
      }
      session = store.getByKind(sessionId, 'streamable');
      if (!session) {
        sendRpcError(res, 404, -32600, '会话不存在或已过期');
        return null;
      }
    }
    store.touch(session);
    return { session: session, initialize: initialize };
  }

  function createRequestContext(req, res, session, useSse, profile) {
    const controller = new AbortController();
    session.controllers.add(controller);
    res.on('close', function () {
      session.controllers.delete(controller);
      if (!res.writableEnded) controller.abort();
    });
    return {
      sessionId: session.id,
      emit: useSse ? function (payload) { sendEvent(res, payload); } : function () {},
      signal: controller.signal,
      profile: profile || null
    };
  }

  function respondJson(res, responses, batch, responseHeaders) {
    if (!responses.length) {
      res.writeHead(202, responseHeaders);
      res.end();
      return;
    }
    sendJson(res, 200, batch ? responses : responses[0], responseHeaders);
  }

  async function respondSse(res, session, messages, context, responseHeaders) {
    beginStream(res, responseHeaders);
    const heartbeat = startHeartbeat(res, function () { store.touch(session); }, heartbeatMs);
    try {
      for (const message of messages) {
        const response = await handle(message, context);
        if (response) sendEvent(res, response);
      }
    } finally {
      stopHeartbeat(heartbeat);
      if (!res.writableEnded) res.end();
    }
  }

  async function streamablePost(req, res, url) {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
      return sendJson(res, 415, { error: 'Content-Type 必须是 application/json' });
    }

    let reqProfile = null;
    try {
      reqProfile = readProfile(req, url, { allowQuery: !multiTenant });
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    const parsed = await readRpcMessages(req, res);
    if (!parsed) return;
    if (!checkProtocolVersion(req, res)) return;

    const resolved = resolveStreamableSession(req, res, parsed.messages);
    if (!resolved) return;
    const session = resolved.session;
    if (multiTenant && session.profile && reqProfile && reqProfile !== session.profile) {
      return sendJson(res, 403, { error: '会话绑定的用户配置与请求头不一致' });
    }
    if ((resolved.initialize || (multiTenant && !session.profile)) && reqProfile) {
      session.profile = reqProfile;
    }
    const effectiveProfile = reqProfile || session.profile || null;
    const responseHeaders = resolved.initialize ? { 'Mcp-Session-Id': session.id } : {};

    const useSse = String(req.headers.accept || '').indexOf('text/event-stream') !== -1;
    const requests = parsed.messages.filter(isRequest);
    const context = createRequestContext(req, res, session, useSse, effectiveProfile);

    // 通知先行处理，保证同一批里的 notifications/cancelled 能中止请求。
    parsed.messages.filter(function (message) { return !isRequest(message); }).forEach(function (message) {
      handle(message, context).catch(logFailure);
    });

    if (!requests.length) {
      res.writeHead(202, responseHeaders);
      res.end();
      return;
    }

    if (useSse) return respondSse(res, session, requests, context, responseHeaders);

    const responses = [];
    for (const message of requests) {
      const response = await handle(message, context);
      if (response) responses.push(response);
    }
    respondJson(res, responses, parsed.batch, responseHeaders);
  }

  function streamableGet(req, res) {
    const accept = String(req.headers.accept || '');
    if (accept.indexOf('text/event-stream') === -1) {
      return sendJson(res, 406, { error: 'GET /mcp 需要 Accept: text/event-stream' });
    }
    const sessionId = sessionFromHeader(req);
    if (!sessionId) return sendRpcError(res, 400, -32600, '缺少 Mcp-Session-Id 请求头');
    const session = store.getByKind(sessionId, 'streamable');
    if (!session) {
      return sendRpcError(res, 404, -32600, '会话不存在或已过期');
    }
    store.touch(session);

    beginStream(res, { 'Mcp-Session-Id': session.id });
    const heartbeat = startHeartbeat(res, function () { store.touch(session); }, heartbeatMs);
    res.on('close', function () { stopHeartbeat(heartbeat); });
  }

  function streamableDelete(req, res) {
    const sessionId = sessionFromHeader(req);
    if (!sessionId) return sendRpcError(res, 400, -32600, '缺少 Mcp-Session-Id 请求头');
    const session = store.get(sessionId);
    if (!session) return sendRpcError(res, 404, -32600, '会话不存在或已过期');
    store.close(session);
    res.writeHead(204).end();
  }

  function legacySse(req, res, url) {
    let reqProfile = null;
    try {
      reqProfile = readProfile(req, url, { allowQuery: !multiTenant });
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    const session = store.add(store.create('sse'));
    session.res = res;
    session.controller = new AbortController();
    session.profile = reqProfile || null;

    beginStream(res, null, function () {
      res.write('event: endpoint\ndata: /messages?sessionId=' + encodeURIComponent(session.id) + '\n\n');
    });
    const heartbeat = startHeartbeat(res, function () { store.touch(session); }, heartbeatMs);

    req.on('close', function () {
      stopHeartbeat(heartbeat);
      store.close(session);
    });
  }

  async function legacyPost(req, res, url) {
    let reqProfile = null;
    try {
      reqProfile = readProfile(req, url, { allowQuery: !multiTenant });
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    const sessionId = String(url.searchParams.get('sessionId') || '').trim();
    if (!sessionId) return sendRpcError(res, 400, -32600, '缺少 sessionId 查询参数');
    const session = store.get(sessionId);
    if (!session || session.kind !== 'sse') {
      return sendRpcError(res, 404, -32600, '会话不存在或已关闭');
    }
    if (multiTenant && session.profile && reqProfile && reqProfile !== session.profile) {
      return sendJson(res, 403, { error: '会话绑定的用户配置与请求头不一致' });
    }
    if (multiTenant && !session.profile && reqProfile) {
      session.profile = reqProfile;
    }
    store.touch(session);

    const parsed = await readRpcMessages(req, res);
    if (!parsed) return;

    res.writeHead(202);
    res.end('Accepted');

    const context = {
      sessionId: session.id,
      emit: function (payload) { sendEvent(session.res, payload); },
      signal: session.controller.signal,
      profile: reqProfile || session.profile || null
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
      return sendJson(res, 200, { ok: true, sessions: store.size, uptime: process.uptime() });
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
      if (req.method === 'GET') return legacySse(req, res, url);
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
    store.closeAll();
  };
  server.on('close', function () {
    store.stop();
    store.closeAll();
  });

  return server;
}

module.exports = {
  createHttpServer,
  readKey
};
