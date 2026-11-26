'use strict';

const readline = require('node:readline');
const { listTools, buildRequest, VERSION } = require('./tools');
const { createClient, cancelledError, CANCEL_CODE } = require('./client');
const { createMessageHandler } = require('./protocol');

const DEFAULT_HTTP_HOST = '127.0.0.1';
const DEFAULT_HTTP_PORT = 8788;
const DEFAULT_HEARTBEAT_MS = 15000;
const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;
const DEFAULT_PROGRESS_INTERVAL_MS = 5000;
const PROFILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function loadConfig(env, overrides) {
  const source = env || process.env;
  const opts = overrides || {};
  const url = source.CUC_SERVER_URL || 'http://127.0.0.1:8787';
  const key = source.CUC_SERVER_KEY;
  if (!key) throw new Error('缺少 CUC_SERVER_KEY（需与 cuc-server 的 Key 相同）');

  let parsed;
  try {
    parsed = new URL(url);
  } catch (error) {
    throw new Error('CUC_SERVER_URL 不是有效地址：' + url);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('CUC_SERVER_URL 只支持 http 或 https');
  }

  const config = {
    url: url,
    key: key,
    timeout: Number(source.CUC_MCP_TIMEOUT_MS) || 90000
  };
  const rawProfile = opts.profile !== undefined ? opts.profile : source.CUC_PROFILE;
  if (rawProfile !== undefined && rawProfile !== null && rawProfile !== '') {
    const profile = String(rawProfile).trim();
    if (!PROFILE_NAME_PATTERN.test(profile)) {
      throw new Error('CUC_PROFILE 不是有效的配置名称：' + rawProfile);
    }
    config.profile = profile;
  }
  return config;
}

function loadHttpConfig(env, overrides) {
  const source = env || process.env;
  const opts = overrides || {};
  const host = opts.host || source.CUC_MCP_HOST || DEFAULT_HTTP_HOST;
  const rawPort = opts.port !== undefined ? opts.port : source.CUC_MCP_PORT;
  const port = rawPort === undefined || rawPort === '' ? DEFAULT_HTTP_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('CUC_MCP_PORT 不是有效端口：' + rawPort);
  }

  const key = source.CUC_MCP_KEY || source.CUC_SERVER_KEY;
  if (!key) throw new Error('HTTP 模式需要 CUC_MCP_KEY（或与 cuc-server 相同的 CUC_SERVER_KEY）');

  const origins = String(source.CUC_MCP_ORIGINS || '')
    .split(',')
    .map(function (item) { return item.trim(); })
    .filter(Boolean);

  return {
    host: host,
    port: port,
    key: key,
    origins: origins,
    heartbeatMs: Number(source.CUC_MCP_HEARTBEAT_MS) || DEFAULT_HEARTBEAT_MS,
    sessionTtlMs: Number(source.CUC_MCP_SESSION_TTL_MS) || DEFAULT_SESSION_TTL_MS
  };
}

function createMcp(options) {
  const opts = options || {};
  const request = opts.request;
  if (typeof request !== 'function') throw new Error('createMcp 需要 request 函数');

  const progressIntervalMs = Number(opts.progressIntervalMs) || DEFAULT_PROGRESS_INTERVAL_MS;
  const inflight = new Map();

  function emitProgress(emit, token, elapsedMs) {
    const seconds = Math.max(0, Math.round(elapsedMs / 1000));
    emit({
      jsonrpc: '2.0',
      method: 'notifications/progress',
      params: {
        progressToken: token,
        progress: elapsedMs,
        message: seconds > 0 ? '查询中，已等待 ' + seconds + ' 秒' : '正在查询…'
      }
    });
  }

  function abortControllerFor(ctx) {
    const controller = new AbortController();
    if (ctx.signal) {
      if (ctx.signal.aborted) controller.abort();
      else ctx.signal.addEventListener('abort', function () { controller.abort(); }, { once: true });
    }
    return controller;
  }

  function startProgress(emit, token) {
    if (token === undefined || token === null) return null;
    const startedAt = Date.now();
    emitProgress(emit, token, 0);
    const timer = setInterval(function () {
      emitProgress(emit, token, Date.now() - startedAt);
    }, progressIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  function toolError(error, controller) {
    if (controller.signal.aborted || (error && error.cancelled)) throw cancelledError();
    const status = error && error.status ? '（HTTP ' + error.status + '）' : '';
    return {
      content: [{
        type: 'text',
        text: 'cuc 服务调用失败' + status + '：' + (error && error.message ? error.message : String(error))
      }],
      isError: true
    };
  }

  async function callTool(name, args, context) {
    const ctx = context || {};
    const emit = typeof ctx.emit === 'function' ? ctx.emit : function () {};

    let spec;
    try {
      spec = buildRequest(name, args);
    } catch (error) {
      const invalid = new Error(error.message);
      invalid.rpcCode = -32602;
      throw invalid;
    }

    const controller = abortControllerFor(ctx);
    const requestKey = ctx.id === undefined || ctx.id === null ? null : String(ctx.id);
    if (requestKey !== null) inflight.set(requestKey, controller);

    const timer = startProgress(emit, ctx.progressToken);
    try {
      const requestOptions = { signal: controller.signal };
      if (spec.method) requestOptions.method = spec.method;
      if (spec.body !== undefined) requestOptions.body = spec.body;
      if (ctx.profile && !(spec.query && spec.query.profile)) {
        requestOptions.profile = ctx.profile;
      }
      const data = await request(spec.path, spec.query, requestOptions);
      if (name === 'cuc_auth' && data) {
        if (typeof data.qrBase64 === 'string' && data.qrBase64) {
          const summary = Object.assign({}, data);
          delete summary.qrBase64;
          return {
            content: [
              { type: 'image', data: data.qrBase64, mimeType: data.qrMimeType || 'image/jpeg' },
              { type: 'text', text: JSON.stringify(summary, null, 2) }
            ]
          };
        }
        if (typeof data.captchaBase64 === 'string' && data.captchaBase64) {
          const summary = Object.assign({}, data);
          delete summary.captchaBase64;
          return {
            content: [
              { type: 'image', data: data.captchaBase64, mimeType: data.captchaMimeType || 'image/png' },
              { type: 'text', text: JSON.stringify(summary, null, 2) }
            ]
          };
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return toolError(error, controller);
    } finally {
      if (timer) clearInterval(timer);
      if (requestKey !== null) inflight.delete(requestKey);
    }
  }

  function onNotification(message) {
    if (message.method !== 'notifications/cancelled') return;
    const params = message.params || {};
    if (params.requestId === undefined || params.requestId === null) return;
    const controller = inflight.get(String(params.requestId));
    if (controller) controller.abort();
  }

  return createMessageHandler({
    listTools: listTools,
    callTool: callTool,
    onNotification: onNotification,
    serverInfo: { name: 'cuc-cli-mcp', version: VERSION },
    instructions: '支持只读查询、多用户配置管理（cuc_profile）及通过 cuc_auth 进行统一认证微信扫码、馆藏 OPAC、校内邮箱与校园网认证/注销。所有业务查询、cuc_status 与 cuc_auth 均支持可选 profile 参数以指定用户配置；未指定时使用当前激活配置或会话默认配置。调用业务查询前可先用 cuc_status 确认会话有效；若未登录或会话过期，可调用 cuc_auth(action="login") 获取二维码并用 cuc_auth(action="poll") 等待登录完成。'
  });
}

function start(env, overrides) {
  const config = loadConfig(env, overrides);
  const handle = createMcp({ request: createClient(config) });
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  function write(payload) {
    process.stdout.write(JSON.stringify(payload) + '\n');
  }

  function dispatch(message, context) {
    handle(message, context).then(function (response) {
      if (response) write(response);
    }).catch(function (error) {
      process.stderr.write('cuc-mcp 处理失败：' + (error && error.message ? error.message : String(error)) + '\n');
    });
  }

  rl.on('line', function (line) {
    if (!line.trim()) return;

    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON 解析失败' } });
      return;
    }

    const context = { emit: write };

    if (Array.isArray(message)) {
      Promise.all(message.map(function (item) { return handle(item, context); })).then(function (responses) {
        const output = responses.filter(function (item) { return item; });
        if (output.length) write(output);
      }).catch(function (error) {
        process.stderr.write('cuc-mcp 批量请求失败：' + (error && error.message ? error.message : String(error)) + '\n');
      });
      return;
    }

    dispatch(message, context);
  });

  process.stderr.write('cuc-mcp 已启动（stdio），目标服务：' + config.url + '\n');
}

function startHttp(env, overrides) {
  const { createHttpServer } = require('./http');
  const config = loadConfig(env, overrides);
  const httpConfig = loadHttpConfig(env, overrides);
  const handle = createMcp({ request: createClient(config) });
  const server = createHttpServer({
    handle: handle,
    key: httpConfig.key,
    origins: httpConfig.origins,
    heartbeatMs: httpConfig.heartbeatMs,
    sessionTtlMs: httpConfig.sessionTtlMs
  });

  server.on('error', function (error) {
    process.stderr.write('cuc-mcp 启动失败：' + error.message + '\n');
    process.exitCode = 1;
  });
  server.listen(httpConfig.port, httpConfig.host, function () {
    const base = 'http://' + httpConfig.host + ':' + httpConfig.port;
    process.stderr.write('cuc-mcp 已启动（HTTP），目标服务：' + config.url + '\n');
    process.stderr.write('  Streamable HTTP: ' + base + '/mcp\n');
    process.stderr.write('  旧版 SSE:        ' + base + '/sse\n');
    if (httpConfig.host !== '127.0.0.1' && httpConfig.host !== 'localhost') {
      process.stderr.write('警告：服务监听在 ' + httpConfig.host + '，请确认 MCP Key 足够随机并已限制网络访问\n');
    }
  });

  function shutdown() {
    server.closeAllSessions();
    server.close(function () { process.exit(0); });
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

module.exports = {
  start,
  startHttp,
  loadConfig,
  loadHttpConfig,
  createMcp,
  CANCEL_CODE
};
