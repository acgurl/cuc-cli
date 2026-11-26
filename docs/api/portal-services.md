# 融合门户与校内应用接口（`portal` / `notice` / `msg` / `activity` / `visitor`）

本文档覆盖 `i.cuc.edu.cn` 融合门户体系及 `apps.cuc.edu.cn` 应用平台接口，全部只读且依赖统一认证 `session.json`。

---

## 一、信息门户（`cuc portal`）

- **上游系统**：`https://i.cuc.edu.cn`（`/getLoginUser` 与 `/execCardMethod` 门户卡片接口）
- **接口一览**：

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_portal` `action` |
| --- | --- | --- | --- |
| 门户概览 | `cuc portal summary` | `GET /portal/summary` | `summary` |
| 待办汇总 | `cuc portal todo` | `GET /portal/todo` | `todo` |
| 日程与节次 | `cuc portal schedule` | `GET /portal/schedule` | `schedule` |
| 服务目录 | `cuc portal services [--search TEXT] [--category TEXT]` | `GET /portal/services` | `services` |
| 身份信息 | `cuc portal profile` | `GET /portal/profile` | `profile` |

- **响应结构**：
  - `portal todo`：`{ totalCount, admin: { count, items: [{ id, title, source, time, status, url }] }, course: { count, items: [{ id, courseId, courseCode, courseName, title, type, endTime, url, mobileUrl }] } }`
  - `portal schedule`：`{ lessonConfig: [{ code, startTime, endTime }], dates: { "<YYYY-MM-DD>": [{ title, location, teacher, startTime, endTime, lesson, type }] } }`
  - `portal services`：`{ total, categories, items: [{ id, name, category, url, description }], hotline: { phoneUrl, safetyUrl } }`
  - `portal profile`：`{ account, name, phone, email, category, department, enterSchoolDate, lifeCycle, orgs, registrationWid, personalInfo: { isDisplay, infoList: [{ label, value }] } }`（账号、个人名字、手机、邮箱及个人数据卡片中的敏感项默认脱敏）
  - `portal summary`：并发聚合 `{ profile, todos, schedule, notices }`（`notices` 取首页最新 5 条）。

---

## 二、校园公告（`cuc notice`）

- **上游系统**：`https://i.cuc.edu.cn/qljggfw/sys/lwPsTzggApp`
- **命令别名**：`cuc notices`

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_notice` `action` |
| --- | --- | --- | --- |
| 栏目列表 | `cuc notice columns` | `GET /notice/columns` | `columns` |
| 公告列表 | `cuc notice list [--column NAME\|ID] [--search TEXT] [--unread] [--page N] [--size N] [--all]` | `GET /notice/list` | `list` |
| 公告详情 | `cuc notice show ID`（别名 `detail`） | `GET /notice/show/{id}` | `show` |

- **参数与响应**：
  - `notice list`：`--page`（`1`–`10000`，默认 `1`）、`--size`（`1`–`50`，默认 `10`）、`--unread`（boolean）、`--all`（boolean）。
  - `notice columns` 返回 `{ items: [{ id, name, nameEn, description, audience, order }] }`。
  - `notice list` 返回 `{ column, columnId, page?, pageSize?, total, totalPages?, fetchedPages?, items }`，单条含 `id`、`title`、`summary`、`columnId`、`columnName`、`department`、`publisherId`、`publisher`、`publishTime`、`expireTime`、`read`、`pinned`、`pcUrl`、`mobileUrl`、`attachments`。
  - `notice show` 返回 `{ id, title, columnId, department, publisherId, publisher, publishTime, channels, readCount, content, attachments: [{ id, name, url? }] }`。

---

## 三、消息中心（`cuc msg`）

- **上游系统**：`https://i.cuc.edu.cn/message_pocket_web`
- **命令别名**：`cuc message`、`cuc inbox`

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_message` `action` |
| --- | --- | --- | --- |
| 应用与未读数 | `cuc msg apps [--search TEXT]` | `GET /msg/apps` | `apps` |
| 消息列表 | `cuc msg list [--app NAME\|ID] [--filter all\|unread\|collected] [--search TEXT] [--page N] [--size N] [--all]` | `GET /msg/list` | `list` |
| 消息正文 | `cuc msg show ID [--msg-id MSGID] [--app NAME\|ID]` | `GET /msg/show/{id}` | `show` |

- **参数与响应**：
  - `msg list`：`--app` 可传应用名称或 ID（`-1` 全部、`-3` 必读），`--filter` 为 `all`（默认）/ `unread` / `collected`，`--page`（`1`–`10000`，默认 `1`），`--size`（`1`–`50`，默认 `20`）。
  - `msg apps` 返回 `{ items: [{ appId, tagId, name, total, unread, unexpiredUnread, latestTime, latestContent, lastMessage }] }`。
  - `msg list` 返回 `{ app, filter, appId, page?, pageSize?, total, totalPages?, fetchedPages?, unreadCount, items }`，单条含 `id`、`msgId`、`appId`、`appName`、`title`、`content`、`sendTime`、`read`、`collected`、`msgType`、`pcUrl`、`mobileUrl`、`inboxUrl`。
  - `msg show`：只传收件箱 `id` 时会自动翻页定位对应的 `msgId` 与 `appId`，也可显式传 `--msg-id`（MCP 用 `msgId`）跳过扫描。返回 `{ msgId, appName, title, content, sendTime, sendTypes: [{ code, label }], pcUrl, mobileUrl, urlDesc, attachments: [{ id, name, size, type }] }`。

---

## 四、活动平台（`cuc activity`）

- **上游系统**：`https://apps.cuc.edu.cn/api/activity/portal/`（CAS 换取 JWT，支持 refresh 自动续期）
- **命令别名**：`cuc act`

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_activity` `action` |
| --- | --- | --- | --- |
| 活动列表 | `cuc activity list [--search TEXT] [--category NAME\|ID] [--time upcoming\|ongoing\|past] [--semester current] [--page N] [--size N] [--all]` | `GET /activity/list` | `list` |
| 推荐与统计 | `cuc activity home` | `GET /activity/home` | `home` |
| 活动详情 | `cuc activity show ID`（别名 `detail`） | `GET /activity/show/{id}` | `show` |
| 活动分类 | `cuc activity categories` | `GET /activity/categories` | `categories` |
| 我的报名 | `cuc activity my [--status registered\|waitlist\|completed\|all] [--page N] [--size N]` | `GET /activity/my` | `my` |
| 想看列表 | `cuc activity favorites` | `GET /activity/favorites` | `favorites` |
| 我的票券 | `cuc activity tickets` | `GET /activity/tickets` | `tickets` |
| 活动日历 | `cuc activity calendar [--month YYYY-MM] [--start DATE --end DATE]` | `GET /activity/calendar` | `calendar` |

- **关键参数与响应**：
  - `list`：`--page` 默认 `1`，`--size` 范围 `1`–`50`（默认 `12`）。返回 `{ page?, pageSize?, total, fetchedPages?, items }`。
  - `show`：`ID` 必须为纯数字。返回活动基础字段外加 `description`、`content`、`contactPerson`（默认脱敏；组织方电话不输出）、`targetAudience`、`cancelDeadlineHours`、`requireCheckin`、`requireCheckout`、`allowAlumni`、`createTime`、`updateTime`、`sessions: [{ id, name, startTime, endTime }]`。
  - `home`：`{ stats: { totalActivities, myRegistrations, myWaitlist, myFavorites, myCredits }, featured, upcoming, ongoing, categories }`。
  - `my`：`--status` 默认 `registered`；返回 `{ status, total, page?, pageSize?, totalPages?, items }`。
  - `calendar`：未传参时默认查询当前月份；传 `start` 与 `end` 时必须成对提供且 `start <= end`。返回 `{ startDate, endDate, total, items }`。

---

## 五、访客门户（`cuc visitor`）

- **上游系统**：`https://apps.cuc.edu.cn/api/visitor/`（与活动平台共用 `apps.cuc.edu.cn` JWT）
- **命令别名**：`cuc visit`。所有访客与被访人身份字段（访客名字、手机号、证件号、车牌，以及被访人名字与工号）默认脱敏。

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_visitor` `action` |
| --- | --- | --- | --- |
| 预约到访我的 | `cuc visitor my [--status NAME\|ID] [--keyword TEXT] [--from DATE] [--to DATE] [--page N] [--size N] [--all]`（别名 `list`） | `GET /visitor/my` | `my` |
| 待审核预约 | `cuc visitor pending`（别名 `review`） | `GET /visitor/pending` | `pending` |
| 预约详情 | `cuc visitor show ID`（别名 `detail`） | `GET /visitor/show/{id}` | `show` |
| 邀请与管理权限 | `cuc visitor info`（别名 `config`） | `GET /visitor/info` | `info` |

- **参数与响应**：
  - `--status`：`pending`(0) / `approved`(1) / `rejected`(2) / `cancelled`(3) / `entered`(4) / `left`(5) / `expired`(6) / `all`。
  - `my`：`--page` 默认 `1`，`--size` 范围 `1`–`100`（默认 `10`）。返回 `{ page?, pageSize?, total, totalPages?, fetchedPages?, items }`。
  - `show`：通过扫描 `my-visitors` 定位对应数字 `ID` 返回单条记录，字段包括 `id`、`visitorName`、`visitorPhone`、`visitorIdNumber`、`hostName`、`hostNo`、`hostDept`、`visitDate`、`visitPeriod`、`periodLabel`、`stayDays`、`validUntil`、`reason`、`hasCar`、`plateNumber`、`status: { code, label }`、`source: { code, label }`、`reviewRemark`、`reviewedAt`、`createdAt`、`notifyChannel`。
  - `info`：`{ canInvite, allowVehicle, dailyLimit, monthlyLimit, team, administrator }`。
