'use strict';

const { HttpClient, parseJsonBody, tryParseJson } = require('./http');
const { CUCError, CODES } = require('./errors');
const { numberOrNull } = require('./normalize/common');
const {
  normalizeRatio,
  normalizeDatabase,
  normalizeDatabaseDetail,
  normalizeNewsItem,
  normalizeLibraryStatus
} = require('./normalize/library');

const ORIGIN = 'https://ilib.cuc.edu.cn';
const JSON_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: ORIGIN + '/'
};

const ENGINE_IDS = {
  inLibrary: '608c2dd9050fe111f00888f10bbd087343c1',
  seats: '08faf6e515100111f00888f25334f994d77c',
  news: 'c76e2c123a1a0311ef28b098df0b9aa9dda0'
};

const DATABASE_TYPES = ['all', 'chinese', 'foreign', 'trial'];

function undefinedIfEmpty(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function moduleItem(json) {
  const data = json && json.data && json.data.datas;
  const rows = data && data.datas;
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

function moduleFieldValue(item, key) {
  const field = item && item[key];
  if (!field || field.value === undefined || field.value === null) return null;
  return field.value;
}

function numericField(json, key) {
  const results = json && json.data && json.data.results;
  const fields = Array.isArray(results) && results[0] && results[0].fields;
  if (!Array.isArray(fields)) return null;
  const field = fields.find(function (item) { return item.key === key; });
  return field ? numberOrNull(field.value) : null;
}

function matchesDatabaseType(item, type) {
  if (type === 'chinese') return item.languages.indexOf('中文') !== -1;
  if (type === 'foreign') return item.languages.indexOf('外文') !== -1;
  if (type === 'trial') return !!item.isTrial;
  return true;
}

function matchesDatabaseSearch(item, search) {
  const keyword = String(search || '').trim().toLowerCase();
  if (!keyword) return true;
  const haystack = [item.id === null ? '' : String(item.id), item.name]
    .concat(item.aliases, item.languages, item.procurement, item.resourceTypes, item.disciplines)
    .join(' ')
    .toLowerCase();
  return haystack.indexOf(keyword) !== -1;
}

function mergeDatabaseRaw(detail, listed) {
  const merged = Object.assign({}, listed || {});
  const row = detail || {};
  Object.keys(row).forEach(function (key) {
    const value = row[key];
    if (value !== null && value !== undefined && value !== '') merged[key] = value;
  });
  return merged;
}

class LibraryClient {
  constructor(options) {
    const opts = options || {};
    this.http = opts.http || new HttpClient({ jar: opts.jar || null, timeout: opts.timeout });
    this.databaseListPromise = null;
  }

  async request(path, label) {
    const name = label || '图书馆接口';
    const response = await this.http.request(ORIGIN + path, {
      headers: JSON_HEADERS,
      label: name
    });
    const text = await response.text();
    if (response.status < 200 || response.status >= 300) {
      const failure = tryParseJson(text);
      const message = failure && (failure.message || failure.description);
      throw new CUCError(CODES.UPSTREAM_ERROR, message || (name + '返回 HTTP ' + response.status));
    }
    const json = parseJsonBody(text, { label: name });
    const code = Number(json.code);
    if (code !== 1 && code !== 1000) {
      const message = undefinedIfEmpty(json.message) ||
        undefinedIfEmpty(json.description) ||
        (name + '返回 code ' + json.code);
      throw new CUCError(CODES.UPSTREAM_ERROR, message);
    }
    return json;
  }

  async moduleData(engineId, options) {
    const opts = options || {};
    const size = opts.size || 10;
    const params = new URLSearchParams();
    params.set('e', engineId);
    params.set('t', '');
    params.set('ap', String(size));
    params.set('sw', '');
    if (opts.paging) {
      params.set('p2', String(size));
      params.set('p', String(opts.page || 1));
      params.set('nv', 'true');
      params.set('m', '0');
    }
    return this.request(
      '/engine2/data/api-v2/0/type/datas?' + params.toString(),
      opts.label || '图书馆数据'
    );
  }

  async moduleRatio(engineId) {
    const json = await this.moduleData(engineId, { label: '图书馆实时状态' });
    const item = moduleItem(json);
    const ratio = normalizeRatio(moduleFieldValue(item, '1'));
    if (!ratio) throw new CUCError(CODES.UPSTREAM_ERROR, '图书馆实时状态数据格式异常');
    return ratio;
  }

  async temperature() {
    const json = await this.request('/app/zcwlw/avg-temperature', '馆内温度');
    const value = numericField(json, '平均温度');
    if (value === null) throw new CUCError(CODES.UPSTREAM_ERROR, '馆内温度数据格式异常');
    return value;
  }

  async unreadMessages() {
    const json = await this.request('/app/zcwlw/notice-num', '未读消息');
    const value = numericField(json, '未读消息总数');
    if (value === null) throw new CUCError(CODES.UPSTREAM_ERROR, '未读消息数据格式异常');
    return value;
  }

  async status() {
    const tasks = [
      ['inLibrary', () => this.moduleRatio(ENGINE_IDS.inLibrary)],
      ['seats', () => this.moduleRatio(ENGINE_IDS.seats)],
      ['temperature', () => this.temperature()],
      ['unreadMessages', () => this.unreadMessages()]
    ];
    const values = {};
    const errors = {};
    await Promise.all(tasks.map(async function (task) {
      try {
        values[task[0]] = await task[1]();
      } catch (error) {
        errors[task[0]] = error.message;
      }
    }));
    if (Object.keys(errors).length === tasks.length) {
      throw new CUCError(CODES.UPSTREAM_ERROR, Object.values(errors)[0]);
    }
    return normalizeLibraryStatus(Object.assign({}, values, { errors: errors }));
  }

  async loadDatabaseRows() {
    if (!this.databaseListPromise) {
      this.databaseListPromise = this.request(
        '/db/api/newDbsList?sw=&type=&intranet=false',
        '数据库列表'
      ).then(function (json) {
        return Array.isArray(json.data) ? json.data : [];
      });
    }
    return this.databaseListPromise;
  }

  async databases(options) {
    const opts = options || {};
    const type = opts.type || 'all';
    if (DATABASE_TYPES.indexOf(type) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '数据库类型应为 all、chinese、foreign 或 trial');
    }
    const page = Math.max(1, Number(opts.page) || 1);
    const size = Math.max(1, Number(opts.size) || 20);
    const search = undefinedIfEmpty(opts.search);
    const rows = await this.loadDatabaseRows();
    const all = rows.map(normalizeDatabase).filter(function (item) {
      return matchesDatabaseType(item, type) && matchesDatabaseSearch(item, search);
    });
    return {
      items: all.slice((page - 1) * size, page * size),
      total: all.length,
      page: page,
      pageSize: size,
      type: type,
      search: search
    };
  }

  async database(id) {
    if (!/^\d+$/.test(String(id))) {
      throw new CUCError(CODES.INVALID_PARAM, '数据库 ID 应为数字');
    }
    const key = String(id);
    const detailPromise = this.request('/db/api/getDbById?dbid=' + key, '数据库详情');
    const listedPromise = this.loadDatabaseRows().catch(function () { return []; });
    const accessPromise = this.request(
      '/db/api/getDbpByDbIdAndType?dbid=' + key + '&type=0',
      '数据库访问入口'
    ).catch(function (error) {
      return { code: 1000, data: [], error: error };
    });
    const detail = await detailPromise;
    if (!detail.data) throw new CUCError(CODES.INVALID_PARAM, '未找到数据库 #' + key);
    const listed = await listedPromise;
    const listedRow = listed.find(function (item) { return Number(item.id) === Number(key); });
    const accessJson = await accessPromise;
    const warnings = [];
    if (accessJson.error) {
      warnings.push('访问入口读取失败：' + accessJson.error.message);
    } else if (!Array.isArray(accessJson.data)) {
      warnings.push('访问入口返回异常数据');
    }
    const access = Array.isArray(accessJson.data) ? accessJson.data : [];
    const result = normalizeDatabaseDetail(
      mergeDatabaseRaw(detail.data, listedRow),
      access
    );
    result.warnings = warnings;
    return result;
  }

  async news(options) {
    const opts = options || {};
    const page = Math.max(1, Number(opts.page) || 1);
    const size = Math.max(1, Number(opts.size) || 10);
    const json = await this.moduleData(ENGINE_IDS.news, {
      page: page,
      size: size,
      paging: true,
      label: '新闻资讯'
    });
    const data = json && json.data && json.data.datas;
    const rows = data && Array.isArray(data.datas) ? data.datas : [];
    return {
      items: rows.map(normalizeNewsItem),
      total: numberOrNull(data && data.totalRecords),
      page: numberOrNull(data && data.pageNum) || page,
      pageSize: size,
      totalPages: numberOrNull(data && data.totalPage)
    };
  }
}

module.exports = {
  LibraryClient,
  ORIGIN,
  ENGINE_IDS,
  DATABASE_TYPES,
  matchesDatabaseType,
  matchesDatabaseSearch,
  mergeDatabaseRaw
};
