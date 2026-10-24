'use strict';

const Out = require('./output');
const { CUCError, CODES } = require('./errors');
const { promptText, promptHidden } = require('./prompt');
const { loadConfig, saveConfig, loadSession, saveSession, clearSession, sessionPath } = require('./store');
const { loginWithPassword } = require('./auth/cas');
const { loginWithBrowser } = require('./auth/browser');
const { requireSession, inspectSession, persistRefreshed } = require('./auth/session');
const { TimetableClient } = require('./timetable');
const { CardClient } = require('./card');
const { ActivityClient, acquireTokens: acquireActivityTokens, resolveCalendarRange } = require('./activity');
const { MessageClient } = require('./message');
const { VisitorClient, resolveVisitorStatus, STATUS_LABELS: VISITOR_STATUS_LABELS } = require('./visitor');
const { weekdayName, formatWeekList, isDateString, lastMonths } = require('./util');

const BOOLEAN_FLAGS = new Set(['json', 'web', 'keep', 'no-color', 'help', 'version', 'password-stdin', 'all']);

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

function ttHelpText() {
  return [
    '课表命令：',
    '  cuc tt current',
    '  cuc tt today [--date YYYY-MM-DD]',
    '  cuc tt week [--week N|--all] [--term CODE]',
    '  cuc tt terms',
    '  cuc tt periods [--term CODE]',
    '  cuc tt adjust [--term CODE] [--week N]',
    '  cuc tt unscheduled [--term CODE]'
  ].join('\n') + '\n';
}

function cardHelpText() {
  return [
    '校园卡命令：',
    '  cuc card balance',
    '  cuc card bills [--months N] [--source auto|bills|tx]',
    '    默认 auto：优先上游账单，全为 0 时按流水汇总；bills/tx 可强制指定来源',
    '  cuc card tx [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--type TYPE] [--size N] [--page N]',
    '    默认自动翻页获取全部；指定 --page 时只取该页，--all 可显式要求全部',
    '  cuc card dict [--names merchant,station,txcode]'
  ].join('\n') + '\n';
}

function activityHelpText() {
  return [
    '活动平台命令：',
    '  cuc activity list [--search TEXT] [--category NAME|ID] [--time upcoming|ongoing|past]',
    '                    [--semester current] [--page N] [--size N] [--all]',
    '  cuc activity home',
    '  cuc activity show ID',
    '  cuc activity categories',
    '  cuc activity my [--status registered|waitlist|completed|all] [--page N] [--size N]',
    '  cuc activity favorites',
    '  cuc activity tickets',
    '  cuc activity calendar [--month YYYY-MM] [--start DATE --end DATE]',
    '    --all 获取全部页；--time 可选 upcoming/ongoing/past'
  ].join('\n') + '\n';
}

function messageHelpText() {
  return [
    '消息中心命令：',
    '  cuc msg list [--app NAME|ID] [--filter all|unread|collected] [--search TEXT]',
    '               [--page N] [--size N] [--all]',
    '  cuc msg show ID [--msg-id MSGID] [--app NAME|ID]',
    '  cuc msg apps [--search TEXT]',
    '    --app 可传应用名称或 ID，默认全部；--all 获取全部页',
    '    --filter unread 只看未读，collected 只看收藏',
    '  cuc message / cuc inbox 是 cuc msg 的别名'
  ].join('\n') + '\n';
}

function visitorHelpText() {
  return [
    '访客门户命令（/visitor-portal）：',
    '  cuc visitor my [--status NAME|ID] [--keyword TEXT] [--from DATE] [--to DATE]',
    '                 [--page N] [--size N] [--all]',
    '  cuc visitor pending',
    '  cuc visitor show ID',
    '  cuc visitor info',
    '    --status：pending/approved/rejected/cancelled/entered/left/expired/all，或 0-6',
    '    --keyword 按姓名 / 证件号 / 手机号检索；--all 获取全部页',
    '    --from/--to 为到访日期范围，格式 YYYY-MM-DD',
    '  cuc visit 是 cuc visitor 的别名；仅只读查询，邀请与审核请用网页'
  ].join('\n') + '\n';
}

function readStdin() {
  if (process.stdin.isTTY) {
    return Promise.reject(new CUCError(CODES.INVALID_PARAM, '--password-stdin 需要从管道读取密码，例如 echo "密码" | cuc login --password-stdin'));
  }
  return new Promise(function (resolve, reject) {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', function (chunk) { data += chunk; });
    process.stdin.on('end', function () { resolve(data.replace(/[\r\n]+$/, '')); });
    process.stdin.on('error', reject);
  });
}

function parseIntegerFlag(flags, name, min, max) {
  if (flags[name] === undefined) return undefined;
  if (typeof flags[name] === 'boolean') {
    throw new CUCError(CODES.INVALID_PARAM, '选项 --' + name + ' 需要一个数值');
  }
  const value = Number(flags[name]);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new CUCError(CODES.INVALID_PARAM, '--' + name + ' 应为 ' + min + '-' + max + ' 的整数');
  }
  return value;
}

async function activityTokensFor(jar) {
  try {
    return await acquireActivityTokens(jar);
  } catch (error) {
    Out.printWarning('活动平台会话未建立：' + error.message);
    return null;
  }
}

async function establishMessageSession(jar) {
  try {
    await new MessageClient({ jar: jar }).ensureLogin();
    return true;
  } catch (error) {
    Out.printWarning('消息中心会话未建立：' + error.message);
    return false;
  }
}

async function handleLogin(flags) {
  const config = loadConfig();
  if (flags.web) {
    const result = await loginWithBrowser({
      keep: !!flags.keep,
      onStatus: Out.printStatus
    });
    const tokens = await activityTokensFor(result.jar);
    await establishMessageSession(result.jar);
    saveSession(result.jar, {
      source: 'web',
      username: config.username || null,
      tokens: tokens ? { activity: tokens } : null
    });
    const warnings = result.warnings || [];
    for (let i = 0; i < warnings.length; i++) Out.printWarning(warnings[i]);
    Out.printSuccess('登录成功（网页登录），会话已保存到 ' + sessionPath());
    if (result.kept) Out.printStatus('按要求保留浏览器窗口');
    return;
  }

  let username = flags.user || process.env.CUC_USERNAME || config.username;
  if (!username) {
    username = String(await promptText('学号或手机号：')).trim();
  }
  if (!username) throw new CUCError(CODES.INVALID_PARAM, '未提供用户名');

  let password = process.env.CUC_PASSWORD;
  if (flags['password-stdin']) password = await readStdin();
  else if (!password) password = await promptHidden('密码：');
  if (!password) throw new CUCError(CODES.INVALID_PARAM, '未提供密码');

  const result = await loginWithPassword({
    username: username,
    password: password,
    onCaptcha: async function (context) {
      Out.printStatus('验证码图片已打开：' + context.file);
      return promptText('请输入验证码：');
    }
  });

  const tokens = await activityTokensFor(result.jar);
  await establishMessageSession(result.jar);
  saveConfig({ username: username });
  saveSession(result.jar, {
    source: 'password',
    username: username,
    tokens: tokens ? { activity: tokens } : null
  });
  for (let i = 0; i < result.warnings.length; i++) Out.printWarning(result.warnings[i]);
  Out.printSuccess('登录成功（密码登录），会话已保存到 ' + sessionPath());
}

function handleLogout() {
  const removed = clearSession();
  Out.printSuccess(removed ? '本地会话已清除' : '当前没有保存的会话');
}

async function handleStatus(flags) {
  const session = loadSession();
  if (!session) {
    if (flags.json) {
      Out.printJson({ loggedIn: false });
    } else {
      Out.printTitle('未登录');
      Out.printStatus('运行 cuc login（密码）或 cuc login --web（网页）');
    }
    return;
  }

  Out.printStatus('正在检查会话…');
  const result = await inspectSession(session);
  const refreshed = persistRefreshed(session, result.jar, result.tokens);
  const valid = result.timetable || result.card || result.activity;

  let profile = null;
  if (result.timetable) {
    try {
      profile = await new TimetableClient(result.jar).profile();
    } catch (error) {
      profile = null;
    }
  }

  if (flags.json) {
    Out.printJson({
      loggedIn: true,
      valid: valid,
      source: session.source,
      username: session.username,
      updatedAt: session.updatedAt,
      timetable: result.timetable,
      card: result.card,
      activity: result.activity,
      activityUser: result.activityUser,
      message: result.message,
      messageUser: result.messageUser,
      visitor: result.visitor,
      visitorInfo: result.visitorInfo,
      profile: profile,
      errors: result.errors
    });
    return;
  }

  Out.printTitle(valid ? '会话有效' : '会话已过期');
  Out.printKeyValues([
    ['来源', session.source === 'web' ? '网页登录' : '密码登录'],
    ['保存时间', session.updatedAt || '未知'],
    ['课表站点', result.timetable ? Out.green('可用') : Out.red('不可用')],
    ['校园卡站点', result.card ? Out.green('可用') : Out.red('不可用')],
    ['活动平台', result.activity ? Out.green('可用') : Out.red('不可用')],
    ['消息中心', result.message ? Out.green('可用') : Out.red('不可用')],
    ['访客门户', result.visitor ? Out.green('可用') : Out.red('不可用')]
  ]);
  if (profile) {
    const who = [profile.name, profile.studentId, profile.college].filter(Boolean).join(' · ');
    if (who) Out.printKeyValues([['身份', who]]);
  }
  if (refreshed) Out.printStatus('已刷新并保存会话');
  if (!valid) Out.printStatus('运行 cuc login 或 cuc login --web 重新登录');
  if (result.errors.timetable) Out.printWarning(result.errors.timetable);
  if (result.errors.card) Out.printWarning(result.errors.card);
  if (result.errors.activity) Out.printWarning(result.errors.activity);
  if (result.errors.message) Out.printWarning(result.errors.message);
  if (result.errors.visitor) Out.printWarning(result.errors.visitor);
}

function periodMap(periods) {
  const map = {};
  for (let i = 0; i < (periods || []).length; i++) map[periods[i].index] = periods[i];
  return map;
}

function slotTime(slot, periods) {
  const map = periodMap(periods);
  const first = map[slot.startPeriod];
  const last = map[slot.endPeriod];
  if (first && last && first.start && last.end) return first.start + '-' + last.end;
  return '';
}

function slotPeriods(slot) {
  if (!slot.startPeriod) return '';
  if (!slot.endPeriod || slot.endPeriod === slot.startPeriod) return String(slot.startPeriod);
  return slot.startPeriod + '-' + slot.endPeriod;
}

function weekText(slot) {
  return slot.weekText || formatWeekList(slot.weeks);
}

function printStudentLine(student) {
  if (!student) return;
  const parts = [student.name, student.studentId, student.college, student.className].filter(Boolean);
  if (parts.length) Out.printStatus(parts.join(' · '));
}

async function handleTimetable(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(ttHelpText());
    return;
  }
  const session = requireSession();
  const client = new TimetableClient(session.jar);

  if (sub === 'current') {
    const info = await client.current();
    if (flags.json) return Out.printJson(info);
    Out.printTitle(info.term.name || info.term.code);
    Out.printKeyValues([
      ['学期代码', info.term.code],
      ['当前日期', info.week.date + ' ' + weekdayName(info.week.weekday)],
      ['当前周次', info.week.number ? '第 ' + info.week.number + ' 周' : '不在教学周'],
      ['总周次', info.totalWeeks ? info.totalWeeks + '（教学 ' + (info.teachingWeeks || '-') + ' 周）' : '-'],
      ['学期开始', info.termStart || '-']
    ]);
    if (info.student) {
      Out.printKeyValues([
        ['学生', [info.student.name, info.student.studentId].filter(Boolean).join(' · ')],
        ['院系', info.student.college || '-'],
        ['专业', info.student.major || '-'],
        ['班级', info.student.className || '-']
      ]);
    }
    return;
  }

  if (sub === 'terms') {
    const items = await client.termList();
    if (flags.json) return Out.printJson({ items: items });
    Out.printTable(['学期代码', '名称'], items.map(function (item) { return [item.code, item.name]; }));
    return;
  }

  if (sub === 'periods') {
    const data = await client.periods({ term: flags.term });
    if (flags.json) return Out.printJson(data);
    Out.printTitle((data.term.name || data.term.code) + ' 节次');
    Out.printTable(
      ['节次', '名称', '开始', '结束'],
      data.periods.map(function (item) { return [item.index, item.name, item.start || '-', item.end || '-']; }),
      { aligns: ['right'] }
    );
    Out.printKeyValues([
      ['上午节数', String(data.config.morningPeriods)],
      ['下午节数', String(data.config.afternoonPeriods)],
      ['晚上节数', String(data.config.eveningPeriods)],
      ['总周次', data.config.totalWeeks ? String(data.config.totalWeeks) : '-'],
      ['教学周', data.config.teachingWeeks ? String(data.config.teachingWeeks) : '-'],
      ['学期开始', data.config.termStart || '-']
    ]);
    return;
  }

  if (sub === 'adjust') {
    const week = parseIntegerFlag(flags, 'week', 1, 30);
    const data = await client.adjustments({ term: flags.term, week: week });
    if (flags.json) return Out.printJson(data);
    Out.printTitle('调课信息 · ' + (data.term.name || data.term.code));
    Out.printTable(
      ['类型', '课程', '原安排', '新安排', '申请时间'],
      data.items.map(function (item) {
        return [item.typeLabel, item.courseName, formatMove(item.from), formatMove(item.to), item.appliedAt || '-'];
      })
    );
    return;
  }

  if (sub === 'unscheduled') {
    const data = await client.unscheduled({ term: flags.term });
    if (flags.json) return Out.printJson(data);
    Out.printTitle('未排课课程 · ' + (data.term.name || data.term.code));
    Out.printTable(
      ['课程号', '课程名', '学分', '学时', '周次', '教师'],
      data.items.map(function (item) {
        return [item.courseCode || '-', item.displayName || '-', item.credits === null ? '-' : item.credits, item.hours === null ? '-' : item.hours, item.weekText || '-', item.teachers.join(',') || '-'];
      }),
      { aligns: ['right', 'left', 'right', 'right', 'left', 'left'] }
    );
    return;
  }

  if (sub === 'today') {
    if (flags.date && !isDateString(flags.date)) {
      throw new CUCError(CODES.INVALID_PARAM, '--date 应为有效日期，格式 YYYY-MM-DD');
    }
    const data = await client.today({ date: flags.date });
    if (flags.json) return Out.printJson(data);
    Out.printTitle(data.term.name || data.term.code);
    const head = data.date + ' ' + weekdayName(data.weekday) + ' · ' + (data.inTerm ? '第 ' + data.week + ' 周' : '不在教学周');
    process.stdout.write(head + '\n');
    printStudentLine(data.student);
    if (!data.inTerm) {
      Out.printStatus('这一天不在教学周内，没有课程安排');
      return;
    }
    Out.printTable(
      ['节次', '时间', '课程', '地点', '教师'],
      data.items.map(function (item) {
        return [slotPeriods(item), slotTime(item, data.periods), item.displayName, item.location || '-', item.teachers.join(',') || '-'];
      })
    );
    return;
  }

  if (sub === 'week') {
    let week = parseIntegerFlag(flags, 'week', 1, 30);
    if (week === undefined && !flags.all) {
      const info = await client.current();
      week = info.week.number;
      if (!week) throw new CUCError(CODES.INVALID_PARAM, '当前不在教学周，请用 --week 指定周次或 --all 查看整学期');
    }
    const data = await client.schedule({ term: flags.term, week: week === undefined ? null : week });
    if (flags.json) return Out.printJson(data);
    Out.printTitle((data.term.name || data.term.code) + (week ? ' · 第 ' + week + ' 周' : ' · 整学期'));
    Out.printTable(
      ['星期', '节次', '时间', '课程', '地点', '教师', '周次'],
      data.slots.map(function (item) {
        return [weekdayName(item.weekday), slotPeriods(item), slotTime(item, data.periods), item.displayName, item.location || '-', item.teachers.join(',') || '-', weekText(item)];
      }),
      { aligns: ['left', 'right', 'left', 'left', 'left', 'left', 'left'] }
    );
    return;
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知课表命令：' + sub);
}

function formatMove(move) {
  if (!move) return '-';
  const parts = [];
  if (move.weekday) parts.push(weekdayName(move.weekday));
  if (move.startPeriod) parts.push('第' + move.startPeriod + (move.endPeriod && move.endPeriod !== move.startPeriod ? '-' + move.endPeriod : '') + '节');
  if (move.weekText || (move.weeks && move.weeks.length)) parts.push(move.weekText || formatWeekList(move.weeks));
  if (move.location) parts.push(move.location);
  return parts.join(' ') || '-';
}

async function handleCard(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(cardHelpText());
    return;
  }
  const session = requireSession();
  const client = new CardClient(session.jar);

  if (sub === 'balance') {
    const data = await client.account();
    if (flags.json) return Out.printJson(data);
    Out.printTitle('校园卡');
    Out.printKeyValues([
      ['持卡人', data.holderName || '-'],
      ['余额', Out.bold(data.balance.toFixed(2)) + ' 元'],
      ['状态', data.status.label + (data.status.code ? '（' + data.status.code + '）' : '')],
      ['有效期', data.validUntil || '-'],
      ['实体卡', data.hasPhysicalCard ? '有' : '无'],
      ['虚拟卡', data.hasVirtualCard ? '有' : '无']
    ]);
    return;
  }

  if (sub === 'bills') {
    const count = parseIntegerFlag(flags, 'months', 1, 12);
    const source = flags.source || 'auto';
    if (['auto', 'bills', 'tx', 'transactions'].indexOf(source) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '--source 应为 auto、bills 或 tx');
    }
    let data;
    if (source === 'tx' || source === 'transactions') {
      Out.printStatus('正在按消费流水汇总…');
      data = await client.monthlyTotals(lastMonths(count || 6));
    } else {
      data = await client.bills(count);
      if (source === 'auto' && data.months.every(function (item) { return item.amount === 0; })) {
        Out.printStatus('上游月度账单为空，正在按消费流水汇总…');
        const fromTransactions = await client.monthlyTotals(data.months.map(function (item) { return item.month; }));
        if (fromTransactions.months.some(function (item) { return item.count > 0; })) data = fromTransactions;
      }
    }
    if (flags.json) return Out.printJson(data);

    const byTransactions = data.source === 'transactions';
    Out.printTitle('月度账单');
    if (byTransactions) Out.printStatus('上游月度账单为空，已按消费流水汇总');
    const headers = byTransactions ? ['月份', '消费（元）', '笔数'] : ['月份', '金额（元）'];
    Out.printTable(
      headers,
      data.months.map(function (item) {
        return byTransactions ? [item.month, item.amount.toFixed(2), item.count] : [item.month, item.amount.toFixed(2)];
      }),
      { aligns: byTransactions ? ['left', 'right', 'right'] : ['left', 'right'] }
    );
    const total = data.months.reduce(function (sum, item) { return sum + item.amount; }, 0);
    Out.printKeyValues([
      ['来源', byTransactions ? '消费流水汇总' : '上游账单'],
      [byTransactions ? '消费合计' : '合计', total.toFixed(2) + ' 元']
    ]);
    return;
  }

  if (sub === 'tx') {
    const page = parseIntegerFlag(flags, 'page', 1, 100000);
    const pageSize = parseIntegerFlag(flags, 'size', 1, 50);
    const all = flags.all || page === undefined;
    const data = await client.transactions({
      from: flags.from,
      to: flags.to,
      type: flags.type,
      page: page || 1,
      pageSize: pageSize,
      all: all
    });
    if (flags.json) return Out.printJson(data);
    Out.printTitle('个人流水' + (data.all ? '（全部）' : ''));
    Out.printTable(
      ['时间', '摘要', '金额（元）', '余额（元）'],
      data.items.map(function (item) {
        const title = item.merchant && item.title && item.merchant !== item.title
          ? item.merchant + ' / ' + item.title
          : (item.merchant || item.title || '-');
        return [item.time || '-', title, Out.signedMoney(item.amount), item.balance === null ? '-' : item.balance.toFixed(2)];
      }),
      { aligns: ['left', 'left', 'right', 'right'] }
    );
    if (data.all) {
      Out.printKeyValues([
        ['总条数', String(data.total)],
        ['页数', String(data.fetchedPages)],
        ['合计', data.pageSum.toFixed(2) + ' 元']
      ]);
    } else {
      Out.printKeyValues([
        ['页码', data.page + ' / ' + (data.totalPages || 0)],
        ['总条数', String(data.total)],
        ['本页合计', data.pageSum.toFixed(2) + ' 元']
      ]);
    }
    return;
  }

  if (sub === 'dict') {
    const data = await client.dictionaries(flags.names);
    Out.printJson(data);
    return;
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知校园卡命令：' + sub);
}

function activitySlotText(item) {
  if (item.maxParticipants === null) return '-';
  const used = item.currentParticipants === null ? '?' : item.currentParticipants;
  if (item.maxParticipants === 0) return used + '/不限';
  return used + '/' + item.maxParticipants;
}

function printActivityTable(items) {
  Out.printTable(
    ['ID', '开始时间', '状态', '分类', '标题', '地点', '名额'],
    items.map(function (item) {
      return [
        item.id === null ? '-' : item.id,
        item.startTime || '-',
        (item.effectiveStatus && item.effectiveStatus.label) || '-',
        item.categoryName || '-',
        item.title || '-',
        item.location || '-',
        activitySlotText(item)
      ];
    }),
    { aligns: ['right', 'left', 'left', 'left', 'left', 'left', 'right'] }
  );
}

function printActivityMiniTable(items) {
  Out.printTable(
    ['ID', '开始时间', '状态', '标题', '地点'],
    items.map(function (item) {
      return [
        item.id === null ? '-' : item.id,
        item.startTime || '-',
        (item.effectiveStatus && item.effectiveStatus.label) || '-',
        item.title || '-',
        item.location || '-'
      ];
    }),
    { aligns: ['right', 'left', 'left', 'left', 'left'] }
  );
}

function calendarTimeText(event) {
  const start = event.startTime || '';
  const end = event.endTime || '';
  const startTime = start.length > 10 ? start.slice(11) : '';
  const endTime = end.length > 10 ? end.slice(11) : '';
  if (!startTime || startTime === '00:00') return '全天';
  if (endTime && endTime !== '00:00' && start.slice(0, 10) === end.slice(0, 10)) {
    return startTime + '-' + endTime;
  }
  return startTime;
}

function activityClientFor(session) {
  return new ActivityClient({
    jar: session.jar,
    tokens: session.tokens && session.tokens.activity,
    onTokens: function (tokens) {
      const merged = Object.assign({}, session.tokens || {}, { activity: tokens });
      session.tokens = merged;
      saveSession(session.jar, { source: session.source, username: session.username, tokens: merged });
    }
  });
}

async function resolveActivityCategory(client, value) {
  if (value === undefined) return undefined;
  if (/^\d+$/.test(String(value))) return Number(value);
  const categories = await client.categories();
  const key = String(value).trim().toLowerCase();
  const found = categories.find(function (category) {
    return (category.name && category.name.toLowerCase() === key) ||
      (category.code && category.code.toLowerCase() === key);
  });
  if (!found) throw new CUCError(CODES.INVALID_PARAM, '未找到活动分类：' + value);
  return found.id;
}

async function handleActivity(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(activityHelpText());
    return;
  }
  const session = requireSession();
  const client = activityClientFor(session);

  if (sub === 'list') {
    const size = parseIntegerFlag(flags, 'size', 1, 50) || 12;
    const page = parseIntegerFlag(flags, 'page', 1, 10000) || 1;
    const time = flags.time;
    if (time !== undefined && ['upcoming', 'ongoing', 'past'].indexOf(time) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '--time 应为 upcoming、ongoing 或 past');
    }
    const category = await resolveActivityCategory(client, flags.category);
    const data = await client.list({
      search: flags.search,
      category: category,
      time: time,
      semester: flags.semester,
      page: page,
      limit: size,
      all: !!flags.all
    });
    if (flags.json) return Out.printJson(data);

    Out.printTitle('活动列表');
    printActivityTable(data.items);
    if (data.fetchedPages) {
      Out.printKeyValues([
        ['总数', String(data.total)],
        ['页数', String(data.fetchedPages)]
      ]);
    } else {
      Out.printKeyValues([
        ['总数', String(data.total)],
        ['页码', data.page + ' / ' + (Math.ceil(data.total / size) || 0)]
      ]);
    }
    return;
  }

  if (sub === 'home') {
    const data = await client.home();
    if (flags.json) return Out.printJson(data);
    Out.printTitle('活动平台');
    Out.printKeyValues([
      ['活动总数', String(data.stats.totalActivities === null ? '-' : data.stats.totalActivities)],
      ['我的报名', String(data.stats.myRegistrations === null ? '-' : data.stats.myRegistrations)],
      ['候补', String(data.stats.myWaitlist === null ? '-' : data.stats.myWaitlist)],
      ['想看', String(data.stats.myFavorites === null ? '-' : data.stats.myFavorites)],
      ['学分', String(data.stats.myCredits === null ? '-' : data.stats.myCredits)]
    ]);
    if (data.ongoing.length) {
      Out.printSection('进行中');
      printActivityMiniTable(data.ongoing);
    }
    if (data.upcoming.length) {
      Out.printSection('即将开始');
      printActivityMiniTable(data.upcoming);
    }
    if (data.featured.length) {
      Out.printSection('推荐活动');
      printActivityMiniTable(data.featured);
    }
    return;
  }

  if (sub === 'show' || sub === 'detail') {
    const id = positionals[2] || flags.id;
    if (!id || !/^\d+$/.test(String(id))) {
      throw new CUCError(CODES.INVALID_PARAM, '请提供活动 ID，例如 cuc activity show 53');
    }
    const data = await client.detail(id);
    if (flags.json) return Out.printJson(data);

    Out.printTitle(data.title || ('活动 ' + id));
    const pairs = [
      ['分类', data.categoryName || '-'],
      ['状态', (data.effectiveStatus && data.effectiveStatus.label) || '-'],
      ['时间', [data.startTime, data.endTime].filter(Boolean).join(' ~ ') || '-'],
      ['报名', [data.registrationStart, data.registrationEnd].filter(Boolean).join(' ~ ') || '-'],
      ['地点', data.location || '-'],
      ['名额', data.maxParticipants === null ? '-' : activitySlotText(data) + '（余 ' + (data.availableSlots === null ? '-' : data.availableSlots) + '）'],
      ['组织方', data.organizer || '-'],
      ['学分', data.hasCredit ? '有' : '无'],
      ['标签', data.tags.length ? data.tags.join('、') : '-']
    ];
    if (data.myRegistrationStatus !== null) {
      pairs.push(['我的报名', String(data.myRegistrationStatus)]);
    }
    pairs.push(['链接', data.url || '-']);
    Out.printKeyValues(pairs);

    if (data.sessions.length) {
      Out.printSection('场次');
      Out.printTable(
        ['ID', '名称', '开始', '结束'],
        data.sessions.map(function (item) {
          return [item.id === null ? '-' : item.id, item.name || '-', item.startTime || '-', item.endTime || '-'];
        }),
        { aligns: ['right', 'left', 'left', 'left'] }
      );
    }
    if (data.description && data.description !== data.content) {
      Out.printSection('简介');
      process.stdout.write(data.description + '\n');
    }
    if (data.content) {
      Out.printSection('详情');
      process.stdout.write(data.content + '\n');
    }
    return;
  }

  if (sub === 'categories') {
    const items = await client.categories();
    if (flags.json) return Out.printJson({ items: items });
    Out.printTitle('活动分类');
    Out.printTable(
      ['ID', '名称', '代码'],
      items.map(function (item) { return [item.id === null ? '-' : item.id, item.name || '-', item.code || '-']; }),
      { aligns: ['right', 'left', 'left'] }
    );
    return;
  }

  if (sub === 'my') {
    const status = flags.status || 'registered';
    const labels = { registered: '已报名', waitlist: '候补', completed: '已参加', all: '全部' };
    if (!labels[status]) {
      throw new CUCError(CODES.INVALID_PARAM, '--status 应为 registered、waitlist、completed 或 all');
    }
    const page = parseIntegerFlag(flags, 'page', 1, 10000);
    const pageSize = parseIntegerFlag(flags, 'size', 1, 50);
    const data = await client.registrations({ status: status, page: page, pageSize: pageSize });
    if (flags.json) return Out.printJson(data);

    Out.printTitle('我的活动 · ' + labels[status]);
    Out.printTable(
      ['报名ID', '活动ID', '状态', '报名时间', '活动时间', '标题', '地点'],
      data.items.map(function (item) {
        return [
          item.id === null ? '-' : item.id,
          item.activityId === null ? '-' : item.activityId,
          item.statusLabel || '-',
          item.registeredAt || '-',
          item.startTime || '-',
          item.title || '-',
          item.location || '-'
        ];
      }),
      { aligns: ['right', 'right', 'left', 'left', 'left', 'left', 'left'] }
    );
    const summary = [['总数', String(data.total)]];
    if (data.page) summary.push(['页码', data.page + ' / ' + (data.totalPages || 0)]);
    Out.printKeyValues(summary);
    return;
  }

  if (sub === 'favorites') {
    const data = await client.favorites();
    if (flags.json) return Out.printJson(data);
    Out.printTitle('想看');
    Out.printTable(
      ['活动ID', '开始时间', '分类', '标题', '地点'],
      data.items.map(function (item) {
        return [
          item.id === null ? '-' : item.id,
          item.startTime || '-',
          item.categoryName || '-',
          item.title || '-',
          item.location || '-'
        ];
      }),
      { aligns: ['right', 'left', 'left', 'left', 'left'] }
    );
    Out.printKeyValues([['总数', String(data.total)]]);
    return;
  }

  if (sub === 'tickets') {
    const data = await client.tickets();
    if (flags.json) return Out.printJson(data);
    Out.printTitle('我的票券');
    Out.printTable(
      ['票号', '活动', '时间', '地点'],
      data.items.map(function (item) {
        return [item.ticketNo || '-', item.title || '-', item.startTime || '-', item.location || '-'];
      })
    );
    Out.printKeyValues([['总数', String(data.total)]]);
    return;
  }

  if (sub === 'calendar') {
    const range = resolveCalendarRange({ month: flags.month, start: flags.start, end: flags.end });
    const data = await client.calendar(range);
    if (flags.json) return Out.printJson(data);
    Out.printTitle('活动日历 · ' + data.startDate + ' ~ ' + data.endDate);
    Out.printTable(
      ['日期', '时间', '标题', '地点', '分类'],
      data.items.map(function (item) {
        return [
          item.startTime ? item.startTime.slice(0, 10) : '-',
          calendarTimeText(item),
          item.title || '-',
          item.location || '-',
          item.categoryName || '-'
        ];
      })
    );
    Out.printKeyValues([['总数', String(data.total)]]);
    return;
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知活动命令：' + sub);
}

function formatBytes(value) {
  const n = Number(value);
  if (!isFinite(n)) return '-';
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB'];
  let size = n / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return (size >= 10 ? size.toFixed(0) : size.toFixed(1)) + ' ' + units[index];
}

function printMessageTable(items) {
  Out.printTable(
    ['ID', '时间', '应用', '状态', '标题'],
    items.map(function (item) {
      const state = (item.read ? '已读' : '未读') + (item.collected ? ' · 收藏' : '');
      return [item.id || '-', item.sendTime || '-', item.appName || '-', state, item.title || '-'];
    }),
    { aligns: ['right', 'left', 'left', 'left', 'left'] }
  );
}

async function handleMessage(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(messageHelpText());
    return;
  }
  const session = requireSession();
  const client = new MessageClient({
    jar: session.jar,
    onLogin: function () {
      saveSession(session.jar, {
        source: session.source,
        username: session.username,
        tokens: session.tokens
      });
    }
  });

  if (sub === 'apps') {
    const items = await client.apps({ search: flags.search });
    if (flags.json) return Out.printJson({ items: items });

    Out.printTitle('消息应用');
    Out.printTable(
      ['ID', '应用', '总数', '未读', '最近时间'],
      items.map(function (item) {
        return [
          item.appId === null ? '-' : item.appId,
          item.name || '-',
          item.total === null ? '-' : item.total,
          item.unread === null ? '-' : item.unread,
          item.latestTime || '-'
        ];
      }),
      { aligns: ['right', 'left', 'right', 'right', 'left'] }
    );
    const unread = items.reduce(function (sum, item) { return sum + (item.unread || 0); }, 0);
    Out.printKeyValues([
      ['应用数', String(items.length)],
      ['未读合计', String(unread)]
    ]);
    return;
  }

  if (sub === 'list') {
    const filter = flags.filter || 'all';
    if (['all', 'unread', 'collected'].indexOf(filter) === -1) {
      throw new CUCError(CODES.INVALID_PARAM, '--filter 应为 all、unread 或 collected');
    }
    const page = parseIntegerFlag(flags, 'page', 1, 10000) || 1;
    const size = parseIntegerFlag(flags, 'size', 1, 50) || 20;
    const app = filter === 'collected'
      ? { appId: null, name: '收藏' }
      : await client.resolveApp(flags.app);
    const data = await client.messages({
      appId: app.appId || undefined,
      filter: filter,
      search: flags.search,
      page: page,
      size: size,
      all: !!flags.all
    });
    if (flags.json) {
      return Out.printJson(Object.assign({ app: app.name }, data));
    }

    const filterLabels = { all: '全部', unread: '未读', collected: '收藏' };
    Out.printTitle(filter === 'collected'
      ? '消息中心 · 收藏'
      : '消息中心 · ' + app.name + ' · ' + filterLabels[filter]);
    printMessageTable(data.items);
    const summary = [['总数', String(data.total)]];
    if (data.unreadCount && filter === 'all') summary.push(['未读', String(data.unreadCount)]);
    if (data.fetchedPages) summary.push(['页数', String(data.fetchedPages)]);
    else summary.push(['页码', data.page + ' / ' + (data.totalPages || 0)]);
    Out.printKeyValues(summary);
    return;
  }

  if (sub === 'show' || sub === 'detail') {
    const id = positionals[2] || flags.id;
    if (!id) {
      throw new CUCError(CODES.INVALID_PARAM, '请提供消息 ID，例如 cuc msg show 1280635492644012');
    }
    let inboxId = String(id);
    let msgId = flags['msg-id'];
    let appId;

    if (!msgId) {
      const app = await client.resolveApp(flags.app);
      Out.printStatus('正在定位消息…');
      const found = await client.find(inboxId, { appId: app.appId });
      if (!found) throw new CUCError(CODES.INVALID_PARAM, '未找到消息：' + id);
      inboxId = found.id;
      msgId = found.msgId;
      appId = found.appId;
    } else if (flags.app !== undefined) {
      appId = (await client.resolveApp(flags.app)).appId;
    }

    const data = await client.detail({ id: inboxId, msgId: msgId, appId: appId });
    if (flags.json) return Out.printJson(data);

    Out.printTitle(data.title || ('消息 ' + id));
    const pairs = [
      ['来源', data.appName || '-'],
      ['接收时间', data.sendTime || '-'],
      ['接收方式', data.sendTypes.length ? data.sendTypes.map(function (type) { return type.label; }).join('、') : '-'],
      ['附件', data.attachments.length ? data.attachments.length + ' 个' : '-']
    ];
    if (data.pcUrl || data.mobileUrl) pairs.push(['链接', data.pcUrl || data.mobileUrl]);
    pairs.push(['消息ID', data.msgId || msgId]);
    pairs.push(['收件箱ID', inboxId]);
    Out.printKeyValues(pairs);

    if (data.content) {
      Out.printSection('正文');
      process.stdout.write(data.content + '\n');
    }
    if (data.attachments.length) {
      Out.printSection('附件');
      Out.printTable(
        ['文件名', '类型', '大小'],
        data.attachments.map(function (item) {
          return [item.name || '-', item.type || '-', formatBytes(item.size)];
        })
      );
    }
    return;
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知消息命令：' + sub);
}

function printVisitorTable(items) {
  Out.printTable(
    ['ID', '到访日期', '时段', '访客', '手机号', '状态', '事由', '来源'],
    items.map(function (item) {
      return [
        item.id === null ? '-' : item.id,
        item.visitDate || '-',
        item.periodLabel || '-',
        item.visitorName || '-',
        item.visitorPhone || '-',
        (item.status && item.status.label) || '-',
        item.reason || '-',
        (item.source && item.source.label) || '-'
      ];
    }),
    { aligns: ['right', 'left', 'left', 'left', 'left', 'left', 'left', 'left'] }
  );
}

function visitorClientFor(session) {
  return new VisitorClient({
    jar: session.jar,
    tokens: session.tokens && session.tokens.activity,
    onTokens: function (tokens) {
      const merged = Object.assign({}, session.tokens || {}, { activity: tokens });
      session.tokens = merged;
      saveSession(session.jar, { source: session.source, username: session.username, tokens: merged });
    }
  });
}

function parseVisitorDateRange(flags) {
  if (flags.from !== undefined && !isDateString(flags.from)) {
    throw new CUCError(CODES.INVALID_PARAM, '--from 应为有效日期，格式 YYYY-MM-DD');
  }
  if (flags.to !== undefined && !isDateString(flags.to)) {
    throw new CUCError(CODES.INVALID_PARAM, '--to 应为有效日期，格式 YYYY-MM-DD');
  }
  if (flags.from && flags.to && flags.from > flags.to) {
    throw new CUCError(CODES.INVALID_PARAM, '--from 不能晚于 --to');
  }
  return { startDate: flags.from, endDate: flags.to };
}

async function handleVisitor(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(visitorHelpText());
    return;
  }
  const session = requireSession();
  const client = visitorClientFor(session);

  if (sub === 'my' || sub === 'list') {
    const status = resolveVisitorStatus(flags.status);
    const range = parseVisitorDateRange(flags);
    const pageSize = parseIntegerFlag(flags, 'size', 1, 100) || 10;
    const page = parseIntegerFlag(flags, 'page', 1, 10000) || 1;
    const data = await client.myVisitors({
      keyword: flags.keyword,
      status: status === null ? undefined : status,
      startDate: range.startDate,
      endDate: range.endDate,
      page: page,
      pageSize: pageSize,
      all: !!flags.all
    });
    if (flags.json) return Out.printJson(data);

    Out.printTitle('访客预约' + (flags.status && status !== null ? ' · ' + (VISITOR_STATUS_LABELS[status] || status) : ''));
    printVisitorTable(data.items);
    if (data.fetchedPages) {
      Out.printKeyValues([
        ['总数', String(data.total)],
        ['页数', String(data.fetchedPages)]
      ]);
    } else {
      Out.printKeyValues([
        ['总数', String(data.total)],
        ['页码', data.page + ' / ' + (data.totalPages || 0)]
      ]);
    }
    return;
  }

  if (sub === 'pending' || sub === 'review') {
    const data = await client.pending();
    if (flags.json) return Out.printJson(data);

    Out.printTitle('待审核访客');
    Out.printTable(
      ['ID', '到访日期', '时段', '访客', '手机号', '证件号', '事由', '车牌'],
      data.items.map(function (item) {
        return [
          item.id === null ? '-' : item.id,
          item.visitDate || '-',
          item.periodLabel || '-',
          item.visitorName || '-',
          item.visitorPhone || '-',
          item.visitorIdNumber || '-',
          item.reason || '-',
          item.plateNumber || '无'
        ];
      }),
      { aligns: ['right', 'left', 'left', 'left', 'left', 'left', 'left', 'left'] }
    );
    Out.printKeyValues([['待审核', String(data.total)]]);
    return;
  }

  if (sub === 'show' || sub === 'detail') {
    const id = positionals[2] || flags.id;
    if (!id || !/^\d+$/.test(String(id))) {
      throw new CUCError(CODES.INVALID_PARAM, '请提供访客预约 ID，例如 cuc visitor show 2061549');
    }
    Out.printStatus('正在查找访客预约…');
    const data = await client.find(id);
    if (!data) throw new CUCError(CODES.INVALID_PARAM, '未找到访客预约：' + id);
    if (flags.json) return Out.printJson(data);

    Out.printTitle('访客预约 · ' + data.id);
    const pairs = [
      ['访客', data.visitorName || '-'],
      ['手机号', data.visitorPhone || '-'],
      ['证件号', data.visitorIdNumber || '-'],
      ['被访人', [data.hostName, data.hostDept].filter(Boolean).join(' · ') || '-'],
      ['工号/学号', data.hostNo || '-'],
      ['到访', [data.visitDate, data.periodLabel].filter(Boolean).join(' · ') || '-'],
      ['有效期', data.validUntil || '-'],
      ['事由', data.reason || '-'],
      ['车辆', data.hasCar ? (data.plateNumber || '有') : '无'],
      ['状态', (data.status && data.status.label) || '-'],
      ['来源', (data.source && data.source.label) || '-'],
      ['提交时间', data.createdAt || '-']
    ];
    if (data.stayDays) pairs.push(['停留天数', String(data.stayDays)]);
    if (data.reviewedAt) pairs.push(['审核时间', data.reviewedAt]);
    if (data.reviewRemark) pairs.push(['审核备注', data.reviewRemark]);
    Out.printKeyValues(pairs);
    return;
  }

  if (sub === 'info' || sub === 'config') {
    const config = await client.inviteConfig();
    const permissions = await client.permissions();
    const data = Object.assign({}, config, permissions);
    if (flags.json) return Out.printJson(data);

    Out.printTitle('访客门户');
    Out.printKeyValues([
      ['邀请访客', config.canInvite ? Out.green('开放') : Out.red('未开放')],
      ['车辆登记', config.allowVehicle ? '支持' : '不支持'],
      ['每日上限', config.dailyLimit ? config.dailyLimit + ' 人' : '-'],
      ['每月上限', config.monthlyLimit ? config.monthlyLimit + ' 人' : '-'],
      ['团体预约', permissions.team ? Out.green('可用') : Out.dim('未开通')],
      ['访客管理', permissions.administrator ? Out.green('可用') : Out.dim('未开通')]
    ]);
    return;
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知访客命令：' + sub);
}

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

  const command = positionals[0];
  if (command === 'login') return handleLogin(flags);
  if (command === 'logout') return handleLogout(flags);
  if (command === 'status') return handleStatus(flags);
  if (command === 'tt' || command === 'timetable') return handleTimetable(positionals, flags);
  if (command === 'card') return handleCard(positionals, flags);
  if (command === 'activity' || command === 'act') return handleActivity(positionals, flags);
  if (command === 'msg' || command === 'message' || command === 'inbox') return handleMessage(positionals, flags);
  if (command === 'visitor' || command === 'visit') return handleVisitor(positionals, flags);

  throw new CUCError(CODES.INVALID_PARAM, '未知命令：' + command + '。运行 cuc --help 查看用法');
}

function handleError(error) {
  if (error instanceof CUCError) {
    Out.printError(error.message);
    if (error.code === CODES.AUTH_REQUIRED) {
      Out.printStatus('提示：cuc login 密码登录，或 cuc login --web 网页登录');
    }
    if (error.details && error.details.loginUrl) Out.printStatus('登录地址：' + error.details.loginUrl);
    if (error.code === CODES.AUTH_REQUIRED || error.code === CODES.AUTH_FAILED) process.exitCode = 2;
    else if (error.code === CODES.CANCELLED) process.exitCode = 130;
    else if (error.code === CODES.TIMEOUT || error.code === CODES.UPSTREAM_ERROR) process.exitCode = 3;
    else process.exitCode = 1;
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

module.exports = {
  main,
  parseArgs,
  dispatch,
  handleTimetable,
  handleCard,
  handleActivity,
  handleMessage,
  handleVisitor,
  formatMove,
  slotTime,
  slotPeriods,
  periodMap,
  activitySlotText,
  calendarTimeText
};
