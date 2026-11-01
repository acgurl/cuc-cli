'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LmsClient, isActiveExam } = require('../src/lms');
const {
  normalizeLmsCourse: normalizeCourse,
  normalizeLmsActivity: normalizeActivity,
  normalizeLmsBulletin: normalizeBulletin,
  normalizeLmsTodo: normalizeTodo,
  plainText
} = require('../src/normalize/lms');
const { resolveCourse, examStatus, formatWhen } = require('../src/commands/lms');
const { mapLimit } = require('../src/util');

function response(status, body, url) {
  return {
    status: status,
    url: url,
    headers: { get: function () { return null; } },
    text: async function () { return typeof body === 'string' ? body : JSON.stringify(body); }
  };
}

test('畅课课程字段归一化', function () {
  const course = normalizeCourse({
    id: 186957,
    name: '2131010036-高等数学（上）[08]',
    course_code: '202620271213101003608',
    credit: '5.0',
    course_type: 1,
    compulsory: true,
    department: { name: '数据科学与智能媒体学院' },
    instructors: [{ name: '张三' }, { name: '李四' }],
    semester: { id: 843, code: '2026-1', name: null, real_name: '第1学期' },
    academic_year: { id: 426, code: '2026', name: '2026-2027' },
    course_attributes: { student_count: 134 },
    study_completeness: 82.1,
    start_date: '2026-09-07',
    end_date: null,
    url: 'https://courses.cuc.edu.cn/course/186957/index'
  });
  assert.equal(course.credit, 5);
  assert.equal(course.studentCount, 134);
  assert.equal(course.progress, 82.1);
  assert.equal(course.semester.name, '第1学期');
  assert.deepEqual(course.instructors, ['张*', '李*']);
  assert.equal(course.department, '数据科学与智能媒体学院');
});

test('公告与活动正文转为纯文本', function () {
  assert.equal(plainText('<p>你好&nbsp;<b>同学</b></p>'), '你好 同学');
  const bulletin = normalizeBulletin({
    id: 1,
    title: '开学提示',
    content: '<p>第一行</p><p>第二行</p>',
    created_at: '2026-10-19T12:00:00Z',
    uploads: [{ id: 1 }]
  });
  assert.equal(bulletin.content, '第一行\n第二行');
  assert.equal(bulletin.uploadCount, 1);
  const activity = normalizeActivity({
    id: 2,
    title: '作业',
    type: 'homework',
    score_percentage: '5.72',
    is_closed: false,
    data: { description: '<p>完成习题</p>' }
  });
  assert.equal(activity.scorePercentage, 5.72);
  assert.equal(activity.description, '完成习题');
  assert.equal(activity.isClosed, false);
});

test('待办与考试状态', function () {
  const todo = normalizeTodo({ course_id: 1, course_name: '课程', title: '作业', type: 'homework', end_time: '2026-11-05T15:59:00Z' });
  assert.equal(todo.courseId, 1);
  assert.equal(todo.title, '作业');
  assert.equal(formatWhen('2026-11-05T15:59:00Z'), '2026-11-05 23:59');
  assert.equal(formatWhen('2026-10-27T16:00:00Z'), '2026-10-28 00:00');
  assert.equal(formatWhen(null), '-');
  assert.equal(formatWhen('invalid'), '-');
  assert.equal(examStatus({ isClosed: true }), '已关闭');
  assert.equal(examStatus({ startTime: '2026-10-01T00:00:00Z', endTime: '2099-01-01T00:00:00Z' }, Date.parse('2026-10-10T00:00:00Z')), '进行中');
  assert.equal(examStatus({ startTime: '2099-01-01T00:00:00Z' }, Date.parse('2026-10-10T00:00:00Z')), '未开始');
  assert.equal(examStatus({ endTime: '2026-01-01T00:00:00Z' }, Date.parse('2026-10-10T00:00:00Z')), '已结束');
  assert.equal(isActiveExam({ endTime: '2026-01-01T00:00:00Z' }, Date.parse('2026-10-10T00:00:00Z')), false);
  assert.equal(isActiveExam({ endTime: '2099-01-01T00:00:00Z' }, Date.parse('2026-10-10T00:00:00Z')), true);
});

test('畅课接口鉴权失败时重建会话并重试一次', async function () {
  const client = new LmsClient(null);
  let loginCalls = 0;
  let apiCalls = 0;
  client.http = {
    jar: null,
    getPage: async function () {
      loginCalls++;
      return { status: 200, url: 'https://courses.cuc.edu.cn/user/index', html: '<html></html>' };
    },
    request: async function (url) {
      apiCalls++;
      if (apiCalls === 1) return response(401, '<input id="pwdEncryptSalt" value="x">', url);
      return response(200, { courses: [{ id: 1, name: '课程' }] }, url);
    }
  };

  const data = await client.myCourses({ size: 1 });
  assert.equal(data.courses[0].id, 1);
  assert.equal(loginCalls, 2);
  assert.equal(apiCalls, 2);
});

test('匿名公开课不触发登录并使用 anonymous-api 前缀', async function () {
  const client = new LmsClient(null);
  const urls = [];
  client.http = {
    jar: null,
    getPage: async function () { throw new Error('不应登录'); },
    request: async function (url) {
      urls.push(url);
      if (url.indexOf('/hot') !== -1) return response(200, { courses: [{ id: 1, display_name: '热门课' }] }, url);
      return response(200, { courses: [{ id: 2, display_name: '最新课' }] }, url);
    }
  };

  const data = await client.publicHighlights(3);
  assert.equal(data.hot[0].name, '热门课');
  assert.equal(data.latest[0].name, '最新课');
  assert.equal(urls.length, 2);
  urls.forEach(function (url) { assert.match(url, /\/anonymous-api\/courses\/public\//); });
});

test('课程关键词解析：唯一匹配、无匹配与多匹配', async function () {
  const courses = [
    { id: 1, name: '2131010036-高等数学（上）[08]', code: 'A' },
    { id: 2, name: '2131010033-线性代数[08]', code: 'B' },
    { id: 3, name: '2131010036-高等数学（下）[08]', code: 'C' }
  ];
  const client = { allCourses: async function () { return courses; } };
  assert.equal(await resolveCourse(client, '1'), 1);
  assert.equal(await resolveCourse(client, '线性代数'), 2);
  assert.equal(await resolveCourse(client, 'B'), 2);
  await assert.rejects(resolveCourse(client, '不存在'), /找不到课程/);
  await assert.rejects(resolveCourse(client, '高等数学'), /匹配到多门课程/);
});

test('学期代码从名称推导并支持完整学期格式', async function () {
  const client = new LmsClient(null);
  client.http = {
    jar: null,
    getPage: async function () {
      return { status: 200, url: 'https://courses.cuc.edu.cn/user/index', html: '<html></html>' };
    },
    request: async function (url) {
      return response(200, {
        semesters: [
          { id: 843, name: '2026-2027第1学期', real_name: '第1学期', academic_year_id: 426, is_active: true },
          { id: 834, name: '2025-2026第1学期', real_name: '第1学期', is_active: false }
        ]
      }, url);
    }
  };
  const semesters = await client.semesters();
  assert.equal(semesters[0].code, '2026-1');
  assert.equal((await client.resolveSemester('2026-1')).id, 843);
  assert.equal((await client.resolveSemester('2026-2027-1')).id, 843);
  assert.equal((await client.resolveSemester('第1学期')), null);
  assert.equal(await client.resolveSemester(''), null);
});

test('并发映射保持结果顺序并限制并发', async function () {
  let active = 0;
  let peak = 0;
  const items = [1, 2, 3, 4, 5, 6];
  const results = await mapLimit(items, 2, async function (item) {
    active++;
    peak = Math.max(peak, active);
    await new Promise(function (resolve) { setTimeout(resolve, 5); });
    active--;
    return item * 2;
  });
  assert.deepEqual(results, [2, 4, 6, 8, 10, 12]);
  assert.equal(peak, 2);
});
