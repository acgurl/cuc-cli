# 认证与用户配置

## 统一认证

- `cuc_status` / `cuc status --json` 查看主会话，核对 `profileName`。`loggedIn:true` 只说明有保存的会话，还要看 `valid`、目标子系统状态与 `errors`；不能据此假设所有站点都可用。
- 本地优先让本人在终端执行 `cuc login` 扫码，或 `cuc login --web` 完成浏览器验证。完成后再查状态。不要把密码或 Cookie 交给模型。
- 托管环境经本人同意后，用 `cuc_auth` 的 `login` 发起微信扫码。只在本人可见的安全界面展示登录码，不向聊天粘贴原始数据。使用同一配置、同一 `taskId` 调 `poll`；`pending`、`scanned` 都不代表登录成功。若返回新码则替换旧码。`confirmed` 后复查状态；失败、过期、取消或超过等待窗口就停止，不循环新建任务。用户取消时用 `cancel`。
- `logout` 与校园网、邮箱、OPAC 的独立注销不同。注销前确认具体目标；不能把登录码当成校园身份码。

## 独立认证

馆藏失败可让本人运行 `cuc lib book auth --show`；校邮使用 `cuc mail auth --web`；校园网使用 `cuc net login --web`。仅在有专用的安全输入控件时才走托管凭据流程，否则请本人在服务所在环境完成认证。`mail-auth` 可能发短信；`net-start` 返回图形验证码，后续若状态为 `sms_required` 才需要短信步骤。不要自动重发。

HTTP 下 `{taskId}` 替换为本次任务 ID。`poll` 的 `wait`、`timeout`（毫秒）走查询串；`mail-sms`、`net-submit`、`net-sms` 除路径参数外的字段走 JSON 请求体。不要把凭据放入 GET 查询串。

## 配置管理

CLI 使用 `cuc profile list|current`，创建、切换、删除时名称是位置参数，重命名只在 CLI 用 `cuc profile rename 旧名 新名`。HTTP 的 list/current 都从 `/profiles` 读取，区分 `active` 和 `current`；创建和切换提交 JSON 对象 `{"name":"…"}`，删除把名称放在路径中。删除会移除本地凭据，执行前再次确认目标名称与后果。

多租户 MCP 不提供 `cuc_auth`、`cuc_profile` 或 `cuc_request`。引导用户走宿主认证，不要切换通道试探。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_status`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| — | `GET /status` | — |

### `cuc_auth`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| login | `POST /auth/login/wechat` | — |
| poll | `GET /auth/login/wechat/{taskId}` | `taskId*:str`，`wait:bool`，`timeout:int 1000..55000` |
| cancel | `DELETE /auth/login/wechat/{taskId}` | `taskId*:str` |
| logout | `POST /auth/logout` | — |
| opac-auth | `POST /auth/lib/book` | — |
| opac-logout | `POST /auth/lib/book/logout` | — |
| mail-auth | `POST /auth/mail` | — |
| mail-sms | `POST /auth/mail/{taskId}/sms` | `taskId*:str`，`code*:str` |
| mail-logout | `POST /auth/mail/logout` | — |
| net-start | `POST /auth/net` | — |
| net-submit | `POST /auth/net/{taskId}/submit` | `taskId*:str`，`username:str`，`password*:str`，`verifyCode*:str` |
| net-sms | `POST /auth/net/{taskId}/sms` | `taskId*:str`，`smsCode*:str` |
| net-cancel | `DELETE /auth/net/{taskId}` | `taskId*:str` |
| net-logout | `POST /auth/net/logout` | — |

### `cuc_profile`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| list | `GET /profiles` | — |
| current | `GET /profiles` | — |
| create | `POST /profiles` | `name*:str` |
| use | `POST /profiles/use` | `name*:str` |
| delete | `DELETE /profiles/{name}` | `name*:str` |
