'use strict';

const Out = require('../output');
const { requireSession } = require('../auth/session');
const { PortalClient } = require('../portal');
const { persistSession, pickSubcommand } = require('./helpers');

const PORTAL_USAGE = [
  '  cuc portal summary',
  '  cuc portal todo',
  '  cuc portal schedule',
  '  cuc portal services [--search TEXT] [--category TEXT]',
  '  cuc portal profile'
];

function portalHelpText() {
  return ['信息门户命令（i.cuc.edu.cn）：']
    .concat(PORTAL_USAGE)
    .concat(['', '  聚合门户待办、日程节次、常用服务目录、身份信息与最新校内公告。'])
    .join('\n') + '\n';
}

function formatDeadline(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (isNaN(date.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const map = {};
  for (let i = 0; i < parts.length; i++) map[parts[i].type] = parts[i].value;
  return map.year + '-' + map.month + '-' + map.day + ' ' + map.hour + ':' + map.minute;
}

function renderTodoSections(todos) {
  Out.printKeyValues([
    ['待办总数', String(todos.totalCount)],
    ['行政审批待办', String(todos.admin.count)],
    ['畅课作业待办', String(todos.course.count)]
  ]);
  if (todos.admin.items.length) {
    Out.printSection('行政待办');
    Out.printTable(
      ['时间', '来源', '状态', '标题'],
      todos.admin.items.map(function (item) {
        return [item.time || '-', item.source || '-', item.status || '-', item.title || '-'];
      })
    );
  }
  if (todos.course.items.length) {
    Out.printSection('畅课作业待办');
    Out.printTable(
      ['截止时间', '课程', '标题', '类型'],
      todos.course.items.map(function (item) {
        return [formatDeadline(item.endTime), item.courseName || '-', item.title || '-', item.type || '-'];
      })
    );
  }
}

function renderScheduleSections(schedule) {
  const dateKeys = Object.keys(schedule.dates || {});
  if (dateKeys.length) {
    Out.printSection('门户日程');
    const rows = [];
    dateKeys.forEach(function (dateKey) {
      (schedule.dates[dateKey] || []).forEach(function (entry) {
        if (entry && typeof entry === 'object') {
          rows.push([
            dateKey,
            entry.lesson || (entry.startTime ? entry.startTime + (entry.endTime ? '-' + entry.endTime : '') : '-'),
            entry.title || '-',
            entry.location || '-',
            entry.teacher || '-'
          ]);
        } else {
          rows.push([dateKey, '-', String(entry), '-', '-']);
        }
      });
    });
    Out.printTable(['日期', '节次/时间', '标题', '地点', '教师'], rows);
  } else {
    Out.printStatus('门户日程卡片暂无排期条目');
  }

  if (schedule.lessonConfig.length) {
    Out.printSection('节次时间配置');
    Out.printTable(
      ['节次', '开始', '结束'],
      schedule.lessonConfig.map(function (item) {
        return [item.code || '-', item.startTime || '-', item.endTime || '-'];
      }),
      { aligns: ['right', 'left', 'left'] }
    );
  }
}

function profilePairs(profile) {
  const pairs = [
    ['账号', profile.account || '-'],
    ['姓名', profile.name || '-'],
    ['身份类别', profile.category || '-'],
    ['所属部门', profile.department || '-'],
    ['入学日期', profile.enterSchoolDate || '-'],
    ['状态', profile.lifeCycle || '-'],
    ['手机', profile.phone || '-'],
    ['邮箱', profile.email || '-']
  ];
  if (profile.registrationWid) pairs.push(['报到编号', profile.registrationWid]);
  if (profile.orgs && profile.orgs.length) {
    const names = profile.orgs.map(function (o) {
      return (o && (o.orgName || o.name || o.deptName)) || String(o);
    }).filter(Boolean);
    if (names.length) pairs.push(['组织归属', names.join('、')]);
  }
  return pairs;
}

async function handleTodo(client, flags) {
  const data = await client.todos();
  if (flags.json) return Out.printJson(data);
  Out.printTitle('门户待办');
  renderTodoSections(data);
}

async function handleSchedule(client, flags) {
  const data = await client.schedule();
  if (flags.json) return Out.printJson(data);
  Out.printTitle('门户日程与节次');
  renderScheduleSections(data);
}

async function handleServices(client, flags) {
  const data = await client.services({
    search: flags.search,
    category: flags.category
  });
  if (flags.json) return Out.printJson(data);

  Out.printTitle('校内服务目录');
  Out.printTable(
    ['分类', '名称', '链接'],
    data.items.map(function (item) {
      return [item.category || '-', item.name || '-', item.url || '-'];
    })
  );
  const summaryPairs = [['服务数', String(data.total)]];
  if (data.hotline && data.hotline.phoneUrl) summaryPairs.push(['常用电话', data.hotline.phoneUrl]);
  if (data.hotline && data.hotline.safetyUrl) summaryPairs.push(['安全保卫', data.hotline.safetyUrl]);
  Out.printKeyValues(summaryPairs);
}

async function handleProfile(client, flags) {
  const data = await client.profile();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('门户身份信息');
  Out.printKeyValues(profilePairs(data));
  if (data.personalInfo && data.personalInfo.infoList && data.personalInfo.infoList.length) {
    Out.printSection('个人数据卡片');
    Out.printKeyValues(data.personalInfo.infoList.map(function (item) {
      return [item.label || '-', item.value || '-'];
    }));
  }
}

async function handleSummary(client, flags) {
  const data = await client.summary();
  if (flags.json) return Out.printJson(data);

  Out.printTitle('信息门户概览');
  Out.printSection('身份概览');
  Out.printKeyValues([
    ['账号', data.profile.account || '-'],
    ['姓名', data.profile.name || '-'],
    ['所属部门', data.profile.department || '-'],
    ['身份类别', data.profile.category || '-']
  ]);

  Out.printSection('待办汇总');
  renderTodoSections(data.todos);

  const dateKeys = Object.keys(data.schedule.dates || {});
  Out.printSection('门户日程');
  if (dateKeys.length) {
    renderScheduleSections({ lessonConfig: [], dates: data.schedule.dates });
  } else {
    Out.printStatus('今日暂无门户日程条目（节次配置共 ' + data.schedule.lessonConfig.length + ' 节）');
  }

  Out.printSection('最新校园公告');
  Out.printTable(
    ['发布时间', '栏目', '部门', '标题', 'ID'],
    data.notices.items.map(function (item) {
      return [item.publishTime || '-', item.columnName || '-', item.department || '-', item.title || '-', item.id || '-'];
    })
  );
}

const SUBCOMMANDS = {
  summary: handleSummary,
  todo: handleTodo,
  schedule: handleSchedule,
  services: handleServices,
  profile: handleProfile
};

async function handlePortal(positionals, flags) {
  const run = pickSubcommand(positionals, SUBCOMMANDS, portalHelpText, '信息门户');
  if (!run) return;
  const session = requireSession();
  const client = new PortalClient({
    jar: session.jar,
    onLogin: function () { persistSession(session); }
  });
  return run(client, flags, positionals);
}

module.exports = { handlePortal, PORTAL_USAGE };
