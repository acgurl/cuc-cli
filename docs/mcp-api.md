# MCP 工具与传输协议规范（`cuc-mcp`）

`cuc-mcp`（位于 `mcp/`）是基于 Node.js 内置模块实现的零依赖 MCP 服务端。它通过调用上游网关 `cuc-server` 向 AI 客户端暴露 **22 个工具**（包含认证工具 `cuc_auth`、多用户配置管理工具 `cuc_profile` 和 20 个只读查询工具）。

## 一键托管启动（`cuc mcp`）

除了分别运行 `cuc-server` 和 `cuc-mcp`，也可以直接通过 CLI 一键启动并同时托管两者：

```bash
# 前台启动（默认监听 127.0.0.1:8788，默认允许跨域 *，按 Ctrl+C 停止）
cuc mcp

# 后台守护模式 + 允许局域网访问
cuc mcp -d --lan --port 8788

# 管理命令
cuc mcp status [--json]      # 查看进程存活与 /health 健康检查
cuc mcp config [--json]      # 重新输出完整客户端接入配置（JSON & Claude CLI）
cuc mcp logs [--tail N]      # 实时跟踪后台日志（默认展示最近 50 行）
cuc mcp restart [选项]       # 重启后台服务
cuc mcp stop                 # 停止后台服务并清理 state.json
```

`cuc mcp` 常用参数：`--host`、`--port`（默认 `8788`）、`--server-host`、`--server-port`（默认 `8787`）、`--lan`（等价 `--host 0.0.0.0`）、`--origins`（默认 `*`，传 `""` 禁用 CORS）、`-p`/`--profile`（默认使用的用户配置名）、`--server-key`、`--mcp-key`、`-d`/`--background`/`--daemon`。

## 传输模式与 HTTP 端点

支持协议版本：`2025-06-18`（默认）、`2025-03-26`、`2024-11-05`（Streamable HTTP 要求 `2025-06-18` 或 `2025-03-26`）。

### 1. stdio 模式（默认）

```bash
CUC_SERVER_URL=http://127.0.0.1:8787 CUC_SERVER_KEY=<KEY> node mcp/bin/cuc-mcp.js
```

按换行分隔 JSON-RPC 2.0 消息。`stdout` 仅写协议响应与进度通知，日志写到 `stderr`。

### 2. HTTP 模式（Streamable HTTP + 旧版 SSE）

```bash
CUC_SERVER_KEY=<KEY> CUC_MCP_KEY=<MCP_KEY> node mcp/bin/cuc-mcp.js --http
```

| 端点 | 方法 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `/health` | `GET` | 无需 | 返回 `{ ok: true, sessions, uptime }` |
| `/` | `GET` | 需要 | 返回服务信息与各传输端点地址 |
| `/mcp` | `POST` | 需要 | Streamable HTTP 主入口；`Content-Type` 必须为 `application/json`，请求体上限 `1MB`。`Accept` 含 `text/event-stream` 时以 SSE 流返回，否则返回 JSON（仅通知返回 `202`） |
| `/mcp` | `GET` | 需要 | 建立服务端到客户端的 SSE 流（要求 `Accept: text/event-stream` 与 `Mcp-Session-Id`） |
| `/mcp` | `DELETE` | 需要 | 主动关闭 `Mcp-Session-Id` 对应的会话，返回 `204` |
| `/sse` | `GET` | 需要 | 旧版 SSE 建连，首条下发 `event: endpoint`，数据为 `/messages?sessionId=<id>` |
| `/messages` | `POST` | 需要 | 旧版 SSE 上行端点，携带 `?sessionId=<id>`，返回 `202 Accepted` 后通过 `/sse` 推送响应 |

**HTTP 鉴权与会话约束**：

- 鉴权支持 `X-API-Key`、`Authorization: Bearer <key>`，以及查询参数 `?key=<key>`（供无法自定义请求头的 `EventSource` 使用）。
- CORS：携带 `Origin` 请求头时必须在 `CUC_MCP_ORIGINS` 白名单内（或为 `*`），否则返回 `403`；`OPTIONS` 预检返回 `204`。
- 会话管理：`initialize` 响应头返回 `Mcp-Session-Id`，后续 `/mcp` 请求必须携带该请求头；空闲会话默认 30 分钟过期清理。
- 进度与取消：`tools/call` 在 `params._meta.progressToken` 传值时会推送 `notifications/progress`；发送 `notifications/cancelled`（带 `params.requestId`）可中止进行中的上游请求并返回 JSON-RPC 错误 `-32800`。

## 多用户配置支持

`cuc-mcp` 支持在以下层级指定或切换用户配置：

1. **工具调用级（推荐）**：除 `cuc_profile` 外，所有工具（含 `cuc_status`、`cuc_auth`、`cuc_request` 及全部业务查询工具）均支持可选参数 `profile`（如 `cuc_timetable(action="today", profile="alice")`）。
2. **工具管理**：使用 `cuc_profile`（`list` / `current` / `create` / `use` / `delete`）管理配置与切换默认激活配置。
3. **HTTP 连接 / 会话级**：客户端在请求头携带 `X-CUC-Profile: <name>` 或在 URL 上携带 `?profile=<name>`（可在 `initialize` 或 `/sse` 建连时绑定会话默认配置，单次请求的 header/query 或工具参数 `profile` 优先级更高）。
4. **进程默认级**：启动 `cuc-mcp` 时通过 `--profile <name>` 或环境变量 `CUC_PROFILE=<name>` 指定默认配置。

## MCP 工具完整清单（共 22 个）

[工具与参数定义](../mcp/src/catalog.js) 由 MCP 和 [校园 Skill](../skills/cuc-campus/SKILL.md) 共用，[请求映射](../mcp/src/tools.js) 负责校验与路由。单用户模式下除 `cuc_status` 和 `cuc_request` 外，其余 20 个工具均要求必填参数 `action`；除 `cuc_profile` 外，所有工具均支持可选参数 `profile`。多租户模式隐藏 `cuc_auth`、`cuc_profile`、`cuc_request`，其余 19 个工具不接受 `profile` 参数。

| 工具名 | 映射 HTTP 前缀 | 支持 `action` | 参数清单（`*` 为必填） |
| --- | --- | --- | --- |
| `cuc_status` | `/status` | *无参数* | `profile` |
| `cuc_auth` | `/auth/*` | `login`、`poll`、`cancel`、`logout`、`opac-auth`、`opac-logout`、`mail-auth`、`mail-sms`、`mail-logout`、`net-start`、`net-submit`、`net-sms`、`net-cancel`、`net-logout` | `taskId`、`wait`、`timeout`、`code`、`username`、`password`、`verifyCode`、`smsCode`、`profile` |
| `cuc_profile` | `/profiles` | `list`、`current`、`create`、`use`、`delete` | `name`（`create`/`use`/`delete` 必填） |
| `cuc_timetable` | `/tt` | `current`、`today`、`week`、`terms`、`periods`、`adjust`、`unscheduled` | `date`、`week`、`term`、`all` |
| `cuc_jw` | `/jw` | `exams`、`scores`、`progress`、`plan`、`profile` | `term`、`courses` |
| `cuc_card` | `/card` | `balance`、`bills`、`tx`、`dict` | `months`、`source`、`from`、`to`、`type`、`page`、`size`、`all`、`names` |
| `cuc_activity` | `/activity` | `list`、`home`、`show`、`categories`、`my`、`favorites`、`tickets`、`calendar` | `search`、`category`、`time`、`semester`、`page`、`size`、`all`、`id`（`show` 必填）、`status`、`month`、`start`、`end` |
| `cuc_message` | `/msg` | `list`、`show`、`apps` | `app`、`filter`、`search`、`page`、`size`、`all`、`id`（`show` 必填）、`msgId` |
| `cuc_notice` | `/notice` | `list`、`show`、`columns` | `column`、`search`、`unread`、`page`、`size`、`all`、`id`（`show` 必填） |
| `cuc_portal` | `/portal` | `summary`、`todo`、`schedule`、`services`、`profile` | `search`、`category` |
| `cuc_visitor` | `/visitor` | `my`、`pending`、`show`、`info` | `status`、`keyword`、`from`、`to`、`page`、`size`、`all`、`id`（`show` 必填） |
| `cuc_lms` | `/lms` | `courses`、`todo`、`activity`、`upload`、`knowledge`、`notices`、`notice`、`scores`、`exams`、`course`、`public` | `term`、`course`（`notice`、`knowledge` 和 `type=exam` 必填）、`type`、`id`（`notice`/`course`/`activity`/`upload` 必填）、`search`、`page`、`size`、`all` |
| `cuc_library` | `/lib` | `status`、`db`、`news` | `id`、`type`、`search`、`page`、`size` |
| `cuc_library_book` | `/lib/book` | `search`、`show`、`my`、`history` | `keyword`（`search` 必填）、`field`、`page`、`size`（`my`/`history` 上限 20，需统一认证）、`id`（`show` 必填） |
| `cuc_library_seat` | `/lib/seats` | `list`、`layout`、`my` | `date`、`floor`、`id`（`layout` 必填）、`type`、`page`、`size` |
| `cuc_library_space` | `/lib/spaces` | `list`、`my` | `date`、`venue`、`type`、`room`、`free`、`page`、`size` |
| `cuc_room` | `/room` | `free`、`show` | `date`、`building`、`period`、`room`（`show` 必填） |
| `cuc_lab` | `/lab` | `list`、`calendar`、`slots` | `search`、`page`、`size`、`id`（后两项必填）、`month`、`date` |
| `cuc_net` | `/net` | `status`、`devices`、`profile`、`mac`、`packages`、`suspension`、`auth-log`、`detail-log`、`pay-log` | `from`、`to`、`type`、`page`、`size`、`all` |
| `cuc_mail` | `/mail` | `status`、`unread`、`folders`、`list`、`show` | `folder`、`unread`、`search`、`page`、`size`、`all`、`id`（`show` 必填） |
| `cuc_qrcode` | `/qrcode` | `show`、`info` | `scene`（`show` 可选；`show` 返回 `image` 内容块与脱敏 JSON 摘要） |
| `cuc_request` | 直接透传 | *任意放行路由* | `path`*（字符串，如 `"/tt/today"`）、`query`（键值对象） |

## 共享参数类型与枚举校验规则

`mcp/src/tools.js` 会在调用上游前对以下参数做严格类型与枚举校验，非法值直接返回 JSON-RPC `-32602`：

| 参数名 | 类型 / 范围 | 说明 |
| --- | --- | --- |
| `week` | integer (`1`–`30`) | 教学周次 |
| `months` | integer (`1`–`12`) | 校园卡账单月份数 |
| `page` | integer (`>= 1`) | 页码 |
| `size` | integer (`1`–`100`) | 每页条数（注：部分上游如校园卡/活动/消息/公告最大 50） |
| `source` | `"auto"` \| `"bills"` \| `"tx"` | 校园卡账单来源 |
| `cuc_card.type` | `"all"` \| `"consumption"` \| `"recharge"` \| `"subsidy"` \| `"transfer"` | 校园卡流水类型 |
| `cuc_activity.time` | `"upcoming"` \| `"ongoing"` \| `"past"` | 活动时间阶段 |
| `cuc_activity.semester` | `"current"` | 仅限当前学期 |
| `cuc_activity.status` | `"registered"` \| `"waitlist"` \| `"completed"` \| `"all"` | 活动报名状态 |
| `cuc_message.filter` | `"all"` \| `"unread"` \| `"collected"` | 消息筛选条件 |
| `cuc_visitor.status` | `"pending"` \| `"approved"` \| `"rejected"` \| `"cancelled"` \| `"entered"` \| `"left"` \| `"expired"` \| `"all"` | 访客预约状态 |
| `cuc_library.type` | `"all"` \| `"chinese"` \| `"foreign"` \| `"trial"` | 数据库导航类型 |
| `cuc_library_book.field` | `"all"` \| `"title"` \| `"author"` \| `"publisher"` \| `"isbn"` \| `"subject"` \| `"classno"` \| `"summary"` \| `"pubdate"` \| `"title-exact"` | OPAC 检索字段 |
| `cuc_library_seat.type` | `"all"` \| `"current"` \| `"history"` \| `"breach"` | 座位预约记录类型 |
| `cuc_library_space.type` | `"all"` \| `"reservations"` \| `"breach"` \| `"black"` | 空间预约记录类型 |
| `cuc_net.type` | `"all"` \| `"account"` \| `"product"` \| `"package"` | 校园网缴费类型 |
| `all` / `courses` / `unread` / `free` | boolean | 布尔开关（字符串 `"true"`/`"1"`/`"false"`/`"0"` 亦可） |
| `cuc_auth.wait` | boolean | 长轮询等待扫码状态变化（默认 `true`） |
| `cuc_auth.timeout` | integer (`1000`–`55000`) | 单次长轮询等待毫秒数（默认 `25000`） |

## 认证交互流程（`cuc_auth`）

1. **主统一认证（微信扫码）**：
   - 调用 `cuc_auth`（`action: "login"`）：返回二维码 `image` 内容块和包含 `taskId`、`confirmUrl`、`qrText`、`expiresAt` 的 JSON 摘要。
   - 扫码后调用 `cuc_auth`（`action: "poll"`，`taskId`）：长轮询等待状态变化直至 `confirmed`。
   - 取消或退出登录调用 `cancel` / `logout`。
2. **馆藏检索 OPAC**：调用 `opac-auth` 无头刷新并保存 `opac.json`，`opac-logout` 清除。
3. **校内邮箱**：调用 `mail-auth` 尝试统一认证直连；若返回 `status: "sms_required"`，再调用 `mail-sms` 传入 `taskId` 和 `code`（6 位短信验证码）。退出调用 `mail-logout`。
4. **校园网自助平台**：
   - 调用 `net-start` 返回图形验证码 `image` 内容块与 `taskId`。
   - 调用 `net-submit` 传入 `taskId`、`password`、`verifyCode`（可选 `username`）；若返回 `sms_required`，再调用 `net-sms` 传入 `taskId` 和 `smsCode`。
   - 取消或退出调用 `net-cancel` / `net-logout`。如不愿在对话中输入密码，可在本机运行 `cuc net login --web`。

## 通用底层透传：`cuc_request`

当需要直接调用某个尚未单独暴露专用参数组合的放行接口时，可使用 `cuc_request`：

```json
{
  "path": "/notice/list",
  "query": {
    "unread": true,
    "size": 10
  }
}
```

- `path` 必须匹配 `/^\/[A-Za-z0-9_\/-]*$/` 且不能包含 `..`。
- `query` 的每个键必须匹配 `/^[a-z][a-z0-9-]*$/`，值仅限 string、number、boolean（`null`、`undefined` 与空字符串会自动跳过）。
- 同样受 `cuc-server` 的 `ALLOWED_ROOTS`、`BLOCKED_PATHS` 与 `HTTP_BLOCKED_FLAGS` 安全校验约束。
