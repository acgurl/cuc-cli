'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { ActivityClient, resolveCalendarRange } = require('../activity');
const { parseIntegerFlag, pageSummary, portalClientFor } = require('./helpers');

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
  const client = portalClientFor(ActivityClient, session);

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
    Out.printKeyValues(pageSummary(data, { totalPages: Math.ceil(data.total / size) || 0 }));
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
    const summary = data.page ? pageSummary(data) : [['总数', String(data.total)]];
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

module.exports = { handleActivity, activityHelpText, activitySlotText, calendarTimeText };
