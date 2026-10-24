'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const Normalize = require('./normalize');
const { isSsoUrl, todayLocal, weekdayOf, splitTerm } = require('./util');

const BASE = 'https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb';
const APP_URL = BASE + '/*default/index.do';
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

class TimetableClient {
  constructor(jar) {
    this.http = new HttpClient({ jar: jar });
    this.currentTermCache = null;
    this.termListCache = null;
    this.studentId = null;
    this.profileCache = null;
  }

  async post(path, params, key) {
    const response = await this.http.request(BASE + path, {
      method: 'POST',
      headers: HEADERS,
      body: new URLSearchParams(params || {}).toString(),
      label: '课表接口'
    });
    if (response.status === 401 || response.status === 403 || isSsoUrl(response.url)) throw authRequired(response.url);
    const text = await response.text();
    const trimmed = text.trim();
    if (!trimmed) throw new CUCError(CODES.UPSTREAM_ERROR, '课表接口返回了空响应');
    if (trimmed.charAt(0) === '<') {
      if (isLoginHtml(trimmed)) throw authRequired(response.url);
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
    return page.html;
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
        college: (row && row.YXDM_DISPLAY) || null,
        major: (row && row.ZYDM_DISPLAY) || null,
        className: (row && row.BJDM_DISPLAY) || null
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
      this.post('/wdkbController/cxjcgxxx.do', { requestParamStr: JSON.stringify({ XNXQDM: term.code }) }, 'cxjcgxxx'),
      this.post('/modules/jshkcb/cxjcs.do', { XN: parts.xn, XQ: parts.xq }, 'cxjcs')
    ]);
    const normalized = Normalize.normalizePeriods(
      results[0].rows || [],
      results[1].rows || [],
      (results[2].rows && results[2].rows[0]) || null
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
