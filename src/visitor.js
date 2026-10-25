'use strict';

const { CUCError, CODES } = require('./errors');
const { AppsPortalClient } = require('./apps-portal');
const { normalizeVisitorAppointment, normalizeVisitorInviteConfig } = require('./normalize');
const { collectPages, findInPages } = require('./util');

const APP = 'https://apps.cuc.edu.cn';
const APP_LOGIN = APP + '/login';
const BASE = APP + '/api/visitor/';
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

class VisitorClient extends AppsPortalClient {
  constructor(options) {
    const opts = options || {};
    super({
      jar: opts.jar,
      tokens: opts.tokens,
      onTokens: opts.onTokens,
      base: BASE,
      loginUrl: APP_LOGIN,
      label: '访客门户'
    });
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

    const collected = await collectPages(async (page) => {
      const json = await this.request('my-visitors/', Object.assign({ page: page, limit: 50 }, params));
      const data = json.data || {};
      return { total: data.total, items: Array.isArray(data.items) ? data.items : [] };
    }, { maxPages: MAX_PAGES });
    return {
      total: collected.total,
      fetchedPages: collected.pages,
      items: collected.items.map(normalizeVisitorAppointment)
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
    const found = await findInPages(async function (page) {
      const json = await this.request('my-visitors/', { page: page, limit: 50 });
      const data = json.data || {};
      return {
        items: Array.isArray(data.items) ? data.items : [],
        last: page >= Math.ceil((Number(data.total) || 0) / 50)
      };
    }, function (row) {
      return String(row.id) === key;
    }, { maxPages: MAX_PAGES });
    return found ? normalizeVisitorAppointment(found) : null;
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
  resolveVisitorStatus
};
