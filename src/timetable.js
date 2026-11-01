'use strict';

const { BkjwClient } = require('./bkjw');
const { rethrowIfAuth } = require('./errors');
const Normalize = require('./normalize');
const { todayLocal, weekdayOf, splitTerm } = require('./util');
const privacy = require('./privacy');

class TimetableClient extends BkjwClient {
  constructor(jar, options) {
    const opts = options || {};
    super(jar, { app: 'wdkb', label: '课表接口', onJarChange: opts.onJarChange });
    this.profileCache = null;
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

  async profile() {
    if (this.profileCache) return this.profileCache;
    const id = await this.resolveStudentId();
    if (!id) return null;
    try {
      const data = await this.post('/modules/xskcb/cxxsjbxx.do', { XH: id }, 'cxxsjbxx');
      const row = data.rows && data.rows[0];
      this.profileCache = {
        studentId: privacy.displayStudentId((row && row.XH) || id),
        name: privacy.displayName(row && row.XM),
        college: (row && (row.YXDM_DISPLAY || row.YXMC)) || null,
        major: (row && (row.ZYDM_DISPLAY || row.ZYMC)) || null,
        className: (row && (row.BJDM_DISPLAY || row.BJMC)) || null
      };
    } catch (error) {
      rethrowIfAuth(error);
      this.profileCache = { studentId: privacy.displayStudentId(id), name: null, college: null, major: null, className: null };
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

module.exports = { TimetableClient };
