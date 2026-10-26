'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { LibraryClient, DATABASE_TYPES } = require('../library');
const { FIELD_MAP } = require('../library-opac');
const { withOpacAutoAuth, refreshOpacCookies } = require('../opac-auth');
const { parseIntegerFlag } = require('./helpers');

const LIBRARY_USAGE = [
  '  cuc lib status',
  '  cuc lib db [--type all|chinese|foreign|trial] [--search TEXT] [--page N] [--size N]',
  '  cuc lib db show ID',
  '  cuc lib news [--page N] [--size N]',
  '  cuc lib book search KEYWORD [--field all|title|author|publisher|isbn|subject|classno|summary|pubdate]',
  '                         [--page N] [--size N]',
  '  cuc lib book show ID',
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
    '图书馆命令（ilib.cuc.edu.cn / lib.cuc.edu.cn）：'
  ].concat(LIBRARY_USAGE).concat([
    '',
    '  db 不带 ID 时列出数据库；带 ID 或 show ID 查看详情与访问入口',
    '  status、db、news 为公开只读接口，无需登录',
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
  if (action === 'show') {
    const id = positionals[3] || flags.id;
    if (!id) throw new CUCError(CODES.INVALID_PARAM, '用法：cuc lib book show <ID>');
    return bookShow(id, flags);
  }
  throw new CUCError(CODES.INVALID_PARAM, '未知馆藏检索命令：' + action);
}

async function handleLibrary(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(libraryHelpText());
    return;
  }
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
  libraryHelpText,
  LIBRARY_USAGE,
  ratioText,
  listText,
  bookAvailability
};
