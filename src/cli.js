'use strict';

const Out = require('./output');
const { CUCError, CODES, exitCodeFor } = require('./errors');
const { handleLogin, handleLogout, handleStatus } = require('./commands/auth');
const { handleTimetable } = require('./commands/timetable');
const { handleCard } = require('./commands/card');
const { handleActivity } = require('./commands/activity');
const { handleMessage } = require('./commands/message');
const { handleVisitor } = require('./commands/visitor');
const { handleLms } = require('./commands/lms');
const { BOOLEAN_FLAGS } = require('./flags');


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
    '  cuc login                      密码登录（默认）',
    '  cuc login --web                打开独立浏览器登录（支持扫码/短信/滑块）',
    '  cuc logout                     清除本地会话',
    '  cuc status                     查看登录状态',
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
    '访客门户',
    '  cuc visitor my [--status NAME|ID] [--keyword TEXT] [--from DATE] [--to DATE]',
    '                 [--page N] [--size N] [--all]',
    '  cuc visitor pending            待审核的访客预约',
    '  cuc visitor show ID            访客预约详情',
    '  cuc visitor info               邀请权限、车辆与名额限制',
    '',
    '畅课（courses.cuc.edu.cn）',
    '  cuc lms courses [--term CODE] [--page N] [--size N]',
    '  cuc lms todo [--course ID|关键词]',
    '  cuc lms notices [--course ID|关键词] [--size N]',
    '  cuc lms notice COURSE BULLETIN_ID',
    '  cuc lms scores [--course ID|关键词]',
    '  cuc lms exams [--course ID|关键词] [--all]',
    '  cuc lms course ID|关键词 [--size N]',
    '  cuc lms public [--search TEXT] [--page N] [--size N]',
    '',
    '通用选项',
    '  --json                         输出原始 JSON',
    '  --no-color                     关闭颜色',
    '  -h, --help                     显示帮助',
    '  -v, --version                  显示版本',
    '',
    '环境变量',
    '  CUC_CLI_HOME   配置与会话目录（默认 ~/.cuc-cli）',
    '  CUC_USERNAME   登录用户名',
    '  CUC_PASSWORD   密码（非交互环境）',
    '  CUC_BROWSER    浏览器可执行文件路径',
    '',
    '学期代码格式：YYYY-YYYY-1 / YYYY-YYYY-2'
  ].join('\n') + '\n';
}

// 总帮助是摘要、子命令帮助是细节，两者用途不同；新增命令时需同步更新 helpText。
const COMMANDS = {
  login: function (positionals, flags) { return handleLogin(flags); },
  logout: function () { return handleLogout(); },
  status: function (positionals, flags) { return handleStatus(flags); },
  tt: function (positionals, flags) { return handleTimetable(positionals, flags); },
  timetable: function (positionals, flags) { return handleTimetable(positionals, flags); },
  card: function (positionals, flags) { return handleCard(positionals, flags); },
  activity: function (positionals, flags) { return handleActivity(positionals, flags); },
  act: function (positionals, flags) { return handleActivity(positionals, flags); },
  msg: function (positionals, flags) { return handleMessage(positionals, flags); },
  message: function (positionals, flags) { return handleMessage(positionals, flags); },
  inbox: function (positionals, flags) { return handleMessage(positionals, flags); },
  visitor: function (positionals, flags) { return handleVisitor(positionals, flags); },
  visit: function (positionals, flags) { return handleVisitor(positionals, flags); },
  lms: function (positionals, flags) { return handleLms(positionals, flags); }
};

async function dispatch(parsed) {
  const flags = parsed.flags;
  const positionals = parsed.positionals;

  if (flags.version) {
    process.stdout.write('cuc-cli 0.1.0\n');
    return;
  }
  if (flags.help || !positionals.length) {
    process.stdout.write(helpText());
    return;
  }

  const handler = COMMANDS[positionals[0]];
  if (handler) return handler(positionals, flags);

  throw new CUCError(CODES.INVALID_PARAM, '未知命令：' + positionals[0] + '。运行 cuc --help 查看用法');
}

function handleError(error) {
  if (error instanceof CUCError) {
    Out.printError(error.message);
    if (error.code === CODES.AUTH_REQUIRED) {
      Out.printStatus('提示：cuc login 密码登录，或 cuc login --web 网页登录');
    }
    if (error.details && error.details.loginUrl) Out.printStatus('登录地址：' + error.details.loginUrl);
    process.exitCode = exitCodeFor(error);
    return;
  }
  Out.printError(error && error.message ? error.message : String(error));
  process.exitCode = 1;
}

async function main(argv) {
  try {
    const parsed = parseArgs(argv);
    Out.setColor(!!process.stdout.isTTY && !parsed.flags['no-color'] && !process.env.NO_COLOR);
    await dispatch(parsed);
  } catch (error) {
    handleError(error);
  }
}

module.exports = { main, parseArgs, dispatch, helpText, COMMANDS };
