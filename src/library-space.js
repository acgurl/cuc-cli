'use strict';

const { HttpClient, isLoginHtml, tryParseJson } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { isDateString, isSsoUrl, mapLimit } = require('./util');
const {
  normalizeSpaceRoom,
  normalizeSpaceReservation,
  normalizeSpaceBreach,
  normalizeSpaceBlacklist
} = require('./normalize/library');

const SPACE_ORIGIN = 'https://rc.cuc.edu.cn';
const SPACE_BASE = SPACE_ORIGIN + '/spa';
const SPACE_SSO_LOGIN = SPACE_ORIGIN + '/remote/static/sso/login?redirectUrl=' + encodeURIComponent(SPACE_ORIGIN + '/#/login');
const SPACE_RECORD_TYPES = ['all', 'reservations', 'breach', 'black'];

function extractCasToken(url) {
  const match = /[?&]token=([^&#]+)/.exec(String(url || ''));
  return match ? decodeURIComponent(match[1]) : null;
}

function isTokenExpiredResponse(status, json) {
  if (status === 401) return true;
  if (!json) return false;
  return Number(json.code) === 401;
}

function sanitizeSpaceTokens(state) {
  if (!state || !state.token) return null;
  return { token: state.token };
}

function matchesKeyword(text, keyword) {
  const q = String(keyword || '').trim().toLowerCase();
  if (!q) return true;
  return String(text || '').toLowerCase().indexOf(q) !== -1;
}

/**
 * 图书馆空间预约（rc.cuc.edu.cn/spa）只读客户端，复用 CAS 会话换取 token。
 */
class LibrarySpaceClient {
  constructor(jarOrOptions, options) {
    const opts = jarOrOptions && typeof jarOrOptions.toJSON === 'function'
      ? Object.assign({ jar: jarOrOptions }, options)
      : (jarOrOptions || {});
    this.http = opts.http || new HttpClient({ jar: opts.jar || null, timeout: opts.timeout || 15000 });
    this.onJarChange = opts.onJarChange || null;
    this.onTokens = opts.onTokens || null;
    this.state = sanitizeSpaceTokens(opts.tokens);
    this.venuesCache = null;
  }

  emitTokens() {
    if (this.onTokens) this.onTokens(sanitizeSpaceTokens(this.state));
    if (this.onJarChange) this.onJarChange();
  }

  async rawRequest(method, path, body, options) {
    const opts = options || {};
    const headers = Object.assign(
      {
        Accept: 'application/json, text/plain, */*',
        Referer: SPACE_ORIGIN + '/'
      },
      method === 'POST' ? { 'Content-Type': 'application/json;charset=UTF-8' } : {},
      opts.token ? { Authorization: opts.token } : {}
    );
    const response = await this.http.request(SPACE_BASE + path, {
      method: method,
      headers: headers,
      body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
      label: opts.label || '空间预约接口'
    });
    const text = await response.text();
    const json = tryParseJson(text);
    return { status: response.status, url: response.url, text: text, json: json };
  }

  async authenticate() {
    const ssoRes = await this.http.request(SPACE_SSO_LOGIN, { label: '空间预约统一认证' });
    const casToken = extractCasToken(ssoRes.url);
    if (!casToken || isSsoUrl(ssoRes.url)) {
      throw authRequired(ssoRes.url || SPACE_SSO_LOGIN, '图书馆空间预约需要统一认证，请运行 cuc login 重新登录');
    }

    const authRes = await this.rawRequest(
      'GET',
      '/static/public/api/remoteCasLogin?token=' + encodeURIComponent(casToken) + '&noAuth=true',
      null,
      { label: '空间预约登录换票' }
    );
    const token = authRes.json && authRes.json.data && authRes.json.data.token;
    if (authRes.status < 200 || authRes.status >= 300 || !authRes.json || !authRes.json.status || !token) {
      if (isTokenExpiredResponse(authRes.status, authRes.json)) {
        throw authRequired(SPACE_SSO_LOGIN, '图书馆空间预约统一认证已过期，请运行 cuc login 重新登录');
      }
      const msg = authRes.json && authRes.json.message;
      throw new CUCError(CODES.UPSTREAM_ERROR, msg || '空间预约换票失败');
    }

    this.state = { token: token };
    this.emitTokens();
    return this.state;
  }

  async ensureAuth() {
    if (this.state && this.state.token) return this.state;
    return this.authenticate();
  }

  async requestJson(method, path, body, label) {
    await this.ensureAuth();
    let res = await this.rawRequest(method, path, body, { token: this.state.token, label: label });
    if (isTokenExpiredResponse(res.status, res.json)) {
      this.state = null;
      await this.authenticate();
      res = await this.rawRequest(method, path, body, { token: this.state.token, label: label });
      if (isTokenExpiredResponse(res.status, res.json)) {
        throw authRequired(SPACE_ORIGIN, '空间预约登录态已过期，请运行 cuc login 重新登录');
      }
    }
    if (res.status < 200 || res.status >= 300) {
      const msg = res.json && res.json.message;
      throw new CUCError(CODES.UPSTREAM_ERROR, msg || ((label || '空间预约接口') + '返回 HTTP ' + res.status));
    }
    if (!res.json) {
      if (isLoginHtml(res.text)) throw authRequired(res.url || SPACE_ORIGIN, '空间预约需要重新登录');
      throw new CUCError(CODES.UPSTREAM_ERROR, (label || '空间预约接口') + '返回了无法解析的响应');
    }
    if (!res.json.status) {
      throw new CUCError(CODES.UPSTREAM_ERROR, res.json.message || ((label || '空间预约接口') + '返回失败'));
    }
    return res.json.data;
  }

  async venues() {
    if (this.venuesCache) return this.venuesCache;
    const data = await this.requestJson('GET', '/static/api/book/getVenueList?schoolId=', null, '空间场馆列表');
    this.venuesCache = Array.isArray(data) ? data : [];
    return this.venuesCache;
  }

  async roomTypes(venueId) {
    const data = await this.requestJson(
      'GET',
      '/static/api/book/getRoomTypeList?venueId=' + encodeURIComponent(venueId),
      null,
      '空间类型列表'
    );
    return Array.isArray(data) ? data : [];
  }

  async openDates(venueId, roomTypeId) {
    const query = 'venueId=' + encodeURIComponent(venueId) +
      '&roomTypeId=' + encodeURIComponent(roomTypeId || '');
    const data = await this.requestJson('GET', '/static/api/book/getOpenDateList?' + query, null, '可预约日期');
    return Array.isArray(data) ? data : [];
  }

  selectVenues(allVenues, venueQuery) {
    const raw = String(venueQuery === undefined || venueQuery === null ? '图书馆' : venueQuery).trim();
    if (!raw || raw.toLowerCase() === 'all' || raw === '全部') return allVenues;
    const matched = allVenues.filter(function (v) {
      return matchesKeyword(v.name, raw) || matchesKeyword(v.nameEn, raw) || String(v.id) === raw;
    });
    if (!matched.length) {
      const names = allVenues.map(function (v) { return v.name; }).filter(Boolean).join('、');
      throw new CUCError(CODES.INVALID_PARAM, '未找到场馆“' + raw + '”，可选：' + (names || '无'));
    }
    return matched;
  }

  /**
   * 查询图书馆（或指定场馆）空间与可预约时段。
   */
  async spaces(options) {
    const opts = options || {};
    if (opts.date && !isDateString(opts.date)) {
      throw new CUCError(CODES.INVALID_PARAM, '日期格式应为 YYYY-MM-DD');
    }
    const allVenues = await this.venues();
    if (!allVenues.length) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '空间预约系统未返回可用场馆');
    }
    const targetVenues = this.selectVenues(allVenues, opts.venue);

    const pairs = [];
    const typeLists = await mapLimit(targetVenues, 4, (venue) => this.roomTypes(venue.id));
    for (let i = 0; i < targetVenues.length; i++) {
      const venue = targetVenues[i];
      const types = typeLists[i] || [];
      const filteredTypes = opts.type
        ? types.filter(function (t) {
          return matchesKeyword(t.name, opts.type) || matchesKeyword(t.nameEn, opts.type) || String(t.id) === String(opts.type);
        })
        : types;
      filteredTypes.forEach(function (t) { pairs.push({ venue: venue, roomType: t }); });
    }
    if (!pairs.length) {
      throw new CUCError(CODES.INVALID_PARAM, '未找到匹配的空间类型' + (opts.type ? '“' + opts.type + '”' : ''));
    }

    const dates = await this.openDates(pairs[0].venue.id, pairs[0].roomType.id);
    const date = opts.date || dates[0];
    if (!date) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '空间预约系统未返回开放日期');
    }
    if (dates.length && dates.indexOf(date) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '日期 ' + date + ' 不可预约，可选日期：' + dates.join('、'));
    }

    const roomBatches = await mapLimit(pairs, 4, async (pair) => {
      const res = await this.requestJson('POST', '/static/api/book/getRoomList', {
        venueId: pair.venue.id,
        roomTypeId: pair.roomType.id,
        selectDate: date,
        currentPage: 1,
        pageSize: 100
      }, (pair.roomType.name || '空间') + '列表');
      const rows = Array.isArray(res && res.pageList) ? res.pageList : [];
      return rows.map(function (row) {
        return normalizeSpaceRoom(row, {
          venueId: pair.venue.id,
          venueName: pair.venue.name,
          roomTypeId: pair.roomType.id,
          roomTypeName: pair.roomType.name,
          date: date
        });
      });
    });

    let items = [].concat.apply([], roomBatches);
    if (opts.room) {
      items = items.filter(function (item) {
        return matchesKeyword(item.name, opts.room) || matchesKeyword(item.address, opts.room);
      });
    }
    if (opts.freeOnly) {
      items = items.filter(function (item) { return item.freeSlots.length > 0; });
    }
    const freeRoomCount = items.filter(function (item) { return item.freeSlots.length > 0; }).length;

    return {
      date: date,
      availableDates: dates,
      venue: opts.venue === undefined ? '图书馆' : (opts.venue || '图书馆'),
      type: opts.type || null,
      room: opts.room || null,
      freeOnly: !!opts.freeOnly,
      total: items.length,
      freeRoomCount: freeRoomCount,
      items: items
    };
  }

  /**
   * 查询本人空间预约、违约与黑名单记录。
   */
  async records(options) {
    const opts = options || {};
    const type = opts.type || 'all';
    if (SPACE_RECORD_TYPES.indexOf(type) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '--type 应为 ' + SPACE_RECORD_TYPES.join('、'));
    }
    const page = Math.max(1, Number(opts.page) || 1);
    const size = Math.max(1, Number(opts.size) || 10);
    const body = { currentPage: page, pageSize: size };

    const result = { type: type, reservations: null, breach: null, black: null };
    function wrapPage(data, mapper) {
      const rows = Array.isArray(data && data.pageList) ? data.pageList : [];
      return {
        total: Number(data && data.totalCount) || rows.length,
        page: Number(data && data.currentPage) || page,
        pageSize: Number(data && data.pageSize) || size,
        totalPages: Number(data && data.totalPage) || 0,
        items: rows.map(mapper)
      };
    }

    await Promise.all([
      (type === 'all' || type === 'reservations')
        ? this.requestJson('POST', '/static/api/user/getUserReservationList', body, '空间预约记录')
          .then(function (data) { result.reservations = wrapPage(data, normalizeSpaceReservation); })
        : Promise.resolve(),
      (type === 'all' || type === 'breach')
        ? this.requestJson('POST', '/static/api/user/getUserBreachRecordList', body, '空间违约记录')
          .then(function (data) { result.breach = wrapPage(data, normalizeSpaceBreach); })
        : Promise.resolve(),
      (type === 'all' || type === 'black')
        ? this.requestJson('POST', '/static/api/user/getUserBlackRecordList', body, '空间黑名单记录')
          .then(function (data) { result.black = wrapPage(data, normalizeSpaceBlacklist); })
        : Promise.resolve()
    ]);

    return result;
  }
}

module.exports = {
  LibrarySpaceClient,
  SPACE_ORIGIN,
  SPACE_BASE,
  SPACE_SSO_LOGIN,
  SPACE_RECORD_TYPES
};
