'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { VisitorClient, resolveVisitorStatus, STATUS_LABELS: VISITOR_STATUS_LABELS } = require('../visitor');
const { isDateString } = require('../util');
const { parseIntegerFlag, pageSummary, portalClientFor } = require('./helpers');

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
  const client = portalClientFor(VisitorClient, session);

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
    Out.printKeyValues(pageSummary(data));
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

module.exports = { handleVisitor, visitorHelpText, parseVisitorDateRange };
