'use strict';

const { HttpClient, isLoginHtml, parseJsonBody } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { serviceLogin, SSO_EXPIRED_MESSAGE } = require('./auth/refresh');
const { sealIdserial, unwrapCardEnvelope } = require('./crypto');
const Normalize = require('./normalize');
const { isSsoUrl, htmlTitle, todayLocal, addDays, lastMonths, isDateString, sleep } = require('./util');

const BASE = 'https://pcard.cuc.edu.cn/servicehall';

const TYPE_VALUES = {
  all: '-1',
  consumption: '1',
  recharge: '2',
  subsidy: '3',
  transfer: '4'
};

const TYPE_LABELS = {
  consumption: '消费流水',
  recharge: '充值流水',
  subsidy: '补助流水',
  transfer: '转账流水'
};

function extractParam(html, name, options) {
  const opts = options || {};
  const names = name + (opts.plural ? 's?' : '');
  const patterns = [
    new RegExp('<input[^>]*id=["\']' + names + '["\'][^>]*value=["\']([^"\']+)["\']', 'i'),
    new RegExp('<input[^>]*value=["\']([^"\']+)["\'][^>]*id=["\']' + names + '["\']', 'i'),
    new RegExp('<input[^>]*name=["\']' + names + '["\'][^>]*value=["\']([^"\']+)["\']', 'i'),
    new RegExp('(?:[?&]|&amp;)' + names + '=([^&#"\'\\s<>]+)', 'i'),
    new RegExp('["\']' + names + '["\']\\s*[:=]\\s*["\']([^"\']+)["\']', 'i'),
    new RegExp('\\b' + names + '\\s*[:=]\\s*["\']?([A-Za-z0-9._%~-]+)', 'i')
  ];
  for (let i = 0; i < patterns.length; i++) {
    const match = patterns[i].exec(html || '');
    if (match && match[1]) {
      try {
        return decodeURIComponent(match[1]).trim();
      } catch (error) {
        return match[1].trim();
      }
    }
  }
  return null;
}

function extractOpenid(url, html) {
  try {
    const fromUrl = new URL(url).searchParams.get('openid');
    if (fromUrl) return fromUrl.trim();
  } catch (error) {
    // 忽略无法解析的 URL
  }
  return extractParam(html, 'openid');
}

function extractIdserial(html) {
  return extractParam(html, 'idserial', { plural: true });
}

function extractPublicKey(text) {
  if (!text) return null;
  const normalized = String(text).replace(/\\\//g, '/').replace(/\\n/g, '\n');
  const pem = /-----BEGIN (?:RSA )?PUBLIC KEY-----[\s\S]*?-----END (?:RSA )?PUBLIC KEY-----/.exec(normalized);
  if (pem) return pem[0];
  let match = /rasPublicKey['"]?\s*,\s*['"]([A-Za-z0-9+/=\s]{100,})['"]/i.exec(normalized);
  if (match) return match[1].replace(/\s+/g, '');
  match = /(?:publicKey|rasPublicKey)['"]?\s*[:=]\s*['"]([A-Za-z0-9+/=\s]{100,})['"]/i.exec(normalized);
  if (match) return match[1].replace(/\s+/g, '');
  match = /(MII[A-Za-z0-9+/=\s]{100,})/.exec(normalized);
  return match ? match[1].replace(/\s+/g, '') : null;
}

function extractTypeOptions(html) {
  const map = {};
  const select = /<select[^>]*id=["']tradetype["'][^>]*>([\s\S]*?)<\/select>/i.exec(html || '');
  if (!select) return map;
  const re = /<option[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi;
  let match;
  while ((match = re.exec(select[1]))) {
    const label = match[2].replace(/<[^>]+>/g, '').trim();
    if (label) map[label] = match[1];
  }
  return map;
}

function isCardLoginHtml(html) {
  if (!html) return false;
  if (isLoginHtml(html)) return true;
  const title = htmlTitle(html);
  return /统一身份认证|用户登录|登录/.test(title);
}

function openidQuery(collected, separator) {
  return collected.openid ? separator + 'openid=' + encodeURIComponent(collected.openid) : '';
}

// 依次尝试能同时带出 openid、idserial 与公钥的页面，取到完整上下文即停。
const BOOTSTRAP_PATHS = [
  function () { return '/casClient/login'; },
  function () { return '/ykt/myaccount?code=5'; },
  function (collected) { return '/home/openHomePage' + openidQuery(collected, '?'); },
  function (collected) { return '/ykt/query?code=5' + openidQuery(collected, '&'); }
];

function contextComplete(collected) {
  return !!(collected.openid && collected.idserial && collected.publicKey);
}

function contextMissing(lastError, collected) {
  if (lastError && lastError.code === CODES.AUTH_REQUIRED) return lastError;
  return new CUCError(CODES.CONTEXT_MISSING, '未能从校园卡后台获取会话信息，请重新登录', {
    context: {
      openid: !!collected.openid,
      idserial: !!collected.idserial,
      publicKey: !!collected.publicKey
    }
  });
}

class CardClient {
  constructor(jar, options) {
    const opts = options || {};
    this.http = new HttpClient({ jar: jar });
    this.onJarChange = typeof opts.onJarChange === 'function' ? opts.onJarChange : null;
    this.context = null;
    this.bootstrapPromise = null;
    this.loginPromise = null;
  }

  needsLogin(page) {
    return page.status === 401 || page.status === 403 || isSsoUrl(page.url) || isCardLoginHtml(page.html);
  }

  relogin() {
    const self = this;
    if (!this.loginPromise) {
      this.loginPromise = this.doRelogin().finally(function () {
        self.loginPromise = null;
      });
    }
    return this.loginPromise;
  }

  async doRelogin() {
    const jar = this.http.jar;
    if (!jar) throw authRequired(BASE + '/casClient/login');
    // 丢弃校园卡自己的过期会话，统一认证 Cookie 保留，失效时由 serviceLogin 报错。
    jar.clear('pcard.cuc.edu.cn');
    this.context = null;
    await serviceLogin(jar, BASE + '/casClient/login', {
      http: this.http,
      label: '校园卡重新登录',
      message: SSO_EXPIRED_MESSAGE,
      isLoggedOut: function (page) { return isCardLoginHtml(page.html); }
    });
    if (this.onJarChange) this.onJarChange();
  }

  async fetchPage(path, options) {
    const opts = options || {};
    const page = await this.http.getPage(BASE + path, { label: '校园卡站点' });
    if (!this.needsLogin(page)) return page;
    if (opts.relogin) throw authRequired(page.url, SSO_EXPIRED_MESSAGE);
    await this.relogin();
    return this.fetchPage(path, { relogin: true });
  }

  // /index 会下发新的匿名 servicehall，必须丢弃它的 Set-Cookie 以免覆盖登录会话；
  // 但仍要带当前 Cookie，让负载均衡把公钥请求落到同一后端节点（公钥可能按节点不同）。
  async fetchPublicPage(path) {
    const page = await this.http.getPage(BASE + path, { storeCookies: false, label: '校园卡公开页' });
    if (page.status === 401 || page.status === 403 || isSsoUrl(page.url)) throw authRequired(page.url);
    return page;
  }

  absorb(collected, page) {
    const openid = extractOpenid(page.url, page.html);
    if (openid) collected.openid = openid;
    const idserial = extractIdserial(page.html);
    if (idserial) collected.idserial = idserial;
    const publicKey = extractPublicKey(page.html);
    if (publicKey) collected.publicKey = publicKey;
    if (/id=["']tradetype["']/i.test(page.html)) {
      collected.typeOptions = Object.assign({}, collected.typeOptions, extractTypeOptions(page.html));
    }
  }

  async bootstrap() {
    if (this.context) return this.context;
    if (!this.bootstrapPromise) {
      const self = this;
      this.bootstrapPromise = this.doBootstrap().finally(function () { self.bootstrapPromise = null; });
    }
    return this.bootstrapPromise;
  }

  async doBootstrap() {
    const collected = { openid: null, idserial: null, publicKey: null, typeOptions: {} };
    let lastError = null;

    for (let i = 0; i < BOOTSTRAP_PATHS.length && !contextComplete(collected); i++) {
      try {
        const page = await this.fetchPage(BOOTSTRAP_PATHS[i](collected));
        this.absorb(collected, page);
      } catch (error) {
        if (error && error.code === CODES.AUTH_REQUIRED) throw error;
        lastError = error;
      }
    }

    lastError = await this.recoverPublicKey(collected, lastError);
    await this.recoverTypeOptions(collected);

    if (!contextComplete(collected)) throw contextMissing(lastError, collected);

    this.context = collected;
    return this.context;
  }

  async recoverPublicKey(collected, lastError) {
    if (collected.publicKey) return lastError;
    try {
      const page = await this.fetchPublicPage('/index');
      collected.publicKey = extractPublicKey(page.html);
    } catch (error) {
      return lastError || error;
    }
    return lastError;
  }

  async recoverTypeOptions(collected) {
    if (!contextComplete(collected) || Object.keys(collected.typeOptions).length) return;
    try {
      const page = await this.fetchPage('/ykt/query?code=5&openid=' + encodeURIComponent(collected.openid));
      collected.typeOptions = extractTypeOptions(page.html);
    } catch (error) {
      // 类型枚举拿不到时使用内置回退值
    }
  }

  async unwrap(json) {
    try {
      return unwrapCardEnvelope(json);
    } catch (error) {
      throw new CUCError(CODES.UPSTREAM_ERROR, error.message);
    }
  }

  async postJson(path, body, options) {
    const opts = options || {};
    const context = await this.bootstrap();
    const url = BASE + path + '?openid=' + encodeURIComponent(context.openid);
    const response = await this.http.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-requested-with': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01'
      },
      body: JSON.stringify(body),
      label: '校园卡接口'
    });
    if (response.status === 401 || response.status === 403 || isSsoUrl(response.url)) {
      await response.text().catch(function () {});
      this.context = null;
      if (opts.relogin) throw authRequired(response.url, SSO_EXPIRED_MESSAGE);
      await this.relogin();
      return this.postJson(path, body, { relogin: true });
    }
    const text = await response.text();
    const trimmed = text.trim();
    if (trimmed.charAt(0) === '<') {
      if (isCardLoginHtml(text)) {
        this.context = null;
        if (opts.relogin) throw authRequired(response.url, SSO_EXPIRED_MESSAGE);
        await this.relogin();
        return this.postJson(path, body, { relogin: true });
      }
      throw new CUCError(CODES.UPSTREAM_ERROR, '校园卡接口返回了 HTML 页面');
    }
    let json = parseJsonBody(text, { label: '校园卡接口', emptyMessage: '校园卡接口返回空响应' });
    json = await this.unwrap(json);
    if (!json || !json.success) {
      throw new CUCError(CODES.UPSTREAM_ERROR, (json && json.message) || '校园卡接口返回失败');
    }
    return json.resultData;
  }

  async account() {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const context = await this.bootstrap();
        let sealed;
        try {
          sealed = sealIdserial(context.idserial, context.publicKey);
        } catch (error) {
          throw new CUCError(CODES.UPSTREAM_ERROR, '校园卡请求加密失败：' + error.message);
        }
        const data = await this.postJson('/business/getCardUserInfoByIdserial', sealed);
        return Normalize.normalizeAccount(data);
      } catch (error) {
        // 自动重建会话后仍要求登录，说明统一认证已过期，重试没有意义。
        if (error && error.code === CODES.AUTH_REQUIRED) throw error;
        lastError = error;
        this.context = null;
        this.bootstrapPromise = null;
        if (attempt < 2) {
          // 上游加密接口偶尔返回 500/Illegal operation，先重试；再尝试重建校园卡会话。
          if (attempt === 1 && this.http.jar) this.http.jar.clear('pcard.cuc.edu.cn');
          await sleep(attempt === 0 ? 300 : 600);
        }
      }
    }
    throw lastError;
  }

  async bills(months) {
    const count = months === undefined || months === null ? 6 : Number(months);
    if (!Number.isInteger(count) || count < 1 || count > 12) {
      throw new CUCError(CODES.INVALID_PARAM, '账单月份数应为 1-12 的整数');
    }
    const monthList = lastMonths(count);
    const context = await this.bootstrap();
    const data = await this.postJson('/bill/queryUserMonthlybillHalfOfYear', {
      startdate: monthList[0],
      enddate: monthList[monthList.length - 1],
      dateArray: monthList,
      openid: context.openid
    });
    return Object.assign(Normalize.normalizeBills(data, monthList), { source: 'bills' });
  }

  async monthlyTotals(months) {
    if (!Array.isArray(months) || !months.length) {
      throw new CUCError(CODES.INVALID_PARAM, '缺少月份列表');
    }
    const last = months[months.length - 1].split('-').map(Number);
    const lastDay = new Date(last[0], last[1], 0).getDate();
    const data = await this.transactions({
      from: months[0] + '-01',
      to: months[months.length - 1] + '-' + String(lastDay).padStart(2, '0'),
      type: 'consumption',
      page: 1,
      pageSize: 50,
      all: true
    });
    const buckets = {};
    for (let i = 0; i < months.length; i++) {
      buckets[months[i]] = { month: months[i], amount: 0, count: 0 };
    }
    for (let i = 0; i < data.items.length; i++) {
      const item = data.items[i];
      const month = (item.time || '').slice(0, 7);
      if (!buckets[month]) continue;
      buckets[month].amount += item.amount;
      buckets[month].count += 1;
    }
    return {
      currency: 'CNY',
      source: 'transactions',
      months: months.map(function (month) {
        return Object.assign({}, buckets[month], {
          amount: Math.round(-buckets[month].amount * 100) / 100
        });
      })
    };
  }

  resolveType(type, typeOptions) {
    if (!type || type === 'all') return '-1';
    const label = TYPE_LABELS[type];
    if (!label) throw new CUCError(CODES.INVALID_PARAM, '交易类型应为 all/consumption/recharge/subsidy/transfer');
    if (typeOptions && typeOptions[label]) return typeOptions[label];
    return TYPE_VALUES[type];
  }

  async transactions(options) {
    const opts = options || {};
    const to = opts.to || todayLocal();
    const from = opts.from || addDays(to, -6);
    if (!isDateString(from) || !isDateString(to)) {
      throw new CUCError(CODES.INVALID_PARAM, '日期格式应为 YYYY-MM-DD');
    }
    if (from > to) throw new CUCError(CODES.INVALID_PARAM, '开始日期不能晚于结束日期');
    const page = opts.page === undefined ? 1 : Number(opts.page);
    const pageSize = opts.pageSize === undefined ? 10 : Number(opts.pageSize);
    if (!Number.isInteger(page) || page < 1) throw new CUCError(CODES.INVALID_PARAM, '页码应为大于等于 1 的整数');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
      throw new CUCError(CODES.INVALID_PARAM, '每页条数应为 1-50 的整数');
    }

    const context = await this.bootstrap();
    const type = this.resolveType(opts.type || 'all', context.typeOptions);

    const fetchPage = async (pageNumber) => {
      const data = await this.postJson('/business/thirdQuerSelfTrade', {
        starttime: from,
        endtime: to,
        tradetype: type,
        datetype: '1',
        pageNumber: pageNumber - 1,
        pageSize: pageSize,
        idserial: context.idserial
      });
      return Normalize.normalizeTransactionPage(data, pageNumber, pageSize);
    };

    const first = await fetchPage(page);
    if (!opts.all) return Object.assign({}, first, { all: false });

    const items = first.items.slice();
    let pageSum = first.pageSum;
    for (let current = page + 1; current <= first.totalPages; current++) {
      const next = await fetchPage(current);
      items.push.apply(items, next.items);
      pageSum += next.pageSum;
    }
    return Object.assign({}, first, {
      all: true,
      items: items,
      pageSum: Math.round(pageSum * 100) / 100,
      fetchedPages: first.totalPages === 0 ? 0 : first.totalPages - page + 1
    });
  }

  async dictionaries(names) {
    const value = names || 'merchant,station,txcode';
    if (!/^[a-z]+(,[a-z]+)*$/.test(value)) {
      throw new CUCError(CODES.INVALID_PARAM, '字典名应为 merchant/station/txcode 的逗号组合');
    }
    const data = await this.postJson('/business/queryCommon', { names: value });
    return { names: value.split(','), data: data };
  }
}

module.exports = {
  CardClient,
  extractOpenid,
  extractIdserial,
  extractPublicKey,
  extractTypeOptions,
  isCardLoginHtml,
  TYPE_VALUES
};
