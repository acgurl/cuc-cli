'use strict';

const fs = require('node:fs');
const { CookieJar } = require('../cookies');
const { HttpClient, isLoginHtml } = require('../http');
const { CUCError, CODES } = require('../errors');
const { encryptCasPassword } = require('../crypto');
const { decodeHtmlEntities, stripTags, isSsoUrl } = require('../util');
const { openFile } = require('../prompt');
const { captchaPath, ensureHome } = require('../store');

const SSO = 'https://sso.cuc.edu.cn';
const CAS_LOGIN = SSO + '/authserver/login';
const CAS_CHECK_CAPTCHA = SSO + '/authserver/checkNeedCaptcha.htl';
const CAS_CAPTCHA_IMAGE = SSO + '/authserver/getCaptcha.htl';
const BKJW_APP = 'https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb/*default/index.do';
const PCARD_LOGIN = 'https://pcard.cuc.edu.cn/servicehall/casClient/login';

function inputValue(html, nameOrId) {
  const escaped = nameOrId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp('<input[^>]*\\b(?:id|name)=["\']' + escaped + '["\'][^>]*\\bvalue=["\']([^"\']*)["\']', 'i'),
    new RegExp('<input[^>]*\\bvalue=["\']([^"\']*)["\'][^>]*\\b(?:id|name)=["\']' + escaped + '["\']', 'i')
  ];
  for (let i = 0; i < patterns.length; i++) {
    const match = patterns[i].exec(html);
    if (match) return decodeHtmlEntities(match[1]);
  }
  return null;
}

function parseLoginPage(html) {
  const captchaSwitch = /captchaSwitch\s*=\s*["'](\d)["']/i.exec(html || '');
  return {
    execution: inputValue(html, 'execution'),
    salt: inputValue(html, 'pwdEncryptSalt'),
    captchaSwitch: captchaSwitch ? captchaSwitch[1] : null
  };
}

function extractLoginError(html) {
  const match = /id=["']showErrorTip["'][^>]*>([\s\S]*?)<\/\w+/i.exec(html || '');
  if (!match) return null;
  const text = decodeHtmlEntities(stripTags(match[1])).replace(/\s+/g, ' ').trim();
  return text || null;
}

async function checkNeedCaptcha(http, username) {
  try {
    const response = await http.request(CAS_CHECK_CAPTCHA + '?username=' + encodeURIComponent(username), {
      headers: { Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' }
    });
    const text = await response.text();
    const json = JSON.parse(text);
    return !!json.isNeed;
  } catch (error) {
    return false;
  }
}

function looksLikeSecondFactor(url) {
  return isSsoUrl(url) && !/\/authserver\/login/.test(url);
}

async function loginWithPassword(options) {
  const opts = options || {};
  if (!opts.username) throw new CUCError(CODES.INVALID_PARAM, '缺少用户名');
  if (!opts.password) throw new CUCError(CODES.INVALID_PARAM, '缺少密码');

  const jar = new CookieJar();
  const http = new HttpClient({ jar: jar });
  const service = opts.service || BKJW_APP;
  const loginUrl = CAS_LOGIN + '?service=' + encodeURIComponent(service);

  const page = await http.getPage(loginUrl);
  if (page.status !== 200) throw new CUCError(CODES.UPSTREAM_ERROR, '统一认证登录页返回 HTTP ' + page.status);
  const parsed = parseLoginPage(page.html);
  if (!parsed.execution || !parsed.salt) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '无法解析统一认证登录页，上游页面可能已改版');
  }

  let captcha = '';
  if (await checkNeedCaptcha(http, opts.username)) {
    if (parsed.captchaSwitch !== '1') {
      throw new CUCError(
        CODES.AUTH_REQUIRED,
        '本次登录需要滑块验证码，终端无法完成。请改用微信扫码（cuc login）或网页登录（cuc login --web）',
        { loginUrl: loginUrl }
      );
    }
    const image = await http.request(CAS_CAPTCHA_IMAGE + '?' + Date.now(), {
      headers: { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', Referer: loginUrl }
    });
    if (image.status !== 200) throw new CUCError(CODES.UPSTREAM_ERROR, '获取登录验证码失败');
    const buffer = Buffer.from(await image.buffer());
    ensureHome();
    const file = captchaPath();
    fs.writeFileSync(file, buffer, { mode: 0o600 });
    const opened = await openFile(file);
    captcha = String(await opts.onCaptcha({ file: file, opened: !!(opened && opened.opened) })).trim();
    if (!captcha) throw new CUCError(CODES.CANCELLED, '未输入验证码');
  }

  const body = new URLSearchParams();
  body.set('username', opts.username);
  body.set('password', encryptCasPassword(opts.password, parsed.salt));
  body.set('lt', '');
  body.set('execution', parsed.execution);
  body.set('_eventId', 'submit');
  body.set('cllt', 'userNameLogin');
  body.set('dllt', 'generalLogin');
  body.set('rememberMe', 'true');
  if (captcha) body.set('captcha', captcha);

  const response = await http.request(loginUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Origin: SSO,
      Referer: loginUrl,
      'Upgrade-Insecure-Requests': '1'
    },
    body: body.toString()
  });
  const html = await response.text();

  if (looksLikeSecondFactor(response.url)) {
    throw new CUCError(
      CODES.AUTH_REQUIRED,
      '统一认证要求新设备/二次验证，终端无法完成。请改用微信扫码（cuc login）或网页登录（cuc login --web）',
      { loginUrl: loginUrl }
    );
  }

  const onLoginPage = isSsoUrl(response.url) && /\/authserver\/login/.test(response.url);
  if (onLoginPage || (isLoginHtml(html) && !jar.has('bkjw.cuc.edu.cn'))) {
    const message = extractLoginError(html) || '登录失败，请检查账号或密码';
    if (/验证码|滑动|滑块/.test(message)) {
      throw new CUCError(CODES.AUTH_REQUIRED, message + '。请改用微信扫码（cuc login）或网页登录（cuc login --web）', { loginUrl: loginUrl });
    }
    throw new CUCError(CODES.AUTH_FAILED, message);
  }

  if (!jar.has('sso.cuc.edu.cn')) {
    throw new CUCError(CODES.AUTH_FAILED, '登录未返回统一认证会话 Cookie');
  }

  const warnings = [];
  let cardReady = false;
  try {
    const cardPage = await http.getPage(PCARD_LOGIN);
    cardReady = !isSsoUrl(cardPage.url) && !isLoginHtml(cardPage.html);
    if (!cardReady) warnings.push('校园卡会话未建立，首次查询时可能需要重新登录');
  } catch (error) {
    warnings.push('校园卡会话建立失败：' + error.message);
  }

  return {
    jar: jar,
    username: opts.username,
    service: service,
    finalUrl: response.url,
    cardReady: cardReady,
    warnings: warnings
  };
}

module.exports = {
  SSO,
  CAS_LOGIN,
  BKJW_APP,
  PCARD_LOGIN,
  loginWithPassword,
  parseLoginPage,
  extractLoginError
};
