'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const { requireSession } = require('../auth/session');
const { AcademicClient } = require('../academic');
const { persistSession } = require('./helpers');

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

function textOrDash(value) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value);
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
    ['考试轮次', textOrDash(summary.name)],
    ['已排考试', String(data.counts.scheduled)],
    ['安排中', String(data.counts.pending)]
  ]);
  if (data.scheduled.length) {
    Out.printSection('已排考试');
    Out.printTable(
      ['日期', '时间', '课程', '考试名称', '地点', '座位', '类型'],
      data.scheduled.map(function (item) {
        return [
          textOrDash(item.date),
          textOrDash(item.time),
          textOrDash(item.courseName),
          textOrDash(item.examName),
          textOrDash(item.location),
          textOrDash(item.seat),
          textOrDash(item.type)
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
          textOrDash(item.courseCode),
          textOrDash(item.courseName),
          textOrDash(item.teacher)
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
        textOrDash(item.courseCode),
        textOrDash(item.courseName),
        numberText(item.credits),
        textOrDash(item.score),
        numberText(item.gradePoint),
        textOrDash(item.nature || item.category),
        textOrDash(item.examDate)
      ];
    }),
    { aligns: ['left', 'left', 'left', 'right', 'right', 'right', 'left', 'left'] }
  );
  Out.printStatus('共 ' + data.total + ' 条成绩');
}

function printProgress(data, flags) {
  if (flags.json) return Out.printJson(data);
  Out.printTitle('学业完成 · ' + textOrDash(data.plan.name));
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
        textOrDash(group.name),
        textOrDash(group.type || group.courseCategory),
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
  Out.printTitle('培养方案 · ' + textOrDash(data.plan.name));
  Out.printKeyValues([
    ['方案代码', textOrDash(data.plan.code)],
    ['要求学分', numberText(data.plan.requiredCredits)],
    ['已修学分', numberText(data.plan.earnedCredits)],
    ['课程数', String(data.courseCount)]
  ]);
  Out.printSection('课组');
  Out.printTable(
    ['课组', '类别', '性质', '要求学分', '课程数'],
    data.groups.map(function (group) {
      return [
        textOrDash(group.name),
        textOrDash(group.courseCategory || group.type),
        textOrDash(group.courseNature),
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
          textOrDash(course.courseCode),
          textOrDash(course.courseName),
          numberText(course.credits),
          textOrDash(course.nature),
          textOrDash(course.groupName),
          textOrDash(course.termsText || course.terms)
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
    ['学号', textOrDash(data.studentId)],
    ['姓名', textOrDash(data.name)],
    ['院系', textOrDash(data.college)],
    ['专业', textOrDash(data.major)],
    ['班级', textOrDash(data.className)],
    ['年级', textOrDash(data.grade)]
  ]);
  Out.printStatus('个人身份字段默认脱敏，可在本地终端使用 --show-pii 查看原文');
}

async function handleJw(positionals, flags) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(jwHelpText());
    return;
  }
  const session = requireSession();
  const client = new AcademicClient(session.jar, {
    onJarChange: function () { persistSession(session); }
  });

  if (sub === 'exams') return printExams(await client.exams({ term: flags.term }), flags);
  if (sub === 'scores') return printScores(await client.scores({ term: flags.term }), flags);
  if (sub === 'progress') return printProgress(await client.progress(), flags);
  if (sub === 'plan') return printPlan(await client.plan({ courses: !!flags.courses }), flags);
  if (sub === 'profile') return printProfile(await client.profile(), flags);

  throw new CUCError(CODES.INVALID_PARAM, '未知教务命令：' + sub);
}

module.exports = { handleJw, jwHelpText, JW_USAGE };
