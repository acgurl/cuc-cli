'use strict';

const { HttpClient, isLoginHtml, parseJsonBody, tryParseJson } = require('./http');
const { CUCError, CODES, authRequired, upstreamMessage, rethrowIfAuth } = require('./errors');
const { SSO } = require('./auth/cas');
const { isSsoUrl, collectPages } = require('./util');
const {
  normalizeNoticeColumn,
  normalizeNoticeItem,
  normalizeNoticeDetail,
  normalizePortalCourseTodo,
  normalizePortalAdminTodo,
  normalizePortalSchedule,
  normalizePortalProfile,
  normalizePortalService,
  normalizePortalHotline
} = require('./normalize');

const BASE = 'https://i.cuc.edu.cn';
const LOGIN = SSO + '/authserver/login?service=' + encodeURIComponent(BASE + '/');
const NOTICE_BASE = BASE + '/qljggfw/sys/lwPsTzggApp';
const NOTICE_LOGIN = SSO + '/authserver/login?service=' + encodeURIComponent(NOTICE_BASE + '/index.do');
const MAX_PAGES = 100;

const CARDS = {
  TODOTASK: { cardWid: '3975554421158002', cardId: 'CUS_CARD_CUC_TODOTASK' },
  TODOTASK_LIST: { cardWid: '7693985190950889', cardId: 'CUS_CARD_CUC_TODOTASK' },
  TODAYCOURSE: { cardWid: '3217103983915798', cardId: 'CUS_CARD_CUC_TODAYCOURSE' },
  COURSES: { cardWid: '11855493230140535', cardId: 'CUS_CARD_COURSES' },
  PERSONALDATA: { cardWid: '07317711133575344', cardId: 'CUS_CARD_CUC_PERSONALDATA' },
  HOTLINE: { cardWid: '03729336862067423', cardId: 'CUS_CARD_CUC_HOTLINE' },
  SERVICE_CARDS: [
    { cardWid: '7046215954091439', cardId: 'CUS_CARD_HOMESERVICE' },
    { cardWid: '5949200134181549', cardId: 'CUS_CARD_HOMESERVICE' },
    { cardWid: '8586175090159077', cardId: 'CUS_CARD_HOMESERVICE' },
    { cardWid: '40808624777206526', cardId: 'CUS_CARD_CUC_SERVICEBUS' },
    { cardWid: '2808161962974586', cardId: 'CUS_CARD_CUC_SERVICEBUS' },
    { cardWid: '28493383089291446', cardId: 'CUS_CARD_CUC_SERVICEBUS' },
    { cardWid: '017296487922430104', cardId: 'CUS_CARD_CUC_SERVICEBUS' }
  ]
};

function isHtmlText(text) {
  return /^\s*</.test(String(text || ''));
}

function extractAdminTodoPayload(data) {
  const payload = typeof data === 'string' ? tryParseJson(data) : data;
  if (!payload || typeof payload !== 'object') return { count: 0, items: [] };
  const container = payload.list ?? payload.rows ?? payload.records ?? payload.todos ?? payload.tasks ?? payload.data ?? payload;
  const decoded = typeof container === 'string' ? tryParseJson(container) : container;
  const items = (Array.isArray(decoded) ? decoded : [decoded])
    .filter(row => row && typeof row === 'object')
    .map(normalizePortalAdminTodo)
    .filter(item => item.id || item.title);
  const count = Number(payload.total ?? payload.count ?? payload.todoCount);
  return { count: Number.isFinite(count) ? Math.max(count, items.length) : items.length, items };
}

function parseCourseTodos(data) {
  let payload = data;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch (error) {
      return [];
    }
  }
  const list = payload && Array.isArray(payload.todos) ? payload.todos : [];
  return list.map(normalizePortalCourseTodo);
}

class PortalClient {
  constructor(jarOrOptions, maybeOptions) {
    let opts = {};
    if (jarOrOptions && typeof jarOrOptions === 'object' && ('jar' in jarOrOptions || 'http' in jarOrOptions || 'onLogin' in jarOrOptions || 'onJarChange' in jarOrOptions)) {
      opts = jarOrOptions;
    } else {
      opts = Object.assign({}, maybeOptions || {}, { jar: jarOrOptions || null });
    }
    this.jar = opts.jar || null;
    this.onLogin = typeof opts.onLogin === 'function'
      ? opts.onLogin
      : (typeof opts.onJarChange === 'function' ? opts.onJarChange : function () {});
    this.http = opts.http || new HttpClient({ jar: this.jar, headers: { Accept: 'application/json' } });
    this.loginPromise = null;
    this.noticeLoginPromise = null;
    this.user = null;
  }

  async sendPortalJson(path, options) {
    const opts = options || {};
    const url = BASE + path;
    const response = await this.http.request(url, Object.assign({ label: opts.label || '信息门户' }, opts.fetchOptions || {}));
    if (response.status === 401 || response.status === 403) {
      await response.text().catch(function () {});
      return { unauthorized: true, status: response.status };
    }
    const text = await response.text();
    if (isLoginHtml(text)) {
      return { unauthorized: true, status: response.status };
    }
    const json = parseJsonBody(text, {
      label: opts.label || '信息门户',
      emptyMessage: (opts.label || '信息门户') + '返回空响应',
      invalidMessage: (opts.label || '信息门户') + '返回了非 JSON 响应'
    });
    return { json: json, status: response.status };
  }

  async loginUser() {
    const result = await this.sendPortalJson('/getLoginUser', { label: '信息门户' });
    if (result.unauthorized) return null;
    const json = result.json || {};
    if (json.errcode !== '0') {
      throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(json.errmsg) || ('信息门户返回错误码 ' + json.errcode));
    }
    return json.data && json.data.userAccount ? json.data : null;
  }

  async login() {
    if (!this.jar && !this.http) throw authRequired(LOGIN);
    if (!this.loginPromise) {
      const self = this;
      this.loginPromise = (async function () {
        const page = await self.http.getPage(LOGIN, { label: '信息门户统一认证' });
        if (isSsoUrl(page.url) || isLoginHtml(page.html)) {
          throw authRequired(page.url || LOGIN, '统一认证会话已过期，无法建立信息门户会话，请重新登录');
        }
        self.onLogin();
      })().finally(function () { self.loginPromise = null; });
    }
    return this.loginPromise;
  }

  async ensureLogin(force) {
    if (!force) {
      if (this.user && this.user.userAccount) return this.user;
      const user = await this.loginUser();
      if (user && user.userAccount) {
        this.user = user;
        return user;
      }
    }
    await this.login();

    const after = await this.loginUser();
    if (!after || !after.userAccount) {
      throw authRequired(LOGIN, '信息门户登录失败，请重新运行 cuc login');
    }
    this.user = after;
    return after;
  }

  async ensureNoticeLogin(force) {
    if (!this.noticeLoginPromise || force) {
      const self = this;
      this.noticeLoginPromise = (async function () {
        const page = await self.http.getPage(NOTICE_LOGIN, { label: '校园公告统一认证' });
        if (isSsoUrl(page.url) || isLoginHtml(page.html)) {
          throw authRequired(page.url || NOTICE_LOGIN, '统一认证会话已过期，无法建立校园公告会话，请重新登录');
        }
        self.onLogin();
      })().finally(function () { self.noticeLoginPromise = null; });
    }
    return this.noticeLoginPromise;
  }

  async encoid() {
    const user = await this.ensureLogin();
    return Buffer.from(String(user.userAccount)).toString('base64');
  }

  async noticeColumns() {
    const code = await this.encoid();
    const url = NOTICE_BASE + '/casp/user/getColumnList.do?encoid=' + encodeURIComponent(code) + '&data=' + encodeURIComponent('{}');
    const result = await this.sendPortalJson(url.slice(BASE.length), { label: '校园公告栏目' });
    if (result.unauthorized) {
      await this.ensureLogin(true);
      const retry = await this.sendPortalJson(url.slice(BASE.length), { label: '校园公告栏目' });
      if (retry.unauthorized) throw authRequired(LOGIN, '校园公告会话已过期，请重新登录');
      const rJson = retry.json || {};
      if (String(rJson.code) !== '0') {
        throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(rJson.msg) || ('校园公告返回错误码 ' + rJson.code));
      }
      return (Array.isArray(rJson.data) ? rJson.data : []).map(normalizeNoticeColumn);
    }
    const json = result.json || {};
    if (String(json.code) !== '0') {
      throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(json.msg) || ('校园公告返回错误码 ' + json.code));
    }
    return (Array.isArray(json.data) ? json.data : []).map(normalizeNoticeColumn);
  }

  async resolveNoticeColumn(value) {
    if (value === undefined || value === null || value === '' || String(value).toLowerCase() === 'all') {
      return { id: null, name: '全部栏目' };
    }
    const key = String(value).trim().toLowerCase();
    const columns = await this.noticeColumns();
    const exact = columns.find(function (col) {
      return (col.id && col.id.toLowerCase() === key) || (col.name && col.name.toLowerCase() === key);
    });
    if (exact) return exact;
    const fuzzy = columns.find(function (col) {
      return col.name && col.name.toLowerCase().indexOf(key) !== -1;
    });
    if (fuzzy) return fuzzy;
    throw new CUCError(CODES.INVALID_PARAM, '未找到公告栏目：' + value);
  }

  async fetchNoticePage(encoid, columnId, page, size) {
    const path = '/qljggfw/sys/lwPsTzggApp/casp/user/getNoticeListByColumnId.do?encoid=' +
      encodeURIComponent(encoid) + '&pageNum=' + page + '&pageSize=' + size;
    const payload = columnId ? { LMDM: columnId } : {};
    const fetchOptions = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
      },
      body: 'data=' + encodeURIComponent(JSON.stringify(payload))
    };
    let result = await this.sendPortalJson(path, { label: '校园公告列表', fetchOptions: fetchOptions });
    if (result.unauthorized) {
      await this.ensureLogin(true);
      result = await this.sendPortalJson(path, { label: '校园公告列表', fetchOptions: fetchOptions });
    }
    if (result.unauthorized) {
      throw authRequired(LOGIN, '校园公告会话已过期，请重新登录');
    }
    const json = result.json || {};
    if (String(json.code) !== '0') {
      throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(json.msg) || ('校园公告返回错误码 ' + json.code));
    }
    return {
      total: Number(json.totalCount) || 0,
      totalPages: Number(json.totalPage) || 0,
      items: Array.isArray(json.data) ? json.data : []
    };
  }

  async notices(options) {
    const opts = options || {};
    const code = await this.encoid();
    const columnId = opts.columnId || null;
    const search = opts.search ? String(opts.search).trim() : '';
    const unread = !!opts.unread;
    const page = opts.page || 1;
    const size = opts.size || 10;

    if (!opts.all && !search && !unread) {
      const data = await this.fetchNoticePage(code, columnId, page, size);
      return {
        columnId: columnId,
        page: page,
        pageSize: size,
        total: data.total,
        totalPages: data.totalPages || Math.ceil(data.total / size),
        items: data.items.map(normalizeNoticeItem)
      };
    }

    const collected = await collectPages(async (p) => {
      const batch = await this.fetchNoticePage(code, columnId, p, 50);
      return { total: batch.total, items: batch.items };
    }, { maxPages: MAX_PAGES });

    let items = collected.items.map(normalizeNoticeItem);
    if (unread) {
      items = items.filter(function (item) { return !item.read; });
    }
    if (search) {
      const key = search.toLowerCase();
      items = items.filter(function (item) {
        return [item.title, item.summary, item.department, item.columnName, item.publisher].some(function (field) {
          return field && String(field).toLowerCase().indexOf(key) !== -1;
        });
      });
    }

    if (opts.all) {
      return {
        columnId: columnId,
        total: items.length,
        fetchedPages: collected.pages,
        items: items
      };
    }

    const total = items.length;
    const totalPages = total ? Math.ceil(total / size) : 0;
    const offset = (page - 1) * size;
    return {
      columnId: columnId,
      page: page,
      pageSize: size,
      total: total,
      totalPages: totalPages,
      items: items.slice(offset, offset + size)
    };
  }

  async noticeDetail(id) {
    if (!id) throw new CUCError(CODES.INVALID_PARAM, '请提供公告 ID');
    await this.ensureNoticeLogin();
    const url = NOTICE_BASE + '/ggll/loadNoticeDetailInfo.do';
    const body = 'data=' + encodeURIComponent(JSON.stringify({ GGDM: String(id) }));

    async function fetchDetail(http) {
      const response = await http.request(url, {
        method: 'POST',
        label: '校园公告详情',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: body
      });
      if (response.status === 401 || response.status === 403) {
        await response.text().catch(function () {});
        return { retry: true };
      }
      const text = await response.text();
      if (isHtmlText(text) || isLoginHtml(text)) {
        return { retry: true };
      }
      const json = parseJsonBody(text, {
        label: '校园公告详情',
        emptyMessage: '校园公告详情返回空响应',
        invalidMessage: '校园公告详情返回了非 JSON 响应'
      });
      return { json: json };
    }

    let attempt = await fetchDetail(this.http);
    if (attempt.retry || (attempt.json && String(attempt.json.code) !== '0')) {
      await this.ensureNoticeLogin(true);
      attempt = await fetchDetail(this.http);
    }
    if (attempt.retry) {
      throw authRequired(NOTICE_LOGIN, '校园公告会话已过期，请重新运行 cuc login');
    }
    const json = attempt.json || {};
    if (String(json.code) !== '0') {
      throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(json.msg) || ('校园公告详情返回错误码 ' + json.code));
    }
    if (!json.data || (!json.data.GG_DATA && !json.data.GGDM)) {
      throw new CUCError(CODES.INVALID_PARAM, '未找到公告：' + id);
    }
    return normalizeNoticeDetail(json.data);
  }

  async execCard(card, options) {
    const opts = options || {};
    await this.ensureLogin();
    const path = '/execCardMethod/' + card.cardWid + '/' + card.cardId;
    const fetchOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId: card.cardId,
        cardWid: card.cardWid,
        method: opts.method || 'renderData',
        param: opts.param || { fromMaster: true }
      })
    };

    let result = await this.sendPortalJson(path, { label: '门户卡片 ' + card.cardId, fetchOptions: fetchOptions });
    if (result.unauthorized) {
      await this.ensureLogin(true);
      result = await this.sendPortalJson(path, { label: '门户卡片 ' + card.cardId, fetchOptions: fetchOptions });
    }
    if (result.unauthorized) {
      throw authRequired(LOGIN, '信息门户会话已过期，请重新运行 cuc login');
    }
    const json = result.json || {};
    if (json.errcode !== '0') {
      throw new CUCError(CODES.UPSTREAM_ERROR, upstreamMessage(json.errmsg) || ('门户卡片返回错误码 ' + json.errcode));
    }
    return json.data;
  }

  async todos() {
    await this.ensureLogin();
    const [todoTaskRes, todoListRes, coursesRes] = await Promise.all([
      this.execCard(CARDS.TODOTASK).catch(function (err) { rethrowIfAuth(err); return null; }),
      this.execCard(CARDS.TODOTASK_LIST).catch(function (err) { rethrowIfAuth(err); return null; }),
      this.execCard(CARDS.COURSES).catch(function (err) { rethrowIfAuth(err); return null; })
    ]);

    const adminPrimary = extractAdminTodoPayload(todoTaskRes);
    const adminSecondary = extractAdminTodoPayload(todoListRes);
    const adminMap = new Map();
    adminPrimary.items.concat(adminSecondary.items).forEach(function (item) {
      const key = item.id || (item.title + '|' + (item.time || ''));
      if (!adminMap.has(key)) adminMap.set(key, item);
    });
    const adminItems = Array.from(adminMap.values());
    const adminCount = Math.max(adminPrimary.count, adminSecondary.count, adminItems.length);
    const courseItems = parseCourseTodos(coursesRes);

    return {
      totalCount: adminCount + courseItems.length,
      admin: {
        count: adminCount,
        items: adminItems
      },
      course: {
        count: courseItems.length,
        items: courseItems
      }
    };
  }

  async schedule() {
    const data = await this.execCard(CARDS.TODAYCOURSE);
    return normalizePortalSchedule(data);
  }

  async profile() {
    const user = await this.ensureLogin();
    const personalData = await this.execCard(CARDS.PERSONALDATA).catch(function (err) {
      rethrowIfAuth(err);
      return null;
    });
    return normalizePortalProfile(user, personalData);
  }

  async services(options) {
    const opts = options || {};
    await this.ensureLogin();

    const settled = await Promise.allSettled(
      CARDS.SERVICE_CARDS.map((card) => this.execCard(card))
        .concat([this.execCard(CARDS.HOTLINE)])
    );

    const hotlineResult = settled[settled.length - 1];
    let hotline = { phoneUrl: null, safetyUrl: null };
    if (hotlineResult.status === 'fulfilled' && hotlineResult.value) {
      hotline = normalizePortalHotline(hotlineResult.value);
    } else if (hotlineResult.status === 'rejected') {
      rethrowIfAuth(hotlineResult.reason);
    }

    const seen = new Set();
    const items = [];
    for (let i = 0; i < settled.length - 1; i++) {
      const res = settled[i];
      if (res.status === 'rejected') {
        rethrowIfAuth(res.reason);
        continue;
      }
      const d = res.value;
      if (!d || typeof d !== 'object') continue;
      const classifyMap = new Map();
      (Array.isArray(d.classifyData) ? d.classifyData : []).forEach(function (c) {
        if (c && c.typeId) classifyMap.set(String(c.typeId), c.typeName || null);
      });
      const fallbackCategory = d.classifyData && d.classifyData[0] ? d.classifyData[0].typeName : null;
      (Array.isArray(d.appData) ? d.appData : []).forEach(function (app) {
        const categoryName = (app && app.typeId && classifyMap.get(String(app.typeId))) || fallbackCategory;
        const normalized = normalizePortalService(app, categoryName);
        if (!normalized.name) return;
        const key = normalized.id || normalized.name;
        if (seen.has(key)) return;
        seen.add(key);
        items.push(normalized);
      });
    }

    const categoryFilter = opts.category ? String(opts.category).trim().toLowerCase() : '';
    const searchFilter = opts.search ? String(opts.search).trim().toLowerCase() : '';
    const filtered = items.filter(function (item) {
      if (categoryFilter) {
        if (!item.category || item.category.toLowerCase().indexOf(categoryFilter) === -1) return false;
      }
      if (searchFilter) {
        return [item.name, item.category, item.description, item.url].some(function (field) {
          return field && String(field).toLowerCase().indexOf(searchFilter) !== -1;
        });
      }
      return true;
    });

    const categories = [];
    const catSet = new Set();
    filtered.forEach(function (item) {
      if (item.category && !catSet.has(item.category)) {
        catSet.add(item.category);
        categories.push(item.category);
      }
    });

    return {
      total: filtered.length,
      categories: categories,
      items: filtered,
      hotline: hotline
    };
  }

  async summary() {
    const [profile, todos, schedule, notices] = await Promise.all([
      this.profile(),
      this.todos(),
      this.schedule(),
      this.notices({ page: 1, size: 5 })
    ]);
    return {
      profile: profile,
      todos: todos,
      schedule: schedule,
      notices: notices
    };
  }

  async ping() {
    const user = await this.ensureLogin();
    return { userAccount: user.userAccount };
  }
}

module.exports = {
  PortalClient,
  CARDS,
  extractAdminTodoPayload,
  parseCourseTodos
};
