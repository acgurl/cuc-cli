'use strict';

const crypto = require('node:crypto');
const { HttpClient, isLoginHtml, tryParseJson } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { isDateString, isSsoUrl } = require('./util');
const {
  normalizeSeatArea,
  normalizeSeatLayout,
  normalizeSeatRecord,
  normalizeSeatBreach
} = require('./normalize/library');

const SEAT_ORIGIN = 'https://wxlib.cuc.edu.cn';
const SEAT_BASE = SEAT_ORIGIN + '/jsq';
const DEFAULT_CAS_SERVICE = SEAT_ORIGIN + '/rem';
const DEFAULT_VUE_SERVICE = SEAT_ORIGIN + '/jsq-v';
const SEAT_RECORD_TYPES = ['all', 'current', 'history', 'breach'];

/**
 * 使用系统下发的前缀密钥与后缀 IV 解密 Base64 编码的 HMAC 密钥。
 */
function aesDecryptKey(ciphertext, keyStr, ivStr) {
  if (!ciphertext || !keyStr || !ivStr) return null;
  const key = Buffer.from(String(keyStr), 'utf8');
  const iv = Buffer.from(String(ivStr), 'utf8');
  const algo = key.length === 16 ? 'aes-128-cbc' : key.length === 24 ? 'aes-192-cbc' : 'aes-256-cbc';
  const decipher = crypto.createDecipheriv(algo, key, iv);
  return Buffer.concat([decipher.update(Buffer.from(String(ciphertext), 'base64')), decipher.final()]).toString('utf8');
}

/**
 * 按前端拦截器约定生成座位系统请求的 HMAC-SHA256 签名头。
 */
function buildHmacHeaders(method, hmacKeyPlain, options) {
  if (!hmacKeyPlain) return {};
  const opts = options || {};
  const requestId = opts.requestId || crypto.randomUUID();
  const requestDate = opts.requestDate !== undefined ? String(opts.requestDate) : String(Date.now());
  const payload = 'seat::' + requestId + '::' + requestDate + '::' + String(method || 'POST').toUpperCase();
  const signature = crypto.createHmac('sha256', hmacKeyPlain).update(payload).digest('hex');
  return {
    'X-request-id': requestId,
    'X-request-date': requestDate,
    'X-hmac-request-key': signature
  };
}

/**
 * 按楼层数字、英文代号（如 2F）或区域名称关键词过滤座位区域。
 */
function matchesFloorFilter(area, floorQuery) {
  const query = String(floorQuery || '').trim().toLowerCase();
  if (!query) return true;
  const normalizedNum = query.replace(/^(?:f|floor)(\d+)$/i, '$1').replace(/^(\d+)(?:f|层|楼)$/i, '$1');
  const fields = [area.floorName, area.floorCode, area.name].map(function (item) {
    return String(item || '').toLowerCase();
  });
  if (fields.some(function (text) { return text.indexOf(query) !== -1; })) return true;
  if (/^\d+$/.test(normalizedNum)) {
    const code = normalizedNum + 'f';
    if (fields[1] === code || fields[1].indexOf(code) !== -1) return true;
    const cnDigits = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九' };
    const cn = cnDigits[normalizedNum];
    if (cn && (fields[0].indexOf(cn + '层') !== -1 || fields[2].indexOf(cn + '层') !== -1)) return true;
  }
  return false;
}

function extractCasToken(url) {
  const match = /[?&]token=([^&#]+)/.exec(String(url || ''));
  return match ? decodeURIComponent(match[1]) : null;
}

function isTokenExpiredResponse(status, json) {
  if (status === 401) return true;
  if (!json) return false;
  return String(json.code) === '20003' || Number(json.code) === 401;
}

function sanitizeSeatTokens(state) {
  if (!state || !state.token) return null;
  return {
    token: state.token,
    hmac: state.hmac ? 1 : 0,
    hmacKey: state.hmacKey || null,
    makePrefix: state.makePrefix || null,
    makeSuffix: state.makeSuffix || null,
    casService: state.casService || DEFAULT_CAS_SERVICE,
    vueService: state.vueService || DEFAULT_VUE_SERVICE
  };
}

/**
 * 图书馆座位预约（wxlib.cuc.edu.cn/jsq）只读客户端，复用 CAS 会话换取 token。
 */
class LibrarySeatClient {
  constructor(jarOrOptions, options) {
    const opts = jarOrOptions && typeof jarOrOptions.toJSON === 'function'
      ? Object.assign({ jar: jarOrOptions }, options)
      : (jarOrOptions || {});
    this.http = opts.http || new HttpClient({ jar: opts.jar || null, timeout: opts.timeout || 15000 });
    this.onJarChange = opts.onJarChange || null;
    this.onTokens = opts.onTokens || null;
    this.state = sanitizeSeatTokens(opts.tokens);
    this.metaCache = null;
  }

  emitTokens() {
    if (this.onTokens) this.onTokens(sanitizeSeatTokens(this.state));
    if (this.onJarChange) this.onJarChange();
  }

  plainHmacKey(state) {
    const current = state || this.state;
    if (!current || Number(current.hmac) !== 1 || !current.hmacKey) return null;
    return aesDecryptKey(current.hmacKey, current.makePrefix, current.makeSuffix);
  }

  async rawPost(path, body, options) {
    const opts = options || {};
    const headers = Object.assign(
      {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json;charset=UTF-8',
        loginType: 'PC',
        Referer: SEAT_ORIGIN + '/jsq-v/'
      },
      opts.token ? { token: opts.token } : {},
      opts.hmacKeyPlain ? buildHmacHeaders('POST', opts.hmacKeyPlain) : {}
    );
    const response = await this.http.request(SEAT_BASE + path, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body || {}),
      label: opts.label || '座位预约接口'
    });
    const text = await response.text();
    const json = tryParseJson(text);
    return { status: response.status, url: response.url, text: text, json: json };
  }

  async authenticate() {
    const sysRes = await this.rawPost('/static/public/cg/getSysSet/PC', {}, { label: '座位预约系统配置' });
    if (sysRes.status < 200 || sysRes.status >= 300 || !sysRes.json || !sysRes.json.status) {
      const msg = sysRes.json && sysRes.json.message;
      throw new CUCError(CODES.UPSTREAM_ERROR, msg || '读取座位预约系统配置失败');
    }
    const sys = sysRes.json.data || {};
    const vc = sys.vueConfig || {};
    const casService = (vc.CASSSERVICE || DEFAULT_CAS_SERVICE).replace(/\/+$/, '');
    const vueService = vc.VUESERVICE || DEFAULT_VUE_SERVICE;
    const ssoUrl = casService + '/static/sso/login?redirectUrl=' + encodeURIComponent(vueService);

    const ssoRes = await this.http.request(ssoUrl, { label: '座位预约统一认证' });
    const casToken = extractCasToken(ssoRes.url);
    if (!casToken || isSsoUrl(ssoRes.url)) {
      throw authRequired(ssoRes.url || ssoUrl, '图书馆座位预约需要统一认证，请运行 cuc login 重新登录');
    }

    const initialHmac = Number(sys.hmac) === 1
      ? aesDecryptKey(sys.hmacKey, sys.makePrefix, sys.makeSuffix)
      : null;
    const authRes = await this.rawPost(
      '/static/public/auth/cas/' + encodeURIComponent(casToken),
      { token: casToken, loginType: 'PC' },
      { hmacKeyPlain: initialHmac, label: '座位预约登录换票' }
    );
    if (authRes.status < 200 || authRes.status >= 300 || !authRes.json || !authRes.json.status || !authRes.json.data || !authRes.json.data.token) {
      if (isTokenExpiredResponse(authRes.status, authRes.json)) {
        throw authRequired(ssoUrl, '图书馆座位预约统一认证已过期，请运行 cuc login 重新登录');
      }
      const msg = authRes.json && authRes.json.message;
      throw new CUCError(CODES.UPSTREAM_ERROR, msg || '座位预约换票失败');
    }

    const userInfo = authRes.json.data.userInfoRes || {};
    this.state = sanitizeSeatTokens({
      token: authRes.json.data.token,
      hmac: sys.hmac,
      hmacKey: userInfo.hmacKey || sys.hmacKey || null,
      makePrefix: sys.makePrefix || null,
      makeSuffix: sys.makeSuffix || null,
      casService: casService,
      vueService: vueService
    });
    this.emitTokens();
    return this.state;
  }

  async ensureAuth() {
    if (this.state && this.state.token) return this.state;
    return this.authenticate();
  }

  async post(path, body, label) {
    await this.ensureAuth();
    let res = await this.rawPost(path, body, {
      token: this.state.token,
      hmacKeyPlain: this.plainHmacKey(),
      label: label
    });
    if (isTokenExpiredResponse(res.status, res.json)) {
      this.state = null;
      await this.authenticate();
      res = await this.rawPost(path, body, {
        token: this.state.token,
        hmacKeyPlain: this.plainHmacKey(),
        label: label
      });
      if (isTokenExpiredResponse(res.status, res.json)) {
        throw authRequired(SEAT_ORIGIN, '座位预约登录态已过期，请运行 cuc login 重新登录');
      }
    }
    if (res.status < 200 || res.status >= 300) {
      const msg = res.json && res.json.message;
      throw new CUCError(CODES.UPSTREAM_ERROR, msg || ((label || '座位预约接口') + '返回 HTTP ' + res.status));
    }
    if (!res.json) {
      if (isLoginHtml(res.text)) throw authRequired(res.url || SEAT_ORIGIN, '座位预约需要重新登录');
      throw new CUCError(CODES.UPSTREAM_ERROR, (label || '座位预约接口') + '返回了无法解析的响应');
    }
    if (!res.json.status) {
      throw new CUCError(CODES.UPSTREAM_ERROR, res.json.message || ((label || '座位预约接口') + '返回失败'));
    }
    return res.json.data;
  }

  async meta() {
    if (this.metaCache) return this.metaCache;
    const data = await this.post('/static/frontApi/res/buildingFloorDate', {}, '座位楼层与日期');
    this.metaCache = {
      buildings: Array.isArray(data && data.buildings) ? data.buildings : [],
      dates: Array.isArray(data && data.dates) ? data.dates : []
    };
    return this.metaCache;
  }

  /**
   * 查询指定日期（默认当前开放首日）各楼层/区域的实时空座。
   */
  async areas(options) {
    const opts = options || {};
    if (opts.date && !isDateString(opts.date)) {
      throw new CUCError(CODES.INVALID_PARAM, '日期格式应为 YYYY-MM-DD');
    }
    const meta = await this.meta();
    const dates = meta.dates;
    const date = opts.date || dates[0];
    if (!date) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '座位预约系统未返回可用日期');
    }
    if (dates.length && dates.indexOf(date) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '日期 ' + date + ' 不可预约，可选日期：' + dates.join('、'));
    }
    const building = meta.buildings[0];
    if (!building || !building.id) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '座位预约系统未返回可用场馆');
    }
    const data = await this.post(
      '/static/frontApi/res/findRoomDuration/' + encodeURIComponent(building.id) + '/' + encodeURIComponent(date),
      {
        beginMinute: -1,
        currentPage: 1,
        endMinute: 0,
        floorId: '',
        minMinute: 0,
        pageSize: 100,
        power: false,
        roomType: false,
        sortField: '',
        sortType: '',
        windows: false
      },
      '实时空座查询'
    );
    const allItems = (Array.isArray(data && data.pageList) ? data.pageList : []).map(normalizeSeatArea);
    const items = opts.floor
      ? allItems.filter(function (item) { return matchesFloorFilter(item, opts.floor); })
      : allItems;
    const summary = items.reduce(function (acc, item) {
      acc.totalSeats += item.totalSeats || 0;
      acc.freeSeats += item.freeSeats || 0;
      acc.lockedSeats += item.lockedSeats || 0;
      acc.usedSeats += item.usedSeats || 0;
      return acc;
    }, { totalSeats: 0, freeSeats: 0, lockedSeats: 0, usedSeats: 0 });

    return {
      building: building.name || '图书馆',
      date: date,
      availableDates: dates,
      floor: opts.floor || null,
      summary: summary,
      items: items
    };
  }

  /**
   * 查询本人座位预约记录（当前生效、最近预约、历史预约、违约记录）。
   */
  async layout(roomId) {
    const target = String(roomId || '').trim();
    if (!target) throw new CUCError(CODES.INVALID_PARAM, '需要座位区域 ID 或完整名称');
    const areas = await this.areas({});
    const found = areas.items.filter(area => area.enabled && area.id &&
      (area.id === target || area.name === target));
    if (found.length !== 1) throw new CUCError(CODES.INVALID_PARAM, '请从座位区域列表选择唯一的可用区域 ID');
    const room = found[0];
    const raw = await this.post('/static/frontApi/res/querySeatLayout/' +
      encodeURIComponent(room.id) + '/0', {}, '座位布局');
    const data = normalizeSeatLayout(raw);
    if (!data) throw new CUCError(CODES.UPSTREAM_ERROR, '座位布局响应格式异常');
    return {
      area: { id: room.id, name: room.name, floorName: room.floorName, totalSeats: room.totalSeats },
      objectCount: data.objectCount,
      seats: data.seats
    };
  }

  async records(options) {
    const opts = options || {};
    const type = opts.type || 'all';
    if (SEAT_RECORD_TYPES.indexOf(type) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '--type 应为 ' + SEAT_RECORD_TYPES.join('、'));
    }
    const page = Math.max(1, Number(opts.page) || 1);
    const size = Math.max(1, Number(opts.size) || 10);
    const needCurrent = type === 'all' || type === 'current';
    const needHistory = type === 'all' || type === 'history';
    const needBreach = type === 'all' || type === 'breach';

    const tasks = {};
    await Promise.all([
      needCurrent ? this.post('/static/frontApi/user/currentUseMake', {}, '当前座位预约').then(function (data) {
        tasks.current = data && typeof data === 'object' ? normalizeSeatRecord(data) : null;
      }) : Promise.resolve(),
      needCurrent ? this.post('/static/frontApi/user/lastMake', {}, '最近座位预约').then(function (data) {
        const list = Array.isArray(data) ? data : [];
        tasks.recent = list.map(normalizeSeatRecord);
      }) : Promise.resolve(),
      needHistory ? this.post('/static/frontApi/user/history/' + page + '/' + size, {}, '座位历史预约').then(function (data) {
        const list = Array.isArray(data && data.list) ? data.list : [];
        tasks.history = { total: Number(data && data.count) || list.length, page: page, pageSize: size, items: list.map(normalizeSeatRecord) };
      }) : Promise.resolve(),
      needBreach ? this.post('/static/frontApi/user/breach/' + page + '/' + size, {}, '座位违约记录').then(function (data) {
        const list = Array.isArray(data && data.list) ? data.list : [];
        tasks.breach = { total: Number(data && data.count) || list.length, page: page, pageSize: size, items: list.map(normalizeSeatBreach) };
      }) : Promise.resolve()
    ]);

    return {
      type: type,
      current: tasks.current !== undefined ? tasks.current : null,
      recent: tasks.recent || [],
      history: tasks.history || null,
      breach: tasks.breach || null
    };
  }
}

module.exports = {
  LibrarySeatClient,
  SEAT_ORIGIN,
  SEAT_BASE,
  SEAT_RECORD_TYPES,
  aesDecryptKey,
  buildHmacHeaders,
  matchesFloorFilter
};
