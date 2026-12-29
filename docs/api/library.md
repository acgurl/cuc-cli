# 图书馆接口（`lib`）

## 概述

`cuc lib` 对接学校图书馆的四个子系统（命令别名：`cuc library`）：

| 子模块 | 上游系统 | 认证与会话 |
| --- | --- | --- |
| 馆情 / 数据库 / 新闻 | `https://ilib.cuc.edu.cn`（超星智慧图书馆门户） | 公开只读接口，**无需登录** |
| 馆藏与借阅（`book`） | `https://lib.cuc.edu.cn`（汇文 OPAC） | 独立 WAF Cookie（`opac.json`），失效时默认无头自动刷新（`CUC_OPAC_AUTO_AUTH=0` 可关闭）；个人借阅另需统一认证 |
| 座位预约（`seats` / `seat`） | `https://wxlib.cuc.edu.cn/jsq` | 复用统一认证 `session.json`，自动换票 `libSeat` token + HMAC-SHA256 签名 |
| 空间预约（`spaces` / `space`） | `https://rc.cuc.edu.cn/spa` | 复用统一认证 `session.json`，自动换票 `libSpace` token |

## 接口一览

| 子命令 | CLI 用法 | HTTP 路由 | MCP `tool` / `action` |
| --- | --- | --- | --- |
| 实时馆情 | `cuc lib status` | `GET /lib/status` | `cuc_library` / `status` |
| 数据库列表 | `cuc lib db [--type all\|chinese\|foreign\|trial] [--search TEXT] [--page N] [--size N]` | `GET /lib/db` | `cuc_library` / `db` |
| 数据库详情 | `cuc lib db show ID`（或 `cuc lib db ID`） | `GET /lib/db/show/{id}` | `cuc_library` / `db`（传 `id`） |
| 新闻资讯 | `cuc lib news [--page N] [--size N]` | `GET /lib/news` | `cuc_library` / `news` |
| 馆藏人机验证 | `cuc lib book auth [--show] [--keep]` | *不开放（403）* | *不开放* |
| 馆藏检索 | `cuc lib book search KEYWORD [--field ...] [--page N] [--size N]` | `GET /lib/book/search` | `cuc_library_book` / `search` |
| 书目与馆藏详情 | `cuc lib book show ID` | `GET /lib/book/show/{id}` | `cuc_library_book` / `show` |
| 当前借阅 | `cuc lib book my [--page N] [--size N]` | `GET /lib/book/my` | `cuc_library_book` / `my` |
| 借阅历史 | `cuc lib book history [--page N] [--size N]` | `GET /lib/book/history` | `cuc_library_book` / `history` |
| 座位实时空座 | `cuc lib seats [--date YYYY-MM-DD] [--floor FLOOR]` | `GET /lib/seats` 或 `/lib/seats/list` | `cuc_library_seat` / `list` |
| 本人座位记录 | `cuc lib seats my [--type all\|current\|history\|breach] [--page N] [--size N]` | `GET /lib/seats/my` | `cuc_library_seat` / `my` |
| 座位布局 | `cuc lib seats layout ROOM_ID` | `GET /lib/seats/layout?id=...` | `cuc_library_seat` / `layout` |
| 空间可预约时段 | `cuc lib spaces [--date YYYY-MM-DD] [--venue NAME\|all] [--type TEXT] [--room TEXT] [--free]` | `GET /lib/spaces` 或 `/lib/spaces/list` | `cuc_library_space` / `list` |
| 本人空间记录 | `cuc lib spaces my [--type all\|reservations\|breach\|black] [--page N] [--size N]` | `GET /lib/spaces/my` | `cuc_library_space` / `my` |

---

## 一、图书馆门户（`ilib.cuc.edu.cn`）

### 1. `lib status` — 实时馆情

并发拉取在馆人数、座位预约数、平均温度与未读消息。单个子项失败不会阻断整体返回，失败详情记录在 `errors` 中。

- **响应结构**：
  - `inLibrary`：`{ current, total } | null`
  - `seats`：`{ current, total } | null`
  - `temperature`：`number | null`（单位 ℃）
  - `unreadMessages`：`number | null`
  - `errors`：`object`（键为子项名，值为错误文本）

### 2. `lib db` — 数据库导航与详情

- **列表参数**：`--type`（`all`\|`chinese`\|`foreign`\|`trial`，默认 `all`）、`--search`、`--page`（`1`–`999`，默认 `1`）、`--size`（`1`–`100`，默认 `20`）。
- **列表响应**：`{ items, total, page, pageSize, type, search }`
  - `items[]`：`id`、`name`、`aliases`、`languages`、`procurement`、`isTrial`、`trialStart`、`trialEnd`、`resourceTypes`、`disciplines`、`firstLetter`、`isNew`、`clicks`、`logo`、`url`。
- **详情参数**：`ID`（数字，位置参数或 `--id`）。
- **详情响应**：在列表字段基础上增加 `intro`、`importantNotice`、`instructions`、`createdAt`、`updatedAt`、`accessUrls`（`[{ title, url, type, sort }]`）、`warnings`。

### 3. `lib news` — 图书馆新闻资讯

- **参数**：`--page`（`1`–`999`，默认 `1`）、`--size`（`1`–`100`，默认 `10`）。
- **响应**：`{ items, total, page, pageSize, totalPages }`，条目字段为 `title`、`url`、`account`、`publishedAt`、`cover`。

---

## 二、汇文馆藏检索（`lib book`）

### 1. `lib book auth` — 通过人机检测

仅限本机终端执行。调用浏览器通过 WAF 检测并写入 `opac.json`（`--show` 强制可见窗口，配合 `--keep` 保留窗口）。`--json` 返回 `{ success: true, updatedAt, cookies, verified: true }`。

### 2. `lib book search` — 纸本馆藏检索

- **参数**：
  - `keyword`（必填，位置参数或 `--keyword`）
  - `--field`：`all`（默认）/ `title` / `author` / `publisher` / `isbn` / `subject` / `classno` / `summary` / `pubdate` / `title-exact`
  - `--page`（`1`–`999`，默认 `1`）、`--size`（`1`–`100`，默认 `10`）
- **响应结构**：`{ keyword, field, items, total, page, totalPages }`
  - `items[]`：`recCtrlId`、`title`、`authors`、`isbn`、`publisher`、`year`、`holdingsCount`、`availableCount`、`callNo`、`comments`、`cover`、`url`。

### 3. `lib book show` — 书目与馆藏明细

- **参数**：`id`（必填，`recCtrlId`，如 `01h0445426`，仅限字母与数字）。
- **响应结构**：`recCtrlId`、`title`、`authors`、`responsibility`、`isbn`、`price`、`publication`、`publisher`、`year`、`physical`、`series`、`notes`、`summary`、`classNo`、`subjects`、`borrowCount`、`favoriteCount`、`cover`、`holdings`（`[{ branch, department, barcode, callNo, loginNo, volume, status }]`）、`borrowTrend`（`[{ year, count }]`）、`url`、`warnings`。

### 4. `lib book my` / `lib book history` — 个人借阅

- **认证**：两项均需当前 profile 的统一认证和 OPAC 验证。统一认证失效时先 `cuc login --web`；遇到人机验证可运行 `cuc lib book auth --show`。仅查询，不续借。
- **分页**：`--page` 1–999，默认 1；`--size` 1–20，默认 10。按上游顺序返回 `{ page, totalPages, total, items }`。
- **记录**：`recCtrlId`（可接 `book show`）、`title`、`isbn`、`barcode`、`callNo`、`department`、`status`、`dueDate`、`overdue`。日期为上游原值，逾期标记取自上游，不根据历史记录的日期重新推断。

---

## 三、座位预约（`lib seats`）

### 1. `lib seats [list]` — 各楼层实时空座

- **参数**：`--date YYYY-MM-DD`（可选，默认当前开放首日）、`--floor`（楼层数字/英文代号如 `2`/`3F`/中文楼层/区域关键词）。
- **响应结构**：`{ building, date, availableDates, floor, summary, items }`
  - `summary`：`{ totalSeats, freeSeats, lockedSeats, usedSeats }`
  - `items[]`：`id`、`buildingId`、`buildingName`、`floorId`、`floorName`、`floorCode`、`name`、`type`、`totalSeats`、`freeSeats`、`lockedSeats`、`usedSeats`、`powerSeats`、`windowSeats`、`computerSeats`、`enabled`。

### 2. `lib seats my` — 本人座位预约与违约

- **参数**：`--type`（`all`\|`current`\|`history`\|`breach`，默认 `all`）、`--page`（`1`–`999`，默认 `1`）、`--size`（`1`–`100`，默认 `10`）。
- **响应结构**：`{ type, current, recent, history, breach }`
  - `current` / `recent[]` / `history.items[]`：`id`、`receipt`、`location`、`seatLabel`、`date`、`timeRange`、`actualRange`、`awayRange`、`status`、`statusLabel`（如 `履约中`、`预约`、`已结束`、`失约`）。
  - `breach`：`{ total, page, pageSize, items: [{ id, location, seatLabel, date, timeRange, reason, expired }] }`。

---

## 四、空间预约（`lib spaces`）

### 1. `lib spaces [list]` — 可预约时段查询

- **参数**：
  - `--date YYYY-MM-DD`：默认当前开放首日。
  - `--venue NAME|all`：场馆名称/ID，默认 `图书馆`，传 `all` 或 `全部` 查全部场馆。
  - `--type TEXT`：空间类型关键词（如 `研讨间`、`视听间`、`静音舱`）。
  - `--room TEXT`：空间名称或地址关键词。
  - `--free`（boolean）：仅返回 `freeSlots` 非空的空间。
- **响应结构**：`{ date, availableDates, venue, type, room, freeOnly, total, freeRoomCount, items }`
  - `items[]`：`id`、`name`、`venueId`、`venueName`、`roomTypeId`、`roomTypeName`、`floor`、`address`、`capacity`、`area`、`timeType`（`SLICE`/`FIXED`）、`openTime`、`closeTime`、`timeSlice`、`minDuration`、`maxDuration`、`minUsers`、`maxUsers`、`needApproval`、`freeSlots` / `bookedSlots`（`[{ start, end, startMinute, endMinute, durationMinutes }]`）、`availableMinutes`。

### 2. `lib spaces my` — 本人空间预约与违约

- **参数**：`--type`（`all`\|`reservations`\|`breach`\|`black`，默认 `all`）、`--page`（`1`–`999`，默认 `1`）、`--size`（`1`–`100`，默认 `10`）。
- **响应结构**：`{ type, reservations, breach, black }`，各分项分页包 `{ total, page, pageSize, totalPages, items }`：
  - `reservations.items[]`：`id`、`roomId`、`roomName`、`seatNo`、`date`、`startTime`、`endTime`、`status`、`statusLabel`、`signStatus`、`participants`（`[{ name, studentId, isMaster }]`，人员名字与学号默认脱敏）。
  - `breach.items[]`：`id`、`reservationId`、`roomName`、`date`、`startTime`、`endTime`、`createdAt`、`reason`。
  - `black.items[]`：`id`、`createdAt`、`endDate`、`reason`。

### `lib seats layout` — 区域座位布局

先使用 `cuc lib seats --json` 获取区域 ID，再查询该区域的布局。返回 `{ area, objectCount, seats }`，其中 `area` 含区域 ID、名称、楼层和上游总座数；`seats[]` 含 `label`, `direction`, `left`, `top`, `width`, `height`, `scaleX`, `scaleY`, `angle`, `power`。上游布局可能是带尾部附加标记的 JSON 字符串，客户端只解析首个完整 JSON 对象，不返回图片 URL、背景图、预约人员、内部 seat ID 或其它原始字段。座位布局不表示实时占用，不提供预约操作。
