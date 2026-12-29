# 畅课平台接口（`lms`）

## 概述

- **上游系统**：`https://courses.cuc.edu.cn`（智园 TronClass 畅课平台）
- **认证**：经 `identity.courses.cuc.edu.cn` Keycloak CAS Broker 复用统一认证 `session.json`；`lms public` 在未登录时可匿名查询热门与最新公开课。
- **只读范围**：仅提供课程、待办、公告、考试、成绩与公开课查询，不包含学生列表、考勤、排名或作业提交。

## 接口一览

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_lms` `action` |
| --- | --- | --- | --- |
| 我的课程 | `cuc lms courses [--term CODE] [--page N] [--size N]` | `GET /lms/courses` | `courses` |
| 待办列表 | `cuc lms todo [--course ID\|关键词]` | `GET /lms/todo` | `todo` |
| 活动或考试详情 | `cuc lms activity ID [--course ID\|关键词] [--type exam]` | `GET /lms/activity/{id}` | `activity` |
| 附件链接 | `cuc lms upload ID` | `GET /lms/upload/{id}` | `upload` |
| 课程知识树 | `cuc lms knowledge COURSE` | `GET /lms/knowledge?course=...` | `knowledge` |
| 课程公告列表 | `cuc lms notices [--course ID\|关键词] [--size N]` | `GET /lms/notices` | `notices` |
| 单条公告正文 | `cuc lms notice COURSE BULLETIN_ID` | `GET /lms/notice/{course}/{id}` 或 Query 传参 | `notice` |
| 课程成绩 | `cuc lms scores [--course ID\|关键词]` | `GET /lms/scores` | `scores` |
| 考试列表 | `cuc lms exams [--course ID\|关键词] [--all]` | `GET /lms/exams` | `exams` |
| 课程详情 | `cuc lms course ID\|关键词 [--size N]` | `GET /lms/course/{id}` 或 `?id=...` | `course` |
| 公开课 | `cuc lms public [--search TEXT] [--page N] [--size N]` | `GET /lms/public` | `public` |

> [!TIP]
> `--course` 与 `course` 子命令的标识参数均支持数字课程 ID、课程代码或课程名称关键词。若关键词匹配到多门课程，接口会报错并列出候选 ID。

---

## 1. `lms courses` — 我的课程

- **参数**：
  - `--term CODE`：可选，支持 `2026-2027-1`、`2026-1`、学期名称或学期 ID。
  - `--page N`：页码（`1`–`999`，默认 `1`）。
  - `--size N`：每页条数（`1`–`100`，默认 `100`）。
- **响应结构**：`{ courses, total, page, pageSize, semester }`
  - `courses[]`：`id`、`name`、`code`、`credit`、`courseType`、`compulsory`、`department`、`instructors`（默认脱敏）、`semester`（`{ id, code, name }`）、`academicYear`、`studentCount`、`progress`、`startDate`、`endDate`、`url`。

## 2. `lms todo` — 作业与考试待办

- **参数**：`--course ID|关键词`（可选，按课程过滤）。
- **响应结构**：`{ items, total }`，按 `endTime` 升序排列。
  - `items[]`：`id`、`courseId`、`courseName`、`courseCode`、`title`、`type`（如 `homework`/`exam`）、`endTime`、`isLocked`。

### `lms activity` — 待办详情

- 传 `todo` 的 `id`；建议同时传 `--course`，详情接口失败时可从课程活动列表按 ID 翻页匹配（每页 100 项，最多 10 页）。考试必须传 `--type exam --course 课程ID`，按课程考试列表中的 ID 匹配，不读取试题。
- 通用字段：`id`、`courseId`、`title`、`type`、`description`（纯文本）、`startTime`、`endTime`、`deadline`、`isClosed`、`scorePercentage`、`uploads`、`uploadCount`。普通活动还返回 `completionCriterion`、`submitByGroup`、`userSubmitCount`、`submitTimes`。
- `uploads[]`：`id`、`name`、`size`（字节）、`type`、`allowDownload`。截止时间优先看 `deadline`，并非所有活动都可以提交。

### `lms upload` — 附件临时链接

只对允许下载的附件使用 `uploads[].id`（不是待办 ID）。返回 `{ id, url }`，仅解析 HTTPS 跳转，不代理文件。链接可能带签名，勿公开或长期保存；过期后重新查询。

## 3. `lms notices` — 课程公告汇总

- **参数**：
  - `--course ID|关键词`（可选；不传时并发拉取全部在修课程公告，单个课程读取失败时在 `stderr` 告警）。
  - `--size N`（`1`–`100`，默认 `20`）：截取最新条数。
- **响应结构**：`{ items, total }`（`total` 为聚合后总条数，`items` 为按 `createdAt` 降序截断后的数组）。
  - `items[]`：`id`、`courseId`、`courseName`、`title`、`createdAt`、`startTime`、`endTime`、`contentHtml`、`content`（纯文本）、`uploadCount`。

## 4. `lms notice` — 单条公告正文

- **参数**：
  - 课程（必填）：CLI 位置参数 1 或 `--course`（HTTP/MCP 用 `course`）。
  - 公告 ID（必填）：CLI 位置参数 2 或 `--id`（HTTP/MCP 用 `id`）。
- **响应结构**：`{ courseId, id, title, createdAt, startTime, endTime, contentHtml, content, uploadCount }`

## 5. `lms scores` — 成绩查询

- **参数**：`--course ID|关键词`（可选）。
- **分支返回结构**：
  - **指定 `--course` 时**：返回 `{ course, score, groups, items, video }`
    - `score`：`{ id, totalScore, bonus, published, roles }`
    - `groups[]`：`{ id, name, percentage, items }`
    - `items[]`：`{ id, name, type, percentage, scored, inProgress, weight }`
    - `video`：`{ completeRate, score, rule }`
  - **未传 `--course` 时**：聚合全部课程总分，返回 `{ items: [{ courseId, courseName, score }] }`。

## 6. `lms exams` — 考试列表

- **参数**：
  - `--course ID|关键词`（可选）。
  - `--all`（boolean）：默认仅返回未关闭且未过结束时间的考试；传入 `--all` 包含历史考试。
- **响应结构**：`{ items, total }`，按 `startTime` 升序排列。
  - `items[]`：`id`、`courseId`、`courseName`、`title`、`type`、`startTime`、`endTime`、`published`、`isStarted`、`isClosed`、`scorePercentage`。

## 7. `lms course` — 课程全量详情

- **参数**：
  - 课程（必填）：位置参数或 `--id`。
  - `--size N`（`1`–`200`，默认 `100`）：课程活动截断条数。
- **响应结构**：`{ course, modules, activities, bulletins, exams, score, video }`
  - `modules[]`：章节与小节 `{ id, name, sort, hidden, syllabuses: [{ id, summary, teachingType, teachingWeek }] }`
  - `activities[]`：`{ id, title, type, moduleId, startTime, endTime, deadline, isClosed, scorePercentage, scorePublished, uploadCount, description }`
  - `bulletins[]`、`exams[]`、`score`、`video` 同上述定义。

## 8. `lms public` — 公开课查询

- **参数**：`--search TEXT`、`--page N`（`1`–`999`，默认 `1`）、`--size N`（`1`–`100`，默认 `20`）。
- **行为差异**：
  - **未登录**（无 `session.json`）：仅允许不带 `page`/`size`/`search` 调用匿名热门与最新接口，返回 `{ authenticated: false, hot, latest }`。传入分页或搜索参数会返回 `AUTH_REQUIRED`。
  - **已登录**：搜索全量公开课，返回 `{ authenticated: true, courses, total, page, pageSize }`。
  - 课程条目字段：`id`、`name`、`studentCount`、`startDate`、`endDate`、`status`、`isStarted`、`isClosed`、`cover`。

### `lms knowledge` — 本人课程知识树

使用课程 ID 或名称关键词从本人课程列表选择课程，先查询知识图谱是否存在，再读取节点。返回 `{ courseId, exists, items }`；节点为 `{ id, name, cognitiveDimension, children }`，递归保留父子层级。无图谱时 `exists=false` 且 `items=[]`。不返回掌握率、完成度、排名、考试试题或其他学生信息。
