# 课表、教务与空教室

## 哪天上什么课

- 查某日用 `today` 加 `date`（YYYY-MM-DD），例如 `{"action":"today","date":"2026-10-12"}`。先看 `inTerm`，再看 `items`；不在教学周不能推断没有考试或临时活动。
- 查某周先用 `current` 核对教学周，跨学期用 `terms` 取代码（YYYY-YYYY-1 或 YYYY-YYYY-2）。`week` 指教学周，不是公历周。整学期用 `all`，不同时传 `week`。另查 `adjust` 核对停课、补课、调课；有冲突时列出差异，不重复计课。`unscheduled` 查未排课，不自行补时间。
- 教务考试安排与正式成绩用 `cuc_jw`，不是畅课测验或平时分。`progress` 查修读进度，`plan` 加 `courses:true` 才需展开培养方案。除非明确要求，不查询个人学籍 `profile`。

## “明天下午没课时去哪自习？”

1. 解析到具体日期，查 `today`、相应学期的 `periods`，需要时核对调课与教务考试。以实际节次时间与目标时段的交集为准。
2. 去掉已占节次，按连续区间调用 `cuc_room` 的 `free`。例如 `{"action":"free","date":"2026-10-12","period":"5-6","building":"一教"}`。`period` 可为 `5`、`5-6`、`5,7`；不要省略节次去查局部空闲。
3. 按需用 `show` 核实教室。逐节核对返回的 `index` 覆盖全部目标节次且 `status` 均为 `free`。缺失、未开放、过期、约满都不能当空闲。结果仅覆盖系统支持的立德楼 1 教和博学楼 48 教，不是预约凭证，也不代表全校无人使用。

## 实验室开放预约

先用 `cuc lab list --search 苹果` 获取实验室编号；用 `cuc lab calendar ID --month YYYY-MM` 核对日期状态，再用 `cuc lab slots ID --date YYYY-MM-DD` 查询时段。需要本机 Chromium 与有效统一认证（公开列表无需登录）。区分日期可进入预约页面和实际座位可约；未知座位数不得当作零或可用。不执行预约，不返回预约人信息。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_timetable`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| current | `GET /tt/current` | — |
| today | `GET /tt/today` | `date:str` |
| week | `GET /tt/week` | `week:int 1..30`，`term:str`，`all:bool` |
| terms | `GET /tt/terms` | — |
| periods | `GET /tt/periods` | `term:str` |
| adjust | `GET /tt/adjust` | `term:str`，`week:int 1..30` |
| unscheduled | `GET /tt/unscheduled` | `term:str` |

### `cuc_jw`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| exams | `GET /jw/exams` | `term:str` |
| scores | `GET /jw/scores` | `term:str` |
| progress | `GET /jw/progress` | — |
| plan | `GET /jw/plan` | `courses:bool` |
| profile | `GET /jw/profile` | — |

### `cuc_room`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| free | `GET /room/free` | `date:str`，`building:str`，`period:str`，`room:str` |
| show | `GET /room/show` | `room*:str`，`date:str`，`period:str` |

### `cuc_lab`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| list | `GET /lab/list` | `search:str`，`page:int 1..`，`size:int 1..50` |
| calendar | `GET /lab/calendar` | `id*:str`，`month:str` |
| slots | `GET /lab/slots` | `id*:str`，`date:str` |
