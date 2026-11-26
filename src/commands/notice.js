'use strict';

const Out = require('../output');
const { requireSession } = require('../auth/session');
const { PortalClient } = require('../portal');
const { parseIntegerFlag, requireId, pageSummary, persistSession, pickSubcommand } = require('./helpers');

const NOTICE_USAGE = [
  '  cuc notice list [--column NAME|ID] [--search TEXT] [--unread]',
  '                  [--page N] [--size N] [--all]',
  '  cuc notice show ID',
  '  cuc notice columns'
];

function noticeHelpText() {
  return [
    '校园公告命令（i.cuc.edu.cn）：'
  ].concat(NOTICE_USAGE).concat([
    '    --column 可传栏目名称或 ID，默认全部；--unread 只看未读；--all 获取全部页',
    '  cuc notices 是 cuc notice 的别名'
  ]).join('\n') + '\n';
}

function noticeState(item) {
  const parts = [item.read ? '已读' : '未读'];
  if (item.pinned) parts.push('置顶');
  return parts.join(' · ');
}

function printNoticeTable(items) {
  Out.printTable(
    ['发布时间', '栏目', '状态', '部门', '标题', 'ID'],
    items.map(function (item) {
      return [
        item.publishTime || '-',
        item.columnName || '-',
        noticeState(item),
        item.department || '-',
        item.title || '-',
        item.id || '-'
      ];
    }),
    { aligns: ['left', 'left', 'left', 'left', 'left', 'left'] }
  );
}

async function listColumns(client, flags) {
  const items = await client.noticeColumns();
  if (flags.json) return Out.printJson({ items: items });

  Out.printTitle('校园公告栏目');
  Out.printTable(
    ['栏目', 'ID', '说明'],
    items.map(function (item) {
      return [item.name || '-', item.id || '-', item.description || '-'];
    })
  );
  Out.printKeyValues([['栏目数', String(items.length)]]);
}

async function listNotices(client, flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 10000) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 50) || 10;
  const column = await client.resolveNoticeColumn(flags.column);
  const data = await client.notices({
    columnId: column.id,
    search: flags.search,
    unread: !!flags.unread,
    page: page,
    size: size,
    all: !!flags.all
  });
  if (flags.json) {
    return Out.printJson(Object.assign({ column: column.name }, data));
  }

  Out.printTitle('校园公告 · ' + column.name + (flags.unread ? ' · 未读' : ''));
  printNoticeTable(data.items);
  Out.printKeyValues(pageSummary(data));
}

async function showNotice(client, flags, positionals) {
  const id = requireId(positionals, flags, '请提供公告 ID，例如 cuc notice show 60912E0075FCC5B2E063210B10AC76CE');
  const data = await client.noticeDetail(id);
  if (flags.json) return Out.printJson(data);

  Out.printTitle(data.title || ('公告 ' + id));
  const pairs = [
    ['部门', data.department || '-'],
    ['发布人', data.publisher || '-'],
    ['发布时间', data.publishTime || '-'],
    ['阅读数', data.readCount === null ? '-' : String(data.readCount)],
    ['推送渠道', data.channels.length ? data.channels.join('、') : '-'],
    ['公告ID', data.id || id]
  ];
  Out.printKeyValues(pairs);

  if (data.content) {
    Out.printSection('正文');
    process.stdout.write(data.content + '\n');
  }
  if (data.attachments.length) {
    Out.printSection('附件');
    Out.printTable(
      ['文件名', 'ID', '链接'],
      data.attachments.map(function (item) {
        return [item.name || '-', item.id || '-', item.url || '-'];
      })
    );
  }
}

const SUBCOMMANDS = {
  columns: listColumns,
  list: listNotices,
  show: showNotice,
  detail: showNotice
};

async function handleNotice(positionals, flags) {
  const run = pickSubcommand(positionals, SUBCOMMANDS, noticeHelpText, '校园公告');
  if (!run) return;
  const session = requireSession();
  const client = new PortalClient({
    jar: session.jar,
    onLogin: function () { persistSession(session); }
  });
  return run(client, flags, positionals);
}

module.exports = { handleNotice, NOTICE_USAGE };
