'use strict';

const { HttpClient, isLoginHtml, parseJsonBody, tryParseJson } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { isSsoUrl } = require('./util');
const { numberOrNull } = require('./normalize/common');
const {
  OPAC_ORIGIN,
  normalizeOpacBook,
  normalizeOpacBorrow,
  parseOpacDetailHtml,
  normalizeOpacDetail
} = require('./normalize/library');

const SEARCH_PAGE = OPAC_ORIGIN + '/search-full-result1.html';
const SEARCH_URL = SEARCH_PAGE + '?keyword=' + encodeURIComponent('传播学') + '&solrType=TEXTALL';
const AUTH_MESSAGE = '馆藏检索需要先通过图书馆人机检测：请运行 cuc lib book auth';

const FIELD_MAP = {
  all: 'TEXTALL',
  title: 'TITLE',
  author: 'AUTHOR',
  publisher: 'PUBLISHER',
  isbn: 'ISN_SHOW',
  subject: 'SUBJECT',
  classno: 'CLASSNO',
  summary: 'SUMMARY',
  pubdate: 'PUBDATE',
  'title-exact': 'TITLE_ABS1'
};

function opacAuthRequired() {
  return new CUCError(CODES.UNSUPPORTED, AUTH_MESSAGE);
}

function looksLikeChallenge(text) {
  return /wengine-auth\/|真人检测中|自动检测请求|lds-roller/i.test(String(text || ''));
}

function readerRedirect(target) {
  // CAS 注册的 service 是 http，实际票据只允许经 HTTPS 交给图书馆。
  if (target.protocol === 'http:' && target.hostname === 'lib.cuc.edu.cn') target.protocol = 'https:';
  if (![OPAC_ORIGIN, 'https://sso.cuc.edu.cn'].includes(target.origin) || target.username || target.password) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '图书馆读者登录跳转到了未知地址');
  }
  return target.href;
}

function checkReaderSession(url, text) {
  if (isSsoUrl(url) || /\/reAuthCheck\//i.test(url) || isLoginHtml(text)) {
    throw authRequired(null, '图书馆读者登录需要有效的统一认证，请运行 cuc login 或 cuc login --web');
  }
  if (looksLikeChallenge(text)) throw opacAuthRequired();
}

class OpacClient {
  constructor(options) {
    const opts = options || {};
    this.http = opts.http || new HttpClient({ jar: opts.jar || null, timeout: opts.timeout });
  }

  async requestJson(path, params, label, readerPage) {
    const headers = {
      Accept: 'application/json, text/plain, */*',
      Referer: readerPage || SEARCH_PAGE
    };
    const init = { headers: headers, label: label };
    if (readerPage) init.redirectUrl = readerRedirect;
    if (params) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      headers['X-Requested-With'] = 'XMLHttpRequest';
      init.method = 'POST';
      init.body = params.toString();
    }
    const response = await this.http.request(OPAC_ORIGIN + path, init);
    const text = await response.text();
    if (readerPage) checkReaderSession(response.url, text);
    if (looksLikeChallenge(text) || response.status === 401 || response.status === 403) {
      throw opacAuthRequired();
    }
    if (response.status < 200 || response.status >= 300) {
      const failure = tryParseJson(text);
      const message = failure && (failure.message || (failure.result && failure.result.msg));
      throw new CUCError(CODES.UPSTREAM_ERROR, message || (label + '返回 HTTP ' + response.status));
    }
    if (readerPage && /^\s*</.test(text)) throw opacAuthRequired();
    const json = parseJsonBody(text, { label: label });
    if (!json?.result || ![0, '0'].includes(json.result.code)) {
      if (readerPage && json?.result) throw opacAuthRequired();
      const message = json?.result?.msg || (label + '返回异常结果');
      throw new CUCError(CODES.UPSTREAM_ERROR, message);
    }
    return json;
  }

  async search(options) {
    const opts = options || {};
    const keyword = String(opts.keyword || '').trim();
    if (!keyword) throw new CUCError(CODES.INVALID_PARAM, '缺少检索关键词');
    const field = opts.field || 'all';
    const solrType = FIELD_MAP[field];
    if (!solrType) {
      throw new CUCError(CODES.INVALID_PARAM, '--field 应为 ' + Object.keys(FIELD_MAP).join('、'));
    }
    const page = Math.max(1, Number(opts.page) || 1);
    const size = Math.max(1, Number(opts.size) || 10);
    const params = new URLSearchParams({
      xiaoqu: '',
      keyword: keyword,
      solrType: solrType,
      pageNo: String(page),
      pageSize: String(size),
      classSearch: '0',
      word_publisher_facet: '',
      type_publisher_facet: '',
      word_subject_facet: '',
      type_subject_facet: '',
      word_classno_facet: '',
      type_classno_facet: '',
      word_material_facet: '',
      type_material_facet: '',
      limit_publisher_facet: '',
      limit_subject_facet: '',
      limit_classno_facet: '',
      limit_material_facet: '',
      searchPrecision: '',
      sort: ''
    });
    const json = await this.requestJson('/search-full-result.json', params, '馆藏检索');
    const data = Array.isArray(json.data) ? json.data : [];
    return {
      keyword: keyword,
      field: field,
      items: data.map(normalizeOpacBook),
      total: numberOrNull(json.total) || 0,
      page: numberOrNull(json.pageNo) || page,
      totalPages: numberOrNull(json.totalPage) || 0
    };
  }

  async borrowPage({ history = false, page = 1, size = 10 } = {}) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1 || size > 20) {
      throw new CUCError(CODES.INVALID_PARAM, '借阅页码须为正整数，每页 1-20 条');
    }
    const login = await this.http.getPage(OPAC_ORIGIN + '/caslogin.html', {
      headers: { Referer: OPAC_ORIGIN + '/' }, label: '图书馆读者登录', redirectUrl: readerRedirect
    });
    checkReaderSession(login.url, login.html);
    if (login.status !== 200 || new URL(login.url).origin !== OPAC_ORIGIN) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '图书馆读者登录失败（HTTP ' + login.status + '）');
    }
    const path = history ? '/reader-history' : '/reader-borrowinfo';
    const params = new URLSearchParams({ pageNo: String(page), pageSize: String(size) });
    const json = await this.requestJson(path + '.json', params, history ? '借阅历史' : '我的借阅', OPAC_ORIGIN + path + '.html');
    return {
      items: (Array.isArray(json.data) ? json.data : []).map(normalizeOpacBorrow).filter(Boolean),
      total: numberOrNull(json.total) || 0,
      page: numberOrNull(json.pageNo) || page,
      totalPages: Math.max(0, numberOrNull(json.totalPage) || 0)
    };
  }

  async borrowTrend(id) {
    const json = await this.requestJson(
      '/bookBorrow.json?bookid=' + encodeURIComponent(id),
      null,
      '借阅趋势'
    );
    return Array.isArray(json.data) ? json.data : [];
  }

  async detail(id) {
    const key = String(id || '').trim();
    if (!/^[A-Za-z0-9]+$/.test(key)) {
      throw new CUCError(CODES.INVALID_PARAM, '书目 ID 格式不正确');
    }
    const response = await this.http.request(
      OPAC_ORIGIN + '/bookInfo_' + encodeURIComponent(key) + '.html',
      {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          Referer: SEARCH_PAGE
        },
        label: '书目详情'
      }
    );
    const html = await response.text();
    if (looksLikeChallenge(html) || response.status === 401 || response.status === 403) {
      throw opacAuthRequired();
    }
    if (response.status < 200 || response.status >= 300) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '书目详情返回 HTTP ' + response.status);
    }
    const parsed = parseOpacDetailHtml(html);
    if (!parsed.title) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '无法解析书目详情');
    }
    const warnings = [];
    let borrowTrend = [];
    try {
      borrowTrend = await this.borrowTrend(key);
    } catch (error) {
      warnings.push('借阅趋势读取失败：' + error.message);
    }
    const result = normalizeOpacDetail(parsed, { recCtrlId: key, borrowTrend: borrowTrend });
    result.warnings = warnings;
    return result;
  }
}

module.exports = {
  OpacClient,
  SEARCH_URL,
  FIELD_MAP,
  AUTH_MESSAGE,
  looksLikeChallenge
};
