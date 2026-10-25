'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { serviceLogin, serviceTarget } = require('./auth/refresh');
const Normalize = require('./normalize');
const { isSsoUrl, todayLocal, weekdayOf, splitTerm } = require('./util');

const ORIGIN = 'https://bkjw.cuc.edu.cn';
const BASE = ORIGIN + '/dtjwapp/sys/wdkb';
const APP_URL = BASE + '/*default/index.do';
const APP_CONFIG = ORIGIN + '/dtjwapp/sys/funauthapp/api/getAppConfig/';
const APP_ROLE = ORIGIN + '/dtjwapp/sys/funauthapp/api/changeAppRole/wdkb/';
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

class TimetableClient {
  constructor(jar, options) {
    const opts = options || {};
    this.http = new HttpClient({ jar: jar });
    this.onJarChange = opts.onJarChange || null;
    this.currentTermCache = null;
    this.termListCache = null;
    this.studentId = null;
    this.profileCache = null;
    this.shellHtml = null;
    this.rolePromise = null;
    this.loginPromise = null;
  }

  async post(path, params, key, options) {
    const opts = options || {};
    try {
      return await this.postOnce(path, params, key, opts);
    } catch (error) {
      // 站点会话过期但统一认证仍有效时，静默重建课表会话后重试一次。
      if (!error || error.code !== CODES.AUTH_REQUIRED || opts.loginRetried) throw error;
      await this.relogin(error.details && error.details.loginUrl);
      return this.post(path, params, key, Object.assign({}, opts, { loginRetried: true, roleRetried: false }));
    }
  }

  async postOnce(path, params, key, options) {
    const opts = options || {};
    const response = await this.http.request(BASE + path, {
      method: 'POST',
      headers: HEADERS,
      body: new URLSearchParams(params || {}).toString(),
      label: '课表接口'
    });
    if (response.status === 401) throw authRequired(APP_URL);
    if (isSsoUrl(response.url)) throw authRequired(response.url);
    // 应用角色未在当前会话中选中时，模块接口一律返回 403；选中角色会换发 _WEU，需重试。
    if (response.status === 403) {
      if (!opts.roleRetried) {
        await this.ensureAppRole();
        return this.post(path, params, key, Object.assign({}, opts, { roleRetried: true }));
      }
      throw new CUCError(CODES.UPSTREAM_ERROR, '课表接口拒绝访问（HTTP 403），当前账号可能没有该功能的权限');
    }
    const text = await response.text();
    const trimmed = text.trim();
    if (!trimmed) throw new CUCError(CODES.UPSTREAM_ERROR, '课表接口返回了空响应');
    if (trimmed.charAt(0) === '<') {
      if (isLoginHtml(trimmed)) throw authRequired(response.url || APP_URL);
      throw new CUCError(CODES.UPSTREAM_ERROR, '课表接口返回了 HTML 页面');
    }
    let json;
    try {
      json = JSON.parse(trimmed);
    } catch (error) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '课表接口返回了无法解析的数据');
    }
    if (json && json.loginURL) throw authRequired(json.loginURL);
    if (!json || String(json.code) !== '0') {
      const ext = json && json.datas && json.datas[key] && json.datas[key].extParams;
      throw new CUCError(CODES.UPSTREAM_ERROR, (ext && ext.msg) || (json && json.msg) || '课表接口返回失败');
    }
    const data = json.datas && json.datas[key];
    if (!data) throw new CUCError(CODES.UPSTREAM_ERROR, '课表接口返回结构异常');
    if (data.extParams && data.extParams.code !== undefined && Number(data.extParams.code) !== 1) {
      throw new CUCError(CODES.UPSTREAM_ERROR, data.extParams.msg || '课表接口返回失败');
    }
    return data;
  }

  async fetchShell() {
    const page = await this.http.getPage(APP_URL, { label: '课表站点' });
    if (page.status === 401 || page.status === 403 || isSsoUrl(page.url) || isLoginHtml(page.html)) {
      throw authRequired(page.url);
    }
    const id = extractStudentId(page.html);
    if (id) this.studentId = id;
    this.shellHtml = page.html;
    return page.html;
  }

  relogin(loginUrl) {
    const self = this;
    if (!this.loginPromise) {
      this.loginPromise = this.doRelogin(loginUrl).finally(function () {
        self.loginPromise = null;
      });
    }
    return this.loginPromise;
  }

  async doRelogin(loginUrl) {
    const jar = this.http.jar;
    if (!jar) throw authRequired(APP_URL);
    const target = serviceTarget(loginUrl, APP_URL);
    // 丢掉课表自己的过期会话，让统一认证重新下发票据；SSO Cookie 保留。
    jar.clear('bkjw.cuc.edu.cn');
    this.rolePromise = null;
    this.shellHtml = null;
    const page = await serviceLogin(jar, target, { http: this.http, label: '课表重新登录' });
    const id = extractStudentId(page.html);
    if (id) this.studentId = id;
    this.shellHtml = page.html;
    if (this.onJarChange) this.onJarChange();
  }

  ensureAppRole() {
    const self = this;
    if (!this.rolePromise) {
      this.rolePromise = this.selectAppRole().catch(function (error) {
        self.rolePromise = null;
        throw error;
      });
    }
    return this.rolePromise;
  }

  async selectAppRole() {
    const html = this.shellHtml || await this.fetchShell();
    const appId = extractAppId(html);
    if (!appId) return false;
    const response = await this.http.request(APP_CONFIG + 'wdkb-' + appId + '.do', { label: '课表应用配置' });
    let config;
    try {
      config = JSON.parse(await response.text());
    } catch (error) {
      return false;
    }
    const roles = config && config.HEADER && Array.isArray(config.HEADER.dropMenu) ? config.HEADER.dropMenu : [];
    const role = roles.filter(function (item) { return item.active; })[0] || roles[0];
    if (!role || !role.id) return false;
    const body = new URLSearchParams({ selectedRoleId: role.id }).toString();
    const selected = await this.http.request(APP_ROLE + role.id + '.do', {
      method: 'POST',
      headers: HEADERS,
      body: body,
      label: '课表应用角色'
    });
    let result;
    try {
      result = JSON.parse(await selected.text());
    } catch (error) {
      return false;
    }
    if (selected.status !== 200 || !result || !result.success) return false;
    // 角色保存在换发的 _WEU cookie 里，不回写会话下次运行会重新 403。
    if (this.onJarChange) this.onJarChange();
    return true;
  }

  async currentTerm() {
    if (this.currentTermCache) return this.currentTermCache;
    const data = await this.post('/modules/jshkcb/dqxnxq.do', {}, 'dqxnxq');
    const row = data.rows && data.rows[0];
    if (!row || !row.DM) throw new CUCError(CODES.UPSTREAM_ERROR, '无法获取当前学年学期');
    this.currentTermCache = Normalize.normalizeTermRow(row);
    return this.currentTermCache;
  }

  async termList() {
    if (this.termListCache) return this.termListCache;
    const data = await this.post('/modules/jshkcb/xnxqcx.do', { '*order': '-DM' }, 'xnxqcx');
    this.termListCache = (data.rows || []).map(Normalize.normalizeTermRow);
    return this.termListCache;
  }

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
      if (error && error.code === CODES.AUTH_REQUIRED) throw error;
    }
    return { code: term, name: name, academicYear: parts.xn, semester: Number(parts.xq) };
  }

  async weekFor(termCode, date) {
    const parts = splitTerm(termCode);
    const data = await this.post('/modules/jshkcb/dqzc.do', { XN: parts.xn, XQ: parts.xq, RQ: date }, 'dqzc');
    const row = data.rows && data.rows[0];
    return {
      number: row && Number(row.ZC) > 0 ? Number(row.ZC) : 0,
      weekday: row && Number(row.XQJ) ? Number(row.XQJ) : weekdayOf(date)
    };
  }

  async resolveStudentId() {
    if (this.studentId) return this.studentId;
    try {
      await this.fetchShell();
    } catch (error) {
      if (error && error.code === CODES.AUTH_REQUIRED) throw error;
    }
    return this.studentId;
  }

  async profile() {
    if (this.profileCache) return this.profileCache;
    const id = await this.resolveStudentId();
    if (!id) return null;
    try {
      const data = await this.post('/modules/xskcb/cxxsjbxx.do', { XH: id }, 'cxxsjbxx');
      const row = data.rows && data.rows[0];
      this.profileCache = {
        studentId: (row && row.XH) || id,
        name: (row && row.XM) || null,
        college: (row && (row.YXDM_DISPLAY || row.YXMC)) || null,
        major: (row && (row.ZYDM_DISPLAY || row.ZYMC)) || null,
        className: (row && (row.BJDM_DISPLAY || row.BJMC)) || null
      };
    } catch (error) {
      if (error && error.code === CODES.AUTH_REQUIRED) throw error;
      this.profileCache = { studentId: id, name: null, college: null, major: null, className: null };
    }
    return this.profileCache;
  }

  async current() {
    const term = await this.currentTerm();
    const date = todayLocal();
    const parts = splitTerm(term.code);
    const results = await Promise.all([
      this.weekFor(term.code, date),
      this.post('/modules/xskcb/cxxljc.do', { XN: parts.xn, XQ: parts.xq }, 'cxxljc'),
      this.profile().catch(function () { return null; })
    ]);
    const row = (results[1].rows && results[1].rows[0]) || {};
    return {
      term: term,
      week: { number: results[0].number, weekday: results[0].weekday, date: date },
      totalWeeks: row.ZZC ? Number(row.ZZC) : null,
      teachingWeeks: row.ZJXZC ? Number(row.ZJXZC) : null,
      termStart: row.XQKSRQ ? String(row.XQKSRQ).slice(0, 10) : null,
      student: results[2]
    };
  }

  async periods(options) {
    const opts = options || {};
    const term = await this.resolveTerm(opts.term);
    const parts = splitTerm(term.code);
    const results = await Promise.all([
      this.post('/modules/jshkcb/jc.do', {}, 'jc'),
      this.post('/modules/jshkcb/cxjcs.do', { XN: parts.xn, XQ: parts.xq }, 'cxjcs')
    ]);
    const normalized = Normalize.normalizePeriods(
      results[0].rows || [],
      [],
      (results[1].rows && results[1].rows[0]) || null
    );
    return {
      term: term,
      periods: normalized.periods,
      sections: normalized.sections,
      config: normalized.config
    };
  }

  async loadSchedule(term, week) {
    const params = { XNXQDM: term.code };
    if (week) params.SKZC = week;
    const results = await Promise.all([
      this.post('/modules/xskcb/cxxszhxqkb.do', params, 'cxxszhxqkb'),
      this.post('/modules/jshkcb/jc.do', {}, 'jc')
    ]);
    let slots = (results[0].rows || []).map(Normalize.normalizeScheduleRow);
    if (week) {
      slots = slots.filter(function (slot) { return !slot.weeks || slot.weeks.indexOf(week) !== -1; });
    }
    slots = Normalize.dedupeSlots(slots);
    slots.sort(Normalize.compareSlots);
    return {
      term: term,
      week: week || null,
      slots: slots,
      courses: Normalize.groupCourses(slots),
      periods: (results[1].rows || []).map(Normalize.normalizePeriodRow).sort(function (a, b) { return a.index - b.index; })
    };
  }

  async schedule(options) {
    const opts = options || {};
    const term = await this.resolveTerm(opts.term);
    return this.loadSchedule(term, opts.week || null);
  }

  async today(options) {
    const opts = options || {};
    const date = opts.date || todayLocal();
    const term = await this.currentTerm();
    const week = await this.weekFor(term.code, date);
    const student = await this.profile().catch(function () { return null; });
    if (!week.number) {
      return { date: date, weekday: week.weekday, week: 0, inTerm: false, term: term, student: student, items: [], periods: [] };
    }
    const data = await this.loadSchedule(term, week.number);
    return {
      date: date,
      weekday: week.weekday,
      week: week.number,
      inTerm: true,
      term: term,
      student: student,
      items: data.slots.filter(function (slot) { return slot.weekday === week.weekday; }),
      periods: data.periods
    };
  }

  async adjustments(options) {
    const opts = options || {};
    const term = await this.resolveTerm(opts.term);
    const body = { XNXQDM: term.code, '*order': '-SQSJ' };
    if (opts.week) body.SKZC = opts.week;
    const data = await this.post('/modules/xskcb/xsdkkc.do', body, 'xsdkkc');
    let items = (data.rows || []).map(Normalize.normalizeAdjustment);
    if (opts.week) {
      items = items.filter(function (item) {
        const fromMatch = !item.from.weeks || item.from.weeks.indexOf(opts.week) !== -1;
        const toMatch = !item.to.weeks || item.to.weeks.indexOf(opts.week) !== -1;
        return fromMatch || toMatch;
      });
    }
    return { term: term, week: opts.week || null, items: items };
  }

  async unscheduled(options) {
    const opts = options || {};
    const term = await this.resolveTerm(opts.term);
    const data = await this.post('/modules/xskcb/xswpkc.do', { XNXQDM: term.code }, 'xswpkc');
    return { term: term, items: (data.rows || []).map(Normalize.normalizeUnscheduled) };
  }
}

module.exports = { TimetableClient, extractStudentId, APP_URL };
