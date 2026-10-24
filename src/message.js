'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { SSO } = require('./auth/cas');
const { isSsoUrl } = require('./util');
const {
  normalizeMessageApp,
  normalizeMessage,
  normalizeMessageDetail
} = require('./normalize');

const BASE = 'https://i.cuc.edu.cn/message_pocket_web';
const GATE = BASE + '/inboxController?lastParam=' + encodeURIComponent(BASE + '/inboxpc/pc.html#/messageDetail');
const LOGIN = SSO + '/authserver/login?service=' + encodeURIComponent(GATE);
const MAX_PAGES = 100;
const ALL_APP_ID = '-1';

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

function listParams(options) {
  const opts = options || {};
  const filter = opts.filter || 'all';
  const params = {
    current: opts.page || 1,
    size: opts.size || 20,
    sendType: -1,
    searchContent: opts.search
  };
  if (filter !== 'collected') params.appId = opts.appId || ALL_APP_ID;
  if (filter === 'unread') params.unread = 0;
  if (filter === 'collected') params.collected = 1;
  return compact(params);
}

function findApp(apps, value) {
  const key = String(value).trim().toLowerCase();
  if (!key) return null;
  return (apps || []).find(function (app) {
    return String(app.appId) === key || (app.name && app.name.toLowerCase() === key);
  }) || null;
}

class MessageClient {
  constructor(options) {
    const opts = options || {};
    this.jar = opts.jar || null;
    this.onLogin = typeof opts.onLogin === 'function' ? opts.onLogin : function () {};
    this.http = new HttpClient({ jar: this.jar, headers: { Accept: 'application/json' } });
    this.loginPromise = null;
  }

  async sendJson(path, params) {
    const url = BASE + path + buildQuery(params);
    const response = await this.http.request(url, { label: '消息中心' });
    if (response.status === 401 || response.status === 403) {
      await response.text().catch(function () {});
      return { unauthorized: true, status: response.status };
    }
    const text = await response.text();
    if (!text || !text.trim()) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '消息中心返回空响应');
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '消息中心返回了非 JSON 响应');
    }
    return { json: json, status: response.status };
  }

  async currentUser() {
    const result = await this.sendJson('/getCurrentUser');
    if (result.unauthorized) return null;
    const json = result.json || {};
    if (json.code !== '0000') {
      throw new CUCError(CODES.UPSTREAM_ERROR, messageText(json.msg) || ('消息中心返回错误码 ' + json.code));
    }
    return json.data || {};
  }

  async login() {
    if (!this.jar) throw authRequired(LOGIN);
    if (!this.loginPromise) {
      const self = this;
      this.loginPromise = (async function () {
        const page = await self.http.getPage(LOGIN, { label: '消息中心统一认证' });
        if (isSsoUrl(page.url) || isLoginHtml(page.html)) {
          throw authRequired(page.url || LOGIN, '统一认证会话已过期，无法建立消息中心会话，请重新登录');
        }
        self.onLogin();
      })().finally(function () { self.loginPromise = null; });
    }
    return this.loginPromise;
  }

  async ensureLogin(force) {
    if (!force) {
      const user = await this.currentUser();
      if (user && user.userName) return user;
    }
    await this.login();

    const after = await this.currentUser();
    if (!after || !after.userName) {
      throw authRequired(LOGIN, '消息中心登录失败，请重新运行 cuc login');
    }
    return after;
  }

  async request(path, params) {
    await this.ensureLogin();
    let result = await this.sendJson(path, params);
    if (result.unauthorized) {
      await this.ensureLogin(true);
      result = await this.sendJson(path, params);
    }
    if (result.unauthorized) {
      throw authRequired(LOGIN, '消息中心登录已过期，请重新运行 cuc login');
    }
    const json = result.json || {};
    if (json.code !== '0000') {
      throw new CUCError(CODES.UPSTREAM_ERROR, messageText(json.msg) || ('消息中心返回错误码 ' + json.code));
    }
    return json.data;
  }

  async apps(options) {
    const opts = options || {};
    const data = await this.request('/user/app', { searchContent: opts.search });
    const items = (Array.isArray(data) ? data : []).map(normalizeMessageApp);
    if (!opts.search) return items;
    const key = String(opts.search).trim().toLowerCase();
    return items.filter(function (app) {
      const values = [app.name, app.latestContent, app.lastMessage && app.lastMessage.subject, app.lastMessage && app.lastMessage.content];
      return values.some(function (value) {
        return value && String(value).toLowerCase().indexOf(key) !== -1;
      });
    });
  }

  async resolveApp(value) {
    if (value === undefined || value === 'all' || String(value) === ALL_APP_ID) {
      return { appId: ALL_APP_ID, name: '全部消息' };
    }
    const apps = await this.apps();
    const found = findApp(apps, value);
    if (!found) throw new CUCError(CODES.INVALID_PARAM, '未找到消息应用：' + value);
    return found;
  }

  async messages(options) {
    const opts = options || {};
    const params = listParams(opts);

    if (!opts.all) {
      const data = await this.request('/user/msg', params);
      return {
        filter: opts.filter || 'all',
        appId: params.appId || null,
        page: Number(data.current) || params.current,
        pageSize: Number(data.size) || params.size,
        total: Number(data.total) || 0,
        totalPages: Number(data.pages) || 0,
        unreadCount: Number(data.unreadCount) || 0,
        items: (data.records || []).map(normalizeMessage)
      };
    }

    const items = [];
    let total = 0;
    let pages = 0;
    let unreadCount = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = await this.request('/user/msg', Object.assign({}, params, { current: page }));
      const rows = Array.isArray(data.records) ? data.records : [];
      total = Number(data.total) || total;
      unreadCount = Number(data.unreadCount) || unreadCount;
      pages++;
      for (let i = 0; i < rows.length; i++) items.push(normalizeMessage(rows[i]));
      if (!rows.length || items.length >= total) break;
    }
    return {
      filter: opts.filter || 'all',
      appId: params.appId || null,
      total: total || items.length,
      fetchedPages: pages,
      unreadCount: unreadCount,
      items: items
    };
  }

  async find(id, options) {
    const opts = options || {};
    const key = String(id);
    const appId = opts.appId || ALL_APP_ID;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = await this.request('/user/msg', {
        appId: appId,
        current: page,
        size: 50,
        sendType: -1
      });
      const rows = Array.isArray(data.records) ? data.records : [];
      const found = rows.find(function (row) {
        return String(row.id) === key || String(row.msgId) === key;
      });
      if (found) return normalizeMessage(found);
      if (!rows.length || page >= (Number(data.pages) || 0)) break;
    }
    return null;
  }

  async detail(options) {
    const opts = options || {};
    const data = await this.request('/user/msg/msgDetail', compact({
      id: opts.id,
      msgId: opts.msgId,
      appId: opts.appId
    }));
    return normalizeMessageDetail(data);
  }

  async ping() {
    const user = await this.ensureLogin();
    return { name: user.userName || null };
  }
}

module.exports = {
  BASE,
  GATE,
  LOGIN,
  ALL_APP_ID,
  MessageClient,
  buildQuery,
  listParams,
  findApp
};
