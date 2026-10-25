'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { loadSession } = require('../store');
const { requireSession } = require('../auth/session');
const { LmsClient, isActiveExam } = require('../lms');
const { parseIntegerFlag, persistSession } = require('./helpers');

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

function lmsHelpText() {
  return [
    '畅课命令（courses.cuc.edu.cn）：',
    '  cuc lms courses [--term CODE] [--page N] [--size N]',
    '  cuc lms todo [--course ID|关键词]',
    '  cuc lms notices [--course ID|关键词] [--size N]',
    '  cuc lms notice COURSE BULLETIN_ID',
    '  cuc lms scores [--course ID|关键词]',
    '  cuc lms exams [--course ID|关键词] [--all]',
    '  cuc lms course ID|关键词 [--size N]',
    '  cuc lms public [--search TEXT] [--page N] [--size N]',
    '',
    '未登录时 public 只显示热门与最新公开课；--course 可传课程 ID 或名称关键词。'
  ].join('\n') + '\n';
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

function mapLimit(items, limit, fn) {
  const list = items || [];
  const results = new Array(list.length);
  let next = 0;
  const workers = Math.min(Math.max(1, limit || 1), list.length || 1);
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= list.length) return;
      results[index] = await fn(list[index], index);
    }
  }
  return Promise.all(Array.from({ length: workers }, worker)).then(function () { return results; });
}

function clientFor(session) {
  return new LmsClient(session.jar, {
    onJarChange: function () { persistSession(session); }
  });
}

async function resolveCourse(client, value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Number(text);

  const data = await client.myCourses({ size: 100 });
  const lower = text.toLowerCase();
  const exact = data.courses.filter(function (course) {
    return course.code === text || course.name === text;
  });
  if (exact.length === 1) return exact[0].id;

  const partial = data.courses.filter(function (course) {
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
    ['截止', '课程', '类型', '标题'],
    items.map(function (item) {
      return [formatWhen(item.endTime), item.courseName, typeLabel(item.type), item.title];
    })
  );
}

async function notices(client, flags) {
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 20;
  const warnings = [];
  let courses;
  if (flags.course) {
    const courseId = await resolveCourse(client, flags.course);
    const course = await client.course(courseId);
    courses = [{ id: course.id, name: course.name }];
  } else {
    const data = await client.myCourses({ size: 100 });
    courses = data.courses.map(function (course) { return { id: course.id, name: course.name }; });
  }

  if (courses.length > 1 && !flags.json) Out.printStatus('正在读取 ' + courses.length + ' 门课程的公告…');
  const batches = await mapLimit(courses, CONCURRENCY, async function (course) {
    try {
      const items = await client.bulletins(course.id);
      return items.map(function (item) {
        return Object.assign({}, item, { courseId: course.id, courseName: course.name });
      });
    } catch (error) {
      warnings.push(course.name + ' 公告读取失败：' + error.message);
      return [];
    }
  });

  const all = batches.reduce(function (list, batch) { return list.concat(batch); }, []);
  all.sort(function (a, b) {
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  const items = all.slice(0, size);
  warnings.forEach(function (message) { Out.printWarning(message); });

  if (flags.json) return Out.printJson({ items: items, total: all.length });
  Out.printTitle('课程公告 · ' + items.length + ' 条');
  Out.printTable(
    ['时间', '课程', '标题'],
    items.map(function (item) {
      return [formatWhen(item.createdAt || item.startTime), item.courseName, item.title];
    })
  );
}

async function noticeDetail(client, positionals, flags) {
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

async function scores(client, flags) {
  if (flags.course) {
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
    warnings.forEach(function (message) { Out.printWarning(message); });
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
    return;
  }

  const data = await client.myCourses({ size: 100 });
  const warnings = [];
  const rows = await mapLimit(data.courses, CONCURRENCY, async function (course) {
    try {
      const score = await client.score(course.id);
      return { course: course, score: score };
    } catch (error) {
      warnings.push(course.name + ' 成绩读取失败：' + error.message);
      return { course: course, score: null };
    }
  });
  warnings.forEach(function (message) { Out.printWarning(message); });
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
    rows.map(function (row) {
      return [
        String(row.course.id),
        row.course.name,
        row.score && row.score.totalScore !== null ? String(row.score.totalScore) : '-',
        row.score ? (row.score.published ? '已发布' : '未发布') : '-',
        row.course.credit === null ? '-' : String(row.course.credit),
        row.course.semester && row.course.semester.code ? row.course.semester.code : '-'
      ];
    }),
    { aligns: ['right', 'left', 'right', 'left', 'right', 'left'] }
  );
}

async function exams(client, flags) {
  const warnings = [];
  let courses;
  if (flags.course) {
    const courseId = await resolveCourse(client, flags.course);
    const course = await client.course(courseId);
    courses = [course];
  } else {
    const data = await client.myCourses({ size: 100 });
    courses = data.courses;
  }

  const batches = await mapLimit(courses, CONCURRENCY, async function (course) {
    try {
      const items = await client.exams(course.id);
      return items.map(function (item) {
        return Object.assign({}, item, { courseId: course.id, courseName: course.name });
      });
    } catch (error) {
      warnings.push(course.name + ' 考试读取失败：' + error.message);
      return [];
    }
  });
  const now = Date.now();
  let all = batches.reduce(function (list, batch) { return list.concat(batch); }, []);
  if (!flags.all) all = all.filter(function (item) { return isActiveExam(item, now); });
  all.sort(function (a, b) {
    return String(a.startTime || '').localeCompare(String(b.startTime || ''));
  });
  warnings.forEach(function (message) { Out.printWarning(message); });

  if (flags.json) return Out.printJson({ items: all, total: all.length });
  Out.printTitle('考试 · ' + all.length + ' 场');
  Out.printTable(
    ['开始', '结束', '课程', '考试', '状态'],
    all.map(function (item) {
      return [formatWhen(item.startTime), formatWhen(item.endTime), item.courseName, item.title, examStatus(item, now)];
    })
  );
}

async function courseDetail(client, positionals, flags) {
  const target = positionals[2] || flags.id;
  if (!target) throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lms course <课程ID|关键词>');
  const courseId = await resolveCourse(client, target);
  const size = parseIntegerFlag(flags, 'size', 1, 200) || 100;
  const warnings = [];
  const [detail, listed, modules, activities, bulletins, examsList, score, video] = await Promise.all([
    client.course(courseId),
    optional('课程列表', client.myCourses({ size: 100 }), warnings),
    optional('章节', client.modules(courseId), warnings),
    optional('活动', client.activities(courseId, { size: size }), warnings),
    optional('公告', client.bulletins(courseId), warnings),
    optional('考试', client.exams(courseId), warnings),
    optional('成绩', client.score(courseId), warnings),
    optional('视频进度', client.videoScore(courseId), warnings)
  ]);
  const listedCourse = listed && listed.courses.find(function (item) { return item.id === courseId; });
  const course = mergeCourse(detail, listedCourse);
  const limitedActivities = (activities || []).slice(0, size);

  if (flags.json) {
    return Out.printJson({
      course: course,
      modules: modules || [],
      activities: limitedActivities,
      bulletins: bulletins || [],
      exams: examsList || [],
      score: score,
      video: video
    });
  }

  warnings.forEach(function (message) { Out.printWarning(message); });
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

  if (modules && modules.length) {
    Out.printSection('章节');
    Out.printTable(
      ['序号', '章节', '小节'],
      modules.map(function (module, index) {
        return [String(index + 1), module.name, String(module.syllabuses.length)];
      }),
      { aligns: ['right', 'left', 'right'] }
    );
  }

  if (limitedActivities.length) {
    Out.printSection('活动');
    Out.printTable(
      ['类型', '标题', '截止', '状态'],
      limitedActivities.map(function (item) {
        return [typeLabel(item.type), item.title, formatWhen(item.deadline), item.isClosed ? '已结束' : '进行中'];
      })
    );
  }

  if (bulletins && bulletins.length) {
    Out.printSection('公告');
    const latest = bulletins.slice().sort(function (a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    }).slice(0, 5);
    Out.printTable(
      ['时间', '标题'],
      latest.map(function (item) { return [formatWhen(item.createdAt || item.startTime), item.title]; })
    );
  }

  if (examsList && examsList.length) {
    Out.printSection('考试');
    const sorted = examsList.slice().sort(function (a, b) {
      return String(a.startTime || '').localeCompare(String(b.startTime || ''));
    });
    Out.printTable(
      ['开始', '结束', '考试', '状态'],
      sorted.map(function (item) {
        return [formatWhen(item.startTime), formatWhen(item.endTime), item.title, examStatus(item)];
      })
    );
  }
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
    Out.printTable(
      ['ID', '课程', '学生数', '开课日期'],
      data.hot.map(function (course) {
        return [String(course.id), course.name, course.studentCount === null ? '-' : String(course.studentCount), course.startDate || '-'];
      }),
      { aligns: ['right', 'left', 'right', 'left'] }
    );
    Out.printSection('最新公开课');
    Out.printTable(
      ['ID', '课程', '学生数', '开课日期'],
      data.latest.map(function (course) {
        return [String(course.id), course.name, course.studentCount === null ? '-' : String(course.studentCount), course.startDate || '-'];
      }),
      { aligns: ['right', 'left', 'right', 'left'] }
    );
    return;
  }

  const client = clientFor(session);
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
  Out.printTable(
    ['ID', '课程', '学生数', '开课日期'],
    data.courses.map(function (course) {
      return [String(course.id), course.name, course.studentCount === null ? '-' : String(course.studentCount), course.startDate || '-'];
    }),
    { aligns: ['right', 'left', 'right', 'left'] }
  );
}

async function handleLms(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(lmsHelpText());
    return;
  }
  if (sub === 'public') return publicCourses(flags);

  const session = requireSession();
  const client = clientFor(session);

  if (sub === 'courses') return courseList(client, flags);
  if (sub === 'todo') return todoList(client, flags);
  if (sub === 'notices') return notices(client, flags);
  if (sub === 'notice') return noticeDetail(client, positionals, flags);
  if (sub === 'scores') return scores(client, flags);
  if (sub === 'exams') return exams(client, flags);
  if (sub === 'course') return courseDetail(client, positionals, flags);

  throw new CUCError(CODES.INVALID_PARAM, '未知畅课命令：' + sub);
}

module.exports = {
  handleLms,
  lmsHelpText,
  resolveCourse,
  formatWhen,
  examStatus,
  mapLimit
};
