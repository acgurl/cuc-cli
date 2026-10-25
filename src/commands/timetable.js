'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { TimetableClient } = require('../timetable');
const { weekdayName, formatWeekList, isDateString } = require('../util');
const { parseIntegerFlag, persistSession } = require('./helpers');

function ttHelpText() {
  return [
    '课表命令：',
    '  cuc tt current',
    '  cuc tt today [--date YYYY-MM-DD]',
    '  cuc tt week [--week N|--all] [--term CODE]',
    '  cuc tt terms',
    '  cuc tt periods [--term CODE]',
    '  cuc tt adjust [--term CODE] [--week N]',
    '  cuc tt unscheduled [--term CODE]'
  ].join('\n') + '\n';
}

function periodMap(periods) {
  const map = {};
  for (let i = 0; i < (periods || []).length; i++) map[periods[i].index] = periods[i];
  return map;
}

function slotTime(slot, periods) {
  const map = periodMap(periods);
  const first = map[slot.startPeriod];
  const last = map[slot.endPeriod];
  if (first && last && first.start && last.end) return first.start + '-' + last.end;
  return '';
}

function slotPeriods(slot) {
  if (!slot.startPeriod) return '';
  if (!slot.endPeriod || slot.endPeriod === slot.startPeriod) return String(slot.startPeriod);
  return slot.startPeriod + '-' + slot.endPeriod;
}

function weekText(slot) {
  return slot.weekText || formatWeekList(slot.weeks);
}

function printStudentLine(student) {
  if (!student) return;
  const parts = [student.name, student.studentId, student.college, student.className].filter(Boolean);
  if (parts.length) Out.printStatus(parts.join(' · '));
}

function formatMove(move) {
  if (!move) return '-';
  const parts = [];
  if (move.weekday) parts.push(weekdayName(move.weekday));
  if (move.startPeriod) parts.push('第' + move.startPeriod + (move.endPeriod && move.endPeriod !== move.startPeriod ? '-' + move.endPeriod : '') + '节');
  if (move.weekText || (move.weeks && move.weeks.length)) parts.push(move.weekText || formatWeekList(move.weeks));
  if (move.location) parts.push(move.location);
  return parts.join(' ') || '-';
}

async function handleTimetable(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(ttHelpText());
    return;
  }
  const session = requireSession();
  const client = new TimetableClient(session.jar, {
    onJarChange: function () { persistSession(session); }
  });

  if (sub === 'current') {
    const info = await client.current();
    if (flags.json) return Out.printJson(info);
    Out.printTitle(info.term.name || info.term.code);
    Out.printKeyValues([
      ['学期代码', info.term.code],
      ['当前日期', info.week.date + ' ' + weekdayName(info.week.weekday)],
      ['当前周次', info.week.number ? '第 ' + info.week.number + ' 周' : '不在教学周'],
      ['总周次', info.totalWeeks ? info.totalWeeks + '（教学 ' + (info.teachingWeeks || '-') + ' 周）' : '-'],
      ['学期开始', info.termStart || '-']
    ]);
    if (info.student) {
      Out.printKeyValues([
        ['学生', [info.student.name, info.student.studentId].filter(Boolean).join(' · ')],
        ['院系', info.student.college || '-'],
        ['专业', info.student.major || '-'],
        ['班级', info.student.className || '-']
      ]);
    }
    return;
  }

  if (sub === 'terms') {
    const items = await client.termList();
    if (flags.json) return Out.printJson({ items: items });
    Out.printTable(['学期代码', '名称'], items.map(function (item) { return [item.code, item.name]; }));
    return;
  }

  if (sub === 'periods') {
    const data = await client.periods({ term: flags.term });
    if (flags.json) return Out.printJson(data);
    Out.printTitle((data.term.name || data.term.code) + ' 节次');
    Out.printTable(
      ['节次', '名称', '开始', '结束'],
      data.periods.map(function (item) { return [item.index, item.name, item.start || '-', item.end || '-']; }),
      { aligns: ['right'] }
    );
    Out.printKeyValues([
      ['上午节数', String(data.config.morningPeriods)],
      ['下午节数', String(data.config.afternoonPeriods)],
      ['晚上节数', String(data.config.eveningPeriods)],
      ['总周次', data.config.totalWeeks ? String(data.config.totalWeeks) : '-'],
      ['教学周', data.config.teachingWeeks ? String(data.config.teachingWeeks) : '-'],
      ['学期开始', data.config.termStart || '-']
    ]);
    return;
  }

  if (sub === 'adjust') {
    const week = parseIntegerFlag(flags, 'week', 1, 30);
    const data = await client.adjustments({ term: flags.term, week: week });
    if (flags.json) return Out.printJson(data);
    Out.printTitle('调课信息 · ' + (data.term.name || data.term.code));
    Out.printTable(
      ['类型', '课程', '原安排', '新安排', '申请时间'],
      data.items.map(function (item) {
        return [item.typeLabel, item.courseName, formatMove(item.from), formatMove(item.to), item.appliedAt || '-'];
      })
    );
    return;
  }

  if (sub === 'unscheduled') {
    const data = await client.unscheduled({ term: flags.term });
    if (flags.json) return Out.printJson(data);
    Out.printTitle('未排课课程 · ' + (data.term.name || data.term.code));
    Out.printTable(
      ['课程号', '课程名', '学分', '学时', '周次', '教师'],
      data.items.map(function (item) {
        return [item.courseCode || '-', item.displayName || '-', item.credits === null ? '-' : item.credits, item.hours === null ? '-' : item.hours, item.weekText || '-', item.teachers.join(',') || '-'];
      }),
      { aligns: ['right', 'left', 'right', 'right', 'left', 'left'] }
    );
    return;
  }

  if (sub === 'today') {
    if (flags.date && !isDateString(flags.date)) {
      throw new CUCError(CODES.INVALID_PARAM, '--date 应为有效日期，格式 YYYY-MM-DD');
    }
    const data = await client.today({ date: flags.date });
    if (flags.json) return Out.printJson(data);
    Out.printTitle(data.term.name || data.term.code);
    const head = data.date + ' ' + weekdayName(data.weekday) + ' · ' + (data.inTerm ? '第 ' + data.week + ' 周' : '不在教学周');
    process.stdout.write(head + '\n');
    printStudentLine(data.student);
    if (!data.inTerm) {
      Out.printStatus('这一天不在教学周内，没有课程安排');
      return;
    }
    Out.printTable(
      ['节次', '时间', '课程', '地点', '教师'],
      data.items.map(function (item) {
        return [slotPeriods(item), slotTime(item, data.periods), item.displayName, item.location || '-', item.teachers.join(',') || '-'];
      })
    );
    return;
  }

  if (sub === 'week') {
    let week = parseIntegerFlag(flags, 'week', 1, 30);
    if (week === undefined && !flags.all) {
      const info = await client.current();
      week = info.week.number;
      if (!week) throw new CUCError(CODES.INVALID_PARAM, '当前不在教学周，请用 --week 指定周次或 --all 查看整学期');
    }
    const data = await client.schedule({ term: flags.term, week: week === undefined ? null : week });
    if (flags.json) return Out.printJson(data);
    Out.printTitle((data.term.name || data.term.code) + (week ? ' · 第 ' + week + ' 周' : ' · 整学期'));
    Out.printTable(
      ['星期', '节次', '时间', '课程', '地点', '教师', '周次'],
      data.slots.map(function (item) {
        return [weekdayName(item.weekday), slotPeriods(item), slotTime(item, data.periods), item.displayName, item.location || '-', item.teachers.join(',') || '-', weekText(item)];
      }),
      { aligns: ['left', 'right', 'left', 'left', 'left', 'left', 'left'] }
    );
    return;
  }

  throw new CUCError(CODES.INVALID_PARAM, '未知课表命令：' + sub);
}

module.exports = {
  handleTimetable,
  ttHelpText,
  formatMove,
  slotTime,
  slotPeriods,
  periodMap
};
