'use strict';

const { HttpClient } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { buildQuery } = require('./util');
const Normalize = require('./normalize');

const INET_ORIGIN = 'https://inet.cuc.edu.cn';
const INET_LOGIN_URL = INET_ORIGIN + '/login';
const INET_AUTH_MESSAGE = '校园网自助平台未登录或会话已过期，请运行 cuc net login';

const PAY_RECORD_TYPES = {
  all: '',
  account: '0',
  product: '1',
  package: '2',
  '0': '0',
  '1': '1',
  '2': '2'
};

const PAY_TYPE_LABELS = {
  all: '全部类型',
  account: '账户充值',
  product: '产品充值',
  package: '套餐购买',
  '0': '账户充值',
  '1': '产品充值',
  '2': '套餐购买'
};

function isInetLoginPage(url, html) {
  if (url) {
    try {
      const parsed = new URL(url, INET_ORIGIN);
      if (parsed.pathname === '/login' || parsed.pathname === '/' && /id=["']login-form["']/i.test(html || '')) {
        return true;
      }
    } catch (error) {
      // 忽略非法 URL
    }
  }
  if (!html) return false;
  return /id=["']login-form["']/i.test(html) || /name=["']LoginForm\[username\]["']/i.test(html);
}

class InetClient {
  constructor(jar, options) {
    const opts = options || {};
    this.origin = opts.origin || INET_ORIGIN;
    this.http = new HttpClient({ jar: jar, timeout: opts.timeout || 20000 });
  }

  async getHtml(pathWithQuery, label) {
    const target = this.origin + pathWithQuery;
    const page = await this.http.getPage(target, { label: label || '校园网自助平台' });
    if (page.status === 401 || page.status === 403 || isInetLoginPage(page.url, page.html)) {
      throw authRequired(this.origin + '/login', INET_AUTH_MESSAGE);
    }
    if (page.status < 200 || page.status >= 300) {
      throw new CUCError(CODES.UPSTREAM_ERROR, (label || '校园网自助平台') + '返回状态 ' + page.status);
    }
    return page.html;
  }

  async home() {
    const html = await this.getHtml('/home', '校园网首页');
    return Normalize.parseInetHome(html);
  }

  async devices() {
    const home = await this.home();
    return {
      onlineCount: home.account.onlineCount !== null ? home.account.onlineCount : home.onlineDevices.length,
      devices: home.onlineDevices
    };
  }

  async profile() {
    const html = await this.getHtml('/user/center', '校园网用户中心');
    return Normalize.parseInetCenter(html);
  }

  async macAuth() {
    const html = await this.getHtml('/user/mac-auth', '校园网无感知认证');
    return Normalize.parseInetMacAuth(html);
  }

  async packages() {
    const html = await this.getHtml('/user/package', '校园网套餐服务');
    return Normalize.parseInetPackages(html);
  }

  async suspension() {
    const html = await this.getHtml('/user/stop-sign', '校园网报停记录');
    return Normalize.parseInetSuspension(html);
  }

  async collectPaged(fetchPage, options) {
    const opts = options || {};
    const startPage = opts.page || 1;
    const maxPages = opts.maxPages || 50;
    if (!opts.all) return fetchPage(startPage);

    const items = [];
    let total = 0;
    let totalPages = 0;
    let pageSize = opts.size || 10;
    let fetchedPages = 0;

    for (let offset = 0; offset < maxPages; offset++) {
      const page = startPage + offset;
      const batch = await fetchPage(page);
      total = batch.total || total;
      totalPages = batch.totalPages || totalPages;
      pageSize = batch.pageSize || pageSize;
      fetchedPages++;
      for (let i = 0; i < batch.items.length; i++) items.push(batch.items[i]);
      if (!batch.items.length) break;
      if (totalPages && page >= totalPages) break;
      if (total && items.length >= total) break;
    }

    return {
      page: startPage,
      pageSize: pageSize,
      total: total || items.length,
      totalPages: totalPages || fetchedPages,
      fetchedPages: fetchedPages,
      items: items
    };
  }

  async authLogs(options) {
    const opts = options || {};
    const self = this;
    return this.collectPaged(async function (page) {
      const query = buildQuery({
        'AuthLogSearch[start_time]': opts.from,
        'AuthLogSearch[end_time]': opts.to,
        page: page,
        'per-page': opts.size
      });
      const html = await self.getHtml('/log/auth' + query, '认证日志');
      return Normalize.parseInetAuthLog(html, { page: page, size: opts.size });
    }, opts);
  }

  async detailLogs(options) {
    const opts = options || {};
    const self = this;
    return this.collectPaged(async function (page) {
      const query = buildQuery({
        'DetailLogSearch[start_time]': opts.from,
        'DetailLogSearch[end_time]': opts.to,
        page: page,
        'per-page': opts.size
      });
      const html = await self.getHtml('/log/detail' + query, '上网明细');
      return Normalize.parseInetDetailLog(html, { page: page, size: opts.size });
    }, opts);
  }

  async payLogs(options) {
    const opts = options || {};
    const typeKey = opts.type || 'all';
    if (!Object.prototype.hasOwnProperty.call(PAY_RECORD_TYPES, typeKey)) {
      throw new CUCError(CODES.INVALID_PARAM, '--type 应为 all、account、product 或 package');
    }
    const recordType = PAY_RECORD_TYPES[typeKey];
    const self = this;
    const result = await this.collectPaged(async function (page) {
      const query = buildQuery({
        from: opts.from,
        to: opts.to,
        record_type: recordType === '' ? undefined : recordType,
        page: page,
        'per-page': opts.size
      });
      const html = await self.getHtml('/log/pay' + query, '缴费清单');
      return Normalize.parseInetPayLog(html, { page: page, size: opts.size });
    }, opts);
    return Object.assign({ type: typeKey, typeLabel: PAY_TYPE_LABELS[typeKey] }, result);
  }
}

module.exports = {
  INET_ORIGIN,
  INET_LOGIN_URL,
  INET_AUTH_MESSAGE,
  PAY_RECORD_TYPES,
  PAY_TYPE_LABELS,
  isInetLoginPage,
  InetClient
};
