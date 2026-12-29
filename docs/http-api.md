# HTTP 接口规范（`cuc-server`）

`cuc-server` 将本机 `cuc-cli` 会话封装为 HTTP JSON 网关（所有业务查询只读，另提供统一认证微信扫码及馆藏、校内邮箱、校园网认证与注销接口 `/auth/*`），由 `bin/cuc-server.js` 启动，核心实现位于 `src/server.js`。

## 启动与配置

```bash
# 直接启动（必须提供 CUC_SERVER_KEY）
CUC_SERVER_KEY="$(openssl rand -hex 24)" node bin/cuc-server.js

# 或使用 npm 脚本
CUC_SERVER_KEY="your-secret-key" npm run server
```

- 默认监听：`http://127.0.0.1:8787`（可通过 `CUC_SERVER_HOST`、`CUC_SERVER_PORT` 修改）
- 单请求超时：`60000 ms`（`CUC_SERVER_TIMEOUT_MS`）
- 最大响应缓冲：`10 MB`
- 进程隔离：网关调用 CLI 时会主动剔除 `CUC_SERVER_KEY` 和 `CUC_SHOW_PII`，因此 HTTP 接口**强制脱敏**。

## 鉴权与请求方法

- **请求方法**：业务查询接口仅支持 `GET`；其他方法返回 `405 Method Not Allowed` 并附带 `Allow: GET`。认证接口 `/auth/*` 按端点支持 `POST` / `GET` / `DELETE`。
- **鉴权方式**（除均需鉴权外，采用 SHA-256 常量时间比对）：
  - `X-API-Key: <CUC_SERVER_KEY>`
  - `Authorization: Bearer <CUC_SERVER_KEY>`
- **根路径索引**：`GET /` 返回服务名称、鉴权提示与接口示例列表。

## 多用户配置隔离与切换

`cuc-server` 支持通过配置目录隔离多套用户凭据（默认配置为 `default`）：

- **按请求指定配置**（适用于业务查询接口与 `/auth/*`）：
  - 查询参数：`?profile=<名称>`（如 `GET /tt/today?profile=alice`、`POST /auth/login/wechat?profile=alice`）
  - 请求头：`X-CUC-Profile: <名称>`（查询参数优先级高于请求头）
  - 配置名仅支持 1–64 位字母、数字、下划线或连字符，且须以字母或数字开头；非法名称返回 `400`。
- **认证任务隔离**：微信扫码、邮箱短信、校园网登录任务均绑定发起时所在的 `profile`，跨配置查询或取消任务会返回 `404`。
- **配置管理接口（`/profiles`）**：

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/profiles` | `GET` | 返回当前 `active`、`current` 与所有配置摘要列表（不含明文账号/邮箱） |
| `/profiles` | `POST` | JSON 请求体 `{ "name": "alice" }` 创建新配置 |
| `/profiles/use` | `POST` | JSON 请求体 `{ "name": "alice" }` 切换默认激活配置 |
| `/profiles/{name}` | `DELETE` | 删除指定配置目录（`default` 不可删除） |

## 路径与查询参数映射规则

请求 URL 会按以下规则直接转换为 `cuc <argv...> --json`：

1. **路径片段（Pathname）**：按 `/` 拆分为命令、子命令与位置参数。
   - 每个片段必须满足 `/^[A-Za-z0-9_-]+$/`，否则返回 `400`。
   - 例：`GET /activity/show/53` → `cuc activity show 53 --json`
   - 例：`GET /lib/db/show/6` → `cuc lib db show 6 --json`
2. **查询参数（Query）**：转换为 `--<key> <value>` 选项。
   - 键名必须满足 `/^[a-z][a-z0-9-]*$/`；重复键只取第一次出现的值；`json` 参数会被忽略。
   - **布尔选项白名单**（`HTTP_BOOLEAN_FLAGS`）：仅支持 `all`、`courses`、`unread`、`free`。
     - 传 `1`、`true` 或空值（如 `?all=1`、`?free`）会附加 `--<name>`。
     - 传 `0` 或 `false` 表示不传该选项。
     - 传其他值返回 `400`。
   - **普通选项**：必须提供非空值，否则返回 `400`。
3. **自动追加 `--json`**：所有通过网关执行的命令都会自动附带 `--json`。

## 安全限制：允许根路径与禁用清单

### 放行的根命令（`ALLOWED_ROOTS`）

仅以下根路径（含别名）允许访问，其余返回 `404`：

- `status`
- `tt`、`timetable`
- `jw`
- `card`
- `activity`、`act`
- `msg`、`message`、`inbox`
- `notice`、`notices`
- `portal`
- `visitor`、`visit`
- `lms`
- `lib`、`library`
- `room`、`classroom`
- `net`、`inet`、`network`
- `mail`、`email`
- `qrcode`、`qr`、`idcode`

`login`、`logout`、`mcp` 等命令不在白名单中。

### 明确拦截的交互式路径（`BLOCKED_PATHS`，返回 `403`）

以下路径需要本机浏览器或交互输入，禁止通过网络调用：

- `/lib/book/auth`、`/library/book/auth`
- `/net/login`、`/net/logout`、`/inet/login`、`/inet/logout`、`/network/login`、`/network/logout`
- `/mail/auth`、`/mail/login`、`/mail/logout`、`/email/auth`、`/email/login`、`/email/logout`

### 禁止通过 Query 传入的选项（`HTTP_BLOCKED_FLAGS`，返回 `400`）

`web`、`qr`、`password`、`open`、`keep`、`user`、`password-stdin`、`help`、`version`、`no-color`、`show-pii`、`headless`、`no-open`、`cdp-url`、`background`、`daemon`、`lan`、`host`、`port`、`server-host`、`server-port`、`origins`、`server-key`、`mcp-key`、`tail`

## HTTP 状态码与错误响应

成功时返回 `200 OK`，`Content-Type: application/json; charset=utf-8`，响应体与对应 CLI 命令 `--json` 输出完全一致。

失败时返回错误 JSON（如 `{"error":"...","exitCode":N}`）：

| HTTP 状态码 | 触发原因 |
| --- | --- |
| `400` | URL 非法、路径片段不合法、选项在禁用列表或缺少值、CLI 参数错误（退出码 `1` / `130`） |
| `401` | 缺少或错误的 API Key；或 CLI 因未登录 / 会话过期退出（退出码 `2`） |
| `403` | 请求命中 `BLOCKED_PATHS`（交互式登录/认证路径） |
| `404` | 空路径外未匹配 `ALLOWED_ROOTS` |
| `405` | 使用了非 `GET` 方法 |
| `500` | 未预期的内部错误 |
| `502` | 上游服务异常（退出码 `3`）或 CLI 输出了非 JSON 内容 |
| `504` | CLI 子进程执行超时（退出码 `124`） |

## 统一认证与独立子站点认证（`/auth/*`）

为支持远程或无桌面环境完成登录与认证，`cuc-server` 在进程内维护认证任务状态（共用 `CUC_SERVER_KEY` 鉴权）：

### 1. 主统一认证（微信扫码与注销）

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/auth/login/wechat` | `POST` | 创建微信扫码任务，返回 `taskId`、`status`、`confirmUrl`、`qrPath`、`qrMimeType`、`qrText`、`qrBase64`、`expiresAt` 等字段 |
| `/auth/login/wechat/{taskId}` | `GET` | 查询任务状态；支持 `?wait=1`（或 `true`）长轮询等待状态变化，以及 `?timeout=<ms>`（默认 `25000`，范围 `1000`–`55000`） |
| `/auth/login/wechat/{taskId}/qr` | `GET` | 直接返回二维码二进制图片（`image/jpeg` 或 `image/png`，`Cache-Control: no-store`） |
| `/auth/login/wechat/{taskId}` | `DELETE` | 取消进行中的扫码任务 |
| `/auth/logout` | `POST` | 清除本地 `session.json` 会话，返回 `{ loggedOut: true, cleared: boolean }` |

**微信扫码任务状态枚举（`status`）**：

- `pending`：等待微信扫码（二维码过期刷新后保持 `pending` 并置 `refreshed: true`）
- `scanned`：已在手机端扫码，等待点击确认
- `confirmed`：已确认登录，完成子站点会话预热并保存 `session.json`
- `expired`：二维码刷新次数耗尽或扫码超时
- `cancelled`：任务已取消（主动调用 `DELETE`、达到并发任务上限或服务关闭）
- `failed`：登录失败（如微信号未绑定统一身份认证、上游异常）

### 2. 独立子站点认证与注销

| 子站点 | 端点 | 方法 | 请求体 / 说明 |
| --- | --- | --- | --- |
| 馆藏检索 OPAC | `/auth/lib/book` | `POST` | 无头刷新并保存 `opac.json` 会话 |
| 馆藏检索 OPAC | `/auth/lib/book/logout` | `POST` | 清除 `opac.json` |
| 校内邮箱 | `/auth/mail` | `POST` | 复用主统一认证单点登录邮箱；直连成功返回 `status: "confirmed"`，遇到短信二次验证则自动发送短信并返回 `taskId` 与 `status: "sms_required"` |
| 校内邮箱 | `/auth/mail/{taskId}/sms` | `POST` | JSON 请求体 `{ "code": "6位短信验证码" }`，验证成功保存 `mail.json` |
| 校内邮箱 | `/auth/mail/logout` | `POST` | 清除 `mail.json` |
| 校园网自助平台 | `/auth/net` | `POST` | 拉取登录页与图形验证码，返回 `taskId`、`status: "captcha_required"`、`captchaPath`、`captchaBase64` |
| 校园网自助平台 | `/auth/net/{taskId}/captcha` | `GET` | 直接返回图形验证码二进制图片（`Cache-Control: no-store`） |
| 校园网自助平台 | `/auth/net/{taskId}/submit` | `POST` | JSON 请求体 `{ "username"?: "...", "password": "...", "verifyCode": "..." }`；直通返回 `confirmed` 并保存 `inet.json`，需要短信验证则返回 `status: "sms_required"` |
| 校园网自助平台 | `/auth/net/{taskId}/sms` | `POST` | JSON 请求体 `{ "smsCode": "..." }`，验证通过保存 `inet.json` |
| 校园网自助平台 | `/auth/net/{taskId}` | `DELETE` | 取消校园网登录任务 |
| 校园网自助平台 | `/auth/net/logout` | `POST` | 清除 `inet.json` |

## 全部 HTTP 路由总表

| 模块 | HTTP 路由示例 | 查询参数 |
| --- | --- | --- |
| 服务索引 | `GET /` | - |
| 配置管理 | `GET /profiles`、`POST /profiles`、`POST /profiles/use`、`DELETE /profiles/{name}` | - |
| 会话状态 | `GET /status` | `profile` |
| 课表 | `GET /tt/current`、`GET /tt/today`、`GET /tt/week`、`GET /tt/terms`、`GET /tt/periods`、`GET /tt/adjust`、`GET /tt/unscheduled` | `date`、`week`、`term`、`all` |
| 本科教务 | `GET /jw/exams`、`GET /jw/scores`、`GET /jw/progress`、`GET /jw/plan`、`GET /jw/profile` | `term`、`courses` |
| 校园卡 | `GET /card/balance`、`GET /card/bills`、`GET /card/tx`、`GET /card/dict` | `months`、`source`、`from`、`to`、`type`、`page`、`size`、`all`、`names` |
| 活动平台 | `GET /activity/list`、`GET /activity/home`、`GET /activity/show/{id}`、`GET /activity/categories`、`GET /activity/my`、`GET /activity/favorites`、`GET /activity/tickets`、`GET /activity/calendar` | `search`、`category`、`time`、`semester`、`status`、`month`、`start`、`end`、`page`、`size`、`all` |
| 消息中心 | `GET /msg/list`、`GET /msg/show/{id}`、`GET /msg/apps` | `app`、`filter`、`search`、`msg-id`、`page`、`size`、`all` |
| 校园公告 | `GET /notice/columns`、`GET /notice/list`、`GET /notice/show/{id}` | `column`、`search`、`unread`、`page`、`size`、`all` |
| 信息门户 | `GET /portal/summary`、`GET /portal/todo`、`GET /portal/schedule`、`GET /portal/services`、`GET /portal/profile` | `search`、`category` |
| 访客门户 | `GET /visitor/my`、`GET /visitor/pending`、`GET /visitor/show/{id}`、`GET /visitor/info` | `status`、`keyword`、`from`、`to`、`page`、`size`、`all` |
| 畅课 | `GET /lms/courses`、`GET /lms/todo`、`GET /lms/notices`、`GET /lms/notice/{course}/{id}`、`GET /lms/scores`、`GET /lms/exams`、`GET /lms/course/{id}`、`GET /lms/public` | `term`、`course`、`search`、`page`、`size`、`all` |
| 畅课待办与附件 | `GET /lms/activity/{id}`、`GET /lms/upload/{id}` | 详情可传 `course`，考试传 `type=exam&course=课程ID`；附件 ID 换临时链接，不代理下载 |
| 畅课知识树 | `GET /lms/knowledge?course={course}` | `course` 必填（本人课程 ID 或名称关键词） |
| 图书馆门户 | `GET /lib/status`、`GET /lib/db`、`GET /lib/db/show/{id}`、`GET /lib/news` | `type`、`search`、`page`、`size` |
| 馆藏检索 | `GET /lib/book/search`、`GET /lib/book/show/{id}` | `keyword`、`field`、`page`、`size` |
| 个人借阅 | `GET /lib/book/my`、`GET /lib/book/history` | 另需统一认证，`page`、`size`（1–20） |
| 座位预约 | `GET /lib/seats`、`GET /lib/seats/list`、`GET /lib/seats/my` | `date`、`floor`、`type`、`page`、`size` |
| 座位布局 | `GET /lib/seats/layout?id={roomId}` | `id` 为座位区域 ID；仅静态布局 |
| 空间预约 | `GET /lib/spaces`、`GET /lib/spaces/list`、`GET /lib/spaces/my` | `date`、`venue`、`type`、`room`、`free`、`page`、`size` |
| 空闲教室 | `GET /room/free`、`GET /room/show` | `date`、`building`、`period`、`room` |
| 实验室开放预约（只读） | `GET /lab/list`、`GET /lab/calendar`、`GET /lab/slots` | `search`、`page`、`size`；`id`、`month`；`id`、`date` |
| 校园网 | `GET /net/status`、`GET /net/devices`、`GET /net/profile`、`GET /net/mac`、`GET /net/packages`、`GET /net/suspension`、`GET /net/auth-log`、`GET /net/detail-log`、`GET /net/pay-log` | `from`、`to`、`type`、`page`、`size`、`all` |
| 校内邮箱 | `GET /mail/status`、`GET /mail/unread`、`GET /mail/folders`、`GET /mail/list`、`GET /mail/show/{id}` | `folder`、`unread`、`search`、`page`、`size`、`all` |
| 校园身份二维码 | `GET /qrcode/show`、`GET /qrcode/info` | `scene` |

> [!TIP]
> 在 `/lms/notice`、`/lms/course` 中，如果课程参数包含中文或空格（例如课程名称关键词），路径段正则 `[A-Za-z0-9_-]+` 不接受中文，请改用查询参数形式，例如：`GET /lms/course?id=高等数学` 或 `GET /lms/notice?course=高等数学&id=12345`，或直接传数字课程 ID `/lms/course/12345`。
