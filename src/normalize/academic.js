'use strict';

const { numberOrNull, stringOrNull } = require('./common');
const privacy = require('../privacy');

function dateOnly(value) {
  if (!value) return null;
  return String(value).slice(0, 10);
}

function normalizeExamRow(row) {
  return {
    examName: stringOrNull(row.KSMC),
    courseCode: stringOrNull(row.KCH),
    courseName: stringOrNull(row.KCM),
    type: stringOrNull(row.KSLXDM_DISPLAY),
    date: dateOnly(row.KSRQ),
    time: stringOrNull(row.KSSJMS),
    location: stringOrNull(row.JASMC),
    seat: stringOrNull(row.ZWH),
    teacher: privacy.displayName(row.ZJJSXM),
    remark: stringOrNull(row.TSYYDM_DISPLAY)
  };
}

function normalizeExamTask(row) {
  return {
    courseCode: stringOrNull(row.KCH),
    courseName: stringOrNull(row.KCM),
    teacher: privacy.displayName(stringOrNull(row.SKJS) || stringOrNull(row.ZJJSXM)),
    examName: stringOrNull(row.KSMC),
    credits: numberOrNull(row.XF)
  };
}

function normalizeExamSummary(row) {
  if (!row) return null;
  return {
    name: stringOrNull(row.KSMC),
    scheduledCount: numberOrNull(row.YAPKSKC),
    pendingCount: numberOrNull(row.WAPKSKC)
  };
}

function normalizeScoreRow(row, termNames) {
  const termCode = stringOrNull(row.XNXQDM);
  return {
    termCode: termCode,
    termName: termCode && termNames ? termNames[termCode] || null : null,
    courseCode: stringOrNull(row.KCH),
    courseName: stringOrNull(row.KCM),
    sectionNumber: stringOrNull(row.KXH),
    score: stringOrNull(row.ZCJ),
    gradePoint: numberOrNull(row.XFJD),
    credits: numberOrNull(row.XF),
    hours: numberOrNull(row.XS),
    category: stringOrNull(row.KCLBDM_DISPLAY) || stringOrNull(row.KCLBDM),
    nature: stringOrNull(row.KCXZDM_DISPLAY) || stringOrNull(row.KCXZDM),
    examDate: dateOnly(row.SJKSRQ),
    isValid: row.SFYX === undefined ? null : String(row.SFYX) === '1',
    isPassed: row.SFJG === undefined ? null : String(row.SFJG) === '1'
  };
}

function compareScores(a, b) {
  const termA = String(a.termCode || '');
  const termB = String(b.termCode || '');
  if (termA !== termB) return termB.localeCompare(termA);
  return String(a.courseCode || '').localeCompare(String(b.courseCode || ''), 'zh-CN');
}

function normalizePlanRow(row) {
  return {
    code: stringOrNull(row.PYFADM),
    name: stringOrNull(row.PYFAMC),
    studyTypeCode: stringOrNull(row.SCLBDM),
    gradeCode: stringOrNull(row.BYNJDM),
    requiredCredits: numberOrNull(row.YQXF),
    earnedCredits: numberOrNull(row.WCXF),
    selectedCredits: numberOrNull(row.XKXF)
  };
}

function normalizePlanGroup(row, courseCount) {
  return {
    code: stringOrNull(row.KZH),
    name: stringOrNull(row.KZM),
    type: stringOrNull(row.KZLXDM_DISPLAY),
    courseCategory: stringOrNull(row.KCLBDM_DISPLAY),
    courseNature: stringOrNull(row.KCXZDM_DISPLAY),
    requiredCredits: numberOrNull(row.ZSXDXF),
    courseCount: courseCount === undefined ? null : courseCount,
    parentCode: stringOrNull(row.FKZH)
  };
}

function normalizePlanCourse(row) {
  return {
    courseCode: stringOrNull(row.KCH),
    courseName: stringOrNull(row.KCM),
    credits: numberOrNull(row.XF),
    hours: numberOrNull(row.XS),
    nature: stringOrNull(row.KCXZDM_DISPLAY),
    groupName: stringOrNull(row.KZM),
    groupCode: stringOrNull(row.KZH),
    terms: stringOrNull(row.XNXQ),
    termsText: stringOrNull(row.XNXQ_DISPLAY),
    department: stringOrNull(row.KKDWDM_DISPLAY)
  };
}

function normalizeProgressGroup(row) {
  const required = numberOrNull(row.YQXF);
  const earned = numberOrNull(row.WCXF);
  const selected = numberOrNull(row.XKXF);
  const passed = String(row.SFTG) === '1';
  const groupTypes = { '01': '课组', '02': '平台' };
  return {
    code: stringOrNull(row.KZH),
    name: stringOrNull(row.KZM),
    typeCode: stringOrNull(row.KZLXDM),
    type: stringOrNull(row.KZLXDM_DISPLAY) || groupTypes[String(row.KZLXDM)] || null,
    courseCategory: stringOrNull(row.KCLBDM_DISPLAY),
    requiredCredits: required,
    earnedCredits: earned,
    selectedCredits: selected,
    passed: passed,
    status: passed ? '已完成' : ((earned || 0) + (selected || 0) > 0 ? '进行中' : '未开始')
  };
}

// 默认只保留必要的学籍字段并脱敏；出生日期、民族、政治面貌、生源地、联系方式等不进入结果。
function normalizeStudentProfile(row) {
  return {
    studentId: privacy.displayStudentId(row.XH),
    name: privacy.displayName(row.XM),
    college: stringOrNull(row.YXDM_DISPLAY) || stringOrNull(row.TGYXDM_DISPLAY) || stringOrNull(row.YXMC),
    major: stringOrNull(row.ZYDM_DISPLAY) || stringOrNull(row.NDZYMC) || stringOrNull(row.ZYMC),
    className: stringOrNull(row.BJDM_DISPLAY) || stringOrNull(row.BJMC),
    grade: stringOrNull(row.XZNJ_DISPLAY) || stringOrNull(row.RXNJ_DISPLAY)
  };
}

module.exports = {
  normalizeExamRow,
  normalizeExamTask,
  normalizeExamSummary,
  normalizeScoreRow,
  compareScores,
  normalizePlanRow,
  normalizePlanGroup,
  normalizePlanCourse,
  normalizeProgressGroup,
  normalizeStudentProfile
};
