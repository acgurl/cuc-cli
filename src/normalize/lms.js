'use strict';

const { decodeHtmlEntities, stripTags } = require('../util');
const { numberOrNull, textOrNull } = require('./common');
const privacy = require('../privacy');

// 与 util.htmlToText 不同：保留单个空行作为段落分隔，适合公告正文。
function plainText(value) {
  if (!value) return '';
  const withBreaks = String(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n');
  const lines = decodeHtmlEntities(stripTags(withBreaks))
    .split('\n')
    .map(function (line) { return line.replace(/\s+/g, ' ').trim(); });
  return lines.filter(function (line, index) {
    return line || (index > 0 && lines[index - 1]);
  }).join('\n').trim();
}

function optionalBoolean(value) {
  return value === null || value === undefined ? null : !!value;
}

function uploadCount(raw) {
  return Array.isArray(raw.uploads) ? raw.uploads.length : 0;
}

function normalizeLmsCourse(raw) {
  const course = raw || {};
  const semester = course.semester || {};
  const academicYear = course.academic_year || {};
  const attributes = course.course_attributes || {};
  return {
    id: course.id,
    name: course.name || '',
    code: textOrNull(course.course_code),
    credit: numberOrNull(course.credit),
    courseType: course.course_type === undefined ? null : course.course_type,
    compulsory: !!course.compulsory,
    department: course.department && course.department.name ? course.department.name : null,
    instructors: (course.instructors || []).map(function (item) { return privacy.displayName(item.name); }).filter(Boolean),
    semester: {
      id: semester.id || null,
      code: textOrNull(semester.code),
      name: textOrNull(semester.name) || textOrNull(semester.real_name)
    },
    academicYear: {
      id: academicYear.id || null,
      code: textOrNull(academicYear.code),
      name: textOrNull(academicYear.name)
    },
    studentCount: numberOrNull(attributes.student_count),
    progress: numberOrNull(course.study_completeness),
    startDate: textOrNull(course.start_date),
    endDate: textOrNull(course.end_date),
    url: textOrNull(course.url)
  };
}

function normalizeLmsSemester(raw) {
  const item = raw || {};
  const name = textOrNull(item.name) || textOrNull(item.real_name);
  let code = textOrNull(item.code);
  if (!code && name) {
    const match = /^(\d{4})-\d{4}第([123])学期$/.exec(name);
    if (match) code = match[1] + '-' + match[2];
  }
  return {
    id: item.id,
    code: code,
    name: name,
    academicYearId: item.academic_year_id || null,
    active: !!item.is_active
  };
}

function normalizeLmsModule(raw) {
  const item = raw || {};
  return {
    id: item.id,
    name: item.name || '',
    sort: item.sort === undefined ? 0 : item.sort,
    hidden: !!item.is_hidden,
    syllabuses: (item.syllabuses || []).map(function (syllabus) {
      return {
        id: syllabus.id,
        summary: syllabus.summary || '',
        teachingType: syllabus.teaching_type || null,
        teachingWeek: syllabus.teaching_week === undefined ? null : syllabus.teaching_week
      };
    })
  };
}

function normalizeLmsTodo(raw) {
  const todo = raw || {};
  return {
    id: todo.id,
    courseId: todo.course_id,
    courseName: todo.course_name || '',
    courseCode: textOrNull(todo.course_code),
    title: todo.title || '',
    type: todo.type || '',
    endTime: textOrNull(todo.end_time),
    isLocked: !!todo.is_locked
  };
}

function normalizeLmsBulletin(raw) {
  const bulletin = raw || {};
  return {
    id: bulletin.id,
    title: bulletin.title || '',
    createdAt: textOrNull(bulletin.created_at),
    startTime: textOrNull(bulletin.start_time),
    endTime: textOrNull(bulletin.end_time),
    contentHtml: typeof bulletin.content === 'string' ? bulletin.content : '',
    content: plainText(bulletin.content),
    uploadCount: uploadCount(bulletin)
  };
}

function normalizeLmsActivity(raw) {
  const activity = raw || {};
  const data = activity.data || {};
  return {
    id: activity.id,
    title: activity.title || '',
    type: activity.type || '',
    moduleId: activity.module_id || null,
    startTime: textOrNull(activity.start_time),
    endTime: textOrNull(activity.end_time),
    deadline: textOrNull(activity.deadline) || textOrNull(activity.end_time),
    isClosed: !!activity.is_closed,
    scorePercentage: numberOrNull(activity.score_percentage),
    scorePublished: optionalBoolean(activity.score_published),
    uploadCount: uploadCount(activity),
    description: plainText(data.description)
  };
}

function normalizeLmsActivityDetail(raw, id) {
  const data = raw.data || {};
  const uploads = (Array.isArray(raw.uploads) ? raw.uploads : [])
    .filter(file => file && /^[1-9]\d*$/.test(file.id) && textOrNull(file.name))
    .map(file => ({
      id: file.id,
      name: textOrNull(file.name),
      size: numberOrNull(file.size),
      type: textOrNull(file.type),
      allowDownload: file.allow_download !== false
    }));
  return {
    ...normalizeLmsActivity(raw),
    id: raw.id ?? id,
    courseId: raw.course_id ?? null,
    scorePercentage: numberOrNull(raw.score_percentage ?? data.score_percentage),
    completionCriterion: textOrNull(raw.completion_criterion),
    submitByGroup: optionalBoolean(raw.submit_by_group),
    userSubmitCount: numberOrNull(raw.user_submit_count),
    submitTimes: numberOrNull(raw.submit_times ?? data.submit_times),
    uploads: uploads,
    uploadCount: uploads.length
  };
}

function normalizeLmsExam(raw) {
  const exam = raw || {};
  return {
    id: exam.id,
    title: exam.title || '',
    type: exam.type || 'exam',
    startTime: textOrNull(exam.start_time),
    endTime: textOrNull(exam.end_time),
    published: optionalBoolean(exam.published),
    isStarted: !!exam.is_started,
    isClosed: !!exam.is_closed,
    scorePercentage: numberOrNull(exam.score_percentage)
  };
}

function normalizeLmsScore(raw) {
  const json = raw || {};
  return {
    id: json.id,
    totalScore: numberOrNull(json.total_score),
    bonus: numberOrNull(json.bonus),
    published: !!json.published,
    roles: json.roles || []
  };
}

function normalizeLmsScoreItem(raw) {
  const item = raw || {};
  return {
    id: item.id,
    name: item.name || '',
    type: item.type || '',
    percentage: numberOrNull(item.percentage),
    scored: !!item.scored,
    inProgress: !!item.is_in_progress,
    weight: numberOrNull(item.weight)
  };
}

function normalizeLmsScoreGroup(raw) {
  const group = raw || {};
  return {
    id: group.id,
    name: group.name || '',
    percentage: numberOrNull(group.percentage),
    items: (group.items || []).map(normalizeLmsScoreItem)
  };
}

function normalizeLmsVideoScore(raw) {
  const json = raw || {};
  return {
    completeRate: numberOrNull(json.complete_rate),
    score: numberOrNull(json.score),
    rule: json.rule || []
  };
}

function normalizeLmsPublicCourse(raw) {
  const course = raw || {};
  const attributes = course.course_attributes || {};
  return {
    id: course.id,
    name: course.display_name || course.name || '',
    studentCount: numberOrNull(attributes.student_count),
    startDate: textOrNull(course.start_date),
    endDate: textOrNull(course.end_date),
    status: course.status || null,
    isStarted: !!course.is_started,
    isClosed: !!course.is_closed,
    cover: textOrNull(course.small_cover) || textOrNull(course.cover)
  };
}

function normalizeLmsKnowledgeNode(raw) {
  const node = raw || {};
  return {
    id: node.id === undefined || node.id === null ? null : String(node.id),
    name: plainText(node.name),
    cognitiveDimension: textOrNull(node.cognitive_dimension),
    children: (Array.isArray(node.children) ? node.children : [])
      .filter(child => child && typeof child === 'object' && !Array.isArray(child))
      .map(normalizeLmsKnowledgeNode)
  };
}

module.exports = {
  plainText,
  normalizeLmsCourse,
  normalizeLmsSemester,
  normalizeLmsModule,
  normalizeLmsTodo,
  normalizeLmsBulletin,
  normalizeLmsActivity,
  normalizeLmsActivityDetail,
  normalizeLmsExam,
  normalizeLmsScore,
  normalizeLmsScoreItem,
  normalizeLmsScoreGroup,
  normalizeLmsVideoScore,
  normalizeLmsPublicCourse,
  normalizeLmsKnowledgeNode
};
