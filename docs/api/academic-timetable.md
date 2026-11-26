# 课表与教务接口（`tt` / `jw`）

## 概述

- **上游系统**：`https://bkjw.cuc.edu.cn`（金智本科教务系统 `dtjwapp`）
- **认证**：依赖 `session.json` 统一认证会话；站点过期时会自动静默换票。教务应用遇到 403 时会自动调用 `changeAppRole` 选择当前角色（换发 `_WEU` Cookie）并重试。
- **命令别名**：`cuc timetable` 等价于 `cuc tt`。

## 接口一览

| 子系统 | 子命令 | CLI 用法 | HTTP 路由 | MCP `tool` / `action` |
| --- | --- | --- | --- | --- |
| 课表 | 当前周与学生信息 | `cuc tt current` | `GET /tt/current` | `cuc_timetable` / `current` |
| 课表 | 指定日期课表 | `cuc tt today [--date DATE]` | `GET /tt/today` | `cuc_timetable` / `today` |
| 课表 | 周课表 / 全学期 | `cuc tt week [--week N\|--all] [--term CODE]` | `GET /tt/week` | `cuc_timetable` / `week` |
| 课表 | 学期列表 | `cuc tt terms` | `GET /tt/terms` | `cuc_timetable` / `terms` |
| 课表 | 节次与作息配置 | `cuc tt periods [--term CODE]` | `GET /tt/periods` | `cuc_timetable` / `periods` |
| 课表 | 调课 / 停课 / 补课 | `cuc tt adjust [--term CODE] [--week N]` | `GET /tt/adjust` | `cuc_timetable` / `adjust` |
| 课表 | 未排课课程 | `cuc tt unscheduled [--term CODE]` | `GET /tt/unscheduled` | `cuc_timetable` / `unscheduled` |
| 教务 | 考试安排 | `cuc jw exams [--term CODE]` | `GET /jw/exams` | `cuc_jw` / `exams` |
| 教务 | 成绩查询 | `cuc jw scores [--term CODE]` | `GET /jw/scores` | `cuc_jw` / `scores` |
| 教务 | 学业完成度 | `cuc jw progress` | `GET /jw/progress` | `cuc_jw` / `progress` |
| 教务 | 培养方案 | `cuc jw plan [--courses]` | `GET /jw/plan` | `cuc_jw` / `plan` |
| 教务 | 学籍信息 | `cuc jw profile` | `GET /jw/profile` | `cuc_jw` / `profile` |

---

## 一、课表模块（`cuc tt`）

### 1. `tt current` — 当前学期与教学周

- **参数**：无。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `term` | object | `{ code, name, academicYear, semester }` |
| `week` | object | `{ number, weekday, date }`（不在教学周时 `number` 为 `0`） |
| `totalWeeks` | number \| null | 学期总周数 |
| `teachingWeeks` | number \| null | 教学周数 |
| `termStart` | string \| null | 学期开始日期（`YYYY-MM-DD`） |
| `student` | object \| null | `{ studentId, name, college, major, className }`（`studentId`/`name` 默认脱敏） |

### 2. `tt today` — 指定日期课程

- **参数**：`--date YYYY-MM-DD`（可选，默认当天）。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `date` | string | 查询日期 |
| `weekday` | number | 星期几（`1`–`7`） |
| `week` | number | 所属教学周；非教学周为 `0` |
| `inTerm` | boolean | 是否在教学周内 |
| `term` | object | 当前学期对象 |
| `student` | object \| null | 学生信息（脱敏） |
| `items` | array | 当天课程时段列表，字段同 `slots` 项 |
| `periods` | array | 节次时间列表 `[{ index, name, start, end }]` |

### 3. `tt week` — 周课表 / 整学期课表

- **参数**：
  - `--week N`（integer `1`–`30`）：指定教学周；未传且无 `--all` 时默认当前周（不在教学周报错）。
  - `--all`（boolean）：查询整学期所有排课。
  - `--term CODE`（string）：学期代码（格式 `YYYY-YYYY-1` 或 `YYYY-YYYY-2`），默认当前学期。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `term` | object | 学期信息 |
| `week` | number \| null | 查询周次；整学期时为 `null` |
| `slots` | array | 去重并按星期/节次排序的课程时段列表 |
| `courses` | array | 按课程聚合后的列表 `[{ courseCode, sectionNumber, courseName, displayName, credits, hours, teachers, category, nature, slots }]` |
| `periods` | array | 节次时间列表 |

**单个 `slot` 对象字段**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `key` | string | 排课唯一键 |
| `courseCode` / `sectionNumber` | string \| null | 课程号与课序号 |
| `courseName` / `displayName` | string \| null | 课程名与带体育项目等子项的展示名 |
| `subItem` | string \| null | 课程子项（如体育项目） |
| `credits` / `hours` | number \| null | 学分、学时 |
| `weekday` | number \| null | 星期几（`1`–`7`） |
| `startPeriod` / `endPeriod` | number \| null | 起始与结束节次 |
| `weeks` | number[] | 上课周次数组 |
| `weekText` | string \| null | 周次描述文本 |
| `location` / `campus` / `building` | string \| null | 教室、校区、教学楼 |
| `teachers` | string[] | 任课教师列表（默认脱敏） |
| `classes` | string[] | 上课班级列表 |
| `category` / `nature` | string \| null | 课程类别、课程性质 |
| `isAdjusted` / `isMinor` | boolean | 是否调课、是否辅修 |
| `teachingClassId` / `term` | string \| null | 教学班 ID、学期代码 |

### 4. `tt terms` — 学期列表

- **参数**：无。
- **响应结构**：`{ items: [{ code, name, academicYear, semester }] }`

### 5. `tt periods` — 节次时间与作息配置

- **参数**：`--term CODE`（可选）。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `term` | object | 学期信息 |
| `periods` | array | `[{ index, name, start, end }]` |
| `sections` | array | 大节分组配置 |
| `config` | object | `{ morningPeriods, afternoonPeriods, eveningPeriods, totalPeriods, totalWeeks, teachingWeeks, termStart }` |

### 6. `tt adjust` — 调课 / 停课 / 补课

- **参数**：`--term CODE`（可选）、`--week N`（integer `1`–`30`，可选）。
- **响应结构**：`{ term, week, items }`，其中 `items[]` 包含：
  - `key`、`courseCode`、`courseName`、`sectionNumber`、`teachingClassId`
  - `type`：`adjust`（调课）/ `cancel`（停课）/ `makeup`（补课）
  - `typeLabel`：中文状态名
  - `appliedAt`：申请时间
  - `from` / `to`：`{ weekday, weeks, weekText, startPeriod, endPeriod, location, teachers }`（`teachers` 默认脱敏）

### 7. `tt unscheduled` — 未排课课程

- **参数**：`--term CODE`（可选）。
- **响应结构**：`{ term, items }`，`items[]` 字段：`courseCode`、`courseName`、`displayName`、`sectionNumber`、`credits`、`hours`、`weekText`、`teachers`（脱敏）、`teachingClassId`。

---

## 二、本科教务模块（`cuc jw`）

### 1. `jw exams` — 考试安排

- **参数**：`--term CODE`（可选，默认当前学期）。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `term` | object | 学期信息 |
| `counts` | object | `{ scheduled, pending }` |
| `summary` | object | `{ name, scheduledCount, pendingCount }`（考试轮次统计） |
| `scheduled` | array | 已排考试：`[{ examName, courseCode, courseName, type, date, time, location, seat, teacher, remark }]`（`teacher` 默认脱敏） |
| `pending` | array | 待排考试任务：`[{ courseCode, courseName, teacher, examName, credits }]`（`teacher` 默认脱敏） |

### 2. `jw scores` — 成绩查询

- **参数**：`--term CODE`（可选；不传返回全部学期）。
- **响应结构**：`{ term, total, items }`，按学期倒序、课程号升序排列。`items[]` 字段：
  - `termCode`、`termName`、`courseCode`、`courseName`、`sectionNumber`
  - `score`（string \| null，总成绩，含等级制或百分制）
  - `gradePoint`（number \| null，绩点）、`credits`（number \| null，学分）、`hours`（number \| null，学时）
  - `category`、`nature`、`examDate`（`YYYY-MM-DD`）
  - `isValid`（boolean \| null，是否有效）、`isPassed`（boolean \| null，是否及格）

### 3. `jw progress` — 学业完成度

- **参数**：无。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `term` | object | 当前学期 |
| `plan` | object | `{ code, name, studyTypeCode, gradeCode, requiredCredits, earnedCredits, selectedCredits }` |
| `selectedCredits` | number \| null | 本学期总已选学分 |
| `groups` | array | 各课组/平台完成情况：`[{ code, name, typeCode, type, courseCategory, requiredCredits, earnedCredits, selectedCredits, passed, status }]`（`status` 为 `已完成`/`进行中`/`未开始`） |

### 4. `jw plan` — 培养方案

- **参数**：`--courses`（boolean，传参时附带全部课程清单）。
- **响应结构**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `plan` | object | 培养方案基本信息（同上） |
| `courseCount` | number | 课程总数 |
| `groups` | array | 课组清单：`[{ code, name, type, courseCategory, courseNature, requiredCredits, courseCount, parentCode }]` |
| `courses` | array（可选） | 仅传入 `--courses` 时存在：`[{ courseCode, courseName, credits, hours, nature, groupName, groupCode, terms, termsText, department }]` |

### 5. `jw profile` — 学籍信息

- **参数**：无。
- **响应结构**：仅返回脱敏后的核心学籍字段（不输出出生日期、民族、政治面貌、生源地、联系方式）：
  - `studentId`（默认脱敏）
  - `name`（默认脱敏）
  - `college`（院系）
  - `major`（专业）
  - `className`（班级）
  - `grade`（年级）
