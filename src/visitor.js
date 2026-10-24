'use strict';

const { HttpClient } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { acquireTokens, refreshAccess, isTokenFresh, buildQuery } = require('./activity');
const { normalizeVisitorAppointment, normalizeVisitorInviteConfig } = require('./normalize');

const APP = 'https://apps.cuc.edu.cn';
const APP_LOGIN = APP + '/login';
const BASE = APP + '/api/visitor/';
const TOKEN_SKEW_MS = 60 * 1000;
const MAX_PAGES = 100;
const PAGE_SIZE = 10;

const STATUS_GROUPS = {
  pending: 0,
  approved: 1,
  rejected: 2,
  cancelled: 3,
  entered: 4,
  left: 5,
  expired: 6
};

const STATUS_ALIASES = {
  pending: 'pending',
  review: 'pending',
  approved: 'approved',
  passed: 'approved',
  rejected: 'rejected',
  refused: 'rejected',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  entered: 'entered',
  checkedin: 'entered',
  left: 'left',
  checkedout: 'left',
  expired: 'expired'
};

const STATUS_LABELS = {
  0: '待审核',
  1: '已通过',
  2: '已拒绝',
  3: '已取消',
  4: '已入校',
  5: '已离校',
  6: '已过期'
};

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

function isAuthError(result) {
  if (!result) return false;
  if (result.status === 401) return true;
  const json = result.json || {};
  if (json.code === 401) return true;
  if (json.code === 4000) {
    const text = messageText(json.msg);
    return /身份|登录|认证|token/i.test(text);
  }
  return false;
}

function resolveVisitorStatus(value) {
  if (value === undefined || value === null || value === '' || value === 'all') return null;
  const key = String(value).trim().toLowerCase();
  if (/^\d+$/.test(key)) {
    const code = Number(key);
    if (!Object.prototype.hasOwnProperty.call(STATUS_LABELS, code)) {
      throw new CUCError(CODES.INVALID_PARAM, '--status 应为 0-6 或 pending/approved/rejected/cancelled/entered/left/expired/all');
    }
    return code;
  }
  const alias = STATUS_ALIASES[key];
  if (alias) return STATUS_GROUPS[alias];
  const label = Object.keys(STATUS_LABELS).find(function (code) { return STATUS_LABELS[code] === value; });
  if (label !== undefined) return Number(label);
  throw new CUCError(CODES.INVALID_PARAM, '--status 应为 0-6 或 pending/approved/rejected/cancelled/entered/left/expired/all');
}

class VisitorClient {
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

  async send(access, path, params) {
    const response = await this.http.request(BASE + path + buildQuery(params), {
      headers: { Authorization: 'JWT ' + access },
      label: '访客门户'
    });
    let json;
    try {
      json = JSON.parse(await response.text());
    } catch (error) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '访客门户返回了非 JSON 响应');
    }
    return { json: json, status: response.status };
  }

  async request(path, params) {
    let tokens = await this.ensureTokens();
    let result = await this.send(tokens.access, path, params);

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
      result = await this.send(next.access, path, params);
    }

    if (isAuthError(result)) {
      throw authRequired(APP_LOGIN, '访客门户登录已过期，请重新运行 cuc login');
    }

    const json = result.json || {};
    if (json.code !== 2000) {
      throw new CUCError(CODES.UPSTREAM_ERROR, messageText(json.msg) || ('访客门户返回错误码 ' + json.code));
    }
    return json;
  }

  async myVisitors(options) {
    const opts = options || {};
    const pageSize = opts.pageSize || PAGE_SIZE;
    const params = {
      keyword: opts.keyword,
      status: opts.status,
      start_date: opts.startDate,
      end_date: opts.endDate
    };

    if (!opts.all) {
      const page = opts.page || 1;
      const json = await this.request('my-visitors/', Object.assign({ page: page, limit: pageSize }, params));
      const data = json.data || {};
      return {
        page: page,
        pageSize: pageSize,
        total: Number(data.total) || 0,
        totalPages: Math.ceil((Number(data.total) || 0) / pageSize),
        items: (Array.isArray(data.items) ? data.items : []).map(normalizeVisitorAppointment)
      };
    }

    const rows = [];
    let total = 0;
    let pages = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const json = await this.request('my-visitors/', Object.assign({ page: page, limit: 50 }, params));
      const data = json.data || {};
      const batch = Array.isArray(data.items) ? data.items : [];
      total = Number(data.total) || total;
      pages++;
      for (let i = 0; i < batch.length; i++) rows.push(batch[i]);
      if (!batch.length || rows.length >= total) break;
    }
    return {
      total: total || rows.length,
      fetchedPages: pages,
      items: rows.map(normalizeVisitorAppointment)
    };
  }

  async pending() {
    const json = await this.request('review/pending/');
    const data = json.data || {};
    const rows = Array.isArray(data.items) ? data.items : [];
    return {
      total: Number(data.total) || rows.length,
      items: rows.map(normalizeVisitorAppointment)
    };
  }

  async inviteConfig() {
    const json = await this.request('my-invite/');
    return normalizeVisitorInviteConfig(json.data);
  }

  async permissions() {
    const results = await Promise.all([
      this.request('team/can-use/').catch(function () { return { data: {} }; }),
      this.request('visitor-admin/can-use/').catch(function () { return { data: {} }; })
    ]);
    return {
      team: !!(results[0].data && results[0].data.can_use),
      administrator: !!(results[1].data && results[1].data.can_use)
    };
  }

  async find(id) {
    const key = String(id);
    for (let page = 1; page <= MAX_PAGES; page++) {
      const json = await this.request('my-visitors/', { page: page, limit: 50 });
      const data = json.data || {};
      const rows = Array.isArray(data.items) ? data.items : [];
      const found = rows.find(function (row) { return String(row.id) === key; });
      if (found) return normalizeVisitorAppointment(found);
      if (!rows.length || page >= Math.ceil((Number(data.total) || 0) / 50)) break;
    }
    return null;
  }

  async ping() {
    return this.inviteConfig();
  }
}

module.exports = {
  APP,
  APP_LOGIN,
  BASE,
  STATUS_GROUPS,
  STATUS_LABELS,
  VisitorClient,
  isAuthError,
  resolveVisitorStatus
};
