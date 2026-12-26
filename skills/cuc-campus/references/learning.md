# 畅课（TronClass）

- “还有什么作业？”用 `todo`，按 `endTime` 排序，列课程、任务类型、标题和北京时间；无截止时间单列。若用户问全部校园待办，另查门户 `todo`，不要把同名任务简单合并。
- 查作业要求用 `activity`，传 `todo` 返回的 `id` 和 `course`（取 `courseId`）；考试另传 `type:exam`。看 `deadline`、正文、提交次数和 `uploads`。仅在用户需要附件且 `allowDownload` 为真时用附件 ID 调 `upload`，临时链接不公开、不记入日志。
- 指定课程时先用 `courses` 按学期找课，遇到同名班级先消歧。`course` 详情用 `id`；`notices` 的 `course` 指课程，`notice` 要同时传 `course` 和公告 `id`。例如先查 `{"action":"notices","course":"高等数学"}`，再从结果取 ID。
- `scores` 是畅课成绩，不视为教务最终成绩。`exams` 默认筛选活跃考试，回顾其他考试时用 `all:true`。这里只查安排和记录，不答题、不提交或改动学习进度。
- `public` 是公开课目录。未认证时可能只返回 `hot` 和 `latest`，不是完整搜索结果；不要据此报告“没有这门课”。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_lms`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| courses | `GET /lms/courses` | `term:str`，`page:int 1..`，`size:int 1..100` |
| todo | `GET /lms/todo` | `course:str` |
| activity | `GET /lms/activity` | `id*:str`，`course:str`，`type:str` |
| upload | `GET /lms/upload` | `id*:str` |
| knowledge | `GET /lms/knowledge` | `course*:str` |
| notices | `GET /lms/notices` | `course:str`，`size:int 1..100` |
| notice | `GET /lms/notice` | `course*:str`，`id*:str` |
| scores | `GET /lms/scores` | `course:str` |
| exams | `GET /lms/exams` | `course:str`，`all:bool` |
| course | `GET /lms/course` | `id*:str`，`size:int 1..100` |
| public | `GET /lms/public` | `search:str`，`page:int 1..`，`size:int 1..100` |
