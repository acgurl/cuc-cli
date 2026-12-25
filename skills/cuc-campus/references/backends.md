# 后端调用规则

本目录是可独立复制的操作指南，不包含校园服务、用户会话或密钥。每次任务只使用同一后端和身份。工具与部署不一致时，以运行中的工具清单为准。

## 同一项查询的三种写法

例如查某一天课表。日期仅为示例，执行时替换为目标日期。

- **MCP**：从宿主工具列表选择 `cuc_timetable`（可能带服务器前缀），传 `{"action":"today","date":"2026-10-12"}`。`cuc_status` 无 action，传 `{}`。检查 `isError`，按结果内容解析 JSON，不把协议成功等同业务成功。
- **CLI**：业务表的 GET 路径按 `/` 拆成子命令，参数作为 `--键 值`，真布尔量只写 `--键`，假值省略。最后加 `--json`，从 stdout 读数据，检查退出码和 stderr。示例：`cuc tt today --date 2026-10-12 --json`。未全局安装时在已知仓库根目录用 `node bin/cuc.js` 替代 `cuc`。使用参数数组，不把搜索词、ID 或返回值拼成 shell 代码。
- **HTTP**：仅使用宿主预配置的可信 `CUC_SERVER_URL`（cuc-server，不是 MCP 的 `/mcp` 地址）与 `CUC_SERVER_KEY`。沿用基地址路径前缀，业务查询用 GET，参数 URL 编码，真布尔量用 `1`，假值省略。用 `Authorization: Bearer …` 或 `X-API-Key` 请求头，不把密钥放进 URL、命令参数或输出；只用 HTTPS 或本机回环地址，不跟随重定向。示例请求路径：`/tt/today?date=2026-10-12`。

HTTP 示例（PowerShell，环境由宿主注入，先确认地址可信）：

```powershell
$base = $env:CUC_SERVER_URL.TrimEnd('/')
Invoke-RestMethod -Uri "$base/tt/today?date=2026-10-12" -Headers @{ 'X-API-Key' = $env:CUC_SERVER_KEY } -MaximumRedirection 0
```

嵌套路径同理：`cuc_library_book` 的 `search` 对应 `GET /lib/book/search?keyword=…` 和 `cuc lib book search --keyword … --json`。`msgId` 在 HTTP / CLI 中用 `msg-id`。认证及配置管理不是普通业务 GET，单独按认证文档执行。

## 身份与通用请求

单用户模式下只有用户明确指定配置时，才给支持的 MCP 工具传 `profile`，CLI 用 `--profile`，HTTP 用 `X-CUC-Profile`。不要更改默认账号来完成临时查询。多租户由宿主绑定身份，不能自行构造身份头；缺少身份时交给宿主处理。

优先使用专用工具。只有确认部署支持、目标为已知只读业务接口且无专用工具时，才考虑通用请求。多租户不提供此能力。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_request`

无 action。`path*` 为已知只读路径，`query` 为可选的 CLI 选项对象。禁止传入外部 URL、凭据或管理路径。
