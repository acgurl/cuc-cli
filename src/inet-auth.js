'use strict';

const fs = require('node:fs');
const { HttpClient } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { rsaPkcs1EncryptBase64 } = require('./crypto');
const { CookieJar } = require('./cookies');
const { ensureHome, captchaPath, saveInetSession } = require('./store');
const { openFile, promptText } = require('./prompt');
const { decodeHtmlEntities } = require('./util');
const { loginSiteWithBrowser } = require('./auth/browser');
const {
  INET_ORIGIN,
  INET_SSO_AUTH_MESSAGE,
  isInetGatewayAuthUrl,
  filterInetCookies,
  isInetLoginPage
} = require('./inet');

function parseInetLoginForm(html) {
  const csrfMatch = /<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i.exec(html || '') ||
    /<input[^>]*name=["']_csrf-8800["'][^>]*value=["']([^"']+)["']/i.exec(html || '');
  const pubMatch = /id=["']public["'][^>]*value=["']([^"']+)["']/i.exec(html || '');
  const captchaMatch = /id=["']loginform-verifycode-image["'][^>]*src=["']([^"']+)["']/i.exec(html || '');

  if (!csrfMatch || !pubMatch) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '校园网登录页解析失败，请稍后重试');
  }
  return {
    csrfToken: decodeHtmlEntities(csrfMatch[1]),
    publicKey: decodeHtmlEntities(pubMatch[1]),
    captchaUrl: captchaMatch ? decodeHtmlEntities(captchaMatch[1]) : '/site/captcha'
  };
}

async function verifyInetJar(jar, origin) {
  const base = origin || INET_ORIGIN;
  const http = new HttpClient({ jar: jar, timeout: 10000 });
  try {
    const response = await http.request(base + '/home', { follow: false, label: '校园网会话校验' });
    const html = await response.text();
    if (response.status === 200 && !isInetLoginPage(response.url, html)) {
      return jar;
    }
    return null;
  } catch (error) {
    return null;
  }
}

async function startInetLoginSession(options) {
  const opts = options || {};
  const origin = opts.origin || INET_ORIGIN;
  const notify = opts.onStatus || function () {};

  const jar = opts.ssoJar && typeof opts.ssoJar.toJSON === 'function'
    ? CookieJar.fromJSON(opts.ssoJar.toJSON())
    : new CookieJar();
  const http = new HttpClient({ jar: jar, timeout: opts.timeout || 20000 });

  notify('正在获取校园网登录页…');
  const loginPage = await http.getPage(origin + '/', { label: '校园网登录页' });
  if (isInetGatewayAuthUrl(loginPage.url)) {
    throw authRequired(loginPage.url, INET_SSO_AUTH_MESSAGE);
  }
  const form = parseInetLoginForm(loginPage.html);

  const captchaResp = await http.request(new URL(form.captchaUrl, origin).href, { label: '校园网验证码' });
  const captchaBuffer = Buffer.from(await captchaResp.buffer());
  const rawType = captchaResp.headers && typeof captchaResp.headers.get === 'function'
    ? captchaResp.headers.get('content-type')
    : '';
  const captchaMimeType = (rawType ? String(rawType).split(';')[0].trim().toLowerCase() : '') || 'image/png';

  return {
    jar: jar,
    origin: origin,
    form: form,
    captchaBuffer: captchaBuffer,
    captchaMimeType: captchaMimeType
  };
}

async function finalizeInetLogin(session, options) {
  const opts = options || {};
  const origin = session.origin;
  const http = new HttpClient({ jar: session.jar, timeout: opts.timeout || 20000 });

  const submitPage = await http.request(origin + '/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: origin + '/'
    },
    body: new URLSearchParams({
      '_csrf-8800': session.form.csrfToken,
      'LoginForm[username]': opts.username,
      'LoginForm[password]': opts.encryptedPassword,
      'LoginForm[verifyCode]': opts.verifyCode,
      'LoginForm[smsCode]': opts.smsCode || ''
    }).toString(),
    label: '校园网提交登录'
  });
  const submitHtml = await submitPage.text();
  if (isInetLoginPage(submitPage.url, submitHtml)) {
    throw new CUCError(CODES.AUTH_FAILED, '校园网登录未通过，请检查账号、密码或验证码');
  }

  const verified = await verifyInetJar(session.jar, origin);
  if (!verified) {
    throw new CUCError(CODES.AUTH_FAILED, '校园网登录成功但会话校验失败');
  }
  const cleanJar = filterInetCookies(session.jar, origin);
  if (!opts.noSave) {
    saveInetSession(cleanJar, { source: 'password', username: opts.username });
  }
  return {
    status: 'ok',
    jar: cleanJar,
    source: 'password',
    username: opts.username
  };
}

async function submitInetCredentials(session, options) {
  const opts = options || {};
  if (!session || !session.jar || !session.form) {
    throw new CUCError(CODES.INVALID_PARAM, '校园网登录会话无效');
  }
  if (!opts.username) throw new CUCError(CODES.INVALID_PARAM, '未提供用户名');
  if (!opts.password) throw new CUCError(CODES.INVALID_PARAM, '未提供密码');
  const verifyCode = String(opts.verifyCode || '').trim();
  if (!verifyCode) throw new CUCError(CODES.INVALID_PARAM, '未输入验证码');

  const origin = session.origin;
  const http = new HttpClient({ jar: session.jar, timeout: opts.timeout || 20000 });
  const encryptedPassword = rsaPkcs1EncryptBase64(opts.password, session.form.publicKey);
  const validateResp = await http.request(origin + '/site/validate-user', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-Token': session.form.csrfToken,
      Referer: origin + '/'
    },
    body: new URLSearchParams({
      '_csrf-8800': session.form.csrfToken,
      'LoginForm[username]': opts.username,
      'LoginForm[password]': encryptedPassword,
      'LoginForm[verifyCode]': verifyCode
    }).toString(),
    label: '校园网账号校验'
  });

  let validateData;
  try {
    validateData = await validateResp.json();
  } catch (error) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '校园网登录校验响应无法解析');
  }
  if (!validateData || !validateData.success) {
    throw new CUCError(CODES.AUTH_FAILED, (validateData && validateData.message) || '用户名、密码或验证码错误');
  }

  if (validateData.inputSms) {
    return {
      status: 'sms_required',
      message: validateData.message || '请输入短信验证码',
      username: opts.username,
      encryptedPassword: encryptedPassword,
      verifyCode: verifyCode
    };
  }

  return finalizeInetLogin(session, {
    username: opts.username,
    encryptedPassword: encryptedPassword,
    verifyCode: verifyCode,
    smsCode: '',
    timeout: opts.timeout,
    noSave: opts.noSave
  });
}

async function submitInetSms(session, options) {
  const opts = options || {};
  if (!session || !session.jar || !session.form) {
    throw new CUCError(CODES.INVALID_PARAM, '校园网登录会话无效');
  }
  const smsCode = String(opts.smsCode || '').trim();
  if (!smsCode) throw new CUCError(CODES.INVALID_PARAM, '未输入短信验证码');

  const origin = session.origin;
  const http = new HttpClient({ jar: session.jar, timeout: opts.timeout || 20000 });
  const smsResp = await http.request(origin + '/site/validate-smscode', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-Token': session.form.csrfToken,
      Referer: origin + '/'
    },
    body: new URLSearchParams({
      uname: opts.username,
      code: smsCode
    }).toString(),
    label: '校园网短信验证'
  });
  let smsData;
  try {
    smsData = await smsResp.json();
  } catch (error) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '校园网短信校验响应无法解析');
  }
  if (!smsData || !smsData.success) {
    throw new CUCError(CODES.AUTH_FAILED, (smsData && smsData.message) || '短信验证码错误');
  }

  return finalizeInetLogin(session, {
    username: opts.username,
    encryptedPassword: opts.encryptedPassword,
    verifyCode: opts.verifyCode,
    smsCode: smsCode,
    timeout: opts.timeout,
    noSave: opts.noSave
  });
}

async function loginInetWithPassword(options) {
  const opts = options || {};
  const notify = opts.onStatus || function () {};
  if (!opts.username) throw new CUCError(CODES.INVALID_PARAM, '未提供用户名');
  if (!opts.password) throw new CUCError(CODES.INVALID_PARAM, '未提供密码');

  const session = await startInetLoginSession(opts);
  const file = opts.captchaFile || captchaPath();
  ensureHome();
  fs.writeFileSync(file, session.captchaBuffer, { mode: 0o600 });

  let opened = false;
  if (opts.open) {
    const res = await openFile(file);
    opened = !!(res && res.opened);
  }

  let verifyCode;
  if (typeof opts.onCaptcha === 'function') {
    verifyCode = await opts.onCaptcha({ file: file, opened: opened });
  } else {
    notify('验证码已保存到 ' + file);
    verifyCode = await promptText('请输入验证码：');
  }

  let result = await submitInetCredentials(session, {
    username: opts.username,
    password: opts.password,
    verifyCode: verifyCode,
    timeout: opts.timeout,
    noSave: opts.noSave
  });

  if (result.status === 'sms_required') {
    let smsCode;
    if (typeof opts.onSms === 'function') {
      smsCode = await opts.onSms({ message: result.message });
    } else {
      if (result.message) notify(result.message);
      smsCode = await promptText('请输入短信验证码：');
    }
    result = await submitInetSms(session, {
      username: result.username,
      encryptedPassword: result.encryptedPassword,
      verifyCode: result.verifyCode,
      smsCode: smsCode,
      timeout: opts.timeout,
      noSave: opts.noSave
    });
  }

  return { jar: result.jar, source: 'password', username: opts.username };
}

async function loginInetWithBrowser(options) {
  const opts = options || {};
  const origin = opts.origin || INET_ORIGIN;
  const result = await loginSiteWithBrowser({
    url: origin + '/login',
    host: new URL(origin).hostname,
    keep: !!opts.keep,
    headless: !!opts.headless,
    show: !!opts.show,
    noOpen: !!opts.noOpen,
    cdpUrl: opts.cdpUrl,
    onStatus: opts.onStatus,
    initialStatus: '请在浏览器中完成校园网自助平台登录（含图形验证码）',
    windowStatus: '请在浏览器窗口中完成校园网自助平台登录，成功后会自动继续…',
    isLoggedIn: function (candidateJar) {
      return verifyInetJar(candidateJar, origin);
    }
  });
  if (!opts.noSave) {
    saveInetSession(result.jar, { source: 'web' });
  }
  return Object.assign({ source: 'web' }, result);
}

module.exports = {
  parseInetLoginForm,
  verifyInetJar,
  startInetLoginSession,
  submitInetCredentials,
  submitInetSms,
  loginInetWithPassword,
  loginInetWithBrowser
};
