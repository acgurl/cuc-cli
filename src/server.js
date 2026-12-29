'use strict';

const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { authorize: authorizeRequest } = require('./http-auth');
const { HTTP_BLOCKED_FLAGS: BLOCKED_FLAGS, HTTP_BOOLEAN_FLAGS: BOOLEAN_FLAGS } = require('./flags');
const { CUCError, CODES, exitCodeFor } = require('./errors');
const Out = require('./output');
const privacy = require('./privacy');
const { parseArgs, dispatch } = require('./cli');
const store = require('./store');
const { createLoginManager } = require('./auth/login-manager');

const CLI_BIN = path.join(__dirname, '..', 'bin', 'cuc.js');
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8787;
const DEFAULT_TIMEOUT_MS = Number(process.env.CUC_SERVER_TIMEOUT_MS) || 60000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

const ALLOWED_ROOTS = new Set([
  'status', 'tt', 'timetable', 'jw', 'card', 'activity', 'act',
  'msg', 'message', 'inbox', 'notice', 'notices', 'portal',
  'visitor', 'visit', 'lms', 'lib', 'library',
  'room', 'classroom', 'lab', 'net', 'inet', 'network', 'mail', 'email',
  'qrcode', 'qr', 'idcode'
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
  usage: 'GET /<命令>/<子命令>?<选项>=<值>；支持 ?profile=<名称> 或请求头 X-CUC-Profile 指定用户配置；配置管理见 /profiles；微信扫码与子站点认证注销见 /auth/*',
  examples: [
    'GET /status',
    'GET /profiles',
    'POST /profiles',
    'POST /profiles/use',
    'DELETE /profiles/<name>',
    'GET /auth/status',
    'POST /auth/login/wechat?profile=alice',
    'GET /auth/login/wechat/<taskId>?wait=1',
    'GET /auth/login/wechat/<taskId>/qr',
    'DELETE /auth/login/wechat/<taskId>',
    'POST /auth/logout',
    'POST /auth/lib/book',
    'POST /auth/lib/book/logout',
    'POST /auth/mail',
    'POST /auth/mail/<taskId>/sms',
    'POST /auth/mail/logout',
    'POST /auth/net',
    'GET /auth/net/<taskId>/captcha',
    'POST /auth/net/<taskId>/submit',
    'POST /auth/net/<taskId>/sms',
    'DELETE /auth/net/<taskId>',
    'POST /auth/net/logout',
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
    'GET /lms/activity/123?course=456',
    'GET /lms/upload/789',
    'GET /lms/knowledge?course=456',
    'GET /lms/notices?size=10',
    'GET /lib/status',
    'GET /lib/seats',
    'GET /lib/seats/my',
    'GET /lib/seats/layout?id=room_id',
    'GET /lib/spaces?type=研讨间&free=1',
    'GET /lib/spaces/my',
    'GET /lib/db?type=chinese&search=知网',
    'GET /lib/db/show/6',
    'GET /lib/news?size=10',
    'GET /lib/book/search?keyword=传播学&size=10',
    'GET /lib/book/show/01h0445426',
    'GET /lib/book/my',
    'GET /lib/book/history?page=1&size=10',
    'GET /room/free?date=2026-11-04&period=5-8',
    'GET /room/show?room=一教104&date=2026-11-04',
    'GET /net/status',
    'GET /net/devices',
    'GET /net/detail-log?size=10',
    'GET /mail/unread',
    'GET /mail/list?size=10',
    'GET /mail/show/<id>',
    'GET /qrcode/show',
    'GET /qrcode/info'
  ],
  note: '业务查询只读；支持 /auth/* 统一认证微信扫码、馆藏 OPAC、校内邮箱及校园网认证与注销；不支持 --show-pii；个人身份字段默认脱敏；响应为 CLI --json 的输出'
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validateProfileOrThrow(value) {
  try {
    return store.validateProfileName(value);
  } catch (error) {
    throw httpError(400, error && error.message ? error.message : '非法的配置名称');
  }
}

function isMultiTenantEnabled(opts) {
  if (opts && opts.multiTenant !== undefined) return Boolean(opts.multiTenant);
  return /^(1|true|yes)$/i.test(String(process.env.CUC_MULTI_TENANT || '').trim());
}

function extractProfile(req, url, options) {
  const multiTenant = Boolean(options && options.multiTenant);
  if (url.searchParams.has('profile')) {
    if (multiTenant) {
      throw httpError(400, '多租户模式下不允许通过查询参数指定 profile');
    }
    return validateProfileOrThrow(url.searchParams.get('profile'));
  }
  const rawHeader = req.headers['x-cuc-profile'];
  if (typeof rawHeader === 'string' && rawHeader.trim()) {
    return validateProfileOrThrow(rawHeader.trim());
  }
  return null;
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
    if (name === 'profile') validateProfileOrThrow(value);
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
  delete env.CUC_PROFILE;
  if (opts.profile) {
    env.CUC_PROFILE = opts.profile;
  }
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

async function runInProcess(argv, options) {
  const opts = options || {};
  const timeoutMs = Number(opts.timeout) || DEFAULT_TIMEOUT_MS;
  const stdoutChunks = [];
  const stderrChunks = [];
  let outputBytes = 0;
  let overflowed = false;

  const sink = {
    color: false,
    writeStdout: function (text) {
      const str = String(text);
      outputBytes += Buffer.byteLength(str, 'utf8');
      if (outputBytes > MAX_OUTPUT_BYTES) {
        overflowed = true;
        return;
      }
      stdoutChunks.push(str);
    },
    writeStderr: function (text) {
      stderrChunks.push(String(text));
    }
  };

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    const code = error instanceof CUCError ? exitCodeFor(error) : 1;
    const message = error && error.message ? error.message : String(error);
    return { code: code, stdout: '', stderr: message, signal: null };
  }

  const effectiveProfile = opts.profile || (parsed.flags && parsed.flags.profile) || null;
  if (effectiveProfile) {
    try {
      store.validateProfileName(effectiveProfile);
    } catch (error) {
      return {
        code: error instanceof CUCError ? exitCodeFor(error) : 1,
        stdout: '',
        stderr: error && error.message ? error.message : String(error),
        signal: null
      };
    }
  }

  let timer = null;
  const timeoutPromise = new Promise(function (resolve) {
    timer = setTimeout(function () {
      resolve({
        code: 124,
        stdout: '',
        stderr: '命令执行超时',
        signal: 'SIGTERM'
      });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  const execPromise = (async function () {
    try {
      await Out.runWithOutput(sink, function () {
        return privacy.runWithPrivacy(false, function () {
          return store.runWithProfile(effectiveProfile, function () {
            return dispatch(parsed);
          });
        });
      });
      if (overflowed) {
        return { code: 1, stdout: '', stderr: '命令输出超过上限', signal: null };
      }
      return {
        code: 0,
        stdout: stdoutChunks.join(''),
        stderr: stderrChunks.join(''),
        signal: null
      };
    } catch (error) {
      const code = error instanceof CUCError ? exitCodeFor(error) : 1;
      const message = error && error.message ? error.message : String(error);
      const stderrText = stderrChunks.join('');
      return {
        code: code,
        stdout: stdoutChunks.join(''),
        stderr: stderrText ? stderrText + '\n' + message : message,
        signal: null
      };
    }
  })();

  try {
    return await Promise.race([execPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(text);
}

function statusForAuthError(error) {
  if (error && typeof error.status === 'number') return error.status;
  if (!error || !error.code) return 500;
  if (error.code === CODES.UPSTREAM_ERROR) return 502;
  if (error.code === CODES.TIMEOUT) return 504;
  if (error.code === CODES.INVALID_PARAM) return 400;
  if (error.code === CODES.AUTH_REQUIRED || error.code === CODES.AUTH_FAILED) return 401;
  return 500;
}

function readJsonBody(req, maxBytes) {
  const limit = maxBytes || 64 * 1024;
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let total = 0;
    let rejected = false;

    req.on('data', function (chunk) {
      if (rejected) return;
      total += chunk.length;
      if (total > limit) {
        rejected = true;
        reject(httpError(413, '请求体过大'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (rejected) return;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        reject(httpError(400, '请求体必须是有效的 JSON'));
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        reject(httpError(400, '请求体必须是 JSON 对象'));
        return;
      }
      resolve(parsed);
    });
    req.on('error', function (error) {
      if (rejected) return;
      reject(httpError(400, '读取请求体失败：' + (error && error.message ? error.message : String(error))));
    });
  });
}

function sendMethodNotAllowed(res, allow) {
  res.setHeader('Allow', allow);
  return sendJson(res, 405, { error: '只支持 ' + allow });
}

async function handleProfilesRoute(req, res, url) {
  const segments = url.pathname.split('/').filter(Boolean);
  try {
    if (segments.length === 1) {
      if (req.method === 'GET') {
        return sendJson(res, 200, {
          active: store.getActiveProfile(),
          current: store.currentProfile(),
          profiles: store.listProfiles()
        });
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const created = store.createProfile(body.name);
        return sendJson(res, 200, { created: true, name: created.name, active: created.active });
      }
      return sendMethodNotAllowed(res, 'GET, POST');
    }

    if (segments.length === 2 && segments[1] === 'use') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      const body = await readJsonBody(req);
      const active = store.setActiveProfile(body.name);
      return sendJson(res, 200, { switched: true, active: active });
    }

    if (segments.length === 2) {
      if (req.method !== 'DELETE') return sendMethodNotAllowed(res, 'DELETE');
      return sendJson(res, 200, store.deleteProfile(segments[1]));
    }

    return sendJson(res, 404, { error: '未知配置接口：' + url.pathname });
  } catch (error) {
    return sendJson(res, statusForAuthError(error), { error: error && error.message ? error.message : String(error) });
  }
}

async function handleAuthRoute(req, res, url, authManager, profile) {
  const segments = url.pathname.split('/').filter(Boolean);
  const taskOpts = profile ? { profile: profile } : undefined;

  try {
    if (segments.length === 2 && segments[1] === 'status') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      return sendJson(res, 200, authManager.getAuthStatus());
    }

    if (segments.length === 3 && segments[1] === 'login' && segments[2] === 'wechat') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      const task = await authManager.startWechatLogin();
      return sendJson(res, 200, task);
    }

    if (segments.length === 5 && segments[1] === 'login' && segments[2] === 'wechat' && segments[4] === 'qr') {
      const taskId = segments[3];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      const image = authManager.getQrImage(taskId, taskOpts);
      if (!image) return sendJson(res, 404, { error: '扫码任务或二维码不存在' });
      res.writeHead(200, {
        'Content-Type': image.mimeType || 'image/jpeg',
        'Content-Length': image.buffer.length,
        'Cache-Control': 'no-store'
      });
      res.end(image.buffer);
      return;
    }

    if (segments.length === 4 && segments[1] === 'login' && segments[2] === 'wechat') {
      const taskId = segments[3];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });

      if (req.method === 'DELETE') {
        const task = authManager.cancelTask(taskId, taskOpts);
        if (!task) return sendJson(res, 404, { error: '扫码任务不存在或已过期' });
        return sendJson(res, 200, task);
      }

      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET, DELETE');

      const waitRaw = url.searchParams.get('wait');
      let shouldWait = false;
      if (waitRaw !== null) {
        if (waitRaw === '' || waitRaw === '1' || waitRaw === 'true') shouldWait = true;
        else if (waitRaw !== '0' && waitRaw !== 'false') {
          return sendJson(res, 400, { error: '选项 wait 只接受 0 或 1' });
        }
      }

      let timeoutMs;
      if (url.searchParams.has('timeout')) {
        const rawTimeout = url.searchParams.get('timeout');
        const parsed = Number(rawTimeout);
        if (!rawTimeout || !Number.isFinite(parsed) || parsed <= 0) {
          return sendJson(res, 400, { error: '选项 timeout 必须是正数' });
        }
        timeoutMs = parsed;
      }

      if (!shouldWait) {
        const task = authManager.getTask(taskId, taskOpts);
        if (!task) return sendJson(res, 404, { error: '扫码任务不存在或已过期' });
        return sendJson(res, 200, task);
      }

      const ac = new AbortController();
      const onClose = function () {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const waitOpts = { timeoutMs: timeoutMs, signal: ac.signal };
        if (profile) waitOpts.profile = profile;
        const task = await authManager.waitForTask(taskId, waitOpts);
        if (res.writableEnded) return;
        if (!task) return sendJson(res, 404, { error: '扫码任务不存在或已过期' });
        return sendJson(res, 200, task);
      } finally {
        res.off('close', onClose);
      }
    }

    if (segments.length === 2 && segments[1] === 'logout') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, authManager.logout());
    }

    if (segments.length === 3 && segments[1] === 'lib' && segments[2] === 'book') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, await authManager.authOpac());
    }

    if (segments.length === 4 && segments[1] === 'lib' && segments[2] === 'book' && segments[3] === 'logout') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, authManager.logoutOpac());
    }

    if (segments.length === 2 && segments[1] === 'mail') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, await authManager.startMailAuth());
    }

    if (segments.length === 3 && segments[1] === 'mail' && segments[2] === 'logout') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, authManager.logoutMail());
    }

    if (segments.length === 4 && segments[1] === 'mail' && segments[3] === 'sms') {
      const taskId = segments[2];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      const body = await readJsonBody(req);
      const result = await authManager.submitMailSms(taskId, body.code, taskOpts);
      if (!result) return sendJson(res, 404, { error: '邮箱验证任务不存在或已过期' });
      return sendJson(res, 200, result);
    }

    if (segments.length === 2 && segments[1] === 'net') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, await authManager.startNetLogin());
    }

    if (segments.length === 3 && segments[1] === 'net' && segments[2] === 'logout') {
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      return sendJson(res, 200, authManager.logoutNet());
    }

    if (segments.length === 4 && segments[1] === 'net' && segments[3] === 'captcha') {
      const taskId = segments[2];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      const image = authManager.getNetCaptchaImage(taskId, taskOpts);
      if (!image) return sendJson(res, 404, { error: '校园网登录任务或验证码不存在' });
      res.writeHead(200, {
        'Content-Type': image.mimeType || 'image/png',
        'Content-Length': image.buffer.length,
        'Cache-Control': 'no-store'
      });
      res.end(image.buffer);
      return;
    }

    if (segments.length === 4 && segments[1] === 'net' && segments[3] === 'submit') {
      const taskId = segments[2];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      const body = await readJsonBody(req);
      const result = await authManager.submitNetLogin(taskId, body, taskOpts);
      if (!result) return sendJson(res, 404, { error: '校园网登录任务不存在或已过期' });
      return sendJson(res, 200, result);
    }

    if (segments.length === 4 && segments[1] === 'net' && segments[3] === 'sms') {
      const taskId = segments[2];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
      const body = await readJsonBody(req);
      const result = await authManager.submitNetSms(taskId, body.smsCode, taskOpts);
      if (!result) return sendJson(res, 404, { error: '校园网登录任务不存在或已过期' });
      return sendJson(res, 200, result);
    }

    if (segments.length === 3 && segments[1] === 'net') {
      const taskId = segments[2];
      if (!SEGMENT_PATTERN.test(taskId)) return sendJson(res, 400, { error: '非法任务 ID' });
      if (req.method !== 'DELETE') return sendMethodNotAllowed(res, 'DELETE');
      const result = authManager.cancelNetTask(taskId, taskOpts);
      if (!result) return sendJson(res, 404, { error: '校园网登录任务不存在或已过期' });
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: '未知认证接口：' + url.pathname });
  } catch (error) {
    return sendJson(res, statusForAuthError(error), { error: error && error.message ? error.message : String(error) });
  }
}

function createHandler(options) {
  const opts = options || {};
  const expectedKey = opts.key;
  const run = opts.runCli || runInProcess;
  const timeout = opts.timeout || DEFAULT_TIMEOUT_MS;
  const logging = opts.log !== false;
  const multiTenant = isMultiTenantEnabled(opts);
  let authManager = opts.authManager || null;

  function getAuthManager() {
    if (!authManager) authManager = createLoginManager();
    return authManager;
  }

  async function handler(req, res) {
    const started = Date.now();
    if (logging) {
      res.on('finish', function () {
        const pathname = String(req.url || '/').split('?')[0];
        process.stderr.write('[cuc-server] ' + req.method + ' ' + pathname + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms\n');
      });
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

    let requestedProfile = null;
    try {
      requestedProfile = extractProfile(req, url, { multiTenant: multiTenant });
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    if (url.pathname === '/profiles' || url.pathname.indexOf('/profiles/') === 0) {
      if (multiTenant) {
        return sendJson(res, 403, { error: '多租户模式下禁用配置管理接口' });
      }
      return store.runWithProfile(requestedProfile, function () {
        return handleProfilesRoute(req, res, url);
      });
    }

    if (url.pathname === '/auth' || url.pathname.indexOf('/auth/') === 0) {
      if (multiTenant && !requestedProfile) {
        return sendJson(res, 400, { error: '多租户模式必须提供 X-CUC-Profile 请求头' });
      }
      return store.runWithProfile(requestedProfile, function () {
        return handleAuthRoute(req, res, url, getAuthManager(), requestedProfile);
      });
    }

    if (req.method !== 'GET') {
      return sendMethodNotAllowed(res, 'GET');
    }
    if (url.pathname === '/' || url.pathname === '') {
      return sendJson(res, 200, INDEX);
    }
    if (multiTenant && !requestedProfile) {
      return sendJson(res, 400, { error: '多租户模式必须提供 X-CUC-Profile 请求头' });
    }

    let argv;
    try {
      argv = buildArgv(url);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    const runOptions = { timeout: timeout };
    if (requestedProfile && !url.searchParams.has('profile')) {
      runOptions.profile = requestedProfile;
    }
    const result = await run(argv, runOptions);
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
  }

  handler.getAuthManager = getAuthManager;
  return handler;
}

function createServer(options) {
  const opts = options || {};
  const key = opts.key || process.env.CUC_SERVER_KEY;
  if (!key) throw new Error('缺少 CUC_SERVER_KEY');
  const handler = createHandler({
    key: key,
    runCli: opts.runCli,
    timeout: opts.timeout,
    log: opts.log,
    authManager: opts.authManager,
    multiTenant: opts.multiTenant
  });
  const server = http.createServer(handler);
  server.on('close', function () {
    if (opts.authManager) {
      opts.authManager.dispose();
    } else if (typeof handler.getAuthManager === 'function') {
      // 仅当已被懒创建或直接通过 handler.dispose 关闭时安全释放
      handler.getAuthManager().dispose();
    }
  });
  return server;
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
  runCli,
  runInProcess
};
