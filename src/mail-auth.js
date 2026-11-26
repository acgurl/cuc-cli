'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CookieJar } = require('./cookies');
const { CUCError, CODES, authRequired } = require('./errors');
const { isSsoUrl } = require('./util');
const { promptText } = require('./prompt');
const { requireSession } = require('./auth/session');
const { loginSiteWithBrowser } = require('./auth/browser');
const { loadMailSession, saveMailSession } = require('./store');

const MAIL_SSO_URL = 'https://apps.cuc.edu.cn/api/sso/go/mail/';
const ENTRY_ORIGIN = 'https://entry.qiye.163.com';
const DEFAULT_WEB_HOST = 'mail.qiye.163.com';
const MAIL_AUTH_MESSAGE = '校内邮箱未认证或会话已过期，请运行 cuc mail auth 完成认证';

const WEBMAIL_SESSION_COOKIES = new Set(['Coremail', 'Coremail.sid', 'QIYE_SESS', 'NTES_SESS']);

function normalizeDomain(domain) {
  return String(domain || '').toLowerCase().replace(/^\./, '');
}

function isMailDomain(domain) {
  const d = normalizeDomain(domain);
  return d === 'qiye.163.com' ||
    d.endsWith('.qiye.163.com') ||
    d === '163.com' ||
    d.endsWith('.163.com');
}

function isWebmailHost(hostname, options) {
  const host = normalizeDomain(hostname);
  if (!host) return false;
  if (options && options.mailOrigin) {
    try {
      if (host === normalizeDomain(new URL(options.mailOrigin).hostname)) return true;
    } catch (error) {
      // 忽略无效测试配置
    }
  }
  return /\.qiye\.163\.com$/i.test(host) && !/^entry\.qiye\.163\.com$/i.test(host);
}

function isEntryHost(hostname, options) {
  const host = normalizeDomain(hostname);
  if (!host) return false;
  if (host === 'entry.qiye.163.com') return true;
  if (options && options.entryOrigin) {
    try {
      return host === normalizeDomain(new URL(options.entryOrigin).hostname);
    } catch (error) {
      return false;
    }
  }
  return false;
}

function extractMailCookies(jar, extraMatcher) {
  const out = new CookieJar();
  if (!jar) return out;
  const list = jar.toJSON();
  for (let i = 0; i < list.length; i++) {
    const cookie = list[i];
    if (isMailDomain(cookie.domain) || (typeof extraMatcher === 'function' && extraMatcher(cookie))) {
      out.add(cookie);
    }
  }
  return out;
}

function mergeMailCookies(targetJar, mailJar) {
  if (!targetJar || !mailJar) return;
  const list = mailJar.toJSON();
  for (let i = 0; i < list.length; i++) {
    targetJar.add(list[i]);
  }
}

function extractMailSessionFromUrl(urlStr, options) {
  if (!urlStr) return null;
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch (error) {
    return null;
  }
  if (!isWebmailHost(parsed.hostname, options)) return null;
  const sid = parsed.searchParams.get('sid');
  if (!sid) return null;
  return {
    origin: parsed.origin,
    sid: sid,
    url: parsed.href
  };
}

function extractMailSessionFromHtml(html, baseUrl, options) {
  if (!html) return null;
  const urlMatch = /(?:https?:\/\/[a-z0-9.-]+(?::\d+)?|\/)[^\s"'<>]*\bsid=([A-Za-z0-9._-]+)/i.exec(html);
  if (urlMatch) {
    try {
      const resolved = new URL(urlMatch[0], baseUrl);
      const fromUrl = extractMailSessionFromUrl(resolved.href, options);
      if (fromUrl) return fromUrl;
    } catch (error) {
      // 回退到内联 sid 提取
    }
  }

  let parsedBase = null;
  try {
    parsedBase = baseUrl ? new URL(baseUrl) : null;
  } catch (error) {
    parsedBase = null;
  }
  if (parsedBase && isWebmailHost(parsedBase.hostname, options)) {
    const inlineMatch = /\bsid\s*[:=]\s*["']([A-Za-z0-9._-]{8,})["']/i.exec(html);
    if (inlineMatch) {
      return {
        origin: parsedBase.origin,
        sid: inlineMatch[1],
        url: parsedBase.href
      };
    }
  }
  return null;
}

function extractSidFromCookies(jar, options) {
  if (!jar) return { origin: null, sid: null, hasSessionCookie: false };
  const list = jar.toJSON();
  let sid = null;
  let origin = null;
  let hasSessionCookie = false;

  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const domain = normalizeDomain(c.domain);
    if (c.name === 'Coremail.sid' && c.value) {
      sid = c.value;
      hasSessionCookie = true;
    } else if (WEBMAIL_SESSION_COOKIES.has(c.name) && c.value) {
      hasSessionCookie = true;
    }
    if (!origin && (/^mail[^.]*\.qiye\.163\.com$/i.test(domain) || isWebmailHost(domain, options))) {
      origin = (options && options.mailOrigin) ? new URL(options.mailOrigin).origin : ('https://' + domain);
    }
  }
  return { origin: origin, sid: sid, hasSessionCookie: hasSessionCookie };
}

function parseSmsChallenge(urlStr, options) {
  if (!urlStr) return null;
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch (error) {
    return null;
  }
  if (!isEntryHost(parsed.hostname, options)) return null;
  if (parsed.pathname.indexOf('/static/login/sms/') === -1) return null;

  const sp = parsed.searchParams;
  return {
    domain: sp.get('domain') || '',
    accountName: sp.get('account_name') || '',
    mobile: sp.get('mobile') || null,
    force2fa: sp.get('force2fa') === 'true',
    webHost: sp.get('webHost') || sp.get('webmailhost') || DEFAULT_WEB_HOST,
    uid: sp.get('uid') || null,
    search: parsed.search || '',
    url: parsed.href
  };
}

async function ssoMailLogin(ssoJar, options) {
  const opts = options || {};
  const workingJar = ssoJar ? CookieJar.fromJSON(ssoJar.toJSON()) : new CookieJar();
  if (opts.mailJar) mergeMailCookies(workingJar, opts.mailJar);

  const ssoUrl = opts.ssoUrl || MAIL_SSO_URL;
  const http = new HttpClient({ jar: workingJar, timeout: opts.timeout || 20000 });
  const res = await http.request(ssoUrl, { follow: true, label: '校内邮箱单点登录' });
  const html = await res.text();

  if (isSsoUrl(res.url) || isLoginHtml(html)) {
    throw authRequired(ssoUrl, '统一认证会话已过期，请先运行 cuc login 重新登录');
  }

  const challenge = parseSmsChallenge(res.url, opts);
  if (challenge) {
    return {
      status: 'sms_required',
      challenge: challenge,
      jar: workingJar
    };
  }

  const sessionInfo = extractMailSessionFromUrl(res.url, opts) ||
    extractMailSessionFromHtml(html, res.url, opts);
  if (sessionInfo) {
    return {
      status: 'ok',
      origin: sessionInfo.origin,
      sid: sessionInfo.sid,
      email: null,
      jar: extractMailCookies(workingJar, opts.isMailCookie)
    };
  }

  const cookieSid = extractSidFromCookies(workingJar, opts);
  if (isWebmailHost(new URL(res.url).hostname, opts) && (cookieSid.sid || cookieSid.hasSessionCookie)) {
    return {
      status: 'ok',
      origin: cookieSid.origin || new URL(res.url).origin,
      sid: cookieSid.sid,
      email: null,
      jar: extractMailCookies(workingJar, opts.isMailCookie)
    };
  }

  throw new CUCError(CODES.UPSTREAM_ERROR, '校内邮箱单点登录返回了未预期的页面：' + res.url);
}

async function sendMailSmsCode(workingJar, challenge, options) {
  const opts = options || {};
  const notify = opts.onStatus || function () {};
  const entryOrigin = opts.entryOrigin || new URL(challenge.url).origin;
  const http = new HttpClient({ jar: workingJar, timeout: opts.timeout || 20000 });

  const sendUrl = entryOrigin + '/login/sms/send_code.jsp?' + new URLSearchParams({
    r: String(Math.random()),
    domain: challenge.domain,
    account_name: challenge.accountName
  }).toString();

  const sendRes = await http.request(sendUrl, {
    method: 'GET',
    headers: {
      Referer: challenge.url,
      'X-Requested-With': 'XMLHttpRequest'
    },
    label: '发送邮箱短信验证码'
  });
  const sendText = (await sendRes.text()).trim();
  const sendCode = parseInt(sendText, 10);

  if (sendCode === 0) {
    const message = '短信验证码已发送至 ' + (challenge.mobile || '绑定手机');
    notify(message);
    return { sent: true, throttled: false, message: message };
  }
  if (sendCode === 2) {
    const message = '验证码发送过于频繁，若已收到最近一条验证码可直接输入，或稍后重试';
    notify(message);
    return { sent: false, throttled: true, message: message };
  }
  if (sendCode === 1) {
    throw new CUCError(CODES.AUTH_FAILED, '邮箱验证会话已过期，请重新发起邮箱认证');
  }
  throw new CUCError(CODES.UPSTREAM_ERROR, '短信验证码发送失败（响应：' + sendText + '）');
}

async function submitMailSmsCode(workingJar, challenge, rawCode, options) {
  const opts = options || {};
  const entryOrigin = opts.entryOrigin || new URL(challenge.url).origin;
  const http = new HttpClient({ jar: workingJar, timeout: opts.timeout || 20000 });

  const code = String(rawCode || '').trim();
  if (!/^\d{6}$/.test(code)) {
    throw new CUCError(CODES.INVALID_PARAM, '请输入 6 位数字短信验证码');
  }

  const form = new URLSearchParams({
    domain: challenge.domain,
    account_name: challenge.accountName,
    _version: '',
    autoEntry: 'true',
    code: code,
    pass_2fa: challenge.force2fa ? '' : (opts.trustDevice === false ? '0' : '1')
  });

  const submitUrl = entryOrigin + '/login/mobileLogin' + (challenge.search || '');
  const submitRes = await http.request(submitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: challenge.url,
      Origin: entryOrigin
    },
    body: form.toString(),
    label: '提交邮箱短信验证码'
  });
  const html = await submitRes.text();

  const stillSms = parseSmsChallenge(submitRes.url, opts);
  if (stillSms) {
    const msg = new URL(submitRes.url).searchParams.get('msg');
    if (msg === 'wrongcode') {
      throw new CUCError(CODES.AUTH_FAILED, '短信验证码错误，请重试');
    }
    throw new CUCError(CODES.AUTH_FAILED, '短信验证未通过，请重试');
  }

  const sessionInfo = extractMailSessionFromUrl(submitRes.url, opts) ||
    extractMailSessionFromHtml(html, submitRes.url, opts);
  const mailJar = extractMailCookies(workingJar, opts.isMailCookie);
  const cookieSid = extractSidFromCookies(mailJar, opts);

  if (!sessionInfo && !cookieSid.sid && !cookieSid.hasSessionCookie && !cookieSid.origin) {
    throw new CUCError(CODES.AUTH_FAILED, '短信验证已提交但未获取到邮箱会话，可改用 cuc mail auth --web');
  }

  const email = challenge.uid ||
    (challenge.accountName && challenge.domain ? (challenge.accountName + '@' + challenge.domain) : null);

  return {
    origin: (sessionInfo && sessionInfo.origin) || cookieSid.origin || ('https://' + challenge.webHost),
    sid: (sessionInfo && sessionInfo.sid) || cookieSid.sid || null,
    email: email,
    jar: mailJar
  };
}

async function completeSms2fa(workingJar, challenge, options) {
  const opts = options || {};
  await sendMailSmsCode(workingJar, challenge, opts);
  const rawCode = opts.onCode
    ? await opts.onCode(challenge)
    : await promptText('请输入 6 位短信验证码：');
  return submitMailSmsCode(workingJar, challenge, rawCode, opts);
}

async function authMailWithSso(options) {
  const opts = options || {};
  const notify = opts.onStatus || function () {};
  const ssoJar = opts.ssoJar || requireSession().jar;
  const existingMail = opts.mailSession !== undefined ? opts.mailSession : loadMailSession();

  notify('正在通过统一认证进入校内邮箱…');
  const step = await ssoMailLogin(ssoJar, {
    mailJar: existingMail ? existingMail.jar : null,
    ssoUrl: opts.ssoUrl,
    entryOrigin: opts.entryOrigin,
    mailOrigin: opts.mailOrigin,
    isMailCookie: opts.isMailCookie,
    timeout: opts.timeout
  });

  if (step.status === 'ok') {
    if (!opts.noSave) {
      saveMailSession(step.jar, { source: 'sso', email: step.email, origin: step.origin, sid: step.sid });
    }
    return {
      source: 'sso',
      origin: step.origin,
      sid: step.sid,
      email: step.email,
      jar: step.jar
    };
  }

  notify('检测到邮箱短信二次验证，正在请求验证码…');
  const verified = await completeSms2fa(step.jar, step.challenge, opts);
  if (!opts.noSave) {
    saveMailSession(verified.jar, {
      source: 'sms',
      email: verified.email,
      origin: verified.origin,
      sid: verified.sid
    });
  }
  return {
    source: 'sms',
    origin: verified.origin,
    sid: verified.sid,
    email: verified.email,
    jar: verified.jar
  };
}

function browserCookiesToMailJar(cookies) {
  const jar = new CookieJar();
  const list = Array.isArray(cookies) ? cookies : [];
  for (let i = 0; i < list.length; i++) {
    const cookie = list[i];
    if (!isMailDomain(cookie.domain)) continue;
    const expires = cookie.session ? null : Math.round(Number(cookie.expirationDate || 0) * 1000) || null;
    if (expires !== null && expires <= Date.now()) continue;
    jar.add({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      hostOnly: !String(cookie.domain || '').startsWith('.'),
      path: cookie.path || '/',
      secure: !!cookie.secure,
      httpOnly: !!cookie.httpOnly,
      expires: expires
    });
  }
  return jar;
}

function isBrowserMailLoggedIn(allCookies) {
  const list = Array.isArray(allCookies) ? allCookies : [];
  const hasWebmail = list.some(function (cookie) {
    const domain = normalizeDomain(cookie.domain);
    if (!isMailDomain(domain)) return false;
    if (/^mail[^.]*\.qiye\.163\.com$/i.test(domain) && cookie.value) return true;
    return WEBMAIL_SESSION_COOKIES.has(cookie.name) && !!cookie.value;
  });
  if (!hasWebmail) return null;
  const jar = browserCookiesToMailJar(list);
  return jar.cookies.length ? jar : null;
}

async function authMailWithBrowser(options) {
  const opts = options || {};
  const result = await loginSiteWithBrowser({
    url: opts.ssoUrl || MAIL_SSO_URL,
    host: 'qiye.163.com',
    keep: !!opts.keep,
    headless: !!opts.headless,
    show: !!opts.show,
    noOpen: !!opts.noOpen,
    cdpUrl: opts.cdpUrl,
    onStatus: opts.onStatus,
    initialStatus: '请在浏览器中完成校内邮箱登录与短信验证（建议勾选“信任此设备”）',
    windowStatus: '请在浏览器窗口中完成校内邮箱登录与短信验证（建议勾选“信任此设备”），成功后会自动继续…',
    isLoggedIn: function (_candidateJar, allCookies) {
      return isBrowserMailLoggedIn(allCookies);
    }
  });

  const cookieSid = extractSidFromCookies(result.jar);
  const origin = cookieSid.origin || ('https://' + DEFAULT_WEB_HOST);
  const sid = cookieSid.sid || null;
  if (!opts.noSave) {
    saveMailSession(result.jar, { source: 'web', origin: origin, sid: sid });
  }
  return {
    source: 'web',
    origin: origin,
    sid: sid,
    email: null,
    jar: result.jar,
    kept: !!result.kept,
    reused: !!result.reused,
    headless: !!result.headless
  };
}

module.exports = {
  MAIL_SSO_URL,
  ENTRY_ORIGIN,
  DEFAULT_WEB_HOST,
  MAIL_AUTH_MESSAGE,
  isMailDomain,
  extractMailCookies,
  mergeMailCookies,
  extractMailSessionFromUrl,
  extractMailSessionFromHtml,
  extractSidFromCookies,
  parseSmsChallenge,
  ssoMailLogin,
  sendMailSmsCode,
  submitMailSmsCode,
  completeSms2fa,
  authMailWithSso,
  authMailWithBrowser,
  __test: {
    browserCookiesToMailJar,
    isBrowserMailLoggedIn
  }
};
