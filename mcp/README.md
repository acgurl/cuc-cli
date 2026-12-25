# cuc-cli MCP

把 `cuc-server` 的只读 HTTP 接口封装成 MCP 工具，供 Claude Desktop、Claude Code、Qoder、Cline 等客户端调用。

如果客户端支持 Agent Skills，可配合 [cuc-campus](../skills/cuc-campus/SKILL.md) 使用。它提供按场景选工具、跨系统查询和异常处理指引，不改变 MCP 传输或权限，具体见[安装说明](../README.md#agent-skill)。

支持三种传输方式：

- **stdio**（默认）：由客户端拉起进程，按行收发 JSON-RPC
- **Streamable HTTP**：`POST /mcp`，工具调用可通过 SSE 流式返回进度与结果
- **旧版 HTTP + SSE**：`GET /sse` 建立事件流，`POST /messages` 发送请求

- 零第三方依赖（HTTP/SSE 使用 Node 内置 `http`），要求 Node.js 22.4+
- 只调用 `cuc-server`，不直接访问学校系统
- 只读：工具与 HTTP 服务都不包含报名、标记已读、审核等写操作

## 前置条件

1. 在运行服务的机器上完成登录（`cuc login` 或 `cuc login --web`）。
2. 启动 HTTP 服务，并记住 Key：

```bash
CUC_SERVER_KEY="$(openssl rand -hex 24)" node bin/cuc-server.js
```

`cuc_library` 及 `cuc_library_book` 的 `search`、`show` 不需要统一认证登录；个人借阅 `my`、`history` 另需统一认证（每页 1–20 条）；馆藏检索默认会自动无头刷新 WAF Cookie，失败时可在本机运行 `cuc lib book auth --show` 排查，其余工具仍依赖本机保存的统一认证会话。

## stdio 模式

MCP 服务由客户端通过 stdio 拉起，不需要单独监听端口：

```json
{
  "mcpServers": {
    "cuc": {
      "command": "node",
      "args": ["/absolute/path/to/cuc_api/mcp/bin/cuc-mcp.js"],
      "env": {
        "CUC_SERVER_URL": "http://127.0.0.1:8787",
        "CUC_SERVER_KEY": "与 cuc-server 相同的 Key"
      }
    }
  }
}
```

Windows 路径建议使用正斜杠，例如 `C:/Users/me/cuc_api/mcp/bin/cuc-mcp.js`。

标准输出只写协议消息（包括进度通知）；启动日志和异常都写到 stderr。

## HTTP 模式

适合远程客户端、浏览器或需要并发连接多个客户端的场景：

```bash
CUC_SERVER_KEY="<与 cuc-server 相同>" \
CUC_MCP_KEY="$(openssl rand -hex 24)" \
node mcp/bin/cuc-mcp.js --http
```

也可以使用 `npm run mcp:http`，或 `CUC_MCP_TRANSPORT=http` 环境变量。默认监听 `127.0.0.1:8788`，可用 `--host`、`--port` 覆盖。

### 端点

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/mcp` | `POST` | Streamable HTTP。`Accept` 含 `text/event-stream` 时返回 SSE 流，否则返回普通 JSON |
| `/mcp` | `GET` | 打开服务端到客户端的 SSE 流（`Accept: text/event-stream`） |
| `/mcp` | `DELETE` | 结束当前会话 |
| `/sse` | `GET` | 旧版 SSE：先下发 `endpoint` 事件 |
| `/messages` | `POST` | 旧版 SSE：携带 `?sessionId=<id>` 提交 JSON-RPC 请求，响应从 `/sse` 流返回 |
| `/health` | `GET` | 无需鉴权，返回进程与会话数量 |
| `/` | `GET` | 端点索引 |

所有端点（除 `/health`）都需要 API Key：

```bash
curl -H "X-API-Key: <CUC_MCP_KEY>" ...
curl -H "Authorization: Bearer <CUC_MCP_KEY>" ...
```

旧版 SSE 的 `GET /sse` 无法自定义请求头，可改用查询参数：`/sse?key=<CUC_MCP_KEY>`。查询串可能出现在日志中，建议只在本机或内网使用。

### 客户端配置

支持 Streamable HTTP 的客户端：

```json
{
  "mcpServers": {
    "cuc": {
      "type": "http",
      "url": "http://127.0.0.1:8788/mcp",
      "headers": { "X-API-Key": "<CUC_MCP_KEY>" }
    }
  }
}
```

Claude Code：

```bash
claude mcp add --transport http cuc http://127.0.0.1:8788/mcp \
  --header "X-API-Key: <CUC_MCP_KEY>"
```

只支持旧版 SSE 的客户端：

```json
{
  "mcpServers": {
    "cuc": {
      "url": "http://127.0.0.1:8788/sse?key=<CUC_MCP_KEY>"
    }
  }
}
```

浏览器前端直接连接时，需要把页面来源加入白名单，否则请求返回 403：

```bash
CUC_MCP_ORIGINS="http://localhost:5173,https://example.com" node mcp/bin/cuc-mcp.js --http
```

`CUC_MCP_ORIGINS="*"` 放行任意来源并返回 `Access-Control-Allow-Origin: *`，只在监听回环地址且 Key 足够随机时使用。

服务端会处理 `OPTIONS` 预检，并放行 `X-API-Key`、`Authorization`、`MCP-Protocol-Version`、`Mcp-Session-Id` 等请求头。

### 流式调用、进度与取消

- **SSE 流式响应**：`POST /mcp` 带 `Accept: application/json, text/event-stream` 时，每个 JSON-RPC 消息以 `event: message` 事件返回
- **心跳**：调用进行期间每 `CUC_MCP_HEARTBEAT_MS`（默认 15000）毫秒发送 `: ping` 注释，避免反向代理断开连接
- **进度通知**：客户端在 `tools/call` 的 `params._meta.progressToken` 中提供令牌时，服务端会发送 `notifications/progress`，包含已等待毫秒数与提示文本
- **取消**：发送 `notifications/cancelled`（`params.requestId` 为原请求 `id`）会中止上游 HTTP 请求，原请求返回 JSON-RPC 错误 `-32800`
- **会话**：初始化响应通过 `Mcp-Session-Id` 头下发会话 ID，后续请求需携带；空闲会话 30 分钟后清理，`DELETE /mcp` 可立即结束
- **协议版本**：支持 `2025-06-18`、`2025-03-26`、`2024-11-05`；未知版本回落为 `2025-06-18`

## 环境变量

| 变量 | 模式 | 说明 |
| --- | --- | --- |
| `CUC_SERVER_URL` | 全部 | `cuc-server` 地址，默认 `http://127.0.0.1:8787` |
| `CUC_SERVER_KEY` | 全部 | 必填，与 `cuc-server` 使用同一个 Key |
| `CUC_MCP_TIMEOUT_MS` | 全部 | 单次上游调用超时，默认 `90000` |
| `CUC_MCP_TRANSPORT` | 全部 | `stdio`（默认）或 `http` |
| `CUC_MCP_KEY` | HTTP | MCP 端鉴权 Key；未设置时回退到 `CUC_SERVER_KEY` |
| `CUC_MCP_HOST` | HTTP | 监听地址，默认 `127.0.0.1` |
| `CUC_MCP_PORT` | HTTP | 监听端口，默认 `8788` |
| `CUC_MCP_ORIGINS` | HTTP | 允许的浏览器来源，逗号分隔，`*` 表示任意来源；未配置时拒绝带 `Origin` 的请求 |
| `CUC_MCP_HEARTBEAT_MS` | HTTP | SSE 心跳间隔，默认 `15000` |
| `CUC_MCP_SESSION_TTL_MS` | HTTP | Streamable HTTP 会话空闲时间，默认 30 分钟 |

## 工具

| 工具 | action | 可用参数 |
| --- | --- | --- |
| `cuc_status` | - | - |
| `cuc_timetable` | `current` / `today` / `week` / `terms` / `periods` / `adjust` / `unscheduled` | `date`、`week`、`term`、`all` |
| `cuc_card` | `balance` / `bills` / `tx` / `dict` | `months`、`source`、`from`、`to`、`type`、`page`、`size`、`all`、`names` |
| `cuc_activity` | `list` / `home` / `show` / `categories` / `my` / `favorites` / `tickets` / `calendar` | `search`、`category`、`time`、`semester`、`page`、`size`、`all`、`id`、`status`、`month`、`start`、`end` |
| `cuc_message` | `list` / `show` / `apps` | `app`、`filter`、`search`、`page`、`size`、`all`、`id`、`msgId` |
| `cuc_visitor` | `my` / `pending` / `show` / `info` | `status`、`keyword`、`from`、`to`、`page`、`size`、`all`、`id` |
| `cuc_lms` | `courses` / `todo` / `activity` / `upload` / `notices` / `notice` / `scores` / `exams` / `course` / `public` | `term`、`course`、`type`、`page`、`size`、`all`、`id`、`search` |
| `cuc_library` | `status` / `db` / `news` | `type`、`search`、`page`、`size`、`id` |
| `cuc_library_book` | `search` / `show` / `my` / `history` | `keyword`、`field`、`page`、`size`、`id` |
| `cuc_library_seat` | `list` / `my` | `date`、`floor`、`type`、`page`、`size` |
| `cuc_library_space` | `list` / `my` | `date`、`venue`、`type`、`room`、`free`、`page`、`size` |
| `cuc_room` | `free` / `show` | `date`、`building`、`period`、`room` |
| `cuc_net` | `status` / `devices` / `profile` / `mac` / `packages` / `suspension` / `auth-log` / `detail-log` / `pay-log` | `from`、`to`、`type`、`page`、`size`、`all` |
| `cuc_mail` | `status` / `unread` / `folders` / `list` / `show` | `folder`、`unread`、`search`、`page`、`size`、`all`、`id` |
| `cuc_qrcode` | `show` / `info` | `scene`（`show` 返回动态二维码图片与脱敏摘要） |
| `cuc_request` | - | `path`、`query`（高级用法，直接调用只读接口） |

所有工具返回的个人身份字段（姓名、学号、手机号、证件号、车牌等）默认脱敏；`--show-pii` / `CUC_SHOW_PII` 只在本机终端生效，MCP 与 HTTP 接口不会返回原文。`cuc_status` 只返回会话可用性，不返回登录用户名。

参数说明：

- `cuc_activity` 的 `show`、`cuc_message` 的 `show`、`cuc_visitor` 的 `show` 必须传 `id`。
- `cuc_activity` 的 `calendar` 传 `month`（`YYYY-MM`），或同时传 `start` 与 `end`。
- `cuc_activity` 的 `status`：`registered`（默认）/ `waitlist` / `completed` / `all`。
- `cuc_visitor` 的 `status`：`pending` / `approved` / `rejected` / `cancelled` / `entered` / `left` / `expired` / `all`。
- `cuc_room` 的 `show` 必须传 `room`；`free` 的 `period` 支持 `5`、`5-8`、`5,6,7`，`building` 按楼栋或分组匹配。
- `cuc_mail` 的 `show` 必须传 `id`（只读查看，不会标记已读）；`list` 默认查询收件箱，可用 `folder` 指定文件夹、`unread` 仅看未读、`search` 过滤关键词。开启短信二次验证的账号需先在本机运行 `cuc mail auth`。
- `cuc_card` 的 `source`：`auto`（默认）/ `bills` / `tx`。
- `cuc_card` 的 `type`：`all` / `consumption` / `recharge` / `subsidy` / `transfer`。
- `cuc_message` 的 `filter`：`all` / `unread` / `collected`。
- `cuc_lms` 的 `course` action 必须传 `id`；`notice` action 必须同时传 `course` 与 `id`；其余 action 的 `course` 参数是课程 ID 或名称关键词。
- `cuc_lms` 的 `activity` 需要待办 `id`，考试还需 `type: "exam"` 和 `course`；用允许下载的 `uploads[].id` 调用 `upload` 获取临时链接，勿公开。
- `cuc_lms` 的 `exams` 默认只返回未结束的考试，`all` 为 `true` 时包含历史考试。
- `cuc_library` 的 `db` action 不传 `id` 时列出数据库，传 `id` 时返回详情与访问入口；`type` 可选 `all`（默认）/ `chinese` / `foreign` / `trial`。
- `cuc_library_book` 的 `search` action 必须传 `keyword`；`field` 可选 `all`（默认）/ `title` / `author` / `publisher` / `isbn` / `subject` / `classno` / `summary` / `pubdate`；`show` action 必须传 `id`。
- `cuc_library_seat` 的 `list` 返回各楼层/区域实时空座（可选 `date`、`floor`）；`my` 返回本人座位预约与违约记录（`type` 可选 `all` / `current` / `history` / `breach`）。
- `cuc_library_space` 的 `list` 返回空间可预约时段（可选 `date`、`venue`、`type`、`room`、`free`）；`my` 返回本人空间预约、违约与黑名单记录（`type` 可选 `all` / `reservations` / `breach` / `black`）。
- 馆藏检索 Cookie 失效时会自动在后台无头刷新；如失败，可在本机运行 `cuc lib book auth --show` 通过可见浏览器排查。该命令不能通过 MCP 或 HTTP 远程触发。
- `all` 为布尔值，开启后自动翻页获取全部结果。

## 调用示例

客户端里通常直接选择工具并填参数，例如：

```json
{ "action": "week", "week": 7 }
```

```json
{ "action": "tx", "from": "2026-10-17", "to": "2026-10-24", "type": "consumption" }
```

```json
{ "action": "show", "id": "53" }
```

`cuc_request` 适合工具尚未覆盖的新接口：

```json
{ "path": "/tt/today", "query": { "date": "2026-10-24" } }
```

## 手动调试

stdio 使用按行分隔的 JSON-RPC 2.0，可以直接通过管道验证：

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"cuc_timetable","arguments":{"action":"today"}}}' \
  | CUC_SERVER_URL=http://127.0.0.1:8787 CUC_SERVER_KEY=<KEY> node mcp/bin/cuc-mcp.js
```

Streamable HTTP 先初始化并保存 `Mcp-Session-Id`：

```bash
curl -i -X POST http://127.0.0.1:8788/mcp \
  -H "X-API-Key: <CUC_MCP_KEY>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'
```

之后带上会话 ID 调用工具，观察 SSE 流：

```bash
curl -N -X POST http://127.0.0.1:8788/mcp \
  -H "X-API-Key: <CUC_MCP_KEY>" \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -H "Mcp-Session-Id: <SESSION_ID>" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"cuc_activity","arguments":{"action":"home"},"_meta":{"progressToken":"p1"}}}'
```

- 协议错误（未知方法、未知工具、参数不合法）返回 JSON-RPC `error`。
- 服务调用失败（401、502、超时等）返回工具结果 `isError: true`，文本中带有 HTTP 状态与原因。
- 请求被取消时返回 JSON-RPC 错误码 `-32800`。
- 标准输出只写协议消息；启动日志和异常都写到 stderr。

## 测试

```bash
npm test              # 仓库根目录：CLI + HTTP 服务 + MCP
cd mcp && npm test    # 只跑 MCP（含 stdio 协议与 HTTP/SSE 传输）
```
