'use strict';

const VERSION = require('../package.json').version;

const FLAG_PATTERN = /^[a-z][a-z0-9-]*$/;
const TASK_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function invalidArg(message) {
  const error = new Error(message);
  error.rpcCode = -32602;
  return error;
}

// 工具参数统一在这里定义，schema 与运行时校验共用同一份元数据。
const PARAMS = {
  date: { type: 'string', description: '日期，格式 YYYY-MM-DD，默认今天' },
  week: { type: 'integer', minimum: 1, maximum: 30, description: '教学周次（1-30）' },
  term: { type: 'string', description: '学期代码，格式 YYYY-YYYY-1 或 YYYY-YYYY-2' },
  all: { type: 'boolean', description: '自动翻页获取全部结果' },
  courses: { type: 'boolean', description: '包含培养方案的课程清单' },
  months: { type: 'integer', minimum: 1, maximum: 12, description: '账单月份数，默认 6' },
  source: { type: 'string', enum: ['auto', 'bills', 'tx'], description: '账单来源，默认 auto' },
  from: { type: 'string', description: '开始日期 YYYY-MM-DD' },
  to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  txType: {
    type: 'string',
    enum: ['all', 'consumption', 'recharge', 'subsidy', 'transfer'],
    flag: 'type',
    description: '流水类型，默认 all'
  },
  page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
  size: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数' },
  names: { type: 'string', description: '字典名称，逗号分隔：merchant,station,txcode' },
  search: { type: 'string', description: '关键词搜索' },
  category: { type: 'string', description: '活动分类名称、代码或 ID' },
  time: { type: 'string', enum: ['upcoming', 'ongoing', 'past'], description: '活动时间范围' },
  semester: { type: 'string', enum: ['current'], description: '仅当前学期' },
  activityStatus: {
    type: 'string',
    enum: ['registered', 'waitlist', 'completed', 'all'],
    flag: 'status',
    description: '报名状态，默认 registered'
  },
  visitorStatus: {
    type: 'string',
    enum: ['pending', 'approved', 'rejected', 'cancelled', 'entered', 'left', 'expired', 'all'],
    flag: 'status',
    description: '访客状态，默认全部'
  },
  libType: {
    type: 'string',
    enum: ['all', 'chinese', 'foreign', 'trial'],
    flag: 'type',
    description: '数据库类型：全部 / 中文 / 外文 / 试用'
  },
  bookField: {
    type: 'string',
    enum: ['all', 'title', 'author', 'publisher', 'isbn', 'subject', 'classno', 'summary', 'pubdate', 'title-exact'],
    flag: 'field',
    description: '馆藏检索字段，默认 all'
  },
  month: { type: 'string', description: '月份，格式 YYYY-MM' },
  start: { type: 'string', description: '开始日期 YYYY-MM-DD' },
  end: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  id: { type: 'string', description: '资源 ID' },
  course: { type: 'string', description: '课程 ID 或名称关键词' },
  msgId: { type: 'string', flag: 'msg-id', description: '消息 ID（与收件箱 ID 不同时使用）' },
  app: { type: 'string', description: '应用名称或 ID' },
  filter: { type: 'string', enum: ['all', 'unread', 'collected'], description: '全部 / 未读 / 收藏' },
  column: { type: 'string', description: '公告栏目名称或 ID' },
  folder: { type: 'string', description: '邮箱文件夹名称或 ID，如 inbox、sent、1' },
  unread: { type: 'boolean', description: '仅看未读' },
  keyword: { type: 'string', description: '搜索关键词' },
  room: { type: 'string', description: '教室名称关键词，如 一教104、48教512' },
  building: { type: 'string', description: '楼栋或分组关键词，如 一教、48教、立德楼' },
  period: { type: 'string', description: '节次，如 5、5-8、5,6,7' },
  netPayType: {
    type: 'string',
    enum: ['all', 'account', 'product', 'package'],
    flag: 'type',
    description: '缴费记录类型：全部 / 账户充值 / 产品充值 / 套餐购买'
  },
  floor: { type: 'string', description: '楼层或区域关键词，如 2、3F、五层、自习' },
  venue: { type: 'string', description: '空间场馆名称，默认 图书馆；传 all 查全部场馆' },
  spaceType: { type: 'string', flag: 'type', description: '空间类型关键词，如 研讨间、视听间、静音舱' },
  free: { type: 'boolean', description: '仅显示当前有可预约时段的空间' },
  seatRecordType: {
    type: 'string',
    enum: ['all', 'current', 'history', 'breach'],
    flag: 'type',
    description: '座位记录类型：全部 / 当前与最近 / 历史 / 违约'
  },
  spaceRecordType: {
    type: 'string',
    enum: ['all', 'reservations', 'breach', 'black'],
    flag: 'type',
    description: '空间记录类型：全部 / 预约记录 / 违约 / 黑名单'
  },
  taskId: { type: 'string', description: '认证任务 ID（由 login / mail-auth / net-start 返回）' },
  wait: { type: 'boolean', description: '是否长轮询等待扫码状态变化（默认 true）' },
  timeout: { type: 'integer', minimum: 1000, maximum: 55000, description: '长轮询单次等待毫秒数（默认 25000）' },
  code: { type: 'string', description: '6 位邮箱短信验证码' },
  username: { type: 'string', description: '校园网账号/学工号（可选，默认使用本地配置）' },
  password: { type: 'string', description: '校园网密码（仅通过 POST 请求体提交；如不愿在对话中输入密码可在本机运行 cuc net login --web）' },
  verifyCode: { type: 'string', description: '校园网图形验证码' },
  smsCode: { type: 'string', description: '校园网短信验证码' },
  profile: { type: 'string', description: '指定用户配置文件名（可选，默认使用当前激活配置）' },
  name: { type: 'string', description: '用户配置文件名（字母、数字、下划线或连字符，1-64 位）' }
};

const TOOLS = [
  {
    name: 'cuc_status',
    description: '检查统一认证与课表、教务、校园卡、活动平台、消息中心、访客门户的会话是否有效；只返回会话可用性，不返回登录用户名。',
    path: ['status']
  },
  {
    name: 'cuc_auth',
    description: '统一认证及独立子站点认证与注销。主统一认证：login（微信扫码，返回二维码与 taskId）、poll（长轮询扫码结果，需要 taskId，可选 wait、timeout）、cancel（取消扫码，需要 taskId）、logout（退出统一认证）；馆藏 OPAC：opac-auth、opac-logout；校内邮箱：mail-auth（先试统一认证直连，若需短信则发送验证码并返回 taskId）、mail-sms（需要 taskId 与 code）、mail-logout；校园网：net-start（返回图形验证码与 taskId）、net-submit（需要 taskId、password、verifyCode，可选 username）、net-sms（需要 taskId 与 smsCode）、net-cancel（需要 taskId）、net-logout。',
    auth: true,
    actions: {
      login: {},
      poll: { taskId: true, wait: 'wait', timeout: 'timeout' },
      cancel: { taskId: true },
      logout: {},
      'opac-auth': {},
      'opac-logout': {},
      'mail-auth': {},
      'mail-sms': { taskId: true, code: true },
      'mail-logout': {},
      'net-start': {},
      'net-submit': { taskId: true, username: 'username', password: true, verifyCode: true },
      'net-sms': { taskId: true, smsCode: true },
      'net-cancel': { taskId: true },
      'net-logout': {}
    }
  },
  {
    name: 'cuc_profile',
    description: '多用户配置管理。action：list（列出所有用户配置与登录态摘要）、current（查看当前激活配置）、create（创建新配置，需要 name）、use（切换默认激活配置，需要 name）、delete（删除配置，需要 name）。',
    profileManage: true,
    actions: {
      list: {},
      current: {},
      create: { name: true },
      use: { name: true },
      delete: { name: true }
    }
  },
  {
    name: 'cuc_timetable',
    description: '课表查询。action：current（当前学期与教学周）、today（当天课程，可选 date）、week（本周、指定周或整学期，可选 week、term、all）、terms（学期列表）、periods（节次时间，可选 term）、adjust（调课/停课/补课，可选 term、week）、unscheduled（未排课，可选 term）。',
    path: ['tt'],
    actions: {
      current: {},
      today: { date: 'date' },
      week: { week: 'week', term: 'term', all: 'all' },
      terms: {},
      periods: { term: 'term' },
      adjust: { term: 'term', week: 'week' },
      unscheduled: { term: 'term' }
    }
  },
  {
    name: 'cuc_jw',
    description: '教务（bkjw.cuc.edu.cn）只读查询。action：exams（考试安排，可选 term）、scores（成绩，可选 term）、progress（学业完成度）、plan（培养方案，可选 courses 附带课程清单）、profile（学籍信息，默认脱敏且只返回必要字段）。学期代码格式 YYYY-YYYY-1 或 YYYY-YYYY-2。',
    path: ['jw'],
    actions: {
      exams: { term: 'term' },
      scores: { term: 'term' },
      progress: {},
      plan: { courses: 'courses' },
      profile: {}
    }
  },
  {
    name: 'cuc_card',
    description: '校园卡只读查询。action：balance（余额与卡状态）、bills（近 N 月账单，可选 months、source）、tx（个人流水，可选 from、to、type、page、size、all）、dict（商户/站点/交易码字典，可选 names）。',
    path: ['card'],
    actions: {
      balance: {},
      bills: { months: 'months', source: 'source' },
      tx: { from: 'from', to: 'to', type: 'txType', page: 'page', size: 'size', all: 'all' },
      dict: { names: 'names' }
    }
  },
  {
    name: 'cuc_activity',
    description: '活动平台查询。action：list（活动列表，可选 search、category、time、semester、page、size、all）、home（推荐与统计）、show（活动详情，需要 id）、categories（分类）、my（我的报名，可选 status、page、size）、favorites（想看）、tickets（票券）、calendar（日历，可选 month，或同时传 start 与 end）。',
    path: ['activity'],
    actions: {
      list: {
        search: 'search',
        category: 'category',
        time: 'time',
        semester: 'semester',
        page: 'page',
        size: 'size',
        all: 'all'
      },
      home: {},
      show: { id: true },
      categories: {},
      my: { status: 'activityStatus', page: 'page', size: 'size' },
      favorites: {},
      tickets: {},
      calendar: { month: 'month', start: 'start', end: 'end' }
    }
  },
  {
    name: 'cuc_message',
    description: '消息中心查询。action：list（消息列表，可选 app、filter、search、page、size、all）、show（消息详情，需要 id，可选 msgId、app）、apps（应用与未读数，可选 search）。',
    path: ['msg'],
    actions: {
      list: { app: 'app', filter: 'filter', search: 'search', page: 'page', size: 'size', all: 'all' },
      show: { id: true, msgId: 'msgId', app: 'app' },
      apps: { search: 'search' }
    }
  },
  {
    name: 'cuc_notice',
    description: '全校官方校园公告查询（i.cuc.edu.cn/qljggfw）。action：list（公告列表，可选 column、search、unread、page、size、all）、show（公告详情与正文附件，需要 id）、columns（公告栏目列表）。',
    path: ['notice'],
    actions: {
      list: { column: 'column', search: 'search', unread: 'unread', page: 'page', size: 'size', all: 'all' },
      show: { id: true },
      columns: {}
    }
  },
  {
    name: 'cuc_portal',
    description: '信息门户聚合查询（i.cuc.edu.cn）。action：summary（门户概览：身份、待办、日程与最新公告）、todo（门户行政待办与畅课作业待办）、schedule（门户日程与 1~12 节次时间配置）、services（校内服务目录与常用电话入口，可选 search、category）、profile（门户身份与组织归属，个人字段默认脱敏）。',
    path: ['portal'],
    actions: {
      summary: {},
      todo: {},
      schedule: {},
      services: { search: 'search', category: 'category' },
      profile: {}
    }
  },
  {
    name: 'cuc_visitor',
    description: '访客门户查询。action：my（预约到访本人的访客，可选 status、keyword、from、to、page、size、all）、pending（待审核）、show（预约详情，需要 id）、info（邀请权限与名额）。访客姓名、手机号、证件号、车牌与被访人信息默认脱敏。',
    path: ['visitor'],
    actions: {
      my: {
        status: 'visitorStatus',
        keyword: 'keyword',
        from: 'from',
        to: 'to',
        page: 'page',
        size: 'size',
        all: 'all'
      },
      pending: {},
      show: { id: true },
      info: {}
    }
  },
  {
    name: 'cuc_lms',
    description: '畅课（courses.cuc.edu.cn）只读查询。action：courses（我的课程，可选 term、page、size）、todo（待办，可选 course）、notices（课程公告，可选 course、size）、notice（公告正文，需要 course 与 id）、scores（成绩，可选 course）、exams（考试，可选 course、all）、course（课程详情，需要 id，可选 size）、public（公开课，可选 search、page、size）。course 参数可以是课程 ID 或名称关键词。',
    path: ['lms'],
    actions: {
      courses: { term: 'term', page: 'page', size: 'size' },
      todo: { course: 'course' },
      notices: { course: 'course', size: 'size' },
      notice: { course: true, id: true },
      scores: { course: 'course' },
      exams: { course: 'course', all: 'all' },
      course: { id: true, size: 'size' },
      public: { search: 'search', page: 'page', size: 'size' }
    }
  },
  {
    name: 'cuc_library',
    description: '图书馆（ilib.cuc.edu.cn）只读查询。action：status（实时在馆人数、座位预约、馆内温度、未读消息）、db（数据库导航，可选 type、search、page、size；传 id 时查看单个数据库详情与访问入口）、news（图书馆新闻资讯，可选 page、size）。无需登录。',
    path: ['lib'],
    actions: {
      status: {},
      db: { id: 'id', type: 'libType', search: 'search', page: 'page', size: 'size' },
      news: { page: 'page', size: 'size' }
    }
  },
  {
    name: 'cuc_library_book',
    description: '图书馆馆藏检索（lib.cuc.edu.cn 汇文 OPAC）。action：search（关键词检索，需要 keyword，可选 field、page、size）、show（书目详情与馆藏，需要 id）。馆藏检索 Cookie 失效时会自动在后台无头刷新；失败时可运行 cuc lib book auth --show 排查。',
    path: ['lib', 'book'],
    actions: {
      search: { keyword: true, field: 'bookField', page: 'page', size: 'size' },
      show: { id: true }
    }
  },
  {
    name: 'cuc_library_seat',
    description: '图书馆座位预约只读查询（wxlib.cuc.edu.cn，复用统一认证）。action：list（各楼层/区域实时空座，可选 date、floor）、my（本人座位预约与违约记录，可选 type、page、size）。',
    path: ['lib', 'seats'],
    actions: {
      list: { date: 'date', floor: 'floor' },
      my: { type: 'seatRecordType', page: 'page', size: 'size' }
    }
  },
  {
    name: 'cuc_library_space',
    description: '图书馆空间预约只读查询（rc.cuc.edu.cn，复用统一认证）。action：list（研讨间/视听间/静音舱可预约时段，可选 date、venue、type、room、free）、my（本人空间预约、违约与黑名单记录，可选 type、page、size）。',
    path: ['lib', 'spaces'],
    actions: {
      list: { date: 'date', venue: 'venue', type: 'spaceType', room: 'room', free: 'free' },
      my: { type: 'spaceRecordType', page: 'page', size: 'size' }
    }
  },
  {
    name: 'cuc_room',
    description: '空闲教室查询（workflow.cuc.edu.cn 教室借用预约系统，仅立德楼1教与博学楼48教）。action：free（列出所选时段空闲的教室，可选 date、building、period、room）、show（指定教室各节次状态，需要 room，可选 date、period）。状态含空闲、未开放、已过期、已约满；不包含课程名称。',
    path: ['room'],
    actions: {
      free: { date: 'date', building: 'building', period: 'period', room: 'room' },
      show: { room: true, date: 'date', period: 'period' }
    }
  },
  {
    name: 'cuc_net',
    description: '校园网自助平台只读查询（inet.cuc.edu.cn）。action：status（账户概览、在线设备与产品套餐）、devices（在线设备）、profile（个人资料与有效流量包）、mac（无感知认证开关与已授权设备）、packages（当前流量与可订购套餐）、suspension（报停状态与记录）、auth-log（认证日志，可选 from、to、page、size、all）、detail-log（上网明细，可选 from、to、page、size、all）、pay-log（缴费清单，可选 from、to、type、page、size、all）。个人学工号、姓名、手机号、邮箱与 MAC 默认脱敏。',
    path: ['net'],
    actions: {
      status: {},
      devices: {},
      profile: {},
      mac: {},
      packages: {},
      suspension: {},
      'auth-log': { from: 'from', to: 'to', page: 'page', size: 'size', all: 'all' },
      'detail-log': { from: 'from', to: 'to', page: 'page', size: 'size', all: 'all' },
      'pay-log': { from: 'from', to: 'to', type: 'netPayType', page: 'page', size: 'size', all: 'all' }
    }
  },
  {
    name: 'cuc_mail',
    description: '校内邮箱只读查询（mail.cuc.edu.cn / 网易企业邮）。action：status（邮箱认证状态）、unread（未读邮件数与文件夹统计）、folders（文件夹列表）、list（邮件列表，默认收件箱，可选 folder、unread、search、page、size、all）、show（只读邮件正文与附件，需要 id，不会标记已读）。学工号邮箱与收件人默认脱敏。',
    path: ['mail'],
    actions: {
      status: {},
      unread: {},
      folders: {},
      list: { folder: 'folder', unread: 'unread', search: 'search', page: 'page', size: 'size', all: 'all' },
      show: { id: true }
    }
  },
  {
    name: 'cuc_request',
    description: '高级用法：直接调用 cuc-server 的只读接口。path 例如 /tt/today；query 使用 CLI 选项名，例如 {"date":"2026-10-24"}。仅支持服务端放行的只读命令。',
    raw: true
  }
];

const TOOL_MAP = new Map(TOOLS.map(function (tool) { return [tool.name, tool]; }));

function buildSchema(tool, options) {
  const multiTenant = Boolean(options && options.multiTenant);
  if (tool.raw) {
    const rawProps = {
      path: { type: 'string', description: '接口路径，例如 /tt/today' },
      query: {
        type: 'object',
        description: '查询参数，键名使用 CLI 选项名，例如 {"date":"2026-10-24"}',
        additionalProperties: { type: ['string', 'number', 'boolean'] }
      }
    };
    if (!multiTenant) rawProps.profile = PARAMS.profile;
    return {
      type: 'object',
      properties: rawProps,
      required: ['path'],
      additionalProperties: false
    };
  }

  if (!tool.actions) {
    const props = multiTenant ? {} : { profile: PARAMS.profile };
    return { type: 'object', properties: props, additionalProperties: false };
  }

  const properties = {
    action: { type: 'string', enum: Object.keys(tool.actions), description: '子命令' }
  };
  const added = new Set();
  Object.keys(tool.actions).forEach(function (action) {
    const spec = tool.actions[action];
    Object.keys(spec).forEach(function (argName) {
      if (added.has(argName)) return;
      added.add(argName);
      const paramKey = spec[argName] === true ? argName : spec[argName];
      const property = Object.assign({}, PARAMS[paramKey]);
      delete property.flag;
      properties[argName] = property;
    });
  });
  if (!tool.profileManage && !multiTenant) {
    properties.profile = PARAMS.profile;
  }

  return { type: 'object', properties: properties, required: ['action'], additionalProperties: false };
}

function listTools(options) {
  const multiTenant = Boolean(options && options.multiTenant);
  return TOOLS.filter(function (tool) {
    return !multiTenant || (!tool.profileManage && !tool.raw && !tool.auth);
  }).map(function (tool) {
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: buildSchema(tool, options)
    };
  });
}

function validateValue(name, def, value) {
  if (def.type === 'boolean') {
    if (typeof value === 'boolean') return value ? true : undefined;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return undefined;
    throw invalidArg(name + ' 应为布尔值');
  }

  if (def.type === 'integer') {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(number)) throw invalidArg(name + ' 应为整数');
    if (def.minimum !== undefined && number < def.minimum) throw invalidArg(name + ' 不能小于 ' + def.minimum);
    if (def.maximum !== undefined && number > def.maximum) throw invalidArg(name + ' 不能大于 ' + def.maximum);
    return number;
  }

  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string') throw invalidArg(name + ' 应为字符串');
  if (def.enum && def.enum.indexOf(text) === -1) throw invalidArg(name + ' 应为：' + def.enum.join(' / '));
  return text;
}

function validateProfileValue(value) {
  if (typeof value !== 'string' || !PROFILE_PATTERN.test(value)) {
    throw invalidArg('profile 格式非法（仅支持字母、数字、下划线和连字符，1-64 位，且需以字母或数字开头）');
  }
  return value;
}

function buildRawRequest(input) {
  if (typeof input.path !== 'string' || !/^\/[A-Za-z0-9_\/-]*$/.test(input.path) || input.path.indexOf('..') !== -1) {
    throw invalidArg('path 必须是以 / 开头的只读接口路径，例如 /tt/today');
  }
  const extra = Object.keys(input).filter(function (key) {
    return key !== 'path' && key !== 'query' && key !== 'profile';
  });
  if (extra.length) throw invalidArg('cuc_request 不支持参数：' + extra.join(', '));

  const query = {};
  if (input.query !== undefined && input.query !== null) {
    if (typeof input.query !== 'object' || Array.isArray(input.query)) throw invalidArg('query 必须是对象');
    Object.keys(input.query).forEach(function (key) {
      if (!FLAG_PATTERN.test(key)) throw invalidArg('非法查询参数：' + key);
      const value = input.query[key];
      if (value === undefined || value === null || value === '') return;
      if (['string', 'number', 'boolean'].indexOf(typeof value) === -1) {
        throw invalidArg('查询参数 ' + key + ' 必须是字符串、数字或布尔值');
      }
      query[key] = value;
    });
  }
  if (input.profile !== undefined && input.profile !== null && input.profile !== '') {
    query.profile = validateProfileValue(input.profile);
  }
  return { path: input.path, query: query };
}

function buildProfileRequest(action, query) {
  if (action === 'list' || action === 'current') {
    return { method: 'GET', path: '/profiles', query: {} };
  }
  const name = validateProfileValue(query.name);
  if (action === 'create') {
    return { method: 'POST', path: '/profiles', query: {}, body: { name: name } };
  }
  if (action === 'use') {
    return { method: 'POST', path: '/profiles/use', query: {}, body: { name: name } };
  }
  return { method: 'DELETE', path: '/profiles/' + name, query: {} };
}

function buildAuthRequest(action, query, rawInput) {
  if (action === 'login') {
    return { method: 'POST', path: '/auth/login/wechat', query: {} };
  }
  if (action === 'logout') {
    return { method: 'POST', path: '/auth/logout', query: {} };
  }
  if (action === 'opac-auth') {
    return { method: 'POST', path: '/auth/lib/book', query: {} };
  }
  if (action === 'opac-logout') {
    return { method: 'POST', path: '/auth/lib/book/logout', query: {} };
  }
  if (action === 'mail-auth') {
    return { method: 'POST', path: '/auth/mail', query: {} };
  }
  if (action === 'mail-logout') {
    return { method: 'POST', path: '/auth/mail/logout', query: {} };
  }
  if (action === 'net-start') {
    return { method: 'POST', path: '/auth/net', query: {} };
  }
  if (action === 'net-logout') {
    return { method: 'POST', path: '/auth/net/logout', query: {} };
  }

  const taskId = query.taskId;
  if (!TASK_ID_PATTERN.test(taskId)) {
    throw invalidArg('taskId 格式非法');
  }

  if (action === 'cancel') {
    return { method: 'DELETE', path: '/auth/login/wechat/' + taskId, query: {} };
  }
  if (action === 'mail-sms') {
    return {
      method: 'POST',
      path: '/auth/mail/' + taskId + '/sms',
      query: {},
      body: { code: query.code }
    };
  }
  if (action === 'net-submit') {
    const body = { password: query.password, verifyCode: query.verifyCode };
    if (query.username !== undefined) body.username = query.username;
    return {
      method: 'POST',
      path: '/auth/net/' + taskId + '/submit',
      query: {},
      body: body
    };
  }
  if (action === 'net-sms') {
    return {
      method: 'POST',
      path: '/auth/net/' + taskId + '/sms',
      query: {},
      body: { smsCode: query.smsCode }
    };
  }
  if (action === 'net-cancel') {
    return { method: 'DELETE', path: '/auth/net/' + taskId, query: {} };
  }

  const pollQuery = {};
  if (rawInput.wait === undefined || rawInput.wait === null || rawInput.wait === '') {
    pollQuery.wait = true;
  } else if (query.wait) {
    pollQuery.wait = true;
  }
  if (query.timeout !== undefined) {
    pollQuery.timeout = query.timeout;
  }
  return { method: 'GET', path: '/auth/login/wechat/' + taskId, query: pollQuery };
}

function buildRequest(name, args, options) {
  const multiTenant = Boolean(options && options.multiTenant);
  const tool = TOOL_MAP.get(name);
  if (!tool) throw invalidArg('未知工具：' + name);
  if (multiTenant && (tool.profileManage || tool.raw || tool.auth)) {
    throw invalidArg('多租户模式下禁用工具：' + name);
  }

  let input;
  if (args === undefined || args === null) input = {};
  else if (typeof args !== 'object' || Array.isArray(args)) throw invalidArg('arguments 必须是对象');
  else input = args;

  if (multiTenant && input.profile !== undefined && input.profile !== null && input.profile !== '') {
    throw invalidArg('多租户模式下不允许通过工具参数指定 profile');
  }

  if (tool.raw) return buildRawRequest(input);

  const path = (tool.auth || tool.profileManage) ? [] : tool.path.slice();
  const query = {};

  if (!tool.actions) {
    const extraKeys = Object.keys(input).filter(function (key) { return key !== 'profile'; });
    if (extraKeys.length) throw invalidArg(tool.name + ' 不接受参数');
    if (input.profile !== undefined && input.profile !== null && input.profile !== '') {
      query.profile = validateProfileValue(input.profile);
    }
    return { path: '/' + path.join('/'), query: query };
  }

  let profile = null;
  if (!tool.profileManage && input.profile !== undefined && input.profile !== null && input.profile !== '') {
    profile = validateProfileValue(input.profile);
  }

  const action = input.action;
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(tool.actions, action)) {
    throw invalidArg('action 应为：' + Object.keys(tool.actions).join(' / '));
  }
  if (!tool.auth && !tool.profileManage) path.push(action);

  const spec = tool.actions[action];
  Object.keys(input).forEach(function (key) {
    if (key === 'action' || (!tool.profileManage && key === 'profile')) return;
    if (!Object.prototype.hasOwnProperty.call(spec, key)) {
      throw invalidArg('action=' + action + ' 不支持参数 ' + key);
    }
  });

  Object.keys(spec).forEach(function (argName) {
    const meta = spec[argName];
    const required = meta === true;
    const paramKey = required ? argName : meta;
    const def = PARAMS[paramKey];
    const value = input[argName];
    if (value === undefined || value === null || value === '') {
      if (required) throw invalidArg('action=' + action + ' 需要参数 ' + argName);
      return;
    }
    const normalized = validateValue(argName, def, value);
    if (normalized === undefined) return;
    query[def.flag || argName] = normalized;
  });

  if (tool.profileManage) return buildProfileRequest(action, query);

  if (tool.auth) {
    const authSpec = buildAuthRequest(action, query, input);
    if (profile) {
      authSpec.query = Object.assign({}, authSpec.query || {}, { profile: profile });
    }
    return authSpec;
  }

  if (profile) query.profile = profile;
  return { path: '/' + path.join('/'), query: query };
}

module.exports = {
  VERSION,
  listTools,
  buildRequest
};
