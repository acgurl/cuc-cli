'use strict';
const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { LabClient } = require('../lab');
const { parseIntegerFlag, pickSubcommand } = require('./helpers');

const LAB_USAGE = [
  '  cuc lab list [--search TEXT] [--page N] [--size N]  实验室公开列表',
  '  cuc lab calendar ID [--month YYYY-MM]             实验室月历（统一认证）',
  '  cuc lab slots ID [--date YYYY-MM-DD]              指定日期可约时段（统一认证）'
];
function render(data, flags, action) {
  if (flags.json) return Out.printJson(data);
  if (action === 'list') return Out.printTable(['编号','实验室','房间','学院'], data.labs.map(x => [x.id, Out.orDash(x.name), Out.orDash(x.room), Out.orDash(x.department)]));
  const days = action === 'calendar' ? data.days.map(x => [x.date,x.status,String(x.bookingCount ?? '-')]) : data.slots.map(x => [x.start+'-'+x.end,x.status,String(x.availableSeats ?? '-')]);
  Out.printTitle('实验室 '+data.id+' '+(data.date||data.month)+(data.status?' '+data.status:''));
  Out.printTable(action === 'calendar' ? ['日期','状态','预约记录数'] : ['时间','状态','可约座位数'],days);
}
async function handleLab(positionals, flags) {
  const actions = { list: true, calendar: true, slots: true };
  if (!pickSubcommand(positionals, actions, () => ['实验室查询命令'].concat(LAB_USAGE).join('\n')+'\n', '实验室')) return null;
  const action = positionals[1];
  if (action === 'list') {
    const data = await new LabClient().list({ search: flags.search, page: parseIntegerFlag(flags,'page',1,10000), size: parseIntegerFlag(flags,'size',1,50) });
    return render(data, flags, action);
  }
  const id = positionals[2] || flags.id;
  if (!id || !/^\d{1,20}$/.test(String(id))) throw new CUCError(CODES.INVALID_PARAM, '请提供实验室编号（先查询 cuc lab list）');
  const session = requireSession();
  const client = new LabClient(session.jar);
  const data = action === 'calendar' ? await client.calendar(id, flags.month) : await client.slots(id, flags.date);
  return render(data, flags, action);
}
module.exports = { handleLab, LAB_USAGE };
