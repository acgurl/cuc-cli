# 校园生活与基础服务接口（`card` / `room` / `net` / `mail`）

本文档覆盖校园卡、空闲教室、校园网自助平台与校内邮箱四类基础生活服务接口，全部只读。

---

## 一、校园卡（`cuc card`）

- **上游系统**：`https://pcard.cuc.edu.cn/servicehall`
- **认证与加密**：复用 `session.json`；请求自动从服务大厅解析 `openid`、`idserial` 与 RSA 公钥并封装 AES/RSA 加密信封，不输出原始卡号、`idserial` 与 `openid`。

### 接口一览

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_card` `action` |
| --- | --- | --- | --- |
| 余额与卡状态 | `cuc card balance` | `GET /card/balance` | `balance` |
| 月度账单 | `cuc card bills [--months N] [--source auto\|bills\|tx]` | `GET /card/bills` | `bills` |
| 消费流水 | `cuc card tx [--from DATE] [--to DATE] [--type TYPE] [--page N] [--size N] [--all]` | `GET /card/tx` | `tx` |
| 交易字典 | `cuc card dict [--names merchant,station,txcode]` | `GET /card/dict` | `dict` |

### 接口详情

1. **`card balance`**：无参数。返回 `{ holderName, balance, currency, status: { code, label }, validUntil, hasPhysicalCard, hasVirtualCard }`（`holderName` 默认脱敏，金额单位元）。
2. **`card bills`**：
   - `--months N`（`1`–`12`，默认 `6`）
   - `--source`：`auto`（默认，上游全 0 时自动按消费流水汇总）/ `bills` / `tx`
   - 流水汇总会翻页拉取全部类型，按交易名、商户和金额识别消费与退款，按分累计，每月净额最低为零。分类是估算，可能与官方账单不同。
   - 返回：`{ currency: "CNY", source: "bills" | "transactions", months: [{ month, amount, count? }] }`
3. **`card tx`**：
   - `--from` / `--to`（`YYYY-MM-DD`，默认近 7 天即 `to - 6 天` 到今天）
   - `--type`：`all`（默认）/ `consumption` / `recharge` / `subsidy` / `transfer`
   - `--page N`（传 `--page` 且未传 `--all` 时仅取单页；否则默认自动翻页取全部）、`--size N`（`1`–`50`，默认 `10`）、`--all`
   - 返回：`{ total, page, pageSize, totalPages, pageSum, currency, all, fetchedPages?, items }`，单条流水 `{ merchant, title, amount, currency, direction, balance, time, timestamp, code }`。
4. **`card dict`**：`--names` 默认 `merchant,station,txcode`。返回 `{ names, data }`。

---

## 二、空闲教室（`cuc room`）

- **上游系统**：`https://workflow.cuc.edu.cn/reservation`（教室借用预约专题 `id=33`，覆盖立德楼 1 教与博学楼 48 教）
- **命令别名**：`cuc classroom` 等价 `cuc room`。仅返回借用占用状态，不包含课程名称。

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_room` `action` |
| --- | --- | --- | --- |
| 指定教室状态 | `cuc room show ROOM [--date DATE] [--period SPEC]` | `GET /room/show` | `show` |
| 列出空闲教室 | `cuc room free [--date DATE] [--building TEXT] [--period SPEC] [--room TEXT]` | `GET /room/free` | `free` |

### 参数与响应

- **参数**：
  - `ROOM` / `--room`：教室关键词（支持 `一教`/`1教` 与 `四十八教`/`48教` 互换，如 `一教104`、`48教512`）；`show` 必填。
  - `--date`：`YYYY-MM-DD`（默认当天）。
  - `--building`：楼栋/分组关键词（仅 `free`）。
  - `--period`：节次规格，支持单节 `5`、区间 `5-8`、逗号枚举 `5,6,7`。`free` 不传时要求全天所有节次均空闲。
- **状态码与中文标签**：`free`（可预约）、`closed`（未开放）、`expired`（已过期）、`booked`（约满）、`disabled`（已禁用）。
- **`room show` 响应**：`{ date, rooms: [{ id, name, capacity, building, periods: [{ index, label, start, end, status, statusLabel, amount }] }] }`
- **`room free` 响应**：`{ date, periods, rooms }`

---

## 三、校园网自助平台（`cuc net`）

- **上游系统**：`https://inet.cuc.edu.cn`（深澜 Srun 自助平台）
- **命令别名**：`cuc inet`、`cuc network`。
- **独立认证**：凭据独立保存于 `inet.json`，与统一认证分离。仅查询，不提供下线设备、增删 MAC、购买套餐、申请报停复通等写操作。

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_net` `action` |
| --- | --- | --- | --- |
| 登录 / 登出 | `cuc net login [...]` / `cuc net logout` | *不开放（403）* | *不开放* |
| 账户概览 | `cuc net status`（别名 `home`、`info`） | `GET /net/status` | `status` |
| 在线设备 | `cuc net devices`（别名 `online`） | `GET /net/devices` | `devices` |
| 个人资料 | `cuc net profile`（别名 `center`） | `GET /net/profile` | `profile` |
| 无感知认证 | `cuc net mac` | `GET /net/mac` | `mac` |
| 套餐信息 | `cuc net packages`（别名 `package`） | `GET /net/packages` | `packages` |
| 报停记录 | `cuc net suspension`（别名 `stop`） | `GET /net/suspension` | `suspension` |
| 认证日志 | `cuc net auth-log [日志选项]` | `GET /net/auth-log` | `auth-log` |
| 上网明细 | `cuc net detail-log [日志选项]` | `GET /net/detail-log` | `detail-log` |
| 缴费清单 | `cuc net pay-log [--type all\|account\|product\|package] [日志选项]` | `GET /net/pay-log` | `pay-log` |

- **登录选项**（`cuc net login`）：默认网页登录（支持 `--web`/`--headless`/`--show`/`--no-open`/`--keep`/`--cdp-url`）；也可传 `--password`/`--password-stdin`/`--user` 使用图形验证码登录（`--open` 自动打开验证码图）。
- **日志通用选项**：`--from DATE`、`--to DATE`、`--page N`（`1`–`9999`，默认 `1`）、`--size N`（`1`–`100`，默认 `10`）、`--all`（最多翻 50 页）。
- **主要响应字段**（学工号、持有人名字、手机号、邮箱、MAC 默认脱敏）：
  - `net status`：`{ account: { studentId, name, status, availableTraffic, availableTrafficBytes, macAuthEnabled, onlineCount }, onlineDevices, products: [{ id, name, policy, usedTraffic, usedTrafficBytes, settlementDate, packages }], billingExplanation }`
  - `net devices`：`{ onlineCount, devices: [{ sessionId, ip, onlineAt, usedTraffic, usedTrafficBytes, productName, mac, remark }] }`
  - `net profile`：`{ studentId, name, group, email, phone, accountStatus, settlementDate, packages: [{ name, productName, purchasedAt, remainingTraffic, remainingTrafficBytes, expireAt }] }`
  - `net mac`：`{ enabled, devices: [{ name, mac, addedAt, locked }] }`
  - `net packages`：`{ remainingTraffic, remainingTrafficBytes, productGroup, onlineCount, maxOnline, notice, packages: [{ id, name, price, priceYuan, quota, description }] }`
  - `net suspension`：`{ status, description, records: [{ stoppedAt, resumedAt, duration, status }] }`
  - `auth-log` / `detail-log` / `pay-log`：返回分页结构 `{ items, page, pageSize, total, totalPages, fetchedPages? }`（`pay-log` 额外包含 `type` 与 `typeLabel`）。

---

## 四、校内邮箱（`cuc mail`）

- **上游系统**：`https://mail.cuc.edu.cn`（网易企业邮 `qiye.163.com` JSON-RPC 接口 `/js6/s`）
- **命令别名**：`cuc email`。
- **只读保证**：`mail show` 调用 `mbox:readMessage` 时固定传入 `markRead: false`，**绝不会将未读邮件标为已读**。
- **认证**：经 `apps.cuc.edu.cn/api/sso/go/mail/` 跳转建立会话并保存在 `mail.json`。开启短信二次验证需在本机运行一次 `cuc mail auth` 保存信任设备 Cookie，此后 `sid` 过期可凭 `session.json` 自动续期。

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_mail` `action` |
| --- | --- | --- | --- |
| 邮箱认证 / 登出 | `cuc mail auth [--web ...]` / `cuc mail logout` | *不开放（403）* | *不开放* |
| 认证状态 | `cuc mail status` | `GET /mail/status` | `status` |
| 未读统计 | `cuc mail unread` | `GET /mail/unread` | `unread` |
| 文件夹列表 | `cuc mail folders` | `GET /mail/folders` | `folders` |
| 邮件列表 | `cuc mail list [--folder NAME\|ID] [--unread] [--search TEXT] [--page N] [--size N] [--all]` | `GET /mail/list` | `list` |
| 查看正文 | `cuc mail show ID`（别名 `read`） | `GET /mail/show/{id}` | `show` |

- **响应结构**：
  - `mail status`：`{ loggedIn, source, email, origin, hasSid, updatedAt }`（`email` 默认脱敏）。
  - `mail unread`：`{ totalUnread, inboxUnread, inboxTotal, folders }`。
  - `mail folders`：`{ items: [{ id, name, parent, system, total, unread, size }] }`（支持 `inbox=1`、`drafts=2`、`sent=3`、`trash=4`、`spam=5` 别名或中文名/数字 ID）。
  - `mail list`：`--size` 范围 `1`–`100`（默认 `20`），`--all` 最多扫描 1000 封。返回 `{ folder: { id, name }, unreadOnly, search, page, size, total, totalPages, fetchedPages?, items }`，每封摘要含 `id`、`folderId`、`subject`、`from`、`to`、`sentAt`、`receivedAt`、`read`、`hasAttachment`、`flagged`、`priority`、`size`（学工号邮箱与收件人默认脱敏）。
  - `mail show`：返回 `{ id, folderId, subject, from, to, cc, sentAt, receivedAt, priority, content, attachments: [{ id, name, contentType, size, inline }] }`。
