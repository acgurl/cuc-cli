'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { isSsoUrl, decodeHtmlEntities, stripTags } = require('./util');

const ORIGIN = 'https://courses.cuc.edu.cn';
const LOGIN_URL = ORIGIN + '/login?next=/user/index';
const LOGIN_MESSAGE = '畅课会话需要统一认证登录，请运行 cuc login 或 cuc login --web';
const JSON_HEADERS = { Accept: 'application/json, text/plain, */*' };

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

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function normalizeCourse(raw) {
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
    instructors: (course.instructors || []).map(function (item) { return item.name; }).filter(Boolean),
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

function normalizeTodo(raw) {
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

function normalizeBulletin(raw) {
  const bulletin = raw || {};
  return {
    id: bulletin.id,
    title: bulletin.title || '',
    createdAt: textOrNull(bulletin.created_at),
    startTime: textOrNull(bulletin.start_time),
    endTime: textOrNull(bulletin.end_time),
    contentHtml: typeof bulletin.content === 'string' ? bulletin.content : '',
    content: plainText(bulletin.content),
    uploadCount: Array.isArray(bulletin.uploads) ? bulletin.uploads.length : 0
  };
}

function normalizeActivity(raw) {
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
    scorePublished: activity.score_published === null || activity.score_published === undefined ? null : !!activity.score_published,
    uploadCount: Array.isArray(activity.uploads) ? activity.uploads.length : 0,
    description: plainText(data.description)
  };
}

function normalizeExam(raw) {
  const exam = raw || {};
  return {
    id: exam.id,
    title: exam.title || '',
    type: exam.type || 'exam',
    startTime: textOrNull(exam.start_time),
    endTime: textOrNull(exam.end_time),
    published: exam.published === null || exam.published === undefined ? null : !!exam.published,
    isStarted: !!exam.is_started,
    isClosed: !!exam.is_closed,
    scorePercentage: numberOrNull(exam.score_percentage)
  };
}

function normalizeScoreItem(raw) {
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

function normalizeScoreGroup(raw) {
  const group = raw || {};
  return {
    id: group.id,
    name: group.name || '',
    percentage: numberOrNull(group.percentage),
    items: (group.items || []).map(normalizeScoreItem)
  };
}

function normalizePublicCourse(raw) {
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

function isActiveExam(exam, now) {
  if (!exam || exam.isClosed) return false;
  if (exam.endTime) {
    const end = new Date(exam.endTime).getTime();
    if (Number.isFinite(end) && end < (now === undefined ? Date.now() : now)) return false;
  }
  return true;
}

function errorMessage(json) {
  if (!json) return '';
  if (json.meta && json.meta.code !== undefined && String(json.meta.code) !== '200') {
    const response = json.response || {};
    return textOrNull(response.error) || textOrNull(response.message) || textOrNull(json.message) || ('接口返回 ' + json.meta.code);
  }
  if (json.error) {
    if (typeof json.error === 'string') return json.error;
    return textOrNull(json.error.message) || textOrNull(json.error.status) || '';
  }
  if (typeof json.message === 'string') return json.message;
  return '';
}

class LmsClient {
  constructor(jar, options) {
    const opts = options || {};
    this.http = new HttpClient({ jar: jar });
    this.onJarChange = opts.onJarChange || null;
    this.loginPromise = null;
  }

  async ensureLogin(force) {
    if (force) this.loginPromise = null;
    if (!this.loginPromise) {
      this.loginPromise = this.login().catch((error) => {
        this.loginPromise = null;
        throw error;
      });
    }
    return this.loginPromise;
  }

  async login() {
    const before = this.http.jar ? JSON.stringify(this.http.jar.toJSON()) : '';
    const page = await this.http.getPage(LOGIN_URL, { label: '畅课站点' });
    let pathname = '';
    try {
      pathname = new URL(page.url).pathname;
    } catch (error) {
      pathname = '';
    }
    if (
      page.status === 401 || page.status === 403 ||
      isSsoUrl(page.url) || isLoginHtml(page.html) ||
      /\/login(?:\/|$)/.test(pathname)
    ) {
      throw authRequired(page.url || LOGIN_URL, LOGIN_MESSAGE);
    }
    if (page.status !== 200) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '畅课站点返回 HTTP ' + page.status);
    }
    const after = this.http.jar ? JSON.stringify(this.http.jar.toJSON()) : '';
    if (before !== after && this.onJarChange) this.onJarChange();
    return true;
  }

  async request(path, options) {
    const opts = options || {};
    await this.ensureLogin();
    try {
      return await this.requestOnce(path, opts);
    } catch (error) {
      if (error && error.code === CODES.AUTH_REQUIRED && !opts.authRetried) {
        await this.ensureLogin(true);
        return this.requestOnce(path, Object.assign({}, opts, { authRetried: true }));
      }
      throw error;
    }
  }

  async requestOnce(path, options) {
    const opts = options || {};
    const headers = Object.assign({}, JSON_HEADERS, opts.headers || {});
    const init = { headers: headers, label: opts.label || '畅课接口' };
    if ((opts.method || 'GET').toUpperCase() === 'POST') {
      init.method = 'POST';
      init.body = JSON.stringify(opts.body || {});
      headers['Content-Type'] = 'application/json; charset=UTF-8';
      headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    const response = await this.http.request(ORIGIN + path, init);
    const text = await response.text();
    if (isSsoUrl(response.url) || isLoginHtml(text)) {
      throw authRequired(response.url || LOGIN_URL, LOGIN_MESSAGE);
    }
    if (response.status < 200 || response.status >= 300) {
      let message = '';
      try {
        message = errorMessage(JSON.parse(text));
      } catch (error) {
        message = '';
      }
      throw new CUCError(CODES.UPSTREAM_ERROR, message || ('畅课接口返回 HTTP ' + response.status));
    }
    const trimmed = text.trim();
    if (!trimmed) throw new CUCError(CODES.UPSTREAM_ERROR, '畅课接口返回了空响应');
    let json;
    try {
      json = JSON.parse(trimmed);
    } catch (error) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '畅课接口返回了无法解析的数据');
    }
    const message = errorMessage(json);
    if (message) throw new CUCError(CODES.UPSTREAM_ERROR, message);
    return json;
  }

  async myCourses(options) {
    const opts = options || {};
    const body = {
      page: opts.page || 1,
      page_size: opts.size || 100
    };
    if (opts.semesterId) body.conditions = { semester_id: opts.semesterId };
    const json = await this.request('/api/my-courses', { method: 'POST', body: body, label: '我的课程' });
    const courses = (json.courses || []).map(normalizeCourse);
    return {
      courses: courses,
      total: json.total === undefined ? courses.length : Number(json.total),
      page: json.page === undefined ? body.page : Number(json.page),
      pageSize: json.page_size === undefined ? body.page_size : Number(json.page_size)
    };
  }

  async semesters(options) {
    const opts = options || {};
    const json = await this.request('/api/my-semesters-all', { label: '学期列表' });
    const semesters = (json.semesters || []).map(function (item) {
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
    });
    if (opts.activeOnly) return semesters.filter(function (item) { return item.active; });
    return semesters;
  }

  async resolveSemester(term) {
    if (term === undefined || term === null || term === '') return null;
    let value = String(term).trim();
    const fullCode = /^(\d{4})-\d{4}-([123])$/.exec(value);
    if (fullCode) value = fullCode[1] + '-' + fullCode[2];
    const byId = /^\d+$/.test(value) ? Number(value) : null;
    const semesters = await this.semesters();
    return semesters.find(function (item) {
      return item.id === byId || item.code === value || item.name === value;
    }) || null;
  }

  async todos() {
    const json = await this.request('/api/todos', { label: '待办列表' });
    return {
      items: (json.todo_list || []).map(normalizeTodo).sort(function (a, b) {
        if (!a.endTime && !b.endTime) return 0;
        if (!a.endTime) return 1;
        if (!b.endTime) return -1;
        return a.endTime.localeCompare(b.endTime);
      })
    };
  }

  async course(id) {
    const json = await this.request('/api/courses/' + encodeURIComponent(id), { label: '课程详情' });
    return normalizeCourse(json);
  }

  async modules(courseId) {
    const json = await this.request('/api/courses/' + encodeURIComponent(courseId) + '/modules', { label: '课程章节' });
    return (json.modules || []).map(function (item) {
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
    }).sort(function (a, b) { return a.sort - b.sort; });
  }

  async bulletins(courseId) {
    const json = await this.request('/api/courses/' + encodeURIComponent(courseId) + '/bulletins', { label: '课程公告' });
    return (json.bulletins || []).map(normalizeBulletin);
  }

  async bulletin(courseId, bulletinId) {
    const json = await this.request(
      '/api/courses/' + encodeURIComponent(courseId) + '/bulletins/' + encodeURIComponent(bulletinId),
      { label: '公告详情' }
    );
    return normalizeBulletin(json);
  }

  async activities(courseId, options) {
    const opts = options || {};
    const query = '?page=' + (opts.page || 1) + '&page_size=' + (opts.size || 100);
    const json = await this.request('/api/courses/' + encodeURIComponent(courseId) + '/activities' + query, { label: '课程活动' });
    return (json.activities || []).map(normalizeActivity);
  }

  async exams(courseId) {
    const json = await this.request('/api/courses/' + encodeURIComponent(courseId) + '/exams', { label: '课程考试' });
    return (json.exams || []).map(normalizeExam);
  }

  async score(courseId) {
    const json = await this.request('/api/course/' + encodeURIComponent(courseId) + '/score', { label: '课程成绩' });
    return {
      id: json.id,
      totalScore: numberOrNull(json.total_score),
      bonus: numberOrNull(json.bonus),
      published: !!json.published,
      roles: json.roles || []
    };
  }

  async scoreItems(courseId) {
    const json = await this.request('/api/courses/' + encodeURIComponent(courseId) + '/score-items', { label: '成绩项' });
    return (json.items || []).map(normalizeScoreItem);
  }

  async scoreGroups(courseId) {
    const json = await this.request('/api/courses/' + encodeURIComponent(courseId) + '/student/score-item-groups', { label: '成绩分组' });
    return (json.items || []).map(normalizeScoreGroup);
  }

  async videoScore(courseId) {
    const json = await this.request('/api/course/' + encodeURIComponent(courseId) + '/online-video-completeness/score', { label: '视频进度' });
    return {
      completeRate: numberOrNull(json.complete_rate),
      score: numberOrNull(json.score),
      rule: json.rule || []
    };
  }

  async publicCourses(options) {
    const opts = options || {};
    const params = new URLSearchParams({
      classification_full_display: 'true',
      course_status: 'all',
      course_type: 'all',
      display_studio_list: 'false',
      keyword: opts.keyword || '',
      page: String(opts.page || 1),
      page_size: String(opts.size || 20),
      public_and_launch: '',
      statuses: 'all'
    });
    const json = await this.request('/api/courses/public?' + params.toString(), { label: '公开课列表' });
    const courses = (json.courses || []).map(normalizePublicCourse);
    return {
      courses: courses,
      total: json.total === undefined ? courses.length : Number(json.total),
      page: json.page === undefined ? Number(opts.page || 1) : Number(json.page),
      pageSize: json.page_size === undefined ? Number(opts.size || 20) : Number(json.page_size)
    };
  }

  async publicHighlights(limit) {
    const count = Math.max(1, Number(limit) || 12);
    const [hot, latest] = await Promise.all([
      this.requestOnce('/anonymous-api/courses/public/hot?limit=' + count, { label: '热门公开课' }),
      this.requestOnce('/anonymous-api/courses/public/latest?limit=' + Math.max(1, Math.min(count, 8)), { label: '最新公开课' })
    ]);
    return {
      hot: (hot.courses || []).map(normalizePublicCourse),
      latest: (latest.courses || []).map(normalizePublicCourse)
    };
  }

  async ping() {
    const data = await this.myCourses({ size: 1 });
    return Array.isArray(data.courses);
  }
}

module.exports = {
  LmsClient,
  LOGIN_URL,
  plainText,
  numberOrNull,
  normalizeCourse,
  normalizeTodo,
  normalizeBulletin,
  normalizeActivity,
  normalizeExam,
  normalizeScoreItem,
  normalizeScoreGroup,
  normalizePublicCourse,
  isActiveExam
};
