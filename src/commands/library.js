'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { LibraryClient, DATABASE_TYPES } = require('../library');
const { FIELD_MAP } = require('../library-opac');
const { LibrarySeatClient, SEAT_RECORD_TYPES } = require('../library-seat');
const { LibrarySpaceClient, SPACE_RECORD_TYPES } = require('../library-space');
const { withOpacAutoAuth, refreshOpacCookies } = require('../opac-auth');
const { requireSession } = require('../auth/session');
const { parseIntegerFlag, persistSession } = require('./helpers');

const LIBRARY_USAGE = [
  '  cuc lib status',
  '  cuc lib seats [--date YYYY-MM-DD] [--floor FLOOR]',
  '  cuc lib seats my [--type all|current|history|breach] [--page N] [--size N]',
  '  cuc lib seats layout ROOM_ID',
  '  cuc lib spaces [--date YYYY-MM-DD] [--venue NAME|all] [--type TEXT] [--room TEXT] [--free]',
  '  cuc lib spaces my [--type all|reservations|breach|black] [--page N] [--size N]',
  '  cuc lib db [--type all|chinese|foreign|trial] [--search TEXT] [--page N] [--size N]',
  '  cuc lib db show ID',
  '  cuc lib news [--page N] [--size N]',
  '  cuc lib book search KEYWORD [--field all|title|author|publisher|isbn|subject|classno|summary|pubdate]',
  '                         [--page N] [--size N]',
  '  cuc lib book show ID',
  '  cuc lib book my [--page N] [--size 1-20]',
  '  cuc lib book history [--page N] [--size 1-20]',
  '  cuc lib book auth [--show] [--keep]'
];

const DB_TYPE_LABELS = {
  all: '全部',
  chinese: '中文',
  foreign: '外文',
  trial: '试用'
};

const STATUS_LABELS = {
  inLibrary: '在馆状态',
  seats: '座位预约',
  temperature: '馆内温度',
  unreadMessages: '未读消息'
};

function libraryHelpText() {
  return [
    '图书馆命令（ilib.cuc.edu.cn / lib.cuc.edu.cn / wxlib.cuc.edu.cn / rc.cuc.edu.cn）：'
  ].concat(LIBRARY_USAGE).concat([
    '',
    '  db 不带 ID 时列出数据库；带 ID 或 show ID 查看详情与访问入口',
    '  status、db、news 为公开只读接口，无需登录',
    '  seats（座位预约）与 spaces（空间预约）复用统一认证会话（需先运行 cuc login）',
    '  馆藏检索 Cookie 失效时会自动后台刷新；--show 可打开可见浏览器排查'
  ]).join('\n') + '\n';
}

function ratioText(value) {
  if (!value || value.current === null || value.total === null) return '-';
  return value.current + '/' + value.total;
}

function temperatureText(value) {
  if (value === null || value === undefined) return '-';
  return String(value) + '℃';
}

function listText(items, limit) {
  const source = items || [];
  const list = source.slice(0, limit || source.length);
  if (!list.length) return '-';
  return list.join('/') + (source.length > list.length ? '…' : '');
}

function warningsForStatus(data) {
  return Object.keys(data.errors || {}).map(function (key) {
    return (STATUS_LABELS[key] || key) + '读取失败：' + data.errors[key];
  });
}

async function status(client, flags) {
  const data = await client.status();
  if (flags.json) return Out.printJson(data);
  Out.printWarnings(warningsForStatus(data));
  Out.printTitle('图书馆实时状态');
  Out.printKeyValues([
    ['在馆', ratioText(data.inLibrary)],
    ['座位预约', ratioText(data.seats)],
    ['馆内温度', temperatureText(data.temperature)],
    ['未读消息', data.unreadMessages === null ? '-' : String(data.unreadMessages)]
  ]);
}

function databaseRow(item) {
  return [
    item.id === null ? '-' : String(item.id),
    item.name || '-',
    listText(item.languages),
    listText(item.procurement),
    item.isTrial ? (item.trialEnd || '是') : '-',
    listText(item.resourceTypes, 3)
  ];
}

async function databaseList(client, flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 20;
  const type = flags.type || 'all';
  if (DATABASE_TYPES.indexOf(type) === -1) {
    throw new CUCError(CODES.INVALID_PARAM, '--type 应为 all、chinese、foreign 或 trial');
  }
  const data = await client.databases({
    type: type,
    search: flags.search,
    page: page,
    size: size
  });
  if (flags.json) return Out.printJson(data);

  const label = data.search ? '搜索“' + data.search + '”' : DB_TYPE_LABELS[data.type];
  Out.printTitle('数据库 · ' + label + ' · ' + data.total + ' 个');
  Out.printTable(
    ['ID', '名称', '语言', '采购', '试用截止', '资源类型'],
    data.items.map(databaseRow),
    { aligns: ['right', 'left', 'left', 'left', 'left', 'left'] }
  );
  if (data.total > data.pageSize) {
    const totalPages = Math.ceil(data.total / data.pageSize);
    Out.printStatus('第 ' + data.page + ' / ' + totalPages + ' 页；用 --page 翻页');
  }
}

async function databaseDetail(client, id, flags) {
  const data = await client.database(id);
  if (flags.json) return Out.printJson(data);

  Out.printWarnings(data.warnings || []);
  Out.printTitle(data.name || ('数据库 #' + id));
  Out.printKeyValues([
    ['ID', data.id === null ? '-' : String(data.id)],
    ['别名', listText(data.aliases)],
    ['语言', listText(data.languages)],
    ['采购', listText(data.procurement)],
    ['试用', data.isTrial ? [data.trialStart || '?', data.trialEnd || '?'].join(' ~ ') : '否'],
    ['资源类型', listText(data.resourceTypes)],
    ['学科', listText(data.disciplines)],
    ['访问次数', data.clicks === null ? '-' : String(data.clicks)],
    ['更新时间', data.updatedAt || '-']
  ]);

  Out.printSection('访问入口');
  if (!data.accessUrls.length) {
    Out.printStatus('（暂无可用入口）');
  } else {
    data.accessUrls.forEach(function (item) {
      process.stdout.write('- ' + (item.title || '入口') + '：' + item.url + '\n');
    });
  }

  if (data.importantNotice) {
    Out.printSection('重要通知');
    process.stdout.write(data.importantNotice + '\n');
  }
  if (data.instructions) {
    Out.printSection('使用说明');
    process.stdout.write(data.instructions + '\n');
  }
  if (data.intro) {
    Out.printSection('数据库简介');
    process.stdout.write(data.intro + '\n');
  }
}

function databaseId(positionals, flags) {
  if (positionals[2] === 'show') {
    return positionals[3] || flags.id || null;
  }
  if (positionals[2] === 'list') return null;
  return positionals[2] || flags.id || null;
}

async function databases(client, positionals, flags) {
  const id = databaseId(positionals, flags);
  if (id) return databaseDetail(client, id, flags);
  return databaseList(client, flags);
}

async function news(client, flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 10;
  const data = await client.news({ page: page, size: size });
  if (flags.json) return Out.printJson(data);

  Out.printTitle('图书馆新闻资讯 · ' + (data.total === null ? data.items.length : data.total) + ' 条');
  Out.printTable(
    ['时间', '来源', '标题'],
    data.items.map(function (item) {
      return [item.publishedAt || '-', item.account || '-', item.title || '-'];
    })
  );
  if (data.totalPages && data.totalPages > 1) {
    Out.printStatus('第 ' + data.page + ' / ' + data.totalPages + ' 页；用 --page 翻页');
  }
}

function bookAvailability(item) {
  if (item.availableCount === null && item.holdingsCount === null) return '-';
  if (item.availableCount === null) return item.holdingsCount > 0 ? '馆藏' : '无馆藏';
  if (item.availableCount > 0) return '可借';
  if (item.holdingsCount > 0) return '已借完';
  return '无馆藏';
}

async function bookSearch(positionals, flags) {
  const keyword = positionals[3] || flags.keyword;
  if (!keyword) {
    throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lib book search <关键词>');
  }
  const field = flags.field || 'all';
  if (!FIELD_MAP[field]) {
    throw new CUCError(CODES.INVALID_PARAM, '--field 应为 ' + Object.keys(FIELD_MAP).join('、'));
  }
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 10;
  const data = await withOpacAutoAuth(function (client) {
    return client.search({
      keyword: String(keyword),
      field: field,
      page: page,
      size: size
    });
  }, { onStatus: Out.printStatus });
  if (flags.json) return Out.printJson(data);

  Out.printTitle('馆藏检索 · ' + keyword + ' · ' + data.total + ' 条');
  Out.printTable(
    ['ID', '状态', '题名', '责任者', '出版年', '馆藏', '可借', '索书号'],
    data.items.map(function (item) {
      return [
        item.recCtrlId || '-',
        bookAvailability(item),
        item.title || '-',
        item.authors || '-',
        item.year || '-',
        item.holdingsCount === null ? '-' : String(item.holdingsCount),
        item.availableCount === null ? '-' : String(item.availableCount),
        item.callNo || '-'
      ];
    }),
    { aligns: ['left', 'left', 'left', 'left', 'left', 'right', 'right', 'left'] }
  );
  if (data.totalPages > 1) {
    Out.printStatus('第 ' + data.page + ' / ' + data.totalPages + ' 页；用 --page 翻页');
  }
  if (data.items.length) {
    Out.printStatus('用 cuc lib book show <ID> 查看馆藏明细');
  }
}

async function bookShow(id, flags) {
  const data = await withOpacAutoAuth(function (client) {
    return client.detail(id);
  }, { onStatus: Out.printStatus });
  if (flags.json) return Out.printJson(data);

  Out.printWarnings(data.warnings || []);
  Out.printTitle(data.title);
  Out.printKeyValues([
    ['ID', data.recCtrlId || '-'],
    ['责任者', data.authors || data.responsibility || '-'],
    ['ISBN', data.isbn || '-'],
    ['出版', data.publication || '-'],
    ['价格', data.price || '-'],
    ['载体形态', data.physical || '-'],
    ['丛编', data.series || '-'],
    ['附注', data.notes || '-'],
    ['中图分类号', data.classNo || '-'],
    ['主题', listText(data.subjects)],
    ['借阅/收藏', (data.borrowCount === null ? '-' : String(data.borrowCount)) + ' / ' +
      (data.favoriteCount === null ? '-' : String(data.favoriteCount))],
    ['链接', data.url || '-']
  ]);

  if (data.summary) {
    Out.printSection('简介');
    process.stdout.write(data.summary + '\n');
  }

  Out.printSection('馆藏');
  if (!data.holdings.length) {
    Out.printStatus('（无馆藏）');
  } else {
    Out.printTable(
      ['分馆', '部门', '条码', '索书号', '登录号', '卷期', '状态'],
      data.holdings.map(function (item) {
        return [
          item.branch || '-',
          item.department || '-',
          item.barcode || '-',
          item.callNo || '-',
          item.loginNo || '-',
          item.volume || '-',
          item.status || '-'
        ];
      })
    );
  }

  if (data.borrowTrend.length) {
    Out.printSection('借阅趋势');
    Out.printTable(
      ['年份', '借阅人数'],
      data.borrowTrend.map(function (item) {
        return [item.year || '-', item.count === null ? '-' : String(item.count)];
      }),
      { aligns: ['left', 'right'] }
    );
  }
}

async function bookLoans(history, flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 20) || 10;
  const data = await withOpacAutoAuth(client => client.borrowPage({ history, page, size }), {
    readerJar: requireSession().jar, onStatus: Out.printStatus
  });
  if (flags.json) return Out.printJson(data);
  Out.printTitle((history ? '借阅历史' : '我的借阅') + ' · ' + data.total + ' 条 · 第 ' + data.page + ' 页');
  Out.printTable(['书目 ID', '题名', '索书号', '馆藏地', '应还日期', '状态'], data.items.map(item => [
    item.recCtrlId || '-', item.title, item.callNo || '-', item.department || '-',
    item.dueDate || '-', item.overdue ? '已逾期' : item.status || '-'
  ]));
}

async function bookAuth(flags) {
  const visible = !!flags.show;
  const result = await refreshOpacCookies({
    headless: !visible,
    keep: visible && !!flags.keep,
    onStatus: Out.printStatus
  });
  if (flags.json) {
    return Out.printJson({
      success: true,
      updatedAt: result.updatedAt,
      cookies: result.jar.cookies.length,
      verified: true
    });
  }
  Out.printSuccess('馆藏检索会话已保存（' + result.jar.cookies.length + ' 个 Cookie）');
  Out.printStatus('验证通过，可运行 cuc lib book search <关键词>');
  if (flags.keep && flags.show) Out.printStatus('按要求保留浏览器窗口');
}

function bookHelpText() {
  return ['馆藏检索命令（lib.cuc.edu.cn）：']
    .concat([
      '  cuc lib book search KEYWORD [--field all|title|author|publisher|isbn|subject|classno|summary|pubdate] [--page N] [--size N]',
      '  cuc lib book show ID',
      '  cuc lib book my [--page N] [--size 1-20]',
      '  cuc lib book history [--page N] [--size 1-20]',
      '  cuc lib book auth [--show] [--keep]'
    ])
    .concat(['', '馆藏检索 Cookie 失效时会自动在后台刷新；--show 可打开可见浏览器排查，--keep 仅与 --show 配合。'])
    .join('\n') + '\n';
}

async function handleBook(positionals, flags) {
  const action = positionals[2];
  if (!action) {
    process.stdout.write(bookHelpText());
    return;
  }
  if (action === 'auth') return bookAuth(flags);
  if (action === 'search') return bookSearch(positionals, flags);
  if (action === 'my' || action === 'history') return bookLoans(action === 'history', flags);
  if (action === 'show') {
    const id = positionals[3] || flags.id;
    if (!id) throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lib book show <ID>');
    return bookShow(id, flags);
  }
  throw new CUCError(CODES.INVALID_PARAM, '未知馆藏检索命令：' + action);
}

function libClientFor(Client, tokenKey, session) {
  return new Client({
    jar: session.jar,
    tokens: session.tokens && session.tokens[tokenKey],
    onTokens: function (tokens) {
      session.tokens = Object.assign({}, session.tokens || {}, { [tokenKey]: tokens });
      persistSession(session);
    },
    onJarChange: function () {
      persistSession(session);
    }
  });
}

function countText(value) {
  return value === null || value === undefined ? '-' : String(value);
}

function slotListText(slots) {
  if (!Array.isArray(slots) || !slots.length) return '无';
  return slots.map(function (slot) {
    return (slot.start || '?') + '-' + (slot.end || '?');
  }).join('、');
}

function printSeatRecordTable(title, items) {
  Out.printSection(title);
  if (!items.length) {
    Out.printStatus('（暂无记录）');
    return;
  }
  Out.printTable(
    ['日期', '时段', '位置', '座位', '状态', '凭证号'],
    items.map(function (item) {
      return [
        item.date || '-',
        item.timeRange || '-',
        item.location || '-',
        item.seatLabel || '-',
        item.statusLabel || '-',
        item.receipt || '-'
      ];
    })
  );
}

async function seatsList(flags) {
  const session = requireSession();
  const client = libClientFor(LibrarySeatClient, 'libSeat', session);
  const data = await client.areas({ date: flags.date, floor: flags.floor });
  if (flags.json) return Out.printJson(data);

  Out.printTitle(data.building + '实时空座 · ' + data.date);
  Out.printKeyValues([
    ['空余 / 总座', data.summary.freeSeats + ' / ' + data.summary.totalSeats],
    ['在用 / 锁定', data.summary.usedSeats + ' / ' + data.summary.lockedSeats],
    ['可选日期', data.availableDates.join('、') || '-']
  ]);
  if (!data.items.length) {
    Out.printStatus('（没有匹配的楼层或区域）');
    return;
  }
  Out.printTable(
    ['楼层', '区域', '空闲', '总座', '锁定', '电源', '靠窗'],
    data.items.map(function (item) {
      return [
        item.floorName || item.floorCode || '-',
        item.name || '-',
        countText(item.freeSeats),
        countText(item.totalSeats),
        countText(item.lockedSeats),
        countText(item.powerSeats),
        countText(item.windowSeats)
      ];
    }),
    { aligns: ['left', 'left', 'right', 'right', 'right', 'right', 'right'] }
  );
}

async function seatsMy(flags) {
  const type = flags.type || 'all';
  if (SEAT_RECORD_TYPES.indexOf(type) === -1) {
    throw new CUCError(CODES.INVALID_PARAM, '--type 应为 ' + SEAT_RECORD_TYPES.join('、'));
  }
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 10;
  const session = requireSession();
  const client = libClientFor(LibrarySeatClient, 'libSeat', session);
  const data = await client.records({ type: type, page: page, size: size });
  if (flags.json) return Out.printJson(data);

  Out.printTitle('我的座位预约记录');
  if (type === 'all' || type === 'current') {
    printSeatRecordTable('当前预约', data.current ? [data.current] : []);
    if (data.recent.length) printSeatRecordTable('最近预约', data.recent);
  }
  if (data.history) {
    printSeatRecordTable('历史预约（共 ' + data.history.total + ' 条）', data.history.items);
  }
  if (data.breach) {
    Out.printSection('违约记录（共 ' + data.breach.total + ' 条）');
    if (!data.breach.items.length) {
      Out.printStatus('（暂无违约记录）');
    } else {
      Out.printTable(
        ['日期', '时段', '位置', '座位', '原因'],
        data.breach.items.map(function (item) {
          return [
            item.date || '-',
            item.timeRange || '-',
            item.location || '-',
            item.seatLabel || '-',
            item.reason || '-'
          ];
        })
      );
    }
  }
}

async function seatsLayout(positionals, flags) {
  const id = positionals[3] || flags.id;
  if (typeof id !== 'string' || !id.trim()) {
    throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lib seats layout 区域ID');
  }
  const session = requireSession();
  const data = await libClientFor(LibrarySeatClient, 'libSeat', session).layout(id);
  if (flags.json) return Out.printJson(data);
  Out.printTitle(data.area.name + ' 座位布局');
  Out.printKeyValues([
    ['楼层', data.area.floorName || '-'],
    ['座位图元', String(data.seats.length)],
    ['区域总座位', countText(data.area.totalSeats)]
  ]);
  Out.printStatus('布局仅含静态座位坐标；完整数据请使用 --json，不代表实时占用。');
}

async function handleSeats(positionals, flags) {
  const action = positionals[2];
  if (!action || action === 'list') return seatsList(flags);
  if (action === 'my') return seatsMy(flags);
  if (action === 'layout') return seatsLayout(positionals, flags);
  throw new CUCError(CODES.INVALID_PARAM, '未知座位预约命令：' + action + '（支持 list、my、layout）');
}

async function spacesList(flags) {
  const session = requireSession();
  const client = libClientFor(LibrarySpaceClient, 'libSpace', session);
  const data = await client.spaces({
    date: flags.date,
    venue: flags.venue,
    type: flags.type,
    room: flags.room,
    freeOnly: !!flags.free
  });
  if (flags.json) return Out.printJson(data);

  Out.printTitle('空间可预约时段 · ' + data.date);
  Out.printKeyValues([
    ['场馆范围', data.venue || '图书馆'],
    ['可预约 / 总数', data.freeRoomCount + ' / ' + data.total],
    ['开放日期', data.availableDates.join('、') || '-']
  ]);
  if (!data.items.length) {
    Out.printStatus('（没有符合条件的空间）');
    return;
  }
  Out.printTable(
    ['场馆', '类型', '空间', '位置', '容量', '开放时间', '可预约时段'],
    data.items.map(function (item) {
      const openRange = item.openTime && item.closeTime ? item.openTime + '-' + item.closeTime : '-';
      return [
        item.venueName || '-',
        item.roomTypeName || '-',
        item.name || '-',
        item.address || '-',
        item.capacity === null ? '-' : String(item.capacity) + '人',
        openRange,
        slotListText(item.freeSlots)
      ];
    }),
    { aligns: ['left', 'left', 'left', 'left', 'right', 'left', 'left'] }
  );
}

async function spacesMy(flags) {
  const type = flags.type || 'all';
  if (SPACE_RECORD_TYPES.indexOf(type) === -1) {
    throw new CUCError(CODES.INVALID_PARAM, '--type 应为 ' + SPACE_RECORD_TYPES.join('、'));
  }
  const page = parseIntegerFlag(flags, 'page', 1, 999) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 10;
  const session = requireSession();
  const client = libClientFor(LibrarySpaceClient, 'libSpace', session);
  const data = await client.records({ type: type, page: page, size: size });
  if (flags.json) return Out.printJson(data);

  Out.printTitle('我的空间预约记录');
  if (data.reservations) {
    Out.printSection('预约记录（共 ' + data.reservations.total + ' 条）');
    if (!data.reservations.items.length) {
      Out.printStatus('（暂无预约记录）');
    } else {
      Out.printTable(
        ['日期', '时段', '空间', '状态', '签到', '同伴'],
        data.reservations.items.map(function (item) {
          const range = item.startTime && item.endTime ? item.startTime + '-' + item.endTime : '-';
          const people = item.participants.map(function (p) {
            return (p.name || p.studentId || '-') + (p.isMaster ? '(主)' : '');
          }).join('、') || '-';
          return [
            item.date || '-',
            range,
            item.roomName || '-',
            item.statusLabel || '-',
            item.signStatus || '-',
            people
          ];
        })
      );
    }
  }
  if (data.breach) {
    Out.printSection('违约记录（共 ' + data.breach.total + ' 条）');
    if (!data.breach.items.length) {
      Out.printStatus('（暂无违约记录）');
    } else {
      Out.printTable(
        ['日期', '时段', '空间', '原因'],
        data.breach.items.map(function (item) {
          const range = item.startTime && item.endTime ? item.startTime + '-' + item.endTime : '-';
          return [item.date || '-', range, item.roomName || '-', item.reason || '-'];
        })
      );
    }
  }
  if (data.black) {
    Out.printSection('黑名单记录（共 ' + data.black.total + ' 条）');
    if (!data.black.items.length) {
      Out.printStatus('（暂无黑名单记录）');
    } else {
      Out.printTable(
        ['生效时间', '解除日期', '原因'],
        data.black.items.map(function (item) {
          return [item.createdAt || '-', item.endDate || '-', item.reason || '-'];
        })
      );
    }
  }
}

async function handleSpaces(positionals, flags) {
  const action = positionals[2];
  if (!action || action === 'list') return spacesList(flags);
  if (action === 'my') return spacesMy(flags);
  throw new CUCError(CODES.INVALID_PARAM, '未知空间预约命令：' + action + '（支持 list、my）');
}

async function handleLibrary(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(libraryHelpText());
    return;
  }
  if (sub === 'seats' || sub === 'seat') return handleSeats(positionals, flags);
  if (sub === 'spaces' || sub === 'space') return handleSpaces(positionals, flags);

  const client = new LibraryClient();

  if (sub === 'status') return status(client, flags);
  if (sub === 'news') return news(client, flags);
  if (sub === 'book') return handleBook(positionals, flags);
  if (sub === 'db' || sub === 'database' || sub === 'databases') {
    return databases(client, positionals, flags);
  }
  throw new CUCError(CODES.INVALID_PARAM, '未知图书馆命令：' + sub);
}

module.exports = {
  handleLibrary,
  LIBRARY_USAGE,
  ratioText,
  listText,
  bookAvailability
};
