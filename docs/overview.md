# 通用约定与安全模型

本文档描述 `cuc-cli` 所有 CLI、HTTP 与 MCP 接口共用的会话机制、参数约定、错误模型、脱敏策略和环境变量。

## 认证与会话存储

所有本地状态默认存储在 `CUC_CLI_HOME`（默认 `~/.cuc-cli`，目录权限 `0700`，JSON 文件权限 `0600`）：

| 文件 | 用途 | 说明 |
| --- | --- | --- |
| `session.json` | 主会话 | 保存 `sso.cuc.edu.cn`、`bkjw`、`pcard`、`i.cuc`、`courses`、`workflow` 的 Cookie，以及 `activity`/`libSeat`/`libSpace` 的应用令牌。文件仅保留脱敏后的 `username`，不保存 `activity.username`、`libSeat.studentId` 等原始标识 |
| `config.json` | 预填配置 | 保存上次密码登录的 `username`，用于下次登录预填 |
| `inet.json` | 校园网独立会话 | 由 `cuc net login` 生成，`cuc logout` 不会清除 |
| `mail.json` | 校内邮箱会话 | 保存网易企业邮信任设备 Cookie、`origin` 与 `sid`；`sid` 过期可通过 `session.json` 静默续期 |
| `opac.json` | 馆藏检索 WAF Cookie | 通过 `lib.cuc.edu.cn` 人机检测后保存；失效时默认自动无头刷新（并发受 `opac-auth.lock` 保护） |
| `browser-profile/` | 可见浏览器配置目录 | `cuc login --web` 复用 |
| `browser-profile-headless/` | 无头浏览器配置目录 | `cuc login --headless` / Termux 复用 |
| `mcp/state.json` | 后台 MCP 状态 | 由 `cuc mcp -d` 维护（PID、端口、密钥、日志路径） |
| `qrcode.jpg` / `captcha.png` | 临时图片 | 微信登录二维码与图形验证码临时文件 |

### 静默会话续期

`sso.cuc.edu.cn` 是统一认证根源。各子站点会话有独立有效期：当请求某一站点收到 401/403 或登录页重定向时，只要统一认证 Cookie 仍有效，客户端会自动清除该站点 Cookie 或刷新其应用令牌并重试一次，新凭据自动回写本地会话文件。只有统一认证本身过期时，才会返回 `AUTH_REQUIRED`。

## CLI 通用选项

| 选项 | 类型 | 说明 |
| --- | --- | --- |
| `--json` | 布尔 | 输出归一化后的 JSON 到 `stdout`；进度与告警始终输出到 `stderr` |
| `--no-color` | 布尔 | 关闭终端 ANSI 颜色输出（也受环境变量 `NO_COLOR` 控制） |
| `--show-pii` | 布尔 | **仅在本机交互终端（TTY）有效**；在管道、HTTP 网关与 MCP 中会被忽略并强制脱敏 |
| `-h`, `--help` | 布尔 | 输出总帮助或子命令帮助 |
| `-v`, `--version` | 布尔 | 输出版本号（格式 `cuc-cli <version>`） |

> [!NOTE]
> CLI 支持 `--flag value` 与 `--flag=value` 两种传参格式。布尔标志（如 `--all`、`--courses`、`--unread`、`--free`）在命令行中出现即视为 `true`。

## 错误码与退出码映射

内部错误由 `CUCError(code, message, details)` 表达，不同接入层映射如下：

| 错误码（`CODES`） | CLI 退出码 | HTTP 状态码（`cuc-server`） | MCP 表现 | 典型触发场景 |
| --- | --- | --- | --- | --- |
| `AUTH_REQUIRED` | `2` | `401` | `isError: true` | 未登录或统一认证 / 独立平台会话已过期 |
| `AUTH_FAILED` | `2` | `401` | `isError: true` | 用户名/密码错误、验证码失败或换票失败 |
| `INVALID_PARAM` | `1` | `400` | `-32602` 或 `isError: true` | 未知子命令、日期/周次/页码越界、缺少 ID、关键词匹配多项 |
| `CONTEXT_MISSING` | `1` | `400` | `isError: true` | 上游页面缺少必要上下文（如校园卡页面结构变更） |
| `UNSUPPORTED` | `1` | `400` | `isError: true` | 无法自动完成的操作（如触发滑块、OPAC 人机检测未通过） |
| `TIMEOUT` | `3` | `504`（子进程超时返回 `124`） | `isError: true` | 上游请求或 CLI 子进程执行超时 |
| `UPSTREAM_ERROR` | `3` | `502` | `isError: true` | 上游返回非预期 HTTP 状态、错误码或无法解析的 HTML |
| `CANCELLED` | `130` | `400` | `-32800` | 用户取消登录或客户端发送 `notifications/cancelled` |
| `INTERNAL` | `1` | `500` | `isError: true` | 本地会话 JSON 损坏或文件读写异常 |

## 隐私脱敏规范

`src/privacy.js` 在输出前对个人身份字段进行默认脱敏。只有在本地 TTY 且显式传入 `--show-pii` 或 `CUC_SHOW_PII=1` 时才会输出原文；**HTTP 与 MCP 接口在任何情况下都不会返回未脱敏原文**。

| 字段类别 | 脱敏函数 | 脱敏规则与示例 |
| --- | --- | --- |
| 个人名字 | `maskName` | 保留首字，其余替换为 `*`（如 `张*`、`欧**`） |
| 学号 / 工号 | `maskStudentId` | 6 位及以上纯数字保留前 4 后 2 位（如 `2023******01`）；非纯数字保留前 2 后 1 位 |
| 手机号 | `maskPhone` | 7 位及以上保留前 3 后 4 位（如 `138****0000`） |
| 证件号 | `maskIdNumber` | 18 位保留前 3、出生年（第 7-10 位）和后 2 位，其余置 `*`；7 位以上短证件保留前 3 后 2 位 |
| 车牌号 | `maskPlate` | 保留前 2 后 1 位（如 `京A****1`） |
| 邮箱地址 | `maskEmail` | 用户名部分保留前 2 位（长度不足 3 位保留 1 位）加 `***` 和域名（如 `20***@cuc.edu.cn`） |
| MAC 地址 | `maskMac` | 6 段地址保留第 1、2 段和第 6 段，中间替换为 `**`（如 `AA:BB:**:**:**:FF`） |
| 通用账号 | `maskAccount` | 11 位数字按手机号脱敏，6 位及以上数字按学号脱敏，其余按名字脱敏 |

> [!WARNING]
> 邮件/消息/公告/活动详情中的自由文本正文（`content`、`summary`、`description`）按上游原文提取纯文本，无法进行字段级脱敏。此外，校园卡流水中的卡号、`idserial`、`openid` 与活动组织方联系电话均不进入返回结果。

## 常用格式约定

- **日期**：`YYYY-MM-DD`（如 `2026-11-26`），时区默认中国标准时间 `Asia/Shanghai`。
- **月份**：`YYYY-MM`（如 `2026-11`）。
- **教务学期代码**：`YYYY-YYYY-1`（秋季）或 `YYYY-YYYY-2`（春季），如 `2026-2027-1`。
- **畅课学期标识**：支持完整学期代码（`2026-2027-1`）、短代码（`2026-1`）、学期名称或数字 ID。
- **分页字段**：列表接口在不同上游间略有差异，通常包含 `page`、`pageSize`（部分为 `size`）、`total`、`totalPages`、`items`；开启 `--all` 后通常返回 `fetchedPages` 和全量 `items`。

## 环境变量一览

| 变量 | 默认值 | 适用范围 | 说明 |
| --- | --- | --- | --- |
| `CUC_CLI_HOME` | `~/.cuc-cli` | 全局 | 配置、会话与日志根目录 |
| `CUC_USERNAME` | - | 登录 | 默认登录用户名（学工号或手机号） |
| `CUC_PASSWORD` | - | 登录 | 非交互密码登录凭据 |
| `CUC_BROWSER` | 自动探测 | 网页登录 / OPAC | 指定 Chromium / Chrome / Edge 可执行文件路径 |
| `CUC_CDP_URL` | - | 网页登录 / OPAC | 复用的远程浏览器调试地址（`http://...` 或 `ws://...`） |
| `CUC_CDP_PORT` | `9222` | 网页登录 / OPAC | 本机自动探测调试端口；设为 `0` 关闭探测 |
| `CUC_OPAC_AUTO_AUTH` | 开启 | 馆藏检索 | 设为 `0` 或 `false` 关闭失效时无头自动刷新 |
| `CUC_SHOW_PII` | `0` | 本地 TTY | 设为 `1` / `true` 等同 `--show-pii` |
| `CUC_SERVER_KEY` | **必填** | `cuc-server` / `cuc-mcp` | HTTP 网关鉴权 Key |
| `CUC_SERVER_HOST` | `127.0.0.1` | `cuc-server` | HTTP 服务监听地址 |
| `CUC_SERVER_PORT` | `8787` | `cuc-server` | HTTP 服务监听端口 |
| `CUC_SERVER_TIMEOUT_MS` | `60000` | `cuc-server` | 单次 CLI 子进程执行超时（毫秒） |
| `CUC_SERVER_URL` | `http://127.0.0.1:8787` | `cuc-mcp` | 上游 `cuc-server` 地址 |
| `CUC_MCP_TRANSPORT` | `stdio` | `cuc-mcp` | 传输方式：`stdio` 或 `http` |
| `CUC_MCP_KEY` | 回退 `CUC_SERVER_KEY` | `cuc-mcp --http` | MCP HTTP 服务鉴权 Key |
| `CUC_MCP_HOST` | `127.0.0.1` | `cuc-mcp --http` | MCP HTTP 监听地址 |
| `CUC_MCP_PORT` | `8788` | `cuc-mcp --http` | MCP HTTP 监听端口 |
| `CUC_MCP_ORIGINS` | 拒绝带 `Origin` 请求 | `cuc-mcp --http` | 允许的浏览器 CORS 来源，逗号分隔，`*` 表示任意来源（`cuc mcp` 一键命令默认 `*`） |
| `CUC_MCP_HEARTBEAT_MS` | `15000` | `cuc-mcp --http` | SSE 心跳间隔（毫秒） |
| `CUC_MCP_TIMEOUT_MS` | `90000` | `cuc-mcp` | MCP 单次调用 `cuc-server` 超时（毫秒） |
| `CUC_MCP_SESSION_TTL_MS` | `1800000` | `cuc-mcp --http` | Streamable HTTP 空闲会话清理时间（30 分钟） |
| `CUC_MCP_STATE_DIR` | `<CUC_CLI_HOME>/mcp` | `cuc mcp` | 覆盖后台 MCP 状态与日志目录 |
