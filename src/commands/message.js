'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { MessageClient } = require('../message');
const { saveSession } = require('../store');
const { parseIntegerFlag, pageSummary } = require('./helpers');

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
    Out.printKeyValues(pageSummary(data, {
      extra: data.unreadCount && filter === 'all' ? [['未读', String(data.unreadCount)]] : []
    }));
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

module.exports = { handleMessage, messageHelpText };
