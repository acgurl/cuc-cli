'use strict';

const { HttpClient, isLoginHtml, tryParseJson, parseJsonBody } = require('./http');
const { CUCError, CODES, authRequired, rethrowIfAuth } = require('./errors');
const { serviceLogin, serviceTarget } = require('./auth/refresh');
const { isSsoUrl, splitTerm } = require('./util');
const { normalizeTermRow } = require('./normalize/timetable');

const ORIGIN = 'https://bkjw.cuc.edu.cn';
const AUTH_BASE = ORIGIN + '/dtjwapp/sys/funauthapp/api';
// 学期与教学周接口只在课表微应用（wdkb）下提供，其他微应用共用它。
const TERM_APP = 'wdkb';
const HEADERS = {
  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
  'X-Requested-With': 'XMLHttpRequest',
  Accept: 'application/json, text/javascript, */*; q=0.01'
};

function extractStudentId(html) {
  if (!html) return null;
  const patterns = [
    /["']?XH["']?\s*[:=]\s*["']?(\d{6,20})/i,
    /["']?(?:userId|studentId|studentNo|studentCode)["']?\s*[:=]\s*["']?(\d{6,20})/i,
    /学号[：:\s]*([0-9]{6,20})/,
    /\b(20\d{10})\b/
  ];
  for (let i = 0; i < patterns.length; i++) {
    const match = patterns[i].exec(html);
    if (match && match[1]) return match[1];
  }
  return null;
}

function extractAppId(html) {
  const match = /APPID\s*:\s*["'](\d+)["']/.exec(html || '');
  return match ? match[1] : null;
}

// 金智 jwapp 各微应用共用同一套会话、角色与错误处理，只有 appKey 和壳页 URL 不同。
class BkjwClient {
  constructor(jar, options) {
    const opts = options || {};
    this.app = opts.app || 'wdkb';
    this.label = opts.label || '教务接口';
    this.http = new HttpClient({ jar: jar });
    this.onJarChange = opts.onJarChange || null;
    this.studentId = null;
    this.loginPromise = null;
    this.shells = {};
    this.rolePromises = {};
    this.currentTermCache = null;
    this.termListCache = null;
  }

  appUrl(app) {
    return ORIGIN + '/dtjwapp/sys/' + (app || this.app) + '/*default/index.do';
  }

  appBase(app) {
    return ORIGIN + '/dtjwapp/sys/' + (app || this.app);
  }

  post(path, params, key, options) {
    return this.postApp(this.app, path, params, key, options);
  }

  async postApp(app, path, params, key, options) {
    const opts = options || {};
    try {
      return await this.postOnce(app, path, params, key, opts);
    } catch (error) {
      // 站点会话过期但统一认证仍有效时，静默重建该应用会话后重试一次。
      if (!error || error.code !== CODES.AUTH_REQUIRED || opts.loginRetried) throw error;
      await this.reloginApp(app, error.details && error.details.loginUrl);
      return this.postApp(app, path, params, key, Object.assign({}, opts, { loginRetried: true, roleRetried: false }));
    }
  }

  async postOnce(app, path, params, key, options) {
    const opts = options || {};
    const response = await this.http.request(this.appBase(app) + path, {
      method: 'POST',
      headers: HEADERS,
      body: new URLSearchParams(params || {}).toString(),
      label: this.label
    });
    if (response.status === 401) throw authRequired(this.appUrl(app));
    if (isSsoUrl(response.url)) throw authRequired(response.url);
    // 应用角色未在当前会话中选中时，模块接口一律返回 403；选中角色会换发 _WEU，需重试。
    if (response.status === 403) {
      if (!opts.roleRetried) {
        await this.ensureAppRole(app);
        return this.postApp(app, path, params, key, Object.assign({}, opts, { roleRetried: true }));
      }
      throw new CUCError(CODES.UPSTREAM_ERROR, this.label + '拒绝访问（HTTP 403），当前账号可能没有该功能的权限');
    }
    const text = await response.text();
    const trimmed = text.trim();
    if (trimmed.charAt(0) === '<') {
      if (isLoginHtml(trimmed)) throw authRequired(response.url || this.appUrl(app));
      throw new CUCError(CODES.UPSTREAM_ERROR, this.label + '返回了 HTML 页面');
    }
    const json = parseJsonBody(text, { label: this.label });
    if (json && json.loginURL) throw authRequired(json.loginURL);
    if (!json || String(json.code) !== '0') {
      const ext = json && json.datas && json.datas[key] && json.datas[key].extParams;
      throw new CUCError(CODES.UPSTREAM_ERROR, (ext && ext.msg) || (json && json.msg) || (this.label + '返回失败'));
    }
    const data = json.datas && json.datas[key];
    if (!data) throw new CUCError(CODES.UPSTREAM_ERROR, this.label + '返回结构异常');
    if (data.extParams && data.extParams.code !== undefined && Number(data.extParams.code) !== 1) {
      throw new CUCError(CODES.UPSTREAM_ERROR, data.extParams.msg || (this.label + '返回失败'));
    }
    return data;
  }

  async fetchShell(app) {
    const key = app || this.app;
    if (this.shells[key]) return this.shells[key];
    const page = await this.http.getPage(this.appUrl(key), { label: '教务站点' });
    if (page.status === 401 || page.status === 403 || isSsoUrl(page.url) || isLoginHtml(page.html)) {
      throw authRequired(page.url || this.appUrl(key));
    }
    const id = extractStudentId(page.html);
    if (id) this.studentId = id;
    this.shells[key] = page.html;
    return page.html;
  }

  reloginApp(app, loginUrl) {
    if (!this.loginPromise) {
      const self = this;
      this.loginPromise = this.doRelogin(app, loginUrl).finally(function () {
        self.loginPromise = null;
      });
    }
    return this.loginPromise;
  }

  async doRelogin(app, loginUrl) {
    const jar = this.http.jar;
    if (!jar) throw authRequired(this.appUrl(app));
    const target = serviceTarget(loginUrl, this.appUrl(app));
    // 丢掉教务站点自己的过期会话，让统一认证重新下发票据；SSO Cookie 保留。
    jar.clear('bkjw.cuc.edu.cn');
    this.shells = {};
    this.rolePromises = {};
    const page = await serviceLogin(jar, target, { http: this.http, label: '教务重新登录' });
    const id = extractStudentId(page.html);
    if (id) this.studentId = id;
    this.shells[app] = page.html;
    if (this.onJarChange) this.onJarChange();
  }

  ensureAppRole(app) {
    const key = app || this.app;
    const self = this;
    if (!this.rolePromises[key]) {
      this.rolePromises[key] = this.selectAppRole(key).catch(function (error) {
        delete self.rolePromises[key];
        throw error;
      });
    }
    return this.rolePromises[key];
  }

  async selectAppRole(app) {
    const html = this.shells[app] || await this.fetchShell(app);
    const appId = extractAppId(html);
    if (!appId) return false;
    const response = await this.http.request(AUTH_BASE + '/getAppConfig/' + app + '-' + appId + '.do', {
      label: '教务应用配置'
    });
    const config = tryParseJson(await response.text());
    if (config === undefined) return false;
    const roles = config && config.HEADER && Array.isArray(config.HEADER.dropMenu) ? config.HEADER.dropMenu : [];
    const role = roles.filter(function (item) { return item.active; })[0] || roles[0];
    if (!role || !role.id) return false;
    const body = new URLSearchParams({ selectedRoleId: role.id }).toString();
    const selected = await this.http.request(AUTH_BASE + '/changeAppRole/' + app + '/' + role.id + '.do', {
      method: 'POST',
      headers: HEADERS,
      body: body,
      label: '教务应用角色'
    });
    const result = tryParseJson(await selected.text());
    if (result === undefined) return false;
    if (selected.status !== 200 || !result || !result.success) return false;
    // 角色保存在换发的 _WEU cookie 里，不回写会话下次运行会重新 403。
    if (this.onJarChange) this.onJarChange();
    return true;
  }

  async resolveStudentId() {
    if (this.studentId) return this.studentId;
    try {
      await this.fetchShell(this.app);
    } catch (error) {
      rethrowIfAuth(error);
    }
    return this.studentId;
  }

  async currentTerm() {
    if (this.currentTermCache) return this.currentTermCache;
    const data = await this.postApp(TERM_APP, '/modules/jshkcb/dqxnxq.do', {}, 'dqxnxq');
    const row = data.rows && data.rows[0];
    if (!row || !row.DM) throw new CUCError(CODES.UPSTREAM_ERROR, '无法获取当前学年学期');
    this.currentTermCache = normalizeTermRow(row);
    return this.currentTermCache;
  }

  async termList() {
    if (this.termListCache) return this.termListCache;
    const data = await this.postApp(TERM_APP, '/modules/jshkcb/xnxqcx.do', { '*order': '-DM' }, 'xnxqcx');
    this.termListCache = (data.rows || []).map(normalizeTermRow);
    return this.termListCache;
  }

  // 学期名称只用于展示，取不到不影响按学期代码查询。
  async resolveTerm(term) {
    if (!term) return this.currentTerm();
    const parts = splitTerm(term);
    if (!parts) throw new CUCError(CODES.INVALID_PARAM, '学期代码格式应为 YYYY-YYYY-1 或 YYYY-YYYY-2');
    let name = null;
    try {
      const list = await this.termList();
      const row = list.find(function (item) { return item.code === term; });
      if (row) name = row.name;
    } catch (error) {
      rethrowIfAuth(error);
    }
    return { code: term, name: name, academicYear: parts.xn, semester: Number(parts.xq) };
  }
}

module.exports = { BkjwClient, extractStudentId };
