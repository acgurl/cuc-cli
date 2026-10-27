'use strict';

const { CUCError, CODES } = require('./errors');
const { APP, AppsPortalClient } = require('./apps-portal');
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
const { pad2, isDateString, compact, collectPages } = require('./util');
const privacy = require('./privacy');

const PORTAL = APP + '/api/activity/portal/';
const USER_INFO = APP + '/api/system/user/user_info/';

class ActivityClient extends AppsPortalClient {
  constructor(options) {
    const opts = options || {};
    super({
      jar: opts.jar,
      tokens: opts.tokens,
      onTokens: opts.onTokens,
      base: PORTAL,
      loginUrl: APP + '/login',
      label: '活动平台'
    });
  }

  async fetchPages(path, params) {
    const collected = await collectPages(async (page) => {
      const json = await this.request(path, Object.assign({ page: page, limit: 50 }, compact(params)));
      return { total: json.total, items: Array.isArray(json.data) ? json.data : [] };
    });
    return { total: collected.total, pages: collected.pages, rows: collected.items };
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
      username: privacy.displayAccount(data.username),
      name: privacy.displayName(data.name),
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
  PORTAL,
  ActivityClient,
  filterRegistrations,
  resolveCalendarRange
};
