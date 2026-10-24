'use strict';

const { HttpClient } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { SSO } = require('./auth/cas');
const {
  normalizeActivity,
  normalizeActivityDetail,
  normalizeActivityCategory,
  normalizeActivityRegistration,
  normalizeActivityFavorite,
  normalizeActivityTicket,
  normalizeActivityCalendarEvent,
  normalizeActivityStats
} = require('./normalize');
const { pad2, isDateString } = require('./util');

const APP = 'https://apps.cuc.edu.cn';
const APP_LOGIN = APP + '/login';
const PORTAL = APP + '/api/activity/portal/';
const USER_INFO = APP + '/api/system/user/user_info/';
const TOKEN_REFRESH = APP + '/api/token/refresh/';
const CAS_TICKET = SSO + '/authserver/login?service=' + encodeURIComponent(APP_LOGIN);
const TOKEN_SKEW_MS = 60 * 1000;
const MAX_PAGES = 100;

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

function messageText(message) {
  if (!message) return '';
  if (typeof message === 'string') return message;
  if (message.detail) return String(message.detail);
  try {
    return JSON.stringify(message);
  } catch (error) {
    return String(message);
  }
}

function compact(params) {
  const output = {};
  Object.keys(params || {}).forEach(function (key) {
    const value = params[key];
    if (value === undefined || value === null || value === '') return;
    output[key] = value;
  });
  return output;
}

function buildQuery(params) {
  const search = new URLSearchParams();
  const values = compact(params);
  Object.keys(values).forEach(function (key) {
    search.set(key, String(values[key]));
  });
  const text = search.toString();
  return text ? '?' + text : '';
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
    const message = messageText(json.msg) || '未知错误';
    throw new CUCError(CODES.AUTH_FAILED, '活动平台登录失败：' + message);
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

function isAuthError(result) {
  if (!result) return false;
  if (result.status === 401) return true;
  const json = result.json || {};
  return json.code === 401 || json.code === 4000;
}

class ActivityClient {
  constructor(options) {
    const opts = options || {};
    this.jar = opts.jar || null;
    this.tokens = opts.tokens || null;
    this.onTokens = typeof opts.onTokens === 'function' ? opts.onTokens : function () {};
    this.http = new HttpClient({ headers: { Accept: 'application/json' } });
  }

  updateTokens(tokens) {
    this.tokens = tokens;
    this.onTokens(tokens);
  }

  async ensureTokens() {
    if (this.tokens && isTokenFresh(this.tokens.access, TOKEN_SKEW_MS)) return this.tokens;

    if (this.tokens && isTokenFresh(this.tokens.refresh, 0)) {
      const refreshed = await refreshAccess(this.tokens.refresh);
      if (refreshed) {
        const next = Object.assign({}, this.tokens, refreshed, { obtainedAt: new Date().toISOString() });
        this.updateTokens(next);
        return next;
      }
    }

    if (!this.jar) throw authRequired(APP_LOGIN);
    const tokens = await acquireTokens(this.jar);
    this.updateTokens(tokens);
    return tokens;
  }

  async send(access, url) {
    const response = await this.http.request(url, {
      headers: { Authorization: 'JWT ' + access },
      label: '活动平台'
    });
    let json;
    try {
      json = JSON.parse(await response.text());
    } catch (error) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '活动平台返回了非 JSON 响应');
    }
    return { json: json, status: response.status };
  }

  async request(path, params, options) {
    const opts = options || {};
    const url = (opts.base || PORTAL) + path + buildQuery(params);
    let tokens = await this.ensureTokens();
    let result = await this.send(tokens.access, url);

    if (isAuthError(result)) {
      let next = null;
      if (tokens.refresh && isTokenFresh(tokens.refresh, 0)) {
        const refreshed = await refreshAccess(tokens.refresh);
        if (refreshed) next = Object.assign({}, tokens, refreshed);
      }
      if (!next) {
        if (!this.jar) throw authRequired(APP_LOGIN);
        next = await acquireTokens(this.jar);
      }
      this.updateTokens(next);
      result = await this.send(next.access, url);
    }

    if (isAuthError(result)) {
      throw authRequired(APP_LOGIN, '活动平台登录已过期，请重新运行 cuc login');
    }

    const json = result.json || {};
    if (json.code !== 2000) {
      throw new CUCError(CODES.UPSTREAM_ERROR, messageText(json.msg) || ('活动平台返回错误码 ' + json.code));
    }
    return json;
  }

  async fetchPages(path, params) {
    const items = [];
    let total = 0;
    let pages = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const json = await this.request(path, Object.assign({ page: page, limit: 50 }, compact(params)));
      total = Number(json.total) || 0;
      const rows = Array.isArray(json.data) ? json.data : [];
      pages++;
      for (let i = 0; i < rows.length; i++) items.push(rows[i]);
      if (!rows.length || items.length >= total) break;
    }
    return { total: total || items.length, pages: pages, rows: items };
  }

  async list(options) {
    const opts = options || {};
    const limit = opts.limit || 12;
    const params = compact({
      search: opts.search,
      category: opts.category,
      time: opts.time,
      semester: opts.semester
    });

    if (!opts.all) {
      const page = opts.page || 1;
      const json = await this.request('', Object.assign({ page: page, limit: limit }, params));
      return {
        page: page,
        pageSize: limit,
        total: Number(json.total) || (json.data || []).length,
        items: (json.data || []).map(normalizeActivity)
      };
    }

    const all = await this.fetchPages('', params);
    return {
      total: all.total,
      fetchedPages: all.pages,
      items: all.rows.map(normalizeActivity)
    };
  }

  async home() {
    const json = await this.request('home/');
    const data = json.data || {};
    return {
      stats: normalizeActivityStats(data.stats),
      featured: (data.featured || []).map(normalizeActivity),
      upcoming: (data.upcoming || []).map(normalizeActivity),
      ongoing: (data.ongoing || []).map(normalizeActivity),
      categories: (data.categories || []).map(normalizeActivityCategory)
    };
  }

  async detail(id) {
    const json = await this.request(String(id) + '/');
    if (!json.data) throw new CUCError(CODES.UPSTREAM_ERROR, '未找到活动：' + id);
    return normalizeActivityDetail(json.data);
  }

  async categories() {
    const json = await this.request('categories/');
    return (json.data || []).map(normalizeActivityCategory);
  }

  async registrations(options) {
    const opts = options || {};
    const status = opts.status || 'registered';
    const params = status === 'waitlist' ? { status: '1' } : {};
    const all = await this.fetchPages('my/registrations/', params);
    let items = all.rows.map(normalizeActivityRegistration);
    items = filterRegistrations(items, status);

    if (opts.page) {
      const pageSize = opts.pageSize || 20;
      const start = (opts.page - 1) * pageSize;
      return {
        status: status,
        page: opts.page,
        pageSize: pageSize,
        total: items.length,
        totalPages: Math.ceil(items.length / pageSize),
        items: items.slice(start, start + pageSize)
      };
    }

    return { status: status, total: items.length, items: items };
  }

  async favorites() {
    const all = await this.fetchPages('my/favorites/');
    return { total: all.rows.length, items: all.rows.map(normalizeActivityFavorite) };
  }

  async tickets() {
    const json = await this.request('my/tickets/');
    const rows = Array.isArray(json.data) ? json.data : [];
    return { total: rows.length, items: rows.map(normalizeActivityTicket) };
  }

  async calendar(options) {
    const opts = options || {};
    const json = await this.request('calendar/', { start_date: opts.startDate, end_date: opts.endDate });
    const items = (json.data || [])
      .map(normalizeActivityCalendarEvent)
      .sort(function (a, b) { return String(a.startTime || '').localeCompare(String(b.startTime || '')); });
    return { startDate: opts.startDate, endDate: opts.endDate, total: items.length, items: items };
  }

  async profile() {
    const json = await this.request('', null, { base: USER_INFO });
    const data = json.data || {};
    return {
      username: data.username || null,
      name: data.name || null,
      department: data.dept_info ? data.dept_info.dept_name : null
    };
  }

  async ping() {
    const profile = await this.profile();
    return profile;
  }
}

const REGISTRATION_GROUPS = {
  registered: [0, 6],
  waitlist: [1],
  completed: [2, 3],
  all: null
};

function filterRegistrations(items, status) {
  const allowed = REGISTRATION_GROUPS[status];
  if (!allowed) return items;
  return items.filter(function (item) {
    return allowed.indexOf(Number(item.status)) !== -1;
  });
}

function resolveCalendarRange(options) {
  const opts = options || {};
  if (opts.month !== undefined) {
    const match = /^(\d{4})-(\d{2})$/.exec(String(opts.month));
    if (!match) throw new CUCError(CODES.INVALID_PARAM, '--month 应为 YYYY-MM 格式');
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) throw new CUCError(CODES.INVALID_PARAM, '--month 的月份应为 01-12');
    const lastDay = new Date(year, month, 0).getDate();
    return {
      startDate: year + '-' + pad2(month) + '-01',
      endDate: year + '-' + pad2(month) + '-' + pad2(lastDay)
    };
  }

  if (opts.start !== undefined || opts.end !== undefined) {
    if (!opts.start || !opts.end) {
      throw new CUCError(CODES.INVALID_PARAM, '--start 与 --end 需要同时提供');
    }
    if (!isDateString(opts.start) || !isDateString(opts.end)) {
      throw new CUCError(CODES.INVALID_PARAM, '--start/--end 应为有效日期，格式 YYYY-MM-DD');
    }
    if (opts.start > opts.end) throw new CUCError(CODES.INVALID_PARAM, '--start 不能晚于 --end');
    return { startDate: opts.start, endDate: opts.end };
  }

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: year + '-' + pad2(month) + '-01',
    endDate: year + '-' + pad2(month) + '-' + pad2(lastDay)
  };
}

module.exports = {
  APP,
  APP_LOGIN,
  PORTAL,
  CAS_TICKET,
  ActivityClient,
  acquireTokens,
  refreshAccess,
  decodeJwt,
  tokenExpiresAt,
  isTokenFresh,
  buildQuery,
  filterRegistrations,
  resolveCalendarRange
};
