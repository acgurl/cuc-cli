'use strict';

const Out = require('./output');
const privacy = require('./privacy');
const store = require('./store');
const { CUCError, CODES, exitCodeFor } = require('./errors');
const { handleLogin, handleLogout, handleStatus } = require('./commands/auth');
const { handleProfile, PROFILE_USAGE } = require('./commands/profile');
const { handleTimetable } = require('./commands/timetable');
const { handleJw, JW_USAGE } = require('./commands/jw');
const { handleCard } = require('./commands/card');
const { handleActivity } = require('./commands/activity');
const { handleMessage } = require('./commands/message');
const { handleNotice, NOTICE_USAGE } = require('./commands/notice');
const { handlePortal, PORTAL_USAGE } = require('./commands/portal');
const { handleVisitor } = require('./commands/visitor');
const { handleLms, LMS_USAGE } = require('./commands/lms');
const { handleLibrary, LIBRARY_USAGE } = require('./commands/library');
const { handleRoom, ROOM_USAGE } = require('./commands/room');
const { handleLab, LAB_USAGE } = require('./commands/lab');
const { handleNet, NET_USAGE } = require('./commands/net');
const { handleMail, MAIL_USAGE } = require('./commands/mail');
const { handleMcp, MCP_USAGE } = require('./commands/mcp');
const { handleSkill, SKILL_USAGE } = require('./commands/skill');
const { handleQrcode, QRCODE_USAGE } = require('./commands/qrcode');
const { BOOLEAN_FLAGS } = require('./flags');
const { version: VERSION } = require('../package.json');

function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '--version' || arg === '-v') {
      flags.version = true;
      continue;
    }
    if (arg === '-d') {
      flags.background = true;
      continue;
    }
    if (arg === '-p') {
      const next = argv[i + 1];
      if (next === undefined || next.charAt(0) === '-') {
        throw new CUCError(CODES.INVALID_PARAM, '选项 -p 缺少值');
      }
      flags.profile = next;
      i++;
      continue;
    }
    if (arg.indexOf('--') === 0) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      const name = arg.slice(2);
      if (BOOLEAN_FLAGS.has(name)) {
        flags[name] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.charAt(0) === '-') {
        throw new CUCError(CODES.INVALID_PARAM, '选项 --' + name + ' 缺少值');
      }
      flags[name] = next;
      i++;
      continue;
    }
    positionals.push(arg);
  }
  return { flags: flags, positionals: positionals };
}

function helpText() {
  return [
    '中国传媒大学 i.cuc 命令行客户端',
    '',
    '用法：cuc <命令> [选项]',
    '',
    '登录',
    '  cuc login [--open]             微信扫码登录（默认，终端直接显示二维码，--open 同时打开图片）',
    '  cuc login --web [--headless|--show] [--cdp-url URL] [--no-open] [--keep]',
    '                                 浏览器登录（支持滑块/短信验证；无桌面/Termux 自动无头并调起默认浏览器）',
    '  cuc login --password [--user 学号] [--password-stdin]',
    '                                 密码登录（新设备可能触发滑块/二次验证，建议优先扫码或 --web）',
    '  cuc logout                     清除本地会话',
    '  cuc status                     查看登录状态',
    '',
    '多用户配置',
    ...PROFILE_USAGE,
    '',
    '课表',
    '  cuc tt current                 当前学期、教学周、学生信息',
    '  cuc tt today [--date DATE]     指定日期（默认今天）的课程',
    '  cuc tt week [--week N|--all]   本周或指定周课程，--all 为整学期',
    '  cuc tt terms                   学期列表',
    '  cuc tt periods [--term CODE]   节次时间与作息配置',
    '  cuc tt adjust [--term CODE] [--week N]   调课 / 停课 / 补课',
    '  cuc tt unscheduled [--term CODE]          未排课课程',
    '',
    '教务（bkjw.cuc.edu.cn）',
    ...JW_USAGE,
    '',
    '校园卡',
    '  cuc card balance               余额与卡状态',
    '  cuc card bills [--months N] [--source auto|bills|tx]',
    '                                近 N 个月账单（默认 6）；上游为空时自动按流水汇总',
    '  cuc card tx [--from DATE] [--to DATE] [--type TYPE] [--size N] [--page N]',
    '                                个人流水；默认自动翻页取全部，--page 只取单页',
    '                                TYPE：all/consumption/recharge/subsidy/transfer',
    '  cuc card dict [--names NAMES]  商户/站点/交易码字典（默认全部）',
    '',
    '活动平台',
    '  cuc activity list [--search TEXT] [--category NAME|ID] [--time upcoming|ongoing|past]',
    '                    [--semester current] [--page N] [--size N] [--all]',
    '  cuc activity home              推荐、近期与进行中的活动',
    '  cuc activity show ID           活动详情（含场次与正文）',
    '  cuc activity categories        活动分类',
    '  cuc activity my [--status registered|waitlist|completed|all] [--page N] [--size N]',
    '  cuc activity favorites         想看列表',
    '  cuc activity tickets           我的票券',
    '  cuc activity calendar [--month YYYY-MM] [--start DATE --end DATE]',
    '',
    '消息中心',
    '  cuc msg list [--app NAME|ID] [--filter all|unread|collected] [--search TEXT]',
    '               [--page N] [--size N] [--all]',
    '  cuc msg show ID [--msg-id MSGID] [--app NAME|ID]',
    '  cuc msg apps [--search TEXT]',
    '',
    '校园公告（i.cuc.edu.cn）',
    ...NOTICE_USAGE,
    '',
    '信息门户（i.cuc.edu.cn）',
    ...PORTAL_USAGE,
    '',
    '访客门户',
    '  cuc visitor my [--status NAME|ID] [--keyword TEXT] [--from DATE] [--to DATE]',
    '                 [--page N] [--size N] [--all]',
    '  cuc visitor pending            待审核的访客预约',
    '  cuc visitor show ID            访客预约详情',
    '  cuc visitor info               邀请权限、车辆与名额限制',
    '',
    '畅课（courses.cuc.edu.cn）',
    ...LMS_USAGE,
    '',
    '图书馆（ilib.cuc.edu.cn）',
    ...LIBRARY_USAGE,
    '',
    '空闲教室（workflow.cuc.edu.cn）',
    ...ROOM_USAGE,
    '',
    '实验室开放预约（lemdsys.cuc.edu.cn）',
    ...LAB_USAGE,
    '',
    '校园网（inet.cuc.edu.cn）',
    ...NET_USAGE,
    '',
    '校内邮箱（mail.cuc.edu.cn / 网易企业邮）',
    ...MAIL_USAGE,
    '',
    '校园身份二维码（sso.cuc.edu.cn）',
    ...QRCODE_USAGE,
    '',
    'Agent Skill',
    ...SKILL_USAGE,
    '',
    'MCP 服务',
    ...MCP_USAGE,
    '',
    '通用选项',
    '  -p, --profile <名称>           指定本次命令使用的用户配置（默认当前激活配置）',
    '  --json                         输出 JSON（个人身份字段默认脱敏）',
    '  --no-color                     关闭颜色',
    '  --show-pii                     在本地终端显示脱敏字段原文（HTTP/MCP 不生效）',
    '  -h, --help                     显示帮助',
    '  -v, --version                  显示版本',
    '',
    '环境变量',
    '  CUC_CLI_HOME   配置与会话目录（默认 ~/.cuc-cli）',
    '  CUC_PROFILE    指定默认使用的用户配置名',
    '  CUC_USERNAME   登录用户名',
    '  CUC_PASSWORD   密码（非交互环境）',
    '  CUC_BROWSER    浏览器可执行文件路径',
    '  CUC_CDP_URL    复用的浏览器远程调试地址（如 http://127.0.0.1:9222 或 ws://...）',
    '  CUC_CDP_PORT   自动探测的本机调试端口（默认 9222，设为 0 关闭）',
    '  CUC_SHOW_PII   设为 1 时在本地终端显示原文，等同 --show-pii',
    '',
    '学期代码格式：YYYY-YYYY-1 / YYYY-YYYY-2'
  ].join('\n') + '\n';
}

// 总帮助是摘要、子命令帮助是细节，两者用途不同；新增命令时需同步更新 helpText。
const COMMANDS = {
  login: function (positionals, flags) { return handleLogin(flags); },
  logout: function () { return handleLogout(); },
  status: function (positionals, flags) { return handleStatus(flags); },
  profile: function (positionals, flags) { return handleProfile(positionals, flags); },
  profiles: function (positionals, flags) { return handleProfile(positionals, flags); },
  tt: function (positionals, flags) { return handleTimetable(positionals, flags); },
  timetable: function (positionals, flags) { return handleTimetable(positionals, flags); },
  jw: function (positionals, flags) { return handleJw(positionals, flags); },
  card: function (positionals, flags) { return handleCard(positionals, flags); },
  activity: function (positionals, flags) { return handleActivity(positionals, flags); },
  act: function (positionals, flags) { return handleActivity(positionals, flags); },
  msg: function (positionals, flags) { return handleMessage(positionals, flags); },
  message: function (positionals, flags) { return handleMessage(positionals, flags); },
  inbox: function (positionals, flags) { return handleMessage(positionals, flags); },
  notice: function (positionals, flags) { return handleNotice(positionals, flags); },
  notices: function (positionals, flags) { return handleNotice(positionals, flags); },
  portal: function (positionals, flags) { return handlePortal(positionals, flags); },
  visitor: function (positionals, flags) { return handleVisitor(positionals, flags); },
  visit: function (positionals, flags) { return handleVisitor(positionals, flags); },
  lms: function (positionals, flags) { return handleLms(positionals, flags); },
  lib: function (positionals, flags) { return handleLibrary(positionals, flags); },
  library: function (positionals, flags) { return handleLibrary(positionals, flags); },
  room: function (positionals, flags) { return handleRoom(positionals, flags); },
  classroom: function (positionals, flags) { return handleRoom(positionals, flags); },
  lab: function (positionals, flags) { return handleLab(positionals, flags); },
  net: function (positionals, flags) { return handleNet(positionals, flags); },
  inet: function (positionals, flags) { return handleNet(positionals, flags); },
  network: function (positionals, flags) { return handleNet(positionals, flags); },
  mail: function (positionals, flags) { return handleMail(positionals, flags); },
  email: function (positionals, flags) { return handleMail(positionals, flags); },
  qrcode: function (positionals, flags) { return handleQrcode(positionals, flags); },
  qr: function (positionals, flags) { return handleQrcode(positionals, flags); },
  idcode: function (positionals, flags) { return handleQrcode(positionals, flags); },
  skill: handleSkill,
  mcp: function (positionals, flags) { return handleMcp(positionals, flags); }
};

async function dispatch(parsed) {
  const flags = parsed.flags;
  const positionals = parsed.positionals;

  if (flags.version) {
    process.stdout.write('cuc-cli ' + VERSION + '\n');
    return;
  }
  if (flags.help || !positionals.length) {
    process.stdout.write(helpText());
    return;
  }

  const handler = COMMANDS[positionals[0]];
  if (handler) {
    if (flags.profile !== undefined) {
      store.validateProfileName(flags.profile);
      return store.runWithProfile(flags.profile, function () {
        return handler(positionals, flags);
      });
    }
    return handler(positionals, flags);
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知命令：' + positionals[0] + '。运行 cuc --help 查看用法');
}

function handleError(error) {
  if (error instanceof CUCError) {
    Out.printError(error.message);
    if (error.code === CODES.AUTH_REQUIRED) {
      Out.printStatus('提示：运行 cuc login（微信扫码）或 cuc login --web（网页登录）');
    }
    if (error.details && error.details.loginUrl) Out.printStatus('登录地址：' + error.details.loginUrl);
    process.exitCode = exitCodeFor(error);
    return;
  }
  Out.printError(error && error.message ? error.message : String(error));
  process.exitCode = 1;
}

function truthy(value) {
  return value === true || value === '1' || value === 'true';
}

async function main(argv) {
  try {
    const parsed = parseArgs(argv);
    Out.setColor(!!process.stdout.isTTY && !parsed.flags['no-color'] && !process.env.NO_COLOR);
    // 原文只在本机终端生效；管道、HTTP 与 MCP 调用一律保持脱敏。
    const wantsRaw = truthy(parsed.flags['show-pii']) || truthy(process.env.CUC_SHOW_PII);
    const allowRaw = wantsRaw && !!process.stdout.isTTY;
    privacy.setRaw(allowRaw);
    if (wantsRaw && !allowRaw) {
      Out.printWarning('--show-pii 只在本地终端生效，本次输出已保持脱敏');
    }
    await dispatch(parsed);
  } catch (error) {
    handleError(error);
  }
}

module.exports = { main, parseArgs, dispatch, helpText, COMMANDS };
