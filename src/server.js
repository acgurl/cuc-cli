'use strict';

const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { authorize: authorizeRequest } = require('./http-auth');
const { HTTP_BLOCKED_FLAGS: BLOCKED_FLAGS, HTTP_BOOLEAN_FLAGS: BOOLEAN_FLAGS } = require('./flags');

const CLI_BIN = path.join(__dirname, '..', 'bin', 'cuc.js');
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8787;
const DEFAULT_TIMEOUT_MS = Number(process.env.CUC_SERVER_TIMEOUT_MS) || 60000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

const ALLOWED_ROOTS = new Set([
  'status', 'tt', 'timetable', 'jw', 'card', 'activity', 'act',
  'msg', 'message', 'inbox', 'notice', 'notices', 'portal',
  'visitor', 'visit', 'lms', 'lib', 'library',
  'room', 'classroom', 'net', 'inet', 'network', 'mail', 'email'
]);

// 交互式或改变身份的参数不允许从网络传入。
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const FLAG_PATTERN = /^[a-z][a-z0-9-]*$/;
const BLOCKED_PATHS = new Set([
  '/lib/book/auth', '/library/book/auth',
  '/net/login', '/net/logout',
  '/inet/login', '/inet/logout',
  '/network/login', '/network/logout',
  '/mail/auth', '/mail/login', '/mail/logout',
  '/email/auth', '/email/login', '/email/logout'
]);

const INDEX = {
  name: 'cuc-cli server',
  auth: 'X-API-Key 或 Authorization: Bearer <key>',
  usage: 'GET /<命令>/<子命令>?<选项>=<值>',
  examples: [
    'GET /status',
    'GET /tt/today?date=2026-10-24',
    'GET /jw/exams?term=2026-2027-1',
    'GET /jw/scores',
    'GET /jw/progress',
    'GET /jw/plan?courses=1',
    'GET /jw/profile',
    'GET /card/tx?from=2026-10-01&to=2026-10-24',
    'GET /activity/show/53',
    'GET /msg/list?filter=unread&size=10',
    'GET /notice/columns',
    'GET /notice/list?size=10',
    'GET /notice/show/<id>',
    'GET /portal/summary',
    'GET /portal/todo',
    'GET /portal/schedule',
    'GET /portal/services?search=教务',
    'GET /portal/profile',
    'GET /visitor/my?status=pending',
    'GET /lms/courses?term=2026-1',
    'GET /lms/todo',
    'GET /lms/notices?size=10',
    'GET /lib/status',
    'GET /lib/seats',
    'GET /lib/seats/my',
    'GET /lib/spaces?type=研讨间&free=1',
    'GET /lib/spaces/my',
    'GET /lib/db?type=chinese&search=知网',
    'GET /lib/db/show/6',
    'GET /lib/news?size=10',
    'GET /lib/book/search?keyword=传播学&size=10',
    'GET /lib/book/show/01h0445426',
    'GET /room/free?date=2026-11-04&period=5-8',
    'GET /room/show?room=一教104&date=2026-11-04',
    'GET /net/status',
    'GET /net/devices',
    'GET /net/detail-log?size=10',
    'GET /mail/unread',
    'GET /mail/list?size=10',
    'GET /mail/show/<id>'
  ],
  note: '只读；login/logout 与 --show-pii 不暴露；个人身份字段默认脱敏；响应为 CLI --json 的输出'
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function buildArgv(url) {
  const segments = url.pathname.split('/').filter(Boolean);
  if (!segments.length) throw httpError(404, '缺少命令');
  for (let i = 0; i < segments.length; i++) {
    if (!SEGMENT_PATTERN.test(segments[i])) {
      throw httpError(400, '非法路径片段：' + segments[i]);
    }
  }
  if (!ALLOWED_ROOTS.has(segments[0])) {
    throw httpError(404, '未知或不允许的命令：' + segments[0]);
  }
  const normalizedPath = '/' + segments.join('/');
  const blocked = Array.from(BLOCKED_PATHS).some(function (prefix) {
    return normalizedPath === prefix || normalizedPath.indexOf(prefix + '/') === 0;
  });
  if (blocked) {
    throw httpError(403, '该命令需要在本机交互执行：' + normalizedPath);
  }

  const argv = segments.slice();
  const seen = new Set();
  for (const entry of url.searchParams) {
    const name = entry[0];
    const value = entry[1];
    if (name === 'json') continue;
    if (!FLAG_PATTERN.test(name) || BLOCKED_FLAGS.has(name)) {
      throw httpError(400, '非法选项：--' + name);
    }
    if (seen.has(name)) continue;
    seen.add(name);
    if (BOOLEAN_FLAGS.has(name)) {
      if (value === '' || value === '1' || value === 'true') argv.push('--' + name);
      else if (value !== '0' && value !== 'false') throw httpError(400, '选项 --' + name + ' 只接受 0 或 1');
      continue;
    }
    if (value === '') throw httpError(400, '选项 --' + name + ' 缺少值');
    argv.push('--' + name, value);
  }
  argv.push('--json');
  return argv;
}

function authorize(req, expectedKey) {
  return authorizeRequest(req, null, expectedKey);
}

function runCli(argv, options) {
  const opts = options || {};
  const env = Object.assign({}, process.env);
  delete env.CUC_SERVER_KEY;
  // 网关调用不得继承本地终端的原文开关。
  delete env.CUC_SHOW_PII;
  return new Promise(function (resolve) {
    execFile(process.execPath, [CLI_BIN].concat(argv), {
      timeout: opts.timeout || DEFAULT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
      encoding: 'utf8',
      env: env
    }, function (error, stdout, stderr) {
      let code = 0;
      if (error) {
        if (error.killed) code = 124;
        else if (typeof error.code === 'number') code = error.code;
        else code = -1;
      }
      resolve({
        code: code,
        stdout: stdout || '',
        stderr: stderr || '',
        signal: (error && error.signal) || null
      });
    });
  });
}

function statusForExit(code) {
  if (code === 0) return 200;
  if (code === 2) return 401;
  if (code === 3) return 502;
  if (code === 124) return 504;
  if (code === 130) return 400;
  if (code === 1) return 400;
  return 500;
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(text);
}

function createHandler(options) {
  const opts = options || {};
  const expectedKey = opts.key;
  const run = opts.runCli || runCli;
  const timeout = opts.timeout || DEFAULT_TIMEOUT_MS;
  const logging = opts.log !== false;

  return async function handler(req, res) {
    const started = Date.now();
    if (logging) {
      res.on('finish', function () {
        const pathname = String(req.url || '/').split('?')[0];
        process.stderr.write('[cuc-server] ' + req.method + ' ' + pathname + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms\n');
      });
    }

    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return sendJson(res, 405, { error: '只支持 GET' });
    }
    if (!authorize(req, expectedKey)) {
      return sendJson(res, 401, { error: '未授权：缺少或错误的 API Key' });
    }

    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch (error) {
      return sendJson(res, 400, { error: '非法 URL' });
    }
    if (url.pathname === '/' || url.pathname === '') {
      return sendJson(res, 200, INDEX);
    }

    let argv;
    try {
      argv = buildArgv(url);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    const result = await run(argv, { timeout: timeout });
    if (result.code !== 0) {
      const message = String(result.stderr || '').trim() || '命令执行失败（退出码 ' + result.code + '）';
      return sendJson(res, statusForExit(result.code), { error: message, exitCode: result.code });
    }

    const text = String(result.stdout || '').trim();
    let body;
    try {
      body = JSON.parse(text);
    } catch (error) {
      return sendJson(res, 502, { error: 'CLI 返回了非 JSON 输出', detail: text.slice(0, 2000) });
    }
    return sendJson(res, 200, body);
  };
}

function createServer(options) {
  const opts = options || {};
  const key = opts.key || process.env.CUC_SERVER_KEY;
  if (!key) throw new Error('缺少 CUC_SERVER_KEY');
  return http.createServer(createHandler({ key: key, runCli: opts.runCli, timeout: opts.timeout, log: opts.log }));
}

function main() {
  let server;
  try {
    server = createServer({});
  } catch (error) {
    process.stderr.write('cuc-server：' + error.message + '\n');
    process.exitCode = 1;
    return;
  }

  const host = process.env.CUC_SERVER_HOST || DEFAULT_HOST;
  const port = Number(process.env.CUC_SERVER_PORT) || DEFAULT_PORT;

  server.on('error', function (error) {
    process.stderr.write('cuc-server 启动失败：' + error.message + '\n');
    process.exitCode = 1;
  });
  server.listen(port, host, function () {
    process.stderr.write('cuc-server 已启动：http://' + host + ':' + port + '\n');
    if (host !== '127.0.0.1' && host !== 'localhost') {
      process.stderr.write('警告：服务监听在 ' + host + '，请确认 CUC_SERVER_KEY 足够随机并已限制网络访问\n');
    }
  });

  function shutdown() {
    server.close(function () { process.exit(0); });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  main,
  createServer,
  createHandler,
  buildArgv,
  authorize,
  statusForExit,
  runCli
};
