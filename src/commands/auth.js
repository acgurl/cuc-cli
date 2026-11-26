'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { promptText, promptHidden, openFile } = require('../prompt');
const { loadConfig, saveConfig, loadSession, saveSession, clearSession, sessionPath, currentProfile } = require('../store');
const { loginWithPassword } = require('../auth/cas');
const { loginWithWechat } = require('../auth/wechat');
const { loginWithBrowser } = require('../auth/browser');
const { renderQrTerminal } = require('../qrcode');
const { refreshOpacCookies, opacAutoAuthEnabled } = require('../opac-auth');
const { inspectSession, persistRefreshed, withSessionRefreshLock } = require('../auth/session');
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

async function activityTokensFor(jar, warn) {
  try {
    return await acquireActivityTokens(jar);
  } catch (error) {
    warn('活动平台会话未建立：' + error.message);
    return null;
  }
}

async function establishMessageSession(jar, warn) {
  try {
    await new MessageClient({ jar: jar }).ensureLogin();
    return true;
  } catch (error) {
    warn('消息中心会话未建立：' + error.message);
    return false;
  }
}

async function establishLmsSession(jar, warn) {
  try {
    await new LmsClient(jar).ensureLogin();
    return true;
  } catch (error) {
    warn('畅课会话未建立：' + error.message);
    return false;
  }
}

// 三个站点会话互不依赖，并行建立；任一失败只告警，不影响登录结果。
async function prepareLoginSession(result, options) {
  const opts = options || {};
  const warn = typeof opts.onWarning === 'function' ? opts.onWarning : Out.printWarning;
  const [tokens] = await Promise.all([
    activityTokensFor(result.jar, warn),
    establishMessageSession(result.jar, warn),
    establishLmsSession(result.jar, warn)
  ]);
  return tokens ? { activity: tokens } : null;
}

function resolveLoginMode(flags, env) {
  const f = flags || {};
  const e = env || process.env;
  const explicitWeb = !!(f.web || f.headless || f.show || f.keep || f['cdp-url']);
  const explicitPassword = !!(f.password || f['password-stdin'] || f.user);
  const explicitQr = !!(f.qr || f.open);

  const active = [
    explicitWeb && '--web',
    explicitPassword && '--password',
    explicitQr && '--qr'
  ].filter(Boolean);
  if (active.length > 1) {
    throw new CUCError(CODES.INVALID_PARAM, '登录方式选项冲突（' + active.join(' / ') + ' 不能同时使用）');
  }
  if (explicitWeb) return 'web';
  if (explicitPassword) return 'password';
  if (explicitQr) return 'wechat';
  if (e.CUC_PASSWORD) return 'password';
  return 'wechat';
}

async function handleLogin(flags) {
  const config = loadConfig();
  if (flags.headless && flags.show) {
    throw new CUCError(CODES.INVALID_PARAM, '--headless 与 --show 不能同时使用');
  }

  const mode = resolveLoginMode(flags);

  if (mode === 'wechat') {
    const result = await loginWithWechat({
      onStatus: Out.printStatus,
      onQrCode: async function (qr) {
        process.stderr.write('\n' + renderQrTerminal(qr.confirmUrl, {
          color: Out.isColorEnabled()
        }) + '\n\n');
        Out.printStatus('请使用微信扫一扫上方二维码并在手机上确认登录（按 Ctrl+C 取消）');
        if (qr.imageFile) {
          if (flags.open) {
            const opened = await openFile(qr.imageFile);
            if (opened && opened.opened) {
              Out.printStatus('已同时打开二维码图片：' + qr.imageFile);
            } else {
              Out.printStatus('未能自动打开图片，可手动查看：' + qr.imageFile);
            }
          } else {
            Out.printStatus('如终端无法清晰扫码，可打开图片：' + qr.imageFile + '（或运行 cuc login --open）');
          }
        }
      }
    });
    const tokens = await prepareLoginSession(result);
    saveSession(result.jar, {
      source: 'wechat',
      username: config.username || null,
      tokens: tokens
    });
    Out.printWarnings(result.warnings || []);
    Out.printSuccess('登录成功（微信扫码，配置：' + currentProfile() + '），会话已保存到 ' + sessionPath());
    return;
  }

  if (mode === 'web') {
    const result = await loginWithBrowser({
      keep: !!flags.keep,
      headless: !!flags.headless,
      show: !!flags.show,
      noOpen: !!flags['no-open'],
      cdpUrl: flags['cdp-url'],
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
        await refreshOpacCookies({
          headless: true,
          cdpUrl: flags['cdp-url'],
          onStatus: Out.printStatus
        });
        Out.printStatus('馆藏检索会话已保存');
      } catch (error) {
        Out.printWarning('馆藏检索人机检测未完成：' + error.message);
      }
    }
    Out.printWarnings(result.warnings || []);
    Out.printSuccess('登录成功（网页登录，配置：' + currentProfile() + '），会话已保存到 ' + sessionPath());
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
      if (context.opened) {
        Out.printStatus('验证码图片已打开：' + context.file);
      } else {
        Out.printStatus('未能自动打开验证码图片，请查看文件：' + context.file);
      }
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
  Out.printSuccess('登录成功（密码登录，配置：' + currentProfile() + '），会话已保存到 ' + sessionPath());
}

function handleLogout() {
  const removed = clearSession();
  const profileName = currentProfile();
  Out.printSuccess(removed ? '本地会话已清除（配置：' + profileName + '）' : '当前没有保存的会话（配置：' + profileName + '）');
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

function statusPayload(session, result, profile, profileName) {
  return {
    loggedIn: true,
    profileName: profileName || currentProfile(),
    valid: result.sso || anySiteUp(result),
    sso: result.sso,
    source: session.source,
    updatedAt: session.updatedAt,
    timetable: result.timetable,
    card: result.card,
    lms: result.lms,
    activity: result.activity,
    message: result.message,
    visitor: result.visitor,
    profile: profile,
    errors: result.errors
  };
}

const SOURCE_LABELS = {
  wechat: '微信扫码',
  web: '网页登录',
  password: '密码登录'
};

function printSession(result, session, profile, profileName) {
  const pairs = [
    ['配置', profileName || currentProfile()],
    ['来源', SOURCE_LABELS[session.source] || session.source || '未知'],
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
  const profileName = currentProfile();
  const session = loadSession();
  if (!session) {
    if (flags.json) {
      Out.printJson({ loggedIn: false, profileName: profileName });
    } else {
      Out.printTitle('未登录（配置：' + profileName + '）');
      Out.printStatus('运行 cuc login（微信扫码）、cuc login --web（网页）或 cuc login --password（密码）');
    }
    return;
  }

  Out.printStatus('正在检查会话…');
  const checked = await withSessionRefreshLock(async function () {
    const latest = loadSession();
    if (!latest) return null;
    const result = await inspectSession(latest);
    const refreshed = persistRefreshed(latest, result.jar, result.tokens);
    return { session: latest, result: result, refreshed: refreshed };
  });
  if (!checked) {
    if (flags.json) {
      Out.printJson({ loggedIn: false, profileName: profileName });
    } else {
      Out.printTitle('未登录（配置：' + profileName + '）');
      Out.printStatus('运行 cuc login（微信扫码）、cuc login --web（网页）或 cuc login --password（密码）');
    }
    return;
  }
  const result = checked.result;
  const refreshed = checked.refreshed;
  const latestSession = checked.session;
  const profile = await sessionProfile(result);

  if (flags.json) {
    Out.printJson(statusPayload(latestSession, result, profile, profileName));
    return;
  }

  Out.printTitle(sessionTitle(result));
  printSession(result, latestSession, profile, profileName);
  if (refreshed) Out.printStatus('已刷新并保存会话');
  if (!result.sso) {
    Out.printStatus('运行 cuc login 或 cuc login --web 重新登录');
  } else if (!anySiteUp(result)) {
    Out.printStatus('统一认证仍然有效，站点会话会在下次调用时自动重建');
  }
  printSessionErrors(result);
}

module.exports = { handleLogin, handleLogout, handleStatus, statusPayload, resolveLoginMode, prepareLoginSession };
