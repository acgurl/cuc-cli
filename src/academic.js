'use strict';

const { BkjwClient } = require('./bkjw');
const { CUCError, CODES, rethrowIfAuth } = require('./errors');
const Normalize = require('./normalize');
const { numberOrNull } = require('./normalize/common');
const { mapLimit } = require('./util');

const APP = {
  term: 'wdkb',
  scores: 'cjcx',
  exams: 'studentWdksapApp',
  progress: 'xywccx',
  plan: 'jwpubapp',
  profile: 'xjxxbg'
};

const PREFIX = {
  scores: '/modules/cjcx',
  exams: '/modules/wdksap',
  progress: '/modules/xywccx',
  plan: '/modules/pyfa',
  profile: '/modules/xsxxbgsq'
};

class AcademicClient extends BkjwClient {
  constructor(jar, options) {
    const opts = options || {};
    super(jar, { app: APP.term, label: '教务接口', onJarChange: opts.onJarChange });
    this.planCache = null;
    this.planStudentId = null;
  }

  async termNames() {
    try {
      const list = await this.termList();
      const map = {};
      for (let i = 0; i < list.length; i++) map[list[i].code] = list[i].name;
      return map;
    } catch (error) {
      rethrowIfAuth(error);
      return {};
    }
  }

  async fetchAll(app, path, key, params, pageSize) {
    const size = pageSize || 100;
    const rows = [];
    let total = null;
    for (let page = 1; page <= 50; page++) {
      const data = await this.postApp(app, path, Object.assign({}, params, {
        pageSize: String(size),
        pageNumber: String(page)
      }), key);
      const current = data.rows || [];
      rows.push.apply(rows, current);
      total = numberOrNull(data.totalSize);
      if (!current.length || (total !== null && total >= 0 && rows.length >= total)) break;
    }
    return { rows: rows, total: total === null || total < 0 ? rows.length : total };
  }

  async exams(options) {
    const opts = options || {};
    const term = await this.resolveTerm(opts.term);
    const order = JSON.stringify({ XNXQDM: term.code, '*order': '-KSRQ,-KSSJMS' });
    const results = await Promise.all([
      this.postApp(APP.exams, '/WdksapController/cxxsksap.do', { requestParamStr: order }, 'cxxsksap'),
      this.fetchAll(APP.exams, PREFIX.exams + '/cxwapdksrw.do', 'cxwapdksrw', { XNXQDM: term.code }, 100),
      this.postApp(APP.exams, PREFIX.exams + '/cxwapdksrwtj.do', { XNXQDM: term.code }, 'cxwapdksrwtj').catch(function (error) {
        rethrowIfAuth(error);
        return null;
      })
    ]);
    const scheduled = results[0];
    const pending = results[1];
    const summaryData = results[2];
    const summaryRow = summaryData && summaryData.rows && summaryData.rows[0];
    const scheduledRows = scheduled.rows || [];
    const scheduledTotal = numberOrNull(scheduled.totalSize);
    const counts = {
      scheduled: scheduledTotal === null || scheduledTotal < 0 ? scheduledRows.length : scheduledTotal,
      pending: pending.total
    };
    return {
      term: term,
      counts: counts,
      summary: Normalize.normalizeExamSummary(summaryRow) || {
        name: null,
        scheduledCount: counts.scheduled,
        pendingCount: counts.pending
      },
      scheduled: scheduledRows.map(Normalize.normalizeExamRow),
      pending: pending.rows.map(Normalize.normalizeExamTask)
    };
  }

  async scores(options) {
    const opts = options || {};
    const term = opts.term ? await this.resolveTerm(opts.term) : null;
    const data = await this.fetchAll(APP.scores, PREFIX.scores + '/xscjcx.do', 'xscjcx', {
      querySetting: '[]'
    }, 100);
    const names = await this.termNames();
    let items = data.rows.map(function (row) { return Normalize.normalizeScoreRow(row, names); });
    if (term) {
      items = items.filter(function (item) { return item.termCode === term.code; });
    }
    items.sort(Normalize.compareScores);
    return { term: term, total: items.length, items: items };
  }

  async resolvePlan() {
    if (this.planCache) return this.planCache;
    const data = await this.postApp(APP.progress, PREFIX.progress + '/cxxsscfa.do', { SCLBDM: '04' }, 'cxxsscfa');
    const row = data.rows && data.rows[0];
    if (!row || !row.PYFADM) throw new CUCError(CODES.UPSTREAM_ERROR, '当前账号没有可用的培养方案');
    // 学号只用于后续接口参数，不进入归一化结果。
    this.planStudentId = row.XH || null;
    this.planCache = Normalize.normalizePlanRow(row);
    return this.planCache;
  }

  async progress() {
    const plan = await this.resolvePlan();
    const term = await this.currentTerm();
    const studentId = this.planStudentId || await this.resolveStudentId();
    const base = {
      XH: studentId,
      PYFADM: plan.code,
      BYNJDM: plan.gradeCode || '-',
      SCLBDM: '04',
      XNXQDM: term.code
    };
    const results = await Promise.all([
      this.postApp(APP.progress, PREFIX.progress + '/cxscfakz.do', base, 'cxscfakz'),
      this.postApp(APP.progress, PREFIX.progress + '/cxfakzyxxfgj.do', base, 'cxfakzyxxfgj').catch(function (error) {
        rethrowIfAuth(error);
        return null;
      })
    ]);
    const groups = (results[0].rows || []).map(Normalize.normalizeProgressGroup);
    const totalRow = results[1] && results[1].rows && results[1].rows[0];
    let selectedCredits = totalRow ? numberOrNull(totalRow.XKXF) : null;
    if (selectedCredits === null) {
      selectedCredits = groups.reduce(function (sum, group) { return sum + (group.selectedCredits || 0); }, 0);
    }
    // 课组自身的已选学分来自逐组统计接口，cxscfakz 返回的 XKXF 恒为 0。
    await mapLimit(groups, 4, async (group) => {
      if (!group.code || !group.typeCode) return group;
      try {
        const detail = await this.postApp(APP.progress, PREFIX.progress + '/cxfakzyxxfgj.do',
          Object.assign({ KZLXDM: group.typeCode, KZH: group.code }, base), 'cxfakzyxxfgj');
        const row = detail.rows && detail.rows[0];
        if (row && numberOrNull(row.XKXF) !== null) group.selectedCredits = numberOrNull(row.XKXF);
      } catch (error) {
        rethrowIfAuth(error);
      }
      group.status = group.passed ? '已完成' : ((group.earnedCredits || 0) + (group.selectedCredits || 0) > 0 ? '进行中' : '未开始');
      return group;
    });
    return {
      term: term,
      plan: Object.assign({}, plan, { selectedCredits: selectedCredits }),
      selectedCredits: selectedCredits,
      groups: groups
    };
  }

  async plan(options) {
    const opts = options || {};
    const plan = await this.resolvePlan();
    const results = await Promise.all([
      this.postApp(APP.plan, PREFIX.plan + '/kzcx.do', { PYFADM: plan.code }, 'kzcx'),
      this.postApp(APP.plan, PREFIX.plan + '/kzkccx.do', { PYFADM: plan.code }, 'kzkccx')
    ]);
    const courses = (results[1].rows || []).map(Normalize.normalizePlanCourse);
    const counts = {};
    for (let i = 0; i < courses.length; i++) {
      const key = courses[i].groupCode;
      if (!key) continue;
      counts[key] = (counts[key] || 0) + 1;
    }
    const groups = (results[0].rows || []).map(function (row) {
      return Normalize.normalizePlanGroup(row, counts[row.KZH] || 0);
    });
    const data = {
      plan: plan,
      courseCount: courses.length,
      groups: groups
    };
    if (opts.courses) data.courses = courses;
    return data;
  }

  async profile() {
    const data = await this.postApp(APP.profile, PREFIX.profile + '/cxxsjbxx.do', {}, 'cxxsjbxx');
    const row = data.rows && data.rows[0];
    if (!row) throw new CUCError(CODES.UPSTREAM_ERROR, '教务系统没有返回学籍信息');
    return Normalize.normalizeStudentProfile(row);
  }
}

module.exports = { AcademicClient };
