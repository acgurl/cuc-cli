'use strict';

const crypto = require('node:crypto');
const { CUCError, CODES } = require('../errors');
const defaultPrivacy = require('../privacy');
const { loginWithWechat: defaultLoginWithWechat } = require('./wechat');
const { prepareLoginSession: defaultPrepareLoginSession } = require('../commands/auth');
const { requireSession: defaultRequireSession } = require('./session');
const { refreshOpacCookies: defaultRefreshOpacCookies } = require('../opac-auth');
const {
  ssoMailLogin: defaultSsoMailLogin,
  sendMailSmsCode: defaultSendMailSmsCode,
  submitMailSmsCode: defaultSubmitMailSmsCode
} = require('../mail-auth');
const {
  startInetLoginSession: defaultStartInetLoginSession,
  submitInetCredentials: defaultSubmitInetCredentials,
  submitInetSms: defaultSubmitInetSms
} = require('../inet-auth');
const {
  currentProfile: defaultCurrentProfile,
  runWithProfile: defaultRunWithProfile,
  loadConfig: defaultLoadConfig,
  loadSession: defaultLoadSession,
  saveSession: defaultSaveSession,
  clearSession: defaultClearSession,
  loadOpacCookies: defaultLoadOpacCookies,
  clearOpacCookies: defaultClearOpacCookies,
  loadMailSession: defaultLoadMailSession,
  saveMailSession: defaultSaveMailSession,
  clearMailSession: defaultClearMailSession,
  loadInetSession: defaultLoadInetSession,
  clearInetSession: defaultClearInetSession
} = require('../store');
const { renderQrTerminal: defaultRenderQrTerminal } = require('../qrcode');

const DEFAULT_TASK_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_RETENTION_MS = 5 * 60 * 1000;
const DEFAULT_MAX_TASKS_PER_PROFILE = 2;
const DEFAULT_GLOBAL_MAX_TASKS = 100;
const DEFAULT_WAIT_MS = 25 * 1000;
const MIN_WAIT_MS = 1000;
const MAX_WAIT_MS = 55 * 1000;

const TERMINAL_STATUSES = new Set(['confirmed', 'expired', 'cancelled', 'failed']);

function clampWaitMs(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_WAIT_MS;
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_WAIT_MS;
  return Math.max(MIN_WAIT_MS, Math.min(MAX_WAIT_MS, Math.round(num)));
}

function serializeTask(task, options) {
  const opts = options || {};
  const payload = {
    taskId: task.taskId,
    profile: task.profile || 'default',
    status: task.status,
    message: task.message,
    confirmUrl: task.confirmUrl,
    qrPath: '/auth/login/wechat/' + task.taskId + '/qr',
    qrMimeType: task.qrMimeType,
    qrText: task.qrText,
    refreshed: task.refreshed,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    expiresAt: task.expiresAt,
    warnings: task.warnings.slice(),
    error: task.error
  };
  if (opts.includeQrBase64 && task.qrBuffer) {
    payload.qrBase64 = task.qrBuffer.toString('base64');
  }
  return payload;
}

function createLoginManager(options) {
  const opts = options || {};
  const currentProfile = opts.currentProfile || defaultCurrentProfile;
  const runWithProfile = opts.runWithProfile || defaultRunWithProfile;
  const loginWithWechat = opts.loginWithWechat || defaultLoginWithWechat;
  const prepareLoginSession = opts.prepareLoginSession || defaultPrepareLoginSession;
  const loadSession = opts.loadSession || defaultLoadSession;
  const saveSession = opts.saveSession || defaultSaveSession;
  const clearSession = opts.clearSession || defaultClearSession;
  const loadConfig = opts.loadConfig || defaultLoadConfig;
  const renderQrTerminal = opts.renderQrTerminal || defaultRenderQrTerminal;
  const loadOpacCookies = opts.loadOpacCookies || defaultLoadOpacCookies;
  const refreshOpacCookies = opts.refreshOpacCookies || defaultRefreshOpacCookies;
  const clearOpacCookies = opts.clearOpacCookies || defaultClearOpacCookies;
  const requireSession = opts.requireSession || defaultRequireSession;
  const loadMailSession = opts.loadMailSession || defaultLoadMailSession;
  const saveMailSession = opts.saveMailSession || defaultSaveMailSession;
  const clearMailSession = opts.clearMailSession || defaultClearMailSession;
  const ssoMailLogin = opts.ssoMailLogin || defaultSsoMailLogin;
  const sendMailSmsCode = opts.sendMailSmsCode || defaultSendMailSmsCode;
  const submitMailSmsCode = opts.submitMailSmsCode || defaultSubmitMailSmsCode;
  const startInetLoginSession = opts.startInetLoginSession || defaultStartInetLoginSession;
  const submitInetCredentials = opts.submitInetCredentials || defaultSubmitInetCredentials;
  const submitInetSms = opts.submitInetSms || defaultSubmitInetSms;
  const loadInetSession = opts.loadInetSession || defaultLoadInetSession;
  const clearInetSession = opts.clearInetSession || defaultClearInetSession;
  const privacy = opts.privacy || defaultPrivacy;
  const taskTimeoutMs = Number(opts.taskTimeoutMs) || DEFAULT_TASK_TIMEOUT_MS;
  const retentionMs = opts.retentionMs === undefined ? DEFAULT_RETENTION_MS : Number(opts.retentionMs);
  const maxTasksPerProfile = Number(opts.maxTasksPerProfile || opts.maxTasks) || DEFAULT_MAX_TASKS_PER_PROFILE;
  const maxGlobalTasks = Number(opts.maxGlobalTasks) || DEFAULT_GLOBAL_MAX_TASKS;

  const tasks = new Map();
  const mailTasks = new Map();
  const netTasks = new Map();

  function tooManyTasksError() {
    const error = new CUCError(CODES.UPSTREAM_ERROR, '当前登录任务过多，请稍后重试');
    error.status = 429;
    return error;
  }

  function cleanupExpiringMap(map) {
    const now = Date.now();
    map.forEach(function (entry, id) {
      if (entry.expiresAtMs && now >= entry.expiresAtMs) {
        map.delete(id);
      }
    });
  }

  function enforceMapLimit(map, profile) {
    const sameProfileKeys = [];
    map.forEach(function (entry, id) {
      if (entry.profile === profile) sameProfileKeys.push(id);
    });
    while (sameProfileKeys.length >= maxTasksPerProfile) {
      const oldestKey = sameProfileKeys.shift();
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
    if (map.size >= maxGlobalTasks) {
      throw tooManyTasksError();
    }
  }

  function getValidTask(map, taskId) {
    cleanupExpiringMap(map);
    return map.get(taskId) || null;
  }

  function safeQrText(confirmUrl) {
    if (!confirmUrl) return null;
    try {
      return renderQrTerminal(confirmUrl, { color: false });
    } catch (error) {
      return null;
    }
  }

  function notifyWaiters(task) {
    const callbacks = Array.from(task.waiters);
    task.waiters.clear();
    callbacks.forEach(function (fn) { fn(); });
  }

  function cleanupTasks() {
    const now = Date.now();
    tasks.forEach(function (task, taskId) {
      if (!TERMINAL_STATUSES.has(task.status)) return;
      if (task.finishedAtMs && now - task.finishedAtMs >= retentionMs) {
        tasks.delete(taskId);
      }
    });
  }

  function finishTask(task, status, message, errorMessage) {
    task.status = status;
    task.message = message;
    task.error = errorMessage || null;
    task.updatedAt = new Date().toISOString();
    task.finishedAtMs = Date.now();
    task.version += 1;
    notifyWaiters(task);
  }

  function cancelTask(taskId, options) {
    cleanupTasks();
    const task = tasks.get(taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return null;
    if (!TERMINAL_STATUSES.has(task.status)) {
      finishTask(task, 'cancelled', '已取消微信扫码登录', '已取消微信扫码登录');
      task.controller.abort();
    }
    return serializeTask(task, { includeQrBase64: false });
  }

  function enforceMaxActiveTasks(profile) {
    const activeForProfile = [];
    let totalActive = 0;
    tasks.forEach(function (task) {
      if (!TERMINAL_STATUSES.has(task.status)) {
        totalActive++;
        if (task.profile === profile) activeForProfile.push(task);
      }
    });
    while (activeForProfile.length >= maxTasksPerProfile) {
      const oldest = activeForProfile.shift();
      cancelTask(oldest.taskId);
      totalActive--;
    }
    if (totalActive >= maxGlobalTasks) {
      throw tooManyTasksError();
    }
  }

  function startWechatLogin() {
    cleanupTasks();
    const profile = currentProfile();
    enforceMaxActiveTasks(profile);

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const task = {
      taskId: crypto.randomBytes(16).toString('hex'),
      profile: profile,
      status: 'pending',
      message: '正在获取微信登录二维码…',
      confirmUrl: null,
      imageUrl: null,
      qrBuffer: null,
      qrMimeType: null,
      qrText: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(nowMs + taskTimeoutMs).toISOString(),
      finishedAtMs: null,
      refreshed: false,
      version: 0,
      warnings: [],
      error: null,
      controller: new AbortController(),
      waiters: new Set()
    };
    tasks.set(task.taskId, task);

    return new Promise(function (resolveInitial, rejectInitial) {
      let initialSettled = false;

      function failInitial(error) {
        if (initialSettled) return false;
        initialSettled = true;
        tasks.delete(task.taskId);
        rejectInitial(error);
        return true;
      }

      Promise.resolve().then(function () {
        return loginWithWechat({
          saveImage: false,
          includeImage: true,
          timeoutMs: taskTimeoutMs,
          signal: task.controller.signal,
          onQrCode: function (qr) {
            if (task.controller.signal.aborted || TERMINAL_STATUSES.has(task.status)) return;
            task.confirmUrl = qr.confirmUrl || null;
            task.imageUrl = qr.imageUrl || null;
            task.qrBuffer = qr.imageBuffer || null;
            task.qrMimeType = qr.imageMimeType || (qr.imageBuffer ? 'image/jpeg' : null);
            task.qrText = safeQrText(task.confirmUrl);
            task.updatedAt = new Date().toISOString();

            if (!initialSettled) {
              initialSettled = true;
              task.status = 'pending';
              task.message = '请使用微信扫一扫二维码并在手机上确认登录';
              task.version += 1;
              resolveInitial(serializeTask(task, { includeQrBase64: true }));
              return;
            }

            if (qr.refreshed) {
              task.refreshed = true;
              task.status = 'pending';
              task.message = '二维码已刷新，请重新扫码';
              task.version += 1;
              notifyWaiters(task);
            }
          },
          onStatus: function (msg) {
            if (!initialSettled || TERMINAL_STATUSES.has(task.status)) return;
            const text = String(msg || '');
            if (text.indexOf('已扫码') !== -1) {
              task.status = 'scanned';
            } else if (text.indexOf('取消登录') !== -1) {
              task.status = 'pending';
            }
            task.message = text;
            task.updatedAt = new Date().toISOString();
            task.version += 1;
            notifyWaiters(task);
          }
        });
      }).then(async function (result) {
        if (task.controller.signal.aborted || TERMINAL_STATUSES.has(task.status)) {
          if (!initialSettled) {
            const err = new Error('已取消微信扫码登录');
            err.code = CODES.CANCELLED;
            failInitial(err);
          }
          return;
        }

        const warnings = Array.isArray(result.warnings) ? result.warnings.slice() : [];
        const tokens = await prepareLoginSession(result, {
          onWarning: function (warning) {
            warnings.push(String(warning));
          }
        });

        if (task.controller.signal.aborted || TERMINAL_STATUSES.has(task.status)) {
          return;
        }

        await runWithProfile(task.profile, async function () {
          const config = loadConfig() || {};
          saveSession(result.jar, {
            source: 'wechat',
            username: config.username || null,
            tokens: tokens
          });
        });

        task.warnings = warnings;
        finishTask(task, 'confirmed', '登录成功（微信扫码），会话已保存', null);
      }).catch(function (error) {
        if (failInitial(error)) return;
        if (TERMINAL_STATUSES.has(task.status)) {
          notifyWaiters(task);
          return;
        }

        const message = (error && error.message) || String(error || '微信登录失败');
        if (task.controller.signal.aborted || (error && error.code === CODES.CANCELLED)) {
          finishTask(task, 'cancelled', '已取消微信扫码登录', message);
          return;
        }
        if (error && error.code === CODES.TIMEOUT) {
          finishTask(task, 'expired', message, message);
          return;
        }
        finishTask(task, 'failed', message, message);
      });
    });
  }

  function getTask(taskId, options) {
    cleanupTasks();
    const task = tasks.get(taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return null;
    return serializeTask(task, options);
  }

  function waitForTask(taskId, options) {
    cleanupTasks();
    const task = tasks.get(taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return Promise.resolve(null);
    if (TERMINAL_STATUSES.has(task.status)) {
      return Promise.resolve(serializeTask(task, { includeQrBase64: false }));
    }

    const opts = options || {};
    const waitMs = clampWaitMs(opts.timeoutMs);
    const signal = opts.signal;
    if (signal && signal.aborted) {
      return Promise.resolve(serializeTask(task, { includeQrBase64: false }));
    }

    const startVersion = task.version;
    return new Promise(function (resolve) {
      let settled = false;
      let timer = null;

      function done() {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        task.waiters.delete(onUpdate);
        if (signal) signal.removeEventListener('abort', done);
        const includeQrBase64 = Boolean(task.refreshed && task.status === 'pending' && task.version !== startVersion);
        resolve(serializeTask(task, { includeQrBase64: includeQrBase64 }));
      }

      function onUpdate() {
        if (task.version !== startVersion || TERMINAL_STATUSES.has(task.status)) {
          done();
        }
      }

      task.waiters.add(onUpdate);
      if (signal) signal.addEventListener('abort', done, { once: true });
      timer = setTimeout(done, waitMs);
      if (typeof timer.unref === 'function') timer.unref();
    });
  }

  function getQrImage(taskId, options) {
    cleanupTasks();
    const task = tasks.get(taskId);
    if (!task || !task.qrBuffer || (options && options.profile && task.profile !== options.profile)) return null;
    return {
      buffer: task.qrBuffer,
      mimeType: task.qrMimeType || 'image/jpeg'
    };
  }

  function logout() {
    const profile = currentProfile();
    const cleared = Boolean(clearSession());
    return {
      loggedOut: true,
      cleared: cleared,
      profile: profile
    };
  }

  async function authOpac() {
    const profile = currentProfile();
    const result = await refreshOpacCookies({ headless: true });
    return {
      authenticated: true,
      profile: profile,
      updatedAt: (result && result.updatedAt) || new Date().toISOString(),
      message: '馆藏检索会话已刷新并保存'
    };
  }

  function logoutOpac() {
    const profile = currentProfile();
    const cleared = Boolean(clearOpacCookies());
    return {
      loggedOut: true,
      cleared: cleared,
      profile: profile
    };
  }

  async function startMailAuth() {
    cleanupExpiringMap(mailTasks);
    const profile = currentProfile();
    const ssoSession = requireSession();
    const existingMail = loadMailSession();
    const step = await ssoMailLogin(ssoSession.jar, {
      mailJar: existingMail ? existingMail.jar : null
    });

    if (step.status === 'ok') {
      saveMailSession(step.jar, {
        source: 'sso',
        email: step.email,
        origin: step.origin,
        sid: step.sid
      });
      return {
        profile: profile,
        status: 'confirmed',
        source: 'sso',
        origin: step.origin,
        email: privacy.maskEmail(step.email),
        message: '校内邮箱认证成功（统一认证直连）'
      };
    }

    const smsRes = await sendMailSmsCode(step.jar, step.challenge);
    enforceMapLimit(mailTasks, profile);
    const taskId = crypto.randomBytes(16).toString('hex');
    const expiresAtMs = Date.now() + taskTimeoutMs;
    const expiresAt = new Date(expiresAtMs).toISOString();
    mailTasks.set(taskId, {
      taskId: taskId,
      profile: profile,
      jar: step.jar,
      challenge: step.challenge,
      expiresAtMs: expiresAtMs,
      expiresAt: expiresAt
    });

    return {
      taskId: taskId,
      profile: profile,
      status: 'sms_required',
      mobile: privacy.maskPhone(step.challenge.mobile),
      message: smsRes.message,
      expiresAt: expiresAt
    };
  }

  async function submitMailSms(taskId, code, options) {
    const task = getValidTask(mailTasks, taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return null;

    const verified = await runWithProfile(task.profile, async function () {
      const res = await submitMailSmsCode(task.jar, task.challenge, code);
      saveMailSession(res.jar, {
        source: 'sms',
        email: res.email,
        origin: res.origin,
        sid: res.sid
      });
      return res;
    });
    mailTasks.delete(taskId);
    return {
      taskId: taskId,
      profile: task.profile,
      status: 'confirmed',
      source: 'sms',
      origin: verified.origin,
      email: privacy.maskEmail(verified.email),
      message: '校内邮箱短信认证成功，会话已保存'
    };
  }

  function logoutMail() {
    const profile = currentProfile();
    const cleared = Boolean(clearMailSession());
    return {
      loggedOut: true,
      cleared: cleared,
      profile: profile
    };
  }

  async function startNetLogin() {
    cleanupExpiringMap(netTasks);
    const profile = currentProfile();
    enforceMapLimit(netTasks, profile);
    const ssoProbe = safeProbeSite(loadSession);
    const ssoJar = ssoProbe.data && ssoProbe.data.jar ? ssoProbe.data.jar : null;
    const session = await startInetLoginSession(ssoJar ? { ssoJar: ssoJar } : {});
    const taskId = crypto.randomBytes(16).toString('hex');
    const expiresAtMs = Date.now() + taskTimeoutMs;
    const expiresAt = new Date(expiresAtMs).toISOString();
    netTasks.set(taskId, {
      taskId: taskId,
      profile: profile,
      session: session,
      status: 'captcha_required',
      username: null,
      encryptedPassword: null,
      verifyCode: null,
      expiresAtMs: expiresAtMs,
      expiresAt: expiresAt
    });

    return {
      taskId: taskId,
      profile: profile,
      status: 'captcha_required',
      message: '请识别图形验证码并提交校园网账号密码',
      captchaPath: '/auth/net/' + taskId + '/captcha',
      captchaMimeType: session.captchaMimeType,
      captchaBase64: session.captchaBuffer.toString('base64'),
      expiresAt: expiresAt
    };
  }

  function getNetCaptchaImage(taskId, options) {
    const task = getValidTask(netTasks, taskId);
    if (!task || !task.session || !task.session.captchaBuffer || (options && options.profile && task.profile !== options.profile)) return null;
    return {
      buffer: task.session.captchaBuffer,
      mimeType: task.session.captchaMimeType || 'image/png'
    };
  }

  async function submitNetLogin(taskId, payload, options) {
    const task = getValidTask(netTasks, taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return null;
    if (task.status !== 'captcha_required') {
      throw new CUCError(CODES.INVALID_PARAM, '当前任务状态不允许提交账号密码');
    }

    const body = payload || {};
    const res = await runWithProfile(task.profile, async function () {
      const config = loadConfig() || {};
      const username = body.username || config.username;
      return submitInetCredentials(task.session, {
        username: username,
        password: body.password,
        verifyCode: body.verifyCode
      });
    });

    if (res.status === 'sms_required') {
      task.username = res.username;
      task.encryptedPassword = res.encryptedPassword;
      task.verifyCode = res.verifyCode;
      task.status = 'sms_required';
      return {
        taskId: taskId,
        profile: task.profile,
        status: 'sms_required',
        message: res.message
      };
    }

    netTasks.delete(taskId);
    return {
      taskId: taskId,
      profile: task.profile,
      status: 'confirmed',
      source: 'password',
      username: privacy.maskAccount(res.username),
      message: '校园网登录成功，会话已保存'
    };
  }

  async function submitNetSms(taskId, smsCode, options) {
    const task = getValidTask(netTasks, taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return null;
    if (task.status !== 'sms_required') {
      throw new CUCError(CODES.INVALID_PARAM, '当前任务无需短信验证码或状态无效');
    }

    const res = await runWithProfile(task.profile, async function () {
      return submitInetSms(task.session, {
        username: task.username,
        encryptedPassword: task.encryptedPassword,
        verifyCode: task.verifyCode,
        smsCode: smsCode
      });
    });

    netTasks.delete(taskId);
    return {
      taskId: taskId,
      profile: task.profile,
      status: 'confirmed',
      source: 'password',
      username: privacy.maskAccount(res.username),
      message: '校园网登录成功，会话已保存'
    };
  }

  function cancelNetTask(taskId, options) {
    const task = getValidTask(netTasks, taskId);
    if (!task || (options && options.profile && task.profile !== options.profile)) return null;
    netTasks.delete(taskId);
    return {
      taskId: taskId,
      profile: task.profile,
      status: 'cancelled',
      message: '已取消校园网登录任务'
    };
  }

  function logoutNet() {
    const profile = currentProfile();
    const cleared = Boolean(clearInetSession());
    return {
      loggedOut: true,
      cleared: cleared,
      profile: profile
    };
  }

  function safeProbeSite(fn) {
    try {
      return { data: fn(), corrupted: false };
    } catch (error) {
      return { data: null, corrupted: true };
    }
  }

  function getAuthStatus() {
    const profile = currentProfile();
    const ssoProbe = safeProbeSite(loadSession);
    const mailProbe = safeProbeSite(loadMailSession);
    const inetProbe = safeProbeSite(loadInetSession);
    const opacProbe = safeProbeSite(loadOpacCookies);
    const sso = ssoProbe.data;
    const mail = mailProbe.data;
    const inet = inetProbe.data;
    const opac = opacProbe.data;
    const result = {
      profile: profile,
      sso: {
        loggedIn: Boolean(sso),
        source: sso ? sso.source : null,
        updatedAt: sso ? sso.updatedAt : null
      },
      mail: {
        loggedIn: Boolean(mail),
        email: mail ? mail.email : null,
        updatedAt: mail ? mail.updatedAt : null
      },
      net: {
        loggedIn: Boolean(inet),
        username: inet ? inet.username : null,
        updatedAt: inet ? inet.updatedAt : null
      },
      opac: {
        loggedIn: Boolean(opac),
        updatedAt: opac ? opac.updatedAt : null
      }
    };
    if (ssoProbe.corrupted || mailProbe.corrupted || inetProbe.corrupted || opacProbe.corrupted) {
      result.corrupted = true;
    }
    return result;
  }

  function dispose() {
    tasks.forEach(function (task) {
      if (!TERMINAL_STATUSES.has(task.status)) {
        finishTask(task, 'cancelled', '服务已关闭，扫码任务已取消', '服务已关闭，扫码任务已取消');
        task.controller.abort();
      } else {
        notifyWaiters(task);
      }
    });
    tasks.clear();
    mailTasks.clear();
    netTasks.clear();
  }

  return {
    getAuthStatus,
    startWechatLogin,
    getTask,
    waitForTask,
    getQrImage,
    cancelTask,
    logout,
    authOpac,
    logoutOpac,
    startMailAuth,
    submitMailSms,
    logoutMail,
    startNetLogin,
    getNetCaptchaImage,
    submitNetLogin,
    submitNetSms,
    cancelNetTask,
    logoutNet,
    dispose
  };
}

module.exports = {
  createLoginManager,
  serializeTask
};
