'use strict';

const { HttpClient, isLoginHtml, tryParseJson, parseJsonBody } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { isSsoUrl } = require('./util');
const { textOrNull } = require('./normalize/common');
const {
  normalizeLmsCourse,
  normalizeLmsSemester,
  normalizeLmsModule,
  normalizeLmsTodo,
  normalizeLmsBulletin,
  normalizeLmsActivity,
  normalizeLmsExam,
  normalizeLmsScore,
  normalizeLmsScoreItem,
  normalizeLmsScoreGroup,
  normalizeLmsVideoScore,
  normalizeLmsPublicCourse
} = require('./normalize/lms');

const ORIGIN = 'https://courses.cuc.edu.cn';
const LOGIN_URL = ORIGIN + '/login?next=/user/index';
const LOGIN_MESSAGE = '畅课会话需要统一认证登录，请运行 cuc login 或 cuc login --web';
const JSON_HEADERS = { Accept: 'application/json, text/plain, */*' };

function coursePath(id, suffix) {
  return '/api/courses/' + encodeURIComponent(id) + (suffix || '');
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
    this.allCoursesPromise = null;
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
      const failure = tryParseJson(text);
      const message = failure === undefined ? '' : errorMessage(failure);
      throw new CUCError(CODES.UPSTREAM_ERROR, message || ('畅课接口返回 HTTP ' + response.status));
    }
    const json = parseJsonBody(text, { label: '畅课接口' });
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
    const courses = (json.courses || []).map(normalizeLmsCourse);
    return {
      courses: courses,
      total: json.total === undefined ? courses.length : Number(json.total),
      page: json.page === undefined ? body.page : Number(json.page),
      pageSize: json.page_size === undefined ? body.page_size : Number(json.page_size)
    };
  }

  // 课程关键词解析、逐课聚合与详情合并都要完整课程表，同一次运行只取一次。
  allCourses() {
    if (!this.allCoursesPromise) {
      this.allCoursesPromise = this.myCourses({ size: 100 })
        .then(function (data) { return data.courses; })
        .catch((error) => {
          this.allCoursesPromise = null;
          throw error;
        });
    }
    return this.allCoursesPromise;
  }

  async semesters(options) {
    const opts = options || {};
    const json = await this.request('/api/my-semesters-all', { label: '学期列表' });
    const semesters = (json.semesters || []).map(normalizeLmsSemester);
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
      items: (json.todo_list || []).map(normalizeLmsTodo).sort(function (a, b) {
        if (!a.endTime && !b.endTime) return 0;
        if (!a.endTime) return 1;
        if (!b.endTime) return -1;
        return a.endTime.localeCompare(b.endTime);
      })
    };
  }

  async course(id) {
    const json = await this.request(coursePath(id), { label: '课程详情' });
    return normalizeLmsCourse(json);
  }

  async modules(courseId) {
    const json = await this.request(coursePath(courseId, '/modules'), { label: '课程章节' });
    return (json.modules || []).map(normalizeLmsModule).sort(function (a, b) { return a.sort - b.sort; });
  }

  async bulletins(courseId) {
    const json = await this.request(coursePath(courseId, '/bulletins'), { label: '课程公告' });
    return (json.bulletins || []).map(normalizeLmsBulletin);
  }

  async bulletin(courseId, bulletinId) {
    const json = await this.request(
      coursePath(courseId, '/bulletins/' + encodeURIComponent(bulletinId)),
      { label: '公告详情' }
    );
    return normalizeLmsBulletin(json);
  }

  async activities(courseId, options) {
    const opts = options || {};
    const query = '?page=' + (opts.page || 1) + '&page_size=' + (opts.size || 100);
    const json = await this.request(coursePath(courseId, '/activities' + query), { label: '课程活动' });
    return (json.activities || []).map(normalizeLmsActivity);
  }

  async exams(courseId) {
    const json = await this.request(coursePath(courseId, '/exams'), { label: '课程考试' });
    return (json.exams || []).map(normalizeLmsExam);
  }

  async score(courseId) {
    const json = await this.request('/api/course/' + encodeURIComponent(courseId) + '/score', { label: '课程成绩' });
    return normalizeLmsScore(json);
  }

  async scoreItems(courseId) {
    const json = await this.request(coursePath(courseId, '/score-items'), { label: '成绩项' });
    return (json.items || []).map(normalizeLmsScoreItem);
  }

  async scoreGroups(courseId) {
    const json = await this.request(coursePath(courseId, '/student/score-item-groups'), { label: '成绩分组' });
    return (json.items || []).map(normalizeLmsScoreGroup);
  }

  async videoScore(courseId) {
    const json = await this.request('/api/course/' + encodeURIComponent(courseId) + '/online-video-completeness/score', { label: '视频进度' });
    return normalizeLmsVideoScore(json);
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
    const courses = (json.courses || []).map(normalizeLmsPublicCourse);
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
      hot: (hot.courses || []).map(normalizeLmsPublicCourse),
      latest: (latest.courses || []).map(normalizeLmsPublicCourse)
    };
  }

  async ping() {
    const data = await this.myCourses({ size: 1 });
    return Array.isArray(data.courses);
  }
}

module.exports = { LmsClient, isActiveExam };
