'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AcademicClient } = require('../src/academic');
const Normalize = require('../src/normalize');

function jsonResponse(body, status) {
  return { status: status || 200, url: '', text: async function () { return JSON.stringify(body); } };
}

function data(key, rows, extra) {
  const body = { code: '0', datas: {} };
  body.datas[key] = Object.assign({ rows: rows, totalSize: rows.length, extParams: { code: 1 } }, extra || {});
  return body;
}

function fakeClient(handler) {
  const calls = [];
  const client = new AcademicClient(null);
  client.http = {
    request: async function (url, options) {
      calls.push({ url: url, body: options && options.body ? new URLSearchParams(options.body) : null });
      return handler(url, options, calls);
    }
  };
  return { client: client, calls: calls };
}

function termRoutes(url) {
  if (url.indexOf('/dqxnxq.do') !== -1) {
    return jsonResponse(data('dqxnxq', [{ DM: '2026-2027-1', MC: '2026-2027学年 秋季学期', XNDM: '2026-2027', XQDM: '1' }]));
  }
  if (url.indexOf('/xnxqcx.do') !== -1) {
    return jsonResponse(data('xnxqcx', [
      { DM: '2026-2027-1', MC: '2026-2027学年 秋季学期', XNDM: '2026-2027', XQDM: '1' },
      { DM: '2025-2026-2', MC: '2025-2026学年 春季学期', XNDM: '2025-2026', XQDM: '2' }
    ]));
  }
  return null;
}

test('考试安排：已排与待排分别归一化，并带学期参数', async function () {
  const fake = fakeClient(function (url) {
    const term = termRoutes(url);
    if (term) return term;
    if (url.indexOf('/cxxsksap.do') !== -1) {
      return jsonResponse(data('cxxsksap', [{
        KCM: '高等数学', KCH: '101', KSMC: '期末考试', KSLXDM_DISPLAY: '考试课',
        KSRQ: '2027-01-10 00:00:00.0', KSSJMS: '2027-01-10 09:00-11:00',
        JASMC: '教学楼 101', ZWH: 'A12', ZJJSXM: '测试教师甲'
      }]));
    }
    if (url.indexOf('/cxwapdksrw.do') !== -1) {
      return jsonResponse(data('cxwapdksrw', [{
        KCM: '军事理论课', KCH: '1071040002', SKJS: '测试教师乙', ZJJSXM: '测试教师乙'
      }]));
    }
    if (url.indexOf('/cxwapdksrwtj.do') !== -1) {
      return jsonResponse(data('cxwapdksrwtj', [{
        KSMC: '2026-2027学年 秋季学期 期中、八周结课考试', YAPKSKC: '0', WAPKSKC: '1'
      }]));
    }
    throw new Error('unexpected url: ' + url);
  });

  const result = await fake.client.exams({ term: '2026-2027-1' });
  assert.equal(result.term.code, '2026-2027-1');
  assert.equal(result.counts.scheduled, 1);
  assert.equal(result.counts.pending, 1);
  assert.equal(result.summary.name, '2026-2027学年 秋季学期 期中、八周结课考试');
  assert.deepEqual(result.scheduled[0], {
    examName: '期末考试',
    courseCode: '101',
    courseName: '高等数学',
    type: '考试课',
    date: '2027-01-10',
    time: '2027-01-10 09:00-11:00',
    location: '教学楼 101',
    seat: 'A12',
    teacher: '测****',
    remark: null
  });
  assert.equal(result.pending[0].courseName, '军事理论课');
  assert.equal(result.pending[0].teacher, '测****');

  const examCall = fake.calls.find(function (call) { return call.url.indexOf('/cxxsksap.do') !== -1; });
  const params = JSON.parse(examCall.body.get('requestParamStr'));
  assert.equal(params.XNXQDM, '2026-2027-1');
  assert.equal(params['*order'], '-KSRQ,-KSSJMS');
});

test('成绩查询：自动翻页、按学期过滤并按学期倒序排列', async function () {
  const fake = fakeClient(function (url, options, calls) {
    const term = termRoutes(url);
    if (term) return term;
    if (url.indexOf('/xscjcx.do') !== -1) {
      const page = Number(new URLSearchParams(options.body).get('pageNumber'));
      if (page === 1) {
        return jsonResponse(data('xscjcx', [{
          XNXQDM: '2025-2026-2', KCH: '101', KCM: '线性代数', ZCJ: '88', XFJD: '3.8', XF: '3', SFJG: '1', SFYX: '1'
        }], { totalSize: 2 }));
      }
      return jsonResponse(data('xscjcx', [{
        XNXQDM: '2026-2027-1', KCH: '102', KCM: '程序设计', ZCJ: '92', XFJD: '4.2', XF: '4', SFJG: '1', SFYX: '1'
      }], { totalSize: 2 }));
    }
    throw new Error('unexpected url: ' + url);
  });

  const result = await fake.client.scores({});
  assert.equal(result.total, 2);
  assert.equal(result.items[0].termCode, '2026-2027-1');
  assert.equal(result.items[0].termName, '2026-2027学年 秋季学期');
  assert.equal(result.items[1].courseName, '线性代数');
  assert.equal(result.items[0].gradePoint, 4.2);
  assert.equal(result.items[0].isPassed, true);

  const scoreCalls = fake.calls.filter(function (call) { return call.url.indexOf('/xscjcx.do') !== -1; });
  assert.equal(scoreCalls.length, 2);
  assert.equal(scoreCalls[0].body.get('querySetting'), '[]');
  assert.equal(scoreCalls[1].body.get('pageNumber'), '2');

  const filtered = await fake.client.scores({ term: '2025-2026-2' });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].courseName, '线性代数');
});

test('学业完成度：汇总计划、课组进度与本学期已选学分', async function () {
  const fake = fakeClient(function (url, options) {
    const term = termRoutes(url);
    if (term) return term;
    if (url.indexOf('/cxxsscfa.do') !== -1) {
      return jsonResponse(data('cxxsscfa', [{
        PYFADM: 'plan-1', PYFAMC: '2026级智能科学与技术主修培养方案', XH: '209999999999',
        BYNJDM: '-', SCLBDM: '04', YQXF: '143.0', WCXF: '0.0', XKXF: '0.0'
      }]));
    }
    if (url.indexOf('/cxscfakz.do') !== -1) {
      return jsonResponse(data('cxscfakz', [{
        KZH: 'kz-1', KZM: '公共基础课程', KZLXDM: '01', KZLXDM_DISPLAY: '课组', KCLBDM_DISPLAY: '通识教育基础课',
        YQXF: '47.5', WCXF: '0.0', XKXF: '0', SFTG: '0'
      }]));
    }
    if (url.indexOf('/cxfakzyxxfgj.do') !== -1) {
      const body = new URLSearchParams(options.body);
      return jsonResponse(data('cxfakzyxxfgj', [{ XKXF: body.get('KZH') ? '19' : '36' }]));
    }
    throw new Error('unexpected url: ' + url);
  });

  const result = await fake.client.progress();
  assert.equal(result.plan.code, 'plan-1');
  assert.equal(result.plan.studentId, undefined);
  assert.equal(result.plan.requiredCredits, 143);
  assert.equal(result.selectedCredits, 36);
  assert.equal(result.groups[0].name, '公共基础课程');
  assert.equal(result.groups[0].selectedCredits, 19);
  assert.equal(result.groups[0].status, '进行中');
  assert.equal(result.plan.selectedCredits, 36);

  const groupCall = fake.calls.find(function (call) { return call.url.indexOf('/cxscfakz.do') !== -1; });
  assert.equal(groupCall.body.get('XH'), '209999999999');
  assert.equal(groupCall.body.get('PYFADM'), 'plan-1');
  assert.equal(groupCall.body.get('SCLBDM'), '04');
  assert.equal(groupCall.body.get('XNXQDM'), '2026-2027-1');

  const detailCall = fake.calls.find(function (call) { return call.url.indexOf('/cxfakzyxxfgj.do') !== -1 && call.body.get('KZH') === 'kz-1'; });
  assert.equal(detailCall.body.get('KZLXDM'), '01');
});

test('培养方案：按课组统计课程数，courses 为可选字段', async function () {
  const fake = fakeClient(function (url) {
    if (url.indexOf('/cxxsscfa.do') !== -1) {
      return jsonResponse(data('cxxsscfa', [{
        PYFADM: 'plan-1', PYFAMC: '2026级智能科学与技术主修培养方案', XH: '209999999999',
        BYNJDM: '-', SCLBDM: '04', YQXF: '143.0', WCXF: '0.0', XKXF: '0.0'
      }]));
    }
    if (url.indexOf('/kzcx.do') !== -1) {
      return jsonResponse(data('kzcx', [
        { KZH: 'kz-1', KZM: '公共基础课程', KZLXDM_DISPLAY: '课组', KCLBDM_DISPLAY: '通识教育基础课', KCXZDM_DISPLAY: '必修', ZSXDXF: '47.5', ZDXDXF: '99' },
        { KZH: 'kz-2', KZM: '四史教育', KZLXDM_DISPLAY: '课组', KCLBDM_DISPLAY: '大通识课', KCXZDM_DISPLAY: '任选', ZSXDXF: '1.0', ZDXDXF: '2.0' }
      ]));
    }
    if (url.indexOf('/kzkccx.do') !== -1) {
      return jsonResponse(data('kzkccx', [
        { KZH: 'kz-1', KCH: '1', KCM: '高等数学', XF: '5', XS: '80', KCXZDM_DISPLAY: '必修', KZM: '公共基础课程', XNXQ: '2026-2027-1', XNXQ_DISPLAY: '2026-2027学年 秋季学期', KKDWDM_DISPLAY: '数据科学与智能媒体学院' },
        { KZH: 'kz-1', KCH: '2', KCM: '大学英语', XF: '4', XS: '64', KCXZDM_DISPLAY: '必修', KZM: '公共基础课程', XNXQ: '2026-2027-1' }
      ]));
    }
    throw new Error('unexpected url: ' + url);
  });

  const compact = await fake.client.plan({});
  assert.equal(compact.courseCount, 2);
  assert.equal(compact.groups[0].courseCount, 2);
  assert.equal(compact.groups[0].requiredCredits, 47.5);
  assert.equal(compact.groups[1].requiredCredits, 1);
  assert.equal(compact.courses, undefined);

  const full = await fake.client.plan({ courses: true });
  assert.equal(full.courses.length, 2);
  assert.equal(full.courses[0].courseName, '高等数学');
  assert.equal(full.courses[0].termsText, '2026-2027学年 秋季学期');
});

test('学籍信息：只输出必要字段并脱敏，不泄露身份证号与联系方式', async function () {
  const fake = fakeClient(function (url) {
    if (url.indexOf('/cxxsjbxx.do') !== -1) {
      return jsonResponse(data('cxxsjbxx', [{
        XH: '209999999999',
        XM: '测试学生',
        XMPY: 'Test Student',
        XBDM_DISPLAY: '男',
        CSRQ: '2007-10-15 00:00:00.0',
        YXDM_DISPLAY: '数据科学与智能媒体学院',
        ZYDM_DISPLAY: '智能科学与技术',
        BJDM_DISPLAY: '2026智能科学与技术2班',
        XZNJ_DISPLAY: '2026级',
        XSLB2_DISPLAY: '统招本科',
        XJZTDM_DISPLAY: '在读',
        LQTZDM_DISPLAY: '普通类',
        KSLBDM_DISPLAY: '农村应届',
        RXNY: '2026-09-01 00:00:00.0',
        YJBYRQ: '2030-07-01 00:00:00.0',
        SFZJH: '110101200001011234',
        SFZJ: '1',
        SJHM: '13800000000',
        JTDZ: '某地某路'
      }]));
    }
    throw new Error('unexpected url: ' + url);
  });

  const profile = await fake.client.profile();
  assert.deepEqual(profile, {
    studentId: '2099******99',
    name: '测***',
    college: '数据科学与智能媒体学院',
    major: '智能科学与技术',
    className: '2026智能科学与技术2班',
    grade: '2026级'
  });
  assert.equal(profile.birthDate, undefined);
  assert.equal(profile.expectedGraduation, undefined);
  assert.equal(profile.status, undefined);
  assert.equal(profile.studentType, undefined);
  assert.equal(profile.admissionType, undefined);
  assert.equal(profile.candidateType, undefined);
  assert.equal(profile.SFZJH, undefined);
  assert.equal(profile.SFZJ, undefined);
  assert.equal(profile.SJHM, undefined);
  assert.equal(profile.JTDZ, undefined);
});

test('归一化：成绩缺失字段与课组状态回退', function () {
  const score = Normalize.normalizeScoreRow({ XNXQDM: '2026-2027-1', KCH: '1', KCM: '课程', ZCJ: '优' }, { '2026-2027-1': '秋季学期' });
  assert.equal(score.termName, '秋季学期');
  assert.equal(score.gradePoint, null);
  assert.equal(score.isValid, null);

  const group = Normalize.normalizeProgressGroup({ KZM: '课组', YQXF: '2', WCXF: '2', XKXF: '0', SFTG: '1' });
  assert.equal(group.status, '已完成');
  assert.equal(group.passed, true);
});
