'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { CardClient } = require('../card');
const { lastMonths } = require('../util');
const { parseIntegerFlag, persistSession } = require('./helpers');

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

async function handleCard(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(cardHelpText());
    return;
  }
  const session = requireSession();
  const client = new CardClient(session.jar, {
    onJarChange: function () { persistSession(session); }
  });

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

module.exports = { handleCard, cardHelpText };
