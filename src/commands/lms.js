'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { loadSession } = require('../store');
const { requireSession } = require('../auth/session');
const { LmsClient, isActiveExam } = require('../lms');
const { mapLimit } = require('../util');
const { parseIntegerFlag, jarClientFor, pickSubcommand, requireId } = require('./helpers');

const CONCURRENCY = 4;

const TYPE_LABELS = {
  homework: '作业',
  exam: '考试',
  online_video: '视频',
  material: '资料',
  forum: '讨论',
  rollcall: '签到',
  questionnaire: '问卷',
  live: '直播'
};

const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

const LMS_USAGE = [
  '  cuc lms courses [--term CODE] [--page N] [--size N]',
  '  cuc lms todo [--course ID|关键词]',
  '  cuc lms activity ID [--course ID|关键词] [--type exam]',
  '  cuc lms upload ID',
  '  cuc lms knowledge COURSE',
  '  cuc lms notices [--course ID|关键词] [--size N]',
  '  cuc lms notice COURSE BULLETIN_ID',
  '  cuc lms scores [--course ID|关键词]',
  '  cuc lms exams [--course ID|关键词] [--all]',
  '  cuc lms course ID|关键词 [--size N]',
  '  cuc lms public [--search TEXT] [--page N] [--size N]'
];

function lmsHelpText() {
  return ['畅课命令（courses.cuc.edu.cn）：']
    .concat(LMS_USAGE)
    .concat(['', '未登录时 public 只显示热门与最新公开课；--course 可传课程 ID 或名称关键词。'])
    .join('\n') + '\n';
}

function formatWhen(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '-';
  const parts = TIME_FORMAT.formatToParts(date);
  const values = {};
  for (let i = 0; i < parts.length; i++) values[parts[i].type] = parts[i].value;
  return values.year + '-' + values.month + '-' + values.day + ' ' + values.hour + ':' + values.minute;
}

function byNewest(a, b) {
  return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
}

function byStartTime(a, b) {
  return String(a.startTime || '').localeCompare(String(b.startTime || ''));
}

function typeLabel(type) {
  return TYPE_LABELS[type] || type || '-';
}

function percent(value) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value) + '%';
}

function courseRow(course) {
  return [
    String(course.id),
    course.name,
    course.credit === null ? '-' : String(course.credit),
    (course.instructors || []).join(',') || '-',
    course.semester && course.semester.code ? course.semester.code : '-',
    percent(course.progress)
  ];
}

function mergeCourse(detail, listed) {
  if (!listed) return detail;
  return Object.assign({}, listed, detail, {
    progress: detail.progress === null ? listed.progress : detail.progress,
    studentCount: detail.studentCount === null ? listed.studentCount : detail.studentCount,
    instructors: detail.instructors && detail.instructors.length ? detail.instructors : listed.instructors,
    department: detail.department || listed.department,
    semester: detail.semester && detail.semester.code ? detail.semester : listed.semester,
    academicYear: detail.academicYear && detail.academicYear.code ? detail.academicYear : listed.academicYear
  });
}

function examStatus(exam, now) {
  if (exam.isClosed) return '已关闭';
  const timestamp = now === undefined ? Date.now() : now;
  const start = exam.startTime ? new Date(exam.startTime).getTime() : NaN;
  const end = exam.endTime ? new Date(exam.endTime).getTime() : NaN;
  if (Number.isFinite(end) && end < timestamp) return '已结束';
  if (Number.isFinite(start) && start > timestamp) return '未开始';
  return '进行中';
}

async function perCourse(courses, fetch) {
  const failures = [];
  const results = await mapLimit(courses, CONCURRENCY, async function (course) {
    try {
      return { course: course, value: await fetch(course) };
    } catch (error) {
      failures.push({ course: course, error: error });
      return { course: course, value: null };
    }
  });
  return { results: results, failures: failures };
}

function reportFailures(failures, label) {
  Out.printWarnings(failures.map(function (failure) {
    return failure.course.name + ' ' + label + '读取失败：' + failure.error.message;
  }));
}

function withCourse(items, course) {
  return items.map(function (item) {
    return Object.assign({}, item, { courseId: course.id, courseName: course.name });
  });
}

function flattenResults(results) {
  return results.reduce(function (list, result) {
    return list.concat(result.value || []);
  }, []);
}

async function courseTargets(client, value) {
  if (!value) return client.allCourses();
  const courseId = await resolveCourse(client, value);
  return [await client.course(courseId)];
}

async function resolveCourse(client, value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Number(text);

  const courses = await client.allCourses();
  const lower = text.toLowerCase();
  const exact = courses.filter(function (course) {
    return course.code === text || course.name === text;
  });
  if (exact.length === 1) return exact[0].id;

  const partial = courses.filter(function (course) {
    return (course.name || '').toLowerCase().indexOf(lower) !== -1 ||
      (course.code || '').toLowerCase().indexOf(lower) !== -1;
  });
  if (partial.length === 1) return partial[0].id;
  if (!partial.length) throw new CUCError(CODES.INVALID_PARAM, '找不到课程：' + text);
  throw new CUCError(
    CODES.INVALID_PARAM,
    '匹配到多门课程，请改用课程 ID：' + partial.slice(0, 5).map(function (course) {
      return course.id + ' ' + course.name;
    }).join('；')
  );
}

async function optional(label, promise, warnings) {
  try {
    return await promise;
  } catch (error) {
    warnings.push(label + '读取失败：' + error.message);
    return null;
  }
}

async function courseList(client, flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 100;
  let semesterId = null;
  let semester = null;
  if (flags.term) {
    semester = await client.resolveSemester(flags.term);
    if (!semester) throw new CUCError(CODES.INVALID_PARAM, '找不到学期：' + flags.term);
    semesterId = semester.id;
  }
  const data = await client.myCourses({ page: page, size: size, semesterId: semesterId });
  if (flags.json) {
    return Out.printJson({
      courses: data.courses,
      total: data.total,
      page: data.page,
      pageSize: data.pageSize,
      semester: semester
    });
  }
  Out.printTitle('我的课程 · ' + data.total + ' 门' + (semester ? ' · ' + (semester.name || semester.code) : ''));
  Out.printTable(
    ['ID', '课程', '学分', '教师', '学期', '进度'],
    data.courses.map(courseRow),
    { aligns: ['right', 'left', 'right', 'left', 'left', 'right'] }
  );
}

async function todoList(client, flags) {
  const data = await client.todos();
  let items = data.items;
  if (flags.course) {
    const courseId = await resolveCourse(client, flags.course);
    items = items.filter(function (item) { return item.courseId === courseId; });
  }
  if (flags.json) return Out.printJson({ items: items, total: items.length });
  Out.printTitle('待办 · ' + items.length + ' 项');
  Out.printTable(
    ['ID', '截止', '课程 ID', '课程', '类型', '标题'],
    items.map(function (item) {
      return [String(item.id), formatWhen(item.endTime), String(item.courseId), item.courseName, typeLabel(item.type), item.title];
    })
  );
}

async function activityDetail(client, flags, positionals) {
  const id = requireId(positionals, flags, '用法：cuc lms activity ID [--course 课程] [--type exam]', /^[1-9]\d*$/);
  const courseId = await resolveCourse(client, flags.course);
  const item = await client.activity(id, { courseId, type: flags.type });
  if (flags.json) return Out.printJson(item);
  Out.printTitle(item.title || '畅课活动');
  Out.printKeyValues([
    ['类型', typeLabel(item.type)], ['开始', formatWhen(item.startTime)], ['截止', formatWhen(item.deadline)],
    ['完成条件', item.completionCriterion || '-'], ['已提交次数', String(item.userSubmitCount ?? '-')],
    ['提交次数限制', String(item.submitTimes ?? '-')]
  ]);
  process.stdout.write('\n' + (item.description || '（无正文）') + '\n');
  if (item.uploads.length) {
    Out.printTable(['附件 ID', '名称', '大小（字节）', '允许下载'], item.uploads.map(file => [
      String(file.id), file.name, String(file.size ?? '-'), file.allowDownload ? '是' : '否'
    ]));
  }
}

async function uploadLink(client, flags, positionals) {
  const id = requireId(positionals, flags, '用法：cuc lms upload 附件ID', /^[1-9]\d*$/);
  const data = await client.uploadLink(id);
  if (flags.json) return Out.printJson(data);
  process.stdout.write(data.url + '\n');
}

async function notices(client, flags) {
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 20;
  const courses = await courseTargets(client, flags.course);

  if (courses.length > 1 && !flags.json) Out.printStatus('正在读取 ' + courses.length + ' 门课程的公告…');
  const { results, failures } = await perCourse(courses, async function (course) {
    return withCourse(await client.bulletins(course.id), course);
  });

  const all = flattenResults(results);
  all.sort(byNewest);
  const items = all.slice(0, size);
  reportFailures(failures, '公告');

  if (flags.json) return Out.printJson({ items: items, total: all.length });
  Out.printTitle('课程公告 · ' + items.length + ' 条');
  Out.printTable(
    ['时间', '课程', '标题'],
    items.map(function (item) {
      return [formatWhen(item.createdAt || item.startTime), item.courseName, item.title];
    })
  );
}

async function noticeDetail(client, flags, positionals) {
  const courseTarget = positionals[2] || flags.course;
  const bulletinId = positionals[3] || flags.id;
  if (!courseTarget || !bulletinId) {
    throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lms notice <课程ID|关键词> <公告ID>');
  }
  const courseId = await resolveCourse(client, courseTarget);
  const item = await client.bulletin(courseId, bulletinId);
  if (flags.json) return Out.printJson(Object.assign({ courseId: courseId }, item));
  Out.printTitle(item.title);
  Out.printKeyValues([
    ['发布时间', formatWhen(item.createdAt || item.startTime)],
    ['课程 ID', String(courseId)],
    ['公告 ID', String(item.id)]
  ]);
  process.stdout.write('\n' + (item.content || '（无正文）') + '\n');
}

async function courseScores(client, flags) {
  const courseId = await resolveCourse(client, flags.course);
  const course = await client.course(courseId);
  const warnings = [];
  const [score, groups, items, video] = await Promise.all([
    client.score(courseId),
    optional('成绩分组', client.scoreGroups(courseId), warnings),
    optional('成绩项', client.scoreItems(courseId), warnings),
    optional('视频进度', client.videoScore(courseId), warnings)
  ]);
  if (flags.json) {
    return Out.printJson({
      course: course,
      score: score,
      groups: groups || [],
      items: items || [],
      video: video
    });
  }
  Out.printWarnings(warnings);
  printCourseScores(course, score, groups, items, video);
}

function printCourseScores(course, score, groups, items, video) {
  Out.printTitle(course.name);
  Out.printKeyValues([
    ['学期', course.semester && (course.semester.name || course.semester.code) || '-'],
    ['总分', score.totalScore === null ? '-' : String(score.totalScore)],
    ['发布状态', score.published ? '已发布' : '未发布'],
    ['视频进度', video && video.completeRate !== null ? percent(video.completeRate) : '-']
  ]);
  if (groups && groups.length) {
    Out.printSection('成绩分组');
    Out.printTable(
      ['分组', '占比', '成绩项'],
      groups.map(function (group) {
        return [group.name, percent(group.percentage), String(group.items.length)];
      }),
      { aligns: ['left', 'right', 'right'] }
    );
  }
  if (items && items.length) {
    Out.printSection('成绩项');
    Out.printTable(
      ['名称', '占比', '已评分', '进行中'],
      items.map(function (item) {
        return [item.name, percent(item.percentage), item.scored ? '是' : '否', item.inProgress ? '是' : '否'];
      }),
      { aligns: ['left', 'right', 'left', 'left'] }
    );
  }
}

async function allScores(client, flags) {
  const courses = await client.allCourses();
  const { results, failures } = await perCourse(courses, function (course) {
    return client.score(course.id);
  });
  reportFailures(failures, '成绩');
  const rows = results.map(function (result) {
    return { course: result.course, score: result.value };
  });
  if (flags.json) {
    return Out.printJson({
      items: rows.map(function (row) {
        return { courseId: row.course.id, courseName: row.course.name, score: row.score };
      })
    });
  }
  Out.printTitle('课程成绩 · ' + rows.length + ' 门');
  Out.printTable(
    ['ID', '课程', '总分', '发布', '学分', '学期'],
    rows.map(scoreRow),
    { aligns: ['right', 'left', 'right', 'left', 'right', 'left'] }
  );
}

function scoreRow(row) {
  return [
    String(row.course.id),
    row.course.name,
    row.score && row.score.totalScore !== null ? String(row.score.totalScore) : '-',
    row.score ? (row.score.published ? '已发布' : '未发布') : '-',
    row.course.credit === null ? '-' : String(row.course.credit),
    row.course.semester && row.course.semester.code ? row.course.semester.code : '-'
  ];
}

async function scores(client, flags) {
  if (flags.course) return courseScores(client, flags);
  return allScores(client, flags);
}

async function exams(client, flags) {
  const courses = await courseTargets(client, flags.course);
  const { results, failures } = await perCourse(courses, async function (course) {
    return withCourse(await client.exams(course.id), course);
  });
  const now = Date.now();
  let all = flattenResults(results);
  if (!flags.all) all = all.filter(function (item) { return isActiveExam(item, now); });
  all.sort(byStartTime);
  reportFailures(failures, '考试');

  if (flags.json) return Out.printJson({ items: all, total: all.length });
  Out.printTitle('考试 · ' + all.length + ' 场');
  Out.printTable(
    ['ID', '开始', '结束', '课程 ID', '课程', '考试', '状态'],
    all.map(function (item) {
      return [String(item.id), formatWhen(item.startTime), formatWhen(item.endTime), String(item.courseId), item.courseName, item.title, examStatus(item, now)];
    })
  );
}

async function loadCourseDetail(client, courseId, size) {
  const warnings = [];
  const [detail, listed, modules, activities, bulletins, examsList, score, video] = await Promise.all([
    client.course(courseId),
    optional('课程列表', client.allCourses(), warnings),
    optional('章节', client.modules(courseId), warnings),
    optional('活动', client.activities(courseId, { size: size }), warnings),
    optional('公告', client.bulletins(courseId), warnings),
    optional('考试', client.exams(courseId), warnings),
    optional('成绩', client.score(courseId), warnings),
    optional('视频进度', client.videoScore(courseId), warnings)
  ]);
  const listedCourse = listed && listed.find(function (item) { return item.id === courseId; });
  return {
    course: mergeCourse(detail, listedCourse),
    modules: modules || [],
    activities: (activities || []).slice(0, size),
    bulletins: bulletins || [],
    exams: examsList || [],
    score: score,
    video: video,
    warnings: warnings
  };
}

async function courseDetail(client, flags, positionals) {
  const target = positionals[2] || flags.id;
  if (!target) throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lms course <课程ID|关键词>');
  const courseId = await resolveCourse(client, target);
  const size = parseIntegerFlag(flags, 'size', 1, 200) || 100;
  const data = await loadCourseDetail(client, courseId, size);

  if (flags.json) {
    return Out.printJson({
      course: data.course,
      modules: data.modules,
      activities: data.activities,
      bulletins: data.bulletins,
      exams: data.exams,
      score: data.score,
      video: data.video
    });
  }

  Out.printWarnings(data.warnings);
  printCourseDetail(data);
}

function printCourseDetail(data) {
  const course = data.course;
  const score = data.score;
  const video = data.video;
  Out.printTitle(course.name);
  Out.printKeyValues([
    ['课程代码', course.code || '-'],
    ['学分', course.credit === null ? '-' : String(course.credit)],
    ['学期', course.semester && (course.semester.name || course.semester.code) || '-'],
    ['教师', (course.instructors || []).join(',') || '-'],
    ['院系', course.department || '-'],
    ['学习进度', percent(course.progress)],
    ['学生人数', course.studentCount === null ? '-' : String(course.studentCount)],
    ['成绩', score ? (score.totalScore === null ? '-' : String(score.totalScore)) + (score.published ? '（已发布）' : '（未发布）') : '-'],
    ['视频进度', video && video.completeRate !== null ? percent(video.completeRate) : '-']
  ]);

  if (data.modules.length) printModuleTable(data.modules);
  if (data.activities.length) printActivityTable(data.activities);
  if (data.bulletins.length) printBulletinTable(data.bulletins);
  if (data.exams.length) printExamTable(data.exams);
}

function printModuleTable(modules) {
  Out.printSection('章节');
  Out.printTable(
    ['序号', '章节', '小节'],
    modules.map(function (module, index) {
      return [String(index + 1), module.name, String(module.syllabuses.length)];
    }),
    { aligns: ['right', 'left', 'right'] }
  );
}

function printActivityTable(items) {
  Out.printSection('活动');
  Out.printTable(
    ['ID', '类型', '标题', '截止', '状态'],
    items.map(function (item) {
      return [String(item.id), typeLabel(item.type), item.title, formatWhen(item.deadline), item.isClosed ? '已结束' : '进行中'];
    })
  );
}

function printBulletinTable(bulletins) {
  Out.printSection('公告');
  const latest = bulletins.slice().sort(byNewest).slice(0, 5);
  Out.printTable(
    ['时间', '标题'],
    latest.map(function (item) { return [formatWhen(item.createdAt || item.startTime), item.title]; })
  );
}

function printExamTable(examsList) {
  Out.printSection('考试');
  const sorted = examsList.slice().sort(byStartTime);
  Out.printTable(
    ['ID', '开始', '结束', '考试', '状态'],
    sorted.map(function (item) {
      return [String(item.id), formatWhen(item.startTime), formatWhen(item.endTime), item.title, examStatus(item)];
    })
  );
}

function publicCourseRow(course) {
  return [
    String(course.id),
    course.name,
    course.studentCount === null ? '-' : String(course.studentCount),
    course.startDate || '-'
  ];
}

function printPublicCourses(courses) {
  Out.printTable(
    ['ID', '课程', '学生数', '开课日期'],
    courses.map(publicCourseRow),
    { aligns: ['right', 'left', 'right', 'left'] }
  );
}

async function publicCourses(flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 20;
  const keyword = flags.search ? String(flags.search) : '';
  const session = loadSession();

  if (!session) {
    if (flags.page || flags.size || flags.search) {
      throw new CUCError(CODES.AUTH_REQUIRED, '未登录时只能查看热门与最新公开课，登录后可搜索全部公开课');
    }
    const client = new LmsClient(null);
    const data = await client.publicHighlights(12);
    if (flags.json) return Out.printJson({ authenticated: false, hot: data.hot, latest: data.latest });
    Out.printSection('热门公开课');
    printPublicCourses(data.hot);
    Out.printSection('最新公开课');
    printPublicCourses(data.latest);
    return;
  }

  const client = jarClientFor(LmsClient, session);
  const data = await client.publicCourses({ page: page, size: size, keyword: keyword });
  if (flags.json) {
    return Out.printJson({
      authenticated: true,
      courses: data.courses,
      total: data.total,
      page: data.page,
      pageSize: data.pageSize
    });
  }
  Out.printTitle('公开课 · ' + data.total + ' 门');
  printPublicCourses(data.courses);
}

async function knowledgeNodes(client, flags, positionals) {
  const target = positionals[2] || flags.course;
  if (typeof target !== 'string' || !target.trim()) {
    throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lms knowledge 课程ID或名称');
  }
  const courseId = await resolveCourse(client, target);
  const result = await client.knowledgeNodes(courseId);
  if (flags.json) return Out.printJson(result);
  Out.printTitle('课程知识树');
  if (!result.exists) return Out.printStatus('该课程未配置知识图谱');
  if (!result.items.length) return Out.printStatus('知识图谱暂无节点');
  function print(nodes, depth) {
    for (const node of nodes) {
      Out.printStatus('  '.repeat(depth) + '· ' + (node.name || '-'));
      print(node.children, depth + 1);
    }
  }
  print(result.items, 0);
}

const SUBCOMMANDS = {
  courses: courseList,
  todo: todoList,
  activity: activityDetail,
  upload: uploadLink,
  knowledge: knowledgeNodes,
  notices: notices,
  notice: noticeDetail,
  scores: scores,
  exams: exams,
  course: courseDetail
};

async function handleLms(positionals, flags) {
  if (positionals[1] === 'public') return publicCourses(flags);
  const run = pickSubcommand(positionals, SUBCOMMANDS, lmsHelpText, '畅课');
  if (!run) return;
  return run(jarClientFor(LmsClient, requireSession()), flags, positionals);
}

module.exports = {
  handleLms,
  LMS_USAGE,
  resolveCourse,
  formatWhen,
  examStatus
};
