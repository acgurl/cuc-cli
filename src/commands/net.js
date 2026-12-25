'use strict';

const Out = require('../output');
const { CUCError, CODES, authRequired } = require('../errors');
const {
  loadConfig,
  saveConfig,
  loadSession,
  loadInetSession,
  saveInetSession,
  clearInetSession,
  inetPath
} = require('../store');
const { promptText, promptHidden } = require('../prompt');
const { isDateString } = require('../util');
const { InetClient, INET_LOGIN_URL, INET_AUTH_MESSAGE, PAY_RECORD_TYPES } = require('../inet');
const { loginInetWithPassword, loginInetWithBrowser } = require('../inet-auth');
const { parseIntegerFlag, pageSummary, pickSubcommand } = require('./helpers');

const NET_USAGE = [
  '  cuc net login [--web|--password] [--user 学号] [--password-stdin] [--open]',
  '                [--headless|--show] [--cdp-url URL] [--no-open] [--keep]',
  '                                             登录校园网自助平台（会话独立保存）',
  '  cuc net logout                             清除校园网本地会话',
  '  cuc net status                             账户概览、在线设备与产品套餐',
  '  cuc net devices                            在线设备列表',
  '  cuc net profile                            个人资料、账户状态与有效流量包',
  '  cuc net mac                                无感知认证开关与已授权设备',
  '  cuc net packages                           当前流量与可订购套餐列表',
  '  cuc net suspension                         账号报停状态与报停记录',
  '  cuc net auth-log [--from DATE] [--to DATE] [--page N] [--size N] [--all]',
  '                                             认证日志',
  '  cuc net detail-log [--from DATE] [--to DATE] [--page N] [--size N] [--all]',
  '                                             上网明细',
  '  cuc net pay-log [--from DATE] [--to DATE] [--type all|account|product|package]',
  '                  [--page N] [--size N] [--all]',
  '                                             缴费清单'
];

function netHelpText() {
  return ['校园网自助平台命令（inet.cuc.edu.cn，只读查询）：'].concat(NET_USAGE).join('\n') + '\n';
}

function readStdin() {
  if (process.stdin.isTTY) {
    return Promise.reject(new CUCError(CODES.INVALID_PARAM, '--password-stdin 需要从管道读取密码'));
  }
  return new Promise(function (resolve, reject) {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', function (chunk) { data += chunk; });
    process.stdin.on('end', function () { resolve(data.replace(/[\r\n]+$/, '')); });
    process.stdin.on('error', reject);
  });
}

function tryLoadSsoJar() {
  try {
    const session = loadSession();
    return session && session.jar ? session.jar : null;
  } catch (error) {
    return null;
  }
}

function requireInetSession() {
  const session = loadInetSession();
  if (!session) throw authRequired(INET_LOGIN_URL, INET_AUTH_MESSAGE);
  return session;
}

function inetClient() {
  const session = requireInetSession();
  return new InetClient(session.jar, {
    ssoJar: tryLoadSsoJar(),
    onJarChange: function (jar) {
      saveInetSession(jar, { source: session.source, username: session.username });
    }
  });
}

function dateFlag(flags, name) {
  const value = flags[name];
  if (value === undefined) return undefined;
  if (!isDateString(value)) {
    throw new CUCError(CODES.INVALID_PARAM, '--' + name + ' 应为有效日期，格式 YYYY-MM-DD');
  }
  return value;
}

function logQueryOptions(flags) {
  const from = dateFlag(flags, 'from');
  const to = dateFlag(flags, 'to');
  if (from && to && from > to) {
    throw new CUCError(CODES.INVALID_PARAM, '--from 不能晚于 --to');
  }
  return {
    from: from,
    to: to,
    page: parseIntegerFlag(flags, 'page', 1, 9999) || 1,
    size: parseIntegerFlag(flags, 'size', 1, 100) || 10,
    all: !!flags.all
  };
}

function resolveNetLoginMode(flags, env) {
  const f = flags || {};
  const e = env || process.env;
  const explicitWeb = !!(f.web || f.headless || f.show || f.keep || f['cdp-url'] || f['no-open']);
  const explicitPassword = !!(f.password || f['password-stdin'] || f.user);
  if (explicitWeb && explicitPassword) {
    throw new CUCError(CODES.INVALID_PARAM, '登录方式选项冲突（--web 与 --password 不能同时使用）');
  }
  if (explicitPassword) return 'password';
  if (explicitWeb) return 'web';
  if (e.CUC_PASSWORD) return 'password';
  return 'web';
}

async function netLogin(flags) {
  if (flags.headless && flags.show) {
    throw new CUCError(CODES.INVALID_PARAM, '--headless 与 --show 不能同时使用');
  }
  const mode = resolveNetLoginMode(flags);
  if (mode === 'web') {
    const result = await loginInetWithBrowser({
      keep: !!flags.keep,
      headless: !!flags.headless,
      show: !!flags.show,
      noOpen: !!flags['no-open'],
      cdpUrl: flags['cdp-url'],
      onStatus: Out.printStatus
    });
    Out.printSuccess('校园网登录成功（网页登录），会话已保存到 ' + inetPath());
    if (result.kept) Out.printStatus('按要求保留浏览器窗口');
    return;
  }

  const config = loadConfig();
  let username = flags.user || process.env.CUC_USERNAME || config.username;
  if (!username) {
    username = String(await promptText('学工号：')).trim();
  }
  if (!username) throw new CUCError(CODES.INVALID_PARAM, '未提供用户名');

  let password = process.env.CUC_PASSWORD;
  if (flags['password-stdin']) password = await readStdin();
  else if (!password) password = await promptHidden('校园网密码：');
  if (!password) throw new CUCError(CODES.INVALID_PARAM, '未提供密码');

  await loginInetWithPassword({
    username: username,
    password: password,
    ssoJar: tryLoadSsoJar(),
    open: !!flags.open,
    onStatus: Out.printStatus,
    onCaptcha: async function (context) {
      if (context.opened) {
        Out.printStatus('验证码图片已打开：' + context.file);
      } else {
        Out.printStatus('验证码图片已保存到：' + context.file + '（可加 --open 自动打开）');
      }
      return promptText('请输入验证码：');
    }
  });
  saveConfig({ username: username });
  Out.printSuccess('校园网登录成功（密码登录），会话已保存到 ' + inetPath());
}

function netLogout() {
  const removed = clearInetSession();
  Out.printSuccess(removed ? '校园网本地会话已清除' : '当前没有保存的校园网会话');
}

function boolLabel(value, yesText, noText) {
  if (value === true) return yesText || '是';
  if (value === false) return noText || '否';
  return '-';
}

async function netStatus(flags) {
  const data = await inetClient().home();
  if (flags.json) return Out.printJson(data);

  const acc = data.account;
  Out.printTitle('校园网自助平台 · 账户概览');
  Out.printKeyValues([
    ['学工号', Out.orDash(acc.studentId)],
    ['姓名', Out.orDash(acc.name)],
    ['账户状态', Out.orDash(acc.status)],
    ['总可用流量', Out.orDash(acc.availableTraffic)],
    ['无感知认证', boolLabel(acc.macAuthEnabled, '已开启', '已关闭')],
    ['在线设备', acc.onlineCount === null ? '-' : String(acc.onlineCount)]
  ]);

  Out.printSection('在线设备');
  Out.printTable(
    ['IP地址', '上线时间', '已用流量', '产品', 'MAC地址', '备注'],
    data.onlineDevices.map(function (dev) {
      return [
        Out.orDash(dev.ip),
        Out.orDash(dev.onlineAt),
        Out.orDash(dev.usedTraffic),
        Out.orDash(dev.productName),
        Out.orDash(dev.mac),
        Out.orDash(dev.remark)
      ];
    }),
    { aligns: ['left', 'left', 'right', 'left', 'left', 'left'] }
  );

  Out.printSection('产品与计费');
  Out.printTable(
    ['ID', '产品名称', '计费策略', '已用流量', '结算日期'],
    data.products.map(function (p) {
      return [
        Out.orDash(p.id),
        Out.orDash(p.name),
        Out.orDash(p.policy),
        Out.orDash(p.usedTraffic),
        Out.orDash(p.settlementDate)
      ];
    }),
    { aligns: ['right', 'left', 'left', 'right', 'left'] }
  );

  const packages = [];
  data.products.forEach(function (p) {
    (p.packages || []).forEach(function (pkg) {
      packages.push([
        Out.orDash(pkg.name),
        Out.orDash(p.name),
        Out.orDash(pkg.remainingTraffic),
        Out.orDash(pkg.totalTraffic),
        pkg.percent === null ? '-' : pkg.percent + '%',
        Out.orDash(pkg.price),
        Out.orDash(pkg.expireAt)
      ]);
    });
  });
  if (packages.length) {
    Out.printSection('套餐包');
    Out.printTable(
      ['套餐名称', '所属产品', '剩余流量', '总流量', '余量占比', '金额', '过期时间'],
      packages,
      { aligns: ['left', 'left', 'right', 'right', 'right', 'right', 'left'] }
    );
  }
  if (data.billingExplanation) {
    Out.printSection('计费说明');
    process.stdout.write(data.billingExplanation + '\n');
  }
}

async function netDevices(flags) {
  const data = await inetClient().devices();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网在线设备（' + data.onlineCount + '）');
  Out.printTable(
    ['IP地址', '上线时间', '已用流量', '产品', 'MAC地址', '备注'],
    data.devices.map(function (dev) {
      return [
        Out.orDash(dev.ip),
        Out.orDash(dev.onlineAt),
        Out.orDash(dev.usedTraffic),
        Out.orDash(dev.productName),
        Out.orDash(dev.mac),
        Out.orDash(dev.remark)
      ];
    }),
    { aligns: ['left', 'left', 'right', 'left', 'left', 'left'] }
  );
}

async function netProfile(flags) {
  const data = await inetClient().profile();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网用户中心');
  Out.printKeyValues([
    ['学工号', Out.orDash(data.studentId)],
    ['姓名', Out.orDash(data.name)],
    ['产品组', Out.orDash(data.group)],
    ['邮箱', Out.orDash(data.email)],
    ['手机号', Out.orDash(data.phone)],
    ['账户状态', Out.orDash(data.accountStatus)],
    ['结算日期', Out.orDash(data.settlementDate)]
  ]);

  Out.printSection('有效流量包');
  Out.printTable(
    ['套餐名称', '产品名称', '购买时间', '剩余流量', '过期时间'],
    data.packages.map(function (pkg) {
      return [
        Out.orDash(pkg.name),
        Out.orDash(pkg.productName),
        Out.orDash(pkg.purchasedAt),
        Out.orDash(pkg.remainingTraffic),
        Out.orDash(pkg.expireAt)
      ];
    }),
    { aligns: ['left', 'left', 'left', 'right', 'left'] }
  );
}

async function netMac(flags) {
  const data = await inetClient().macAuth();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网无感知认证');
  Out.printKeyValues([['开关状态', boolLabel(data.enabled, '已开启', '已关闭')]]);
  Out.printSection('已授权设备');
  Out.printTable(
    ['设备名称', 'MAC地址', '添加时间', '锁定状态'],
    data.devices.map(function (dev) {
      return [
        Out.orDash(dev.name),
        Out.orDash(dev.mac),
        Out.orDash(dev.addedAt),
        boolLabel(dev.locked, '已锁定', '未锁定')
      ];
    })
  );
}

async function netPackages(flags) {
  const data = await inetClient().packages();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网套餐服务');
  Out.printKeyValues([
    ['当前剩余流量', Out.orDash(data.remainingTraffic)],
    ['产品组', Out.orDash(data.productGroup)],
    ['在线终端', (data.onlineCount === null ? '-' : data.onlineCount) + ' / ' + (data.maxOnline === null ? '-' : data.maxOnline) + ' 台']
  ]);
  if (data.notice) Out.printStatus(data.notice);

  Out.printSection('可订购套餐');
  Out.printTable(
    ['ID', '套餐名称', '价格', '流量/说明'],
    data.packages.map(function (pkg) {
      return [
        Out.orDash(pkg.id),
        Out.orDash(pkg.name),
        Out.orDash(pkg.price),
        Out.orDash(pkg.description || pkg.quota)
      ];
    }),
    { aligns: ['right', 'left', 'right', 'left'] }
  );
}

async function netSuspension(flags) {
  const data = await inetClient().suspension();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网账号报停与复通');
  Out.printKeyValues([
    ['当前状态', Out.orDash(data.status)],
    ['说明', Out.orDash(data.description)]
  ]);
  Out.printSection('报停记录');
  Out.printTable(
    ['报停时间', '复通时间', '报停时长', '状态'],
    data.records.map(function (item) {
      return [
        Out.orDash(item.stoppedAt),
        Out.orDash(item.resumedAt),
        Out.orDash(item.duration),
        Out.orDash(item.status)
      ];
    })
  );
}

async function netAuthLog(flags) {
  const data = await inetClient().authLogs(logQueryOptions(flags));
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网认证日志');
  Out.printTable(
    ['认证时间', 'IP地址', 'MAC地址', '结果', '失败原因'],
    data.items.map(function (item) {
      return [
        Out.orDash(item.time),
        Out.orDash(item.ip),
        Out.orDash(item.mac),
        Out.orDash(item.result),
        Out.orDash(item.reason)
      ];
    })
  );
  Out.printKeyValues(pageSummary(data));
}

async function netDetailLog(flags) {
  const data = await inetClient().detailLogs(logQueryOptions(flags));
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网上网明细');
  Out.printTable(
    ['账号', '上线时间', '下线时间', 'MAC地址', '设备系统', 'IP地址', '使用流量', '使用时长'],
    data.items.map(function (item) {
      return [
        Out.orDash(item.account),
        Out.orDash(item.onlineAt),
        Out.orDash(item.offlineAt),
        Out.orDash(item.mac),
        Out.orDash(item.os),
        Out.orDash(item.ip),
        Out.orDash(item.usedTraffic),
        Out.orDash(item.duration)
      ];
    }),
    { aligns: ['left', 'left', 'left', 'left', 'left', 'left', 'right', 'left'] }
  );
  Out.printKeyValues(pageSummary(data));
}

async function netPayLog(flags) {
  const opts = logQueryOptions(flags);
  const type = flags.type || 'all';
  if (!Object.prototype.hasOwnProperty.call(PAY_RECORD_TYPES, type)) {
    throw new CUCError(CODES.INVALID_PARAM, '--type 应为 all、account、product 或 package');
  }
  opts.type = type;
  const data = await inetClient().payLogs(opts);
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校园网缴费清单 · ' + data.typeLabel);
  Out.printTable(
    ['交易时间', '交易类型', '金额', '支付方式', '状态'],
    data.items.map(function (item) {
      return [
        Out.orDash(item.time),
        Out.orDash(item.type),
        Out.orDash(item.amount),
        Out.orDash(item.payMethod),
        Out.orDash(item.status)
      ];
    }),
    { aligns: ['left', 'left', 'right', 'left', 'left'] }
  );
  Out.printKeyValues(pageSummary(data));
}

const NET_ACTIONS = {
  login: function (flags) { return netLogin(flags); },
  logout: function () { return netLogout(); },
  status: function (flags) { return netStatus(flags); },
  home: function (flags) { return netStatus(flags); },
  info: function (flags) { return netStatus(flags); },
  devices: function (flags) { return netDevices(flags); },
  online: function (flags) { return netDevices(flags); },
  profile: function (flags) { return netProfile(flags); },
  center: function (flags) { return netProfile(flags); },
  mac: function (flags) { return netMac(flags); },
  packages: function (flags) { return netPackages(flags); },
  package: function (flags) { return netPackages(flags); },
  suspension: function (flags) { return netSuspension(flags); },
  stop: function (flags) { return netSuspension(flags); },
  'auth-log': function (flags) { return netAuthLog(flags); },
  'detail-log': function (flags) { return netDetailLog(flags); },
  'pay-log': function (flags) { return netPayLog(flags); }
};

async function handleNet(positionals, flags) {
  const action = pickSubcommand(positionals, NET_ACTIONS, netHelpText, '校园网');
  if (!action) return null;
  return action(flags);
}

module.exports = {
  handleNet,
  NET_USAGE,
  resolveNetLoginMode
};
