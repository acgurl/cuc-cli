'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { promptText, promptHidden } = require('../prompt');
const { loadConfig, saveConfig, loadSession, saveSession, clearSession, sessionPath } = require('../store');
const { loginWithPassword } = require('../auth/cas');
const { loginWithBrowser } = require('../auth/browser');
const { refreshOpacCookies, opacAutoAuthEnabled } = require('../opac-auth');
const { inspectSession, persistRefreshed } = require('../auth/session');
const { TimetableClient } = require('../timetable');
const { MessageClient } = require('../message');
const { LmsClient } = require('../lms');
const { acquireTokens: acquireActivityTokens } = require('../apps-portal');

function readStdin() {
  if (process.stdin.isTTY) {
    return Promise.reject(new CUCError(CODES.INVALID_PARAM, '--password-stdin 需要从管道读取密码，例如 echo "密码" | cuc login --password-stdin'));
  }
  return new Promise(function (resolve, reject) {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', function (chunk) { data += chunk; });
    process.stdin.on('end', function () { resolve(data.replace(/[\r\n]+$/, '')); });
    process.stdin.on('error', reject);
  });
}

async function activityTokensFor(jar) {
  try {
    return await acquireActivityTokens(jar);
  } catch (error) {
    Out.printWarning('活动平台会话未建立：' + error.message);
    return null;
  }
}

async function establishMessageSession(jar) {
  try {
    await new MessageClient({ jar: jar }).ensureLogin();
    return true;
  } catch (error) {
    Out.printWarning('消息中心会话未建立：' + error.message);
    return false;
  }
}

async function establishLmsSession(jar) {
  try {
    await new LmsClient(jar).ensureLogin();
    return true;
  } catch (error) {
    Out.printWarning('畅课会话未建立：' + error.message);
    return false;
  }
}

async function prepareLoginSession(result) {
  const tokens = await activityTokensFor(result.jar);
  await establishMessageSession(result.jar);
  await establishLmsSession(result.jar);
  return tokens ? { activity: tokens } : null;
}

async function handleLogin(flags) {
  const config = loadConfig();
  if (flags.web) {
    const result = await loginWithBrowser({
      keep: !!flags.keep,
      onStatus: Out.printStatus
    });
    const tokens = await prepareLoginSession(result);
    saveSession(result.jar, {
      source: 'web',
      username: config.username || null,
      tokens: tokens
    });
    if (opacAutoAuthEnabled()) {
      try {
        await refreshOpacCookies({ headless: true, onStatus: Out.printStatus });
        Out.printStatus('馆藏检索会话已保存');
      } catch (error) {
        Out.printWarning('馆藏检索人机检测未完成：' + error.message);
      }
    }
    Out.printWarnings(result.warnings || []);
    Out.printSuccess('登录成功（网页登录），会话已保存到 ' + sessionPath());
    if (result.kept) Out.printStatus('按要求保留浏览器窗口');
    return;
  }

  let username = flags.user || process.env.CUC_USERNAME || config.username;
  if (!username) {
    username = String(await promptText('学号或手机号：')).trim();
  }
  if (!username) throw new CUCError(CODES.INVALID_PARAM, '未提供用户名');

  let password = process.env.CUC_PASSWORD;
  if (flags['password-stdin']) password = await readStdin();
  else if (!password) password = await promptHidden('密码：');
  if (!password) throw new CUCError(CODES.INVALID_PARAM, '未提供密码');

  const result = await loginWithPassword({
    username: username,
    password: password,
    onCaptcha: async function (context) {
      Out.printStatus('验证码图片已打开：' + context.file);
      return promptText('请输入验证码：');
    }
  });

  const tokens = await prepareLoginSession(result);
  saveConfig({ username: username });
  saveSession(result.jar, {
    source: 'password',
    username: username,
    tokens: tokens
  });
  Out.printWarnings(result.warnings);
  Out.printSuccess('登录成功（密码登录），会话已保存到 ' + sessionPath());
}

function handleLogout() {
  const removed = clearSession();
  Out.printSuccess(removed ? '本地会话已清除' : '当前没有保存的会话');
}

const STATUS_SITES = [
  ['timetable', '课表站点'],
  ['card', '校园卡站点'],
  ['lms', '畅课平台'],
  ['activity', '活动平台'],
  ['message', '消息中心'],
  ['visitor', '访客门户']
];

function anySiteUp(result) {
  return STATUS_SITES.some(function (site) { return result[site[0]]; });
}

function sessionTitle(result) {
  const up = anySiteUp(result);
  if (result.sso) return up ? '会话有效' : '统一认证有效，站点会话不可用';
  if (up) return '统一认证已过期（站点缓存仍部分可用）';
  return '会话已过期';
}

async function sessionProfile(result) {
  if (!result.timetable) return null;
  try {
    return await new TimetableClient(result.jar).profile();
  } catch (error) {
    return null;
  }
}

function statusPayload(session, result, profile) {
  return {
    loggedIn: true,
    valid: result.sso || anySiteUp(result),
    sso: result.sso,
    source: session.source,
    username: session.username,
    updatedAt: session.updatedAt,
    timetable: result.timetable,
    card: result.card,
    lms: result.lms,
    activity: result.activity,
    activityUser: result.activityUser,
    message: result.message,
    messageUser: result.messageUser,
    visitor: result.visitor,
    visitorInfo: result.visitorInfo,
    profile: profile,
    errors: result.errors
  };
}

function printSession(result, session, profile) {
  const pairs = [
    ['来源', session.source === 'web' ? '网页登录' : '密码登录'],
    ['保存时间', session.updatedAt || '未知'],
    ['统一认证', result.sso ? Out.green('可用') : Out.red('不可用')]
  ];
  STATUS_SITES.forEach(function (site) {
    pairs.push([site[1], result[site[0]] ? Out.green('可用') : Out.red('不可用')]);
  });
  Out.printKeyValues(pairs);
  if (profile) {
    const who = [profile.name, profile.studentId, profile.college].filter(Boolean).join(' · ');
    if (who) Out.printKeyValues([['身份', who]]);
  }
}

function printSessionErrors(result) {
  const printed = new Set();
  STATUS_SITES.forEach(function (site) {
    const message = result.errors[site[0]];
    if (!message || printed.has(message)) return;
    printed.add(message);
    Out.printWarning(message);
  });
}

async function handleStatus(flags) {
  const session = loadSession();
  if (!session) {
    if (flags.json) {
      Out.printJson({ loggedIn: false });
    } else {
      Out.printTitle('未登录');
      Out.printStatus('运行 cuc login（密码）或 cuc login --web（网页）');
    }
    return;
  }

  Out.printStatus('正在检查会话…');
  const result = await inspectSession(session);
  const refreshed = persistRefreshed(session, result.jar, result.tokens);
  const profile = await sessionProfile(result);

  if (flags.json) {
    Out.printJson(statusPayload(session, result, profile));
    return;
  }

  Out.printTitle(sessionTitle(result));
  printSession(result, session, profile);
  if (refreshed) Out.printStatus('已刷新并保存会话');
  if (!result.sso) {
    Out.printStatus('运行 cuc login 或 cuc login --web 重新登录');
  } else if (!anySiteUp(result)) {
    Out.printStatus('统一认证仍然有效，站点会话会在下次调用时自动重建');
  }
  printSessionErrors(result);
}

module.exports = { handleLogin, handleLogout, handleStatus };
