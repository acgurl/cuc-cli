'use strict';

const { HttpClient, isLoginHtml } = require('../http');
const { authRequired } = require('../errors');
const { isSsoUrl } = require('../util');
const { CAS_LOGIN, BKJW_APP } = require('./cas');

const SSO_EXPIRED_MESSAGE = '统一认证会话已过期，请重新运行 cuc login 或 cuc login --web';

// 业务站点返回的 loginURL 是 CAS 地址时，取它的 service 参数作为重登入口；
// 其他地址不直接访问，统一回落到调用方已知可用的 service。
function serviceTarget(candidate, fallback) {
  if (!candidate) return fallback;
  try {
    const url = new URL(candidate, fallback);
    if (!isSsoUrl(url.href)) return fallback;
    return url.searchParams.get('service') || fallback;
  } catch (error) {
    return fallback;
  }
}

async function serviceLogin(jar, serviceUrl, options) {
  const opts = options || {};
  if (!jar) throw authRequired(serviceUrl);
  const http = opts.http || new HttpClient({ jar: jar });
  const page = await http.getPage(serviceUrl, { label: opts.label || '统一认证重新登录' });
  const loggedOut = page.status === 401 || page.status === 403 ||
    isSsoUrl(page.url) || isLoginHtml(page.html) ||
    (typeof opts.isLoggedOut === 'function' && opts.isLoggedOut(page));
  if (loggedOut) throw authRequired(page.url || serviceUrl, opts.message || SSO_EXPIRED_MESSAGE);
  return page;
}

// 只探测统一认证本身：登录态有效时 CAS 会直接 302 到 service 并带上 ticket。
async function ssoAlive(jar) {
  if (!jar || !jar.has('sso.cuc.edu.cn')) return false;
  const loginUrl = CAS_LOGIN + '?service=' + encodeURIComponent(BKJW_APP);
  const http = new HttpClient({ jar: jar });
  try {
    // 只探测登录态，不吸收这次请求下发的 tracking Cookie，避免每次 status 都改写会话。
    const response = await http.request(loginUrl, { follow: false, storeCookies: false, label: '统一认证' });
    await response.text().catch(function () {});
    const location = response.headers.get('location');
    if (!location) return false;
    const target = new URL(location, loginUrl);
    return !isSsoUrl(target.href) && !!target.searchParams.get('ticket');
  } catch (error) {
    return false;
  }
}

module.exports = { SSO_EXPIRED_MESSAGE, serviceTarget, serviceLogin, ssoAlive };
