'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { isSsoUrl, mapLimit } = require('./util');
const Normalize = require('./normalize');

const ORIGIN = 'https://workflow.cuc.edu.cn';
const BASE = ORIGIN + '/reservation';
const LOGIN_URL = BASE + '/api/login/main';
const TOPIC_ID = 33;
const HOME = BASE + '/fe/site/special/special?id=' + TOPIC_ID;
const HEADERS = {
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'X-Requested-With': 'XMLHttpRequest'
};

// 教室借用（48教、1教）专题下的空闲教室状态，数据来自 workflow 预约系统。
class ClassroomClient {
  constructor(jar, options) {
    const opts = options || {};
    this.http = new HttpClient({ jar: jar, timeout: opts.timeout || 60000 });
    this.onJarChange = opts.onJarChange || null;
    this.loggedIn = false;
    this.groupsCache = null;
    this.calendarCache = {};
  }

  async ensureLogin() {
    if (this.loggedIn) return;
    const page = await this.http.getPage(LOGIN_URL + '?redirect_url=' + encodeURIComponent(HOME), { label: '预约系统' });
    if (page.status === 401 || page.status === 403 || isSsoUrl(page.url) || isLoginHtml(page.html)) {
      throw authRequired(page.url || HOME, '教室预约系统需要统一认证，请运行 cuc login 重新登录');
    }
    if (this.onJarChange) this.onJarChange();
    this.loggedIn = true;
  }

  async getData(path, params, label) {
    await this.ensureLogin();
    const response = await this.http.request(BASE + path + '?' + new URLSearchParams(params || {}).toString(), {
      method: 'GET',
      headers: HEADERS,
      label: label || '预约系统'
    });
    if (isSsoUrl(response.url)) throw authRequired(response.url, '教室预约系统会话已过期，请运行 cuc login 重新登录');
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (error) {
      if (isLoginHtml(text)) throw authRequired(response.url || HOME, '教室预约系统会话已过期，请运行 cuc login 重新登录');
      throw new CUCError(CODES.UPSTREAM_ERROR, (label || '预约系统') + '返回了无法解析的响应');
    }
    if (json && json.e === 'UN_AUTH') {
      throw authRequired(response.url || HOME, '教室预约系统会话已过期，请运行 cuc login 重新登录');
    }
    if (!json || json.e !== 'OK') {
      const message = json && json.m && (json.m.detail || json.m);
      throw new CUCError(CODES.UPSTREAM_ERROR, message ? String(message) : (label || '预约系统') + '返回失败');
    }
    return json.d;
  }

  async groups() {
    if (this.groupsCache) return this.groupsCache;
    const data = await this.getData('/api/topic/resource-list', { id: TOPIC_ID, page: 1, perpage: 100 }, '教室分组');
    const rows = data && data.data || [];
    this.groupsCache = rows.map(function (row) {
      const base = row.base || row;
      return { id: base.id, name: base.name || null };
    }).filter(function (group) { return !!group.id; });
    return this.groupsCache;
  }

  async groupCalendar(group, date) {
    const key = group.id + '|' + date;
    if (this.calendarCache[key]) return this.calendarCache[key];
    const range = JSON.stringify({ start_date: date, end_date: date });
    const data = await this.getData('/site/batch/calendar', { id: group.id, date: range }, group.name || '教室状态');
    const normalized = Normalize.normalizeCalendar(data, group);
    this.calendarCache[key] = normalized;
    return normalized;
  }

  async availability(date) {
    const groups = await this.groups();
    if (!groups.length) throw new CUCError(CODES.UPSTREAM_ERROR, '教室预约系统没有返回可用教室分组');
    const results = await mapLimit(groups, 4, (group) => this.groupCalendar(group, date));
    return Object.assign({ date: date }, Normalize.mergeCalendars(results));
  }
}

module.exports = { ClassroomClient: ClassroomClient, CLASSROOM_HOME: HOME };
