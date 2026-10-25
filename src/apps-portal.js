'use strict';

const { HttpClient, parseJsonBody } = require('./http');
const { CUCError, CODES, authRequired, upstreamMessage } = require('./errors');
const { SSO } = require('./auth/cas');
const { buildQuery } = require('./util');

const APP = 'https://apps.cuc.edu.cn';
const APP_LOGIN = APP + '/login';
const TOKEN_REFRESH = APP + '/api/token/refresh/';
const CAS_TICKET = SSO + '/authserver/login?service=' + encodeURIComponent(APP_LOGIN);
const TOKEN_SKEW_MS = 60 * 1000;

function decodeJwt(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch (error) {
    return null;
  }
}

function tokenExpiresAt(token) {
  const payload = decodeJwt(token);
  return payload && isFinite(payload.exp) ? payload.exp * 1000 : null;
}

function isTokenFresh(token, skewMs) {
  const expiresAt = tokenExpiresAt(token);
  if (!expiresAt) return false;
  return expiresAt - (skewMs || 0) > Date.now();
}

// 4000 也用于权限错误，只有文案指向身份/登录时才当作鉴权失败。
function isAuthError(result) {
  if (!result) return false;
  if (result.status === 401) return true;
  const json = result.json || {};
  if (json.code === 401) return true;
  if (json.code === 4000) {
    return /身份|登录|认证|token/i.test(upstreamMessage(json.msg));
  }
  return false;
}

async function acquireTokens(jar) {
  if (!jar) throw authRequired(APP_LOGIN);
  const http = new HttpClient({ jar: jar });
  const response = await http.request(CAS_TICKET, { follow: false, label: '活动平台统一认证' });
  const location = response.headers.get('location');
  if (!location) {
    await response.text().catch(function () {});
    throw authRequired(CAS_TICKET, '统一认证会话已过期，无法获取活动平台票据，请重新登录');
  }

  const target = new URL(location, CAS_TICKET);
  const ticket = target.searchParams.get('ticket');
  if (!ticket) {
    throw authRequired(CAS_TICKET, '统一认证未返回活动平台票据，请重新登录');
  }

  const exchange = await http.request(APP + '/api/system/cas/login/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: APP,
      Referer: APP_LOGIN
    },
    body: JSON.stringify({ ticket: ticket, service: APP_LOGIN })
  });

  let json;
  try {
    json = JSON.parse(await exchange.text());
  } catch (error) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '活动平台登录响应无法解析');
  }

  if (json.code !== 2000 || !json.data || !json.data.access) {
    throw new CUCError(CODES.AUTH_FAILED, '活动平台登录失败：' + (upstreamMessage(json.msg) || '未知错误'));
  }

  return {
    access: json.data.access,
    refresh: json.data.refresh || null,
    username: json.data.username || null,
    obtainedAt: new Date().toISOString()
  };
}

async function refreshAccess(refresh) {
  if (!refresh) return null;
  const http = new HttpClient({ headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
  try {
    const response = await http.request(TOKEN_REFRESH, {
      method: 'POST',
      body: JSON.stringify({ refresh: refresh }),
      label: '活动平台令牌刷新'
    });
    const json = JSON.parse(await response.text());
    if (!json.access) return null;
    return { access: json.access, refresh: json.refresh || refresh };
  } catch (error) {
    return null;
  }
}

class AppsPortalClient {
  constructor(options) {
    const opts = options || {};
    this.jar = opts.jar || null;
    this.tokens = opts.tokens || null;
    this.onTokens = typeof opts.onTokens === 'function' ? opts.onTokens : function () {};
    this.http = new HttpClient({ headers: { Accept: 'application/json' } });
    this.base = opts.base || APP;
    this.loginUrl = opts.loginUrl || APP_LOGIN;
    this.label = opts.label || '应用平台';
    this.tokenSkewMs = opts.tokenSkewMs === undefined ? TOKEN_SKEW_MS : opts.tokenSkewMs;
  }

  updateTokens(tokens) {
    this.tokens = tokens;
    this.onTokens(tokens);
  }

  async ensureTokens() {
    if (this.tokens && isTokenFresh(this.tokens.access, this.tokenSkewMs)) return this.tokens;

    if (this.tokens && isTokenFresh(this.tokens.refresh, 0)) {
      const refreshed = await refreshAccess(this.tokens.refresh);
      if (refreshed) {
        const next = Object.assign({}, this.tokens, refreshed, { obtainedAt: new Date().toISOString() });
        this.updateTokens(next);
        return next;
      }
    }

    if (!this.jar) throw authRequired(this.loginUrl);
    const tokens = await acquireTokens(this.jar);
    this.updateTokens(tokens);
    return tokens;
  }

  async send(access, url) {
    const response = await this.http.request(url, {
      headers: { Authorization: 'JWT ' + access },
      label: this.label
    });
    const notJson = this.label + '返回了非 JSON 响应';
    const json = parseJsonBody(await response.text(), {
      label: this.label,
      emptyMessage: notJson,
      invalidMessage: notJson
    });
    return { json: json, status: response.status };
  }

  async request(path, params, options) {
    const opts = options || {};
    const url = (opts.base || this.base) + path + buildQuery(params);
    let tokens = await this.ensureTokens();
    let result = await this.send(tokens.access, url);

    if (isAuthError(result)) {
      let next = null;
      if (tokens.refresh && isTokenFresh(tokens.refresh, 0)) {
        const refreshed = await refreshAccess(tokens.refresh);
        if (refreshed) next = Object.assign({}, tokens, refreshed);
      }
      if (!next) {
        if (!this.jar) throw authRequired(this.loginUrl);
        next = await acquireTokens(this.jar);
      }
      this.updateTokens(next);
      result = await this.send(next.access, url);
    }

    if (isAuthError(result)) {
      throw authRequired(this.loginUrl, this.label + '登录已过期，请重新运行 cuc login');
    }

    const json = result.json || {};
    if (json.code !== 2000) {
      throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(json.msg) || (this.label + '返回错误码 ' + json.code));
    }
    return json;
  }
}

module.exports = {
  APP,
  APP_LOGIN,
  TOKEN_REFRESH,
  CAS_TICKET,
  TOKEN_SKEW_MS,
  AppsPortalClient,
  acquireTokens,
  refreshAccess,
  decodeJwt,
  tokenExpiresAt,
  isTokenFresh,
  isAuthError,
  buildQuery
};
