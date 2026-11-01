'use strict';

const Out = require('../output');
const { requireSession } = require('../auth/session');
const { AcademicClient } = require('../academic');
const { jarClientFor, pickSubcommand } = require('./helpers');

const JW_USAGE = [
  '  cuc jw exams [--term CODE]      考试安排（已排与待排）',
  '  cuc jw scores [--term CODE]     成绩查询，默认全部学期',
  '  cuc jw progress                 学业完成度：总学分与课组进度',
  '  cuc jw plan [--courses]         培养方案：课组要求，--courses 附课程清单',
  '  cuc jw profile                  学籍信息（默认脱敏，仅必要字段）'
];

function jwHelpText() {
  return ['教务命令（bkjw.cuc.edu.cn）：']
    .concat(JW_USAGE)
    .concat(['', '学期代码格式：YYYY-YYYY-1 / YYYY-YYYY-2；不传则使用当前学期。'])
    .join('\n') + '\n';
}

function numberText(value) {
  if (value === null || value === undefined) return '-';
  return String(value);
}

function termText(term) {
  if (!term) return '-';
  return term.name ? term.name + ' · ' + term.code : term.code;
}

function printExams(data, flags) {
  if (flags.json) return Out.printJson(data);
  const summary = data.summary || {};
  Out.printTitle('考试安排 · ' + termText(data.term));
  Out.printKeyValues([
    ['考试轮次', Out.orDash(summary.name)],
    ['已排考试', String(data.counts.scheduled)],
    ['安排中', String(data.counts.pending)]
  ]);
  if (data.scheduled.length) {
    Out.printSection('已排考试');
    Out.printTable(
      ['日期', '时间', '课程', '考试名称', '地点', '座位', '类型'],
      data.scheduled.map(function (item) {
        return [
          Out.orDash(item.date),
          Out.orDash(item.time),
          Out.orDash(item.courseName),
          Out.orDash(item.examName),
          Out.orDash(item.location),
          Out.orDash(item.seat),
          Out.orDash(item.type)
        ];
      })
    );
  }
  if (data.pending.length) {
    Out.printSection('安排中（待排考试）');
    Out.printTable(
      ['课程号', '课程', '教师'],
      data.pending.map(function (item) {
        return [
          Out.orDash(item.courseCode),
          Out.orDash(item.courseName),
          Out.orDash(item.teacher)
        ];
      })
    );
  }
  if (!data.scheduled.length && !data.pending.length) {
    Out.printStatus('当前学期还没有考试安排');
  }
}

function printScores(data, flags) {
  if (flags.json) return Out.printJson(data);
  Out.printTitle(data.term ? '成绩查询 · ' + termText(data.term) : '成绩查询 · 全部学期');
  Out.printTable(
    ['学期', '课程号', '课程', '学分', '总成绩', '绩点', '性质', '考试日期'],
    data.items.map(function (item) {
      return [
        item.termName || item.termCode || '-',
        Out.orDash(item.courseCode),
        Out.orDash(item.courseName),
        numberText(item.credits),
        Out.orDash(item.score),
        numberText(item.gradePoint),
        Out.orDash(item.nature || item.category),
        Out.orDash(item.examDate)
      ];
    }),
    { aligns: ['left', 'left', 'left', 'right', 'right', 'right', 'left', 'left'] }
  );
  Out.printStatus('共 ' + data.total + ' 条成绩');
}

function printProgress(data, flags) {
  if (flags.json) return Out.printJson(data);
  Out.printTitle('学业完成 · ' + Out.orDash(data.plan.name));
  Out.printKeyValues([
    ['学期', termText(data.term)],
    ['要求学分', numberText(data.plan.requiredCredits)],
    ['已修学分', numberText(data.plan.earnedCredits)],
    ['本学期已选', numberText(data.selectedCredits)]
  ]);
  Out.printSection('课组进度');
  Out.printTable(
    ['课组', '类别', '要求', '已修', '已选', '状态'],
    data.groups.map(function (group) {
      return [
        Out.orDash(group.name),
        Out.orDash(group.type || group.courseCategory),
        numberText(group.requiredCredits),
        numberText(group.earnedCredits),
        numberText(group.selectedCredits),
        group.status
      ];
    }),
    { aligns: ['left', 'left', 'right', 'right', 'right', 'left'] }
  );
}

function printPlan(data, flags) {
  if (flags.json) return Out.printJson(data);
  Out.printTitle('培养方案 · ' + Out.orDash(data.plan.name));
  Out.printKeyValues([
    ['方案代码', Out.orDash(data.plan.code)],
    ['要求学分', numberText(data.plan.requiredCredits)],
    ['已修学分', numberText(data.plan.earnedCredits)],
    ['课程数', String(data.courseCount)]
  ]);
  Out.printSection('课组');
  Out.printTable(
    ['课组', '类别', '性质', '要求学分', '课程数'],
    data.groups.map(function (group) {
      return [
        Out.orDash(group.name),
        Out.orDash(group.courseCategory || group.type),
        Out.orDash(group.courseNature),
        numberText(group.requiredCredits),
        numberText(group.courseCount)
      ];
    }),
    { aligns: ['left', 'left', 'left', 'right', 'right'] }
  );
  if (data.courses) {
    Out.printSection('课程清单');
    Out.printTable(
      ['课程号', '课程名', '学分', '性质', '课组', '计划学期'],
      data.courses.map(function (course) {
        return [
          Out.orDash(course.courseCode),
          Out.orDash(course.courseName),
          numberText(course.credits),
          Out.orDash(course.nature),
          Out.orDash(course.groupName),
          Out.orDash(course.termsText || course.terms)
        ];
      }),
      { aligns: ['left', 'left', 'right', 'left', 'left', 'left'] }
    );
  }
}

function printProfile(data, flags) {
  if (flags.json) return Out.printJson(data);
  Out.printTitle('学籍信息');
  Out.printKeyValues([
    ['学号', Out.orDash(data.studentId)],
    ['姓名', Out.orDash(data.name)],
    ['院系', Out.orDash(data.college)],
    ['专业', Out.orDash(data.major)],
    ['班级', Out.orDash(data.className)],
    ['年级', Out.orDash(data.grade)]
  ]);
  Out.printStatus('个人身份字段默认脱敏，可在本地终端使用 --show-pii 查看原文');
}

const SUBCOMMANDS = {
  exams: async function (client, flags) { printExams(await client.exams({ term: flags.term }), flags); },
  scores: async function (client, flags) { printScores(await client.scores({ term: flags.term }), flags); },
  progress: async function (client, flags) { printProgress(await client.progress(), flags); },
  plan: async function (client, flags) { printPlan(await client.plan({ courses: !!flags.courses }), flags); },
  profile: async function (client, flags) { printProfile(await client.profile(), flags); }
};

async function handleJw(positionals, flags) {
  const run = pickSubcommand(positionals, SUBCOMMANDS, jwHelpText, '教务');
  if (!run) return;
  return run(jarClientFor(AcademicClient, requireSession()), flags);
}

module.exports = { handleJw, JW_USAGE };
