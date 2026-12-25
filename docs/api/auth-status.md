# 认证与会话状态接口

## 概述

- **上游入口**：`https://sso.cuc.edu.cn`（金智统一身份认证 CAS），并自动同步建立或检查以下站点的会话：
  - 课表与教务（`bkjw.cuc.edu.cn`）
  - 校园卡（`pcard.cuc.edu.cn`）
  - 畅课（`courses.cuc.edu.cn`）
  - 活动平台与访客门户（`apps.cuc.edu.cn`）
  - 消息中心（`i.cuc.edu.cn/message_pocket_web`）
- **本地存储**：`<CUC_CLI_HOME>/session.json`（权限 `0600`）。

## 接口一览

| 操作 | CLI 命令 | HTTP 路由 | MCP 工具 |
| --- | --- | --- | --- |
| 登录 | `cuc login [选项]` | *不开放* | *不开放* |
| 登出 | `cuc logout` | *不开放* | *不开放* |
| 检查会话状态 | `cuc status [--json]` | `GET /status` | `cuc_status` |
| 获取身份二维码 | `cuc qrcode show [--scene ID\|名称] [--open]` | `GET /qrcode/show` | `cuc_qrcode` (`action="show"`) |
| 查看二维码元数据 | `cuc qrcode info` | `GET /qrcode/info` | `cuc_qrcode` (`action="info"`) |

---

## `login` — 统一认证登录

仅限本机终端执行。支持三种互斥模式（同时传入冲突选项会报错）：

1. **微信扫码（默认 / `--qr` / `--open`）**：拉取微信开放平台二维码在终端渲染，并保存至 `<CUC_CLI_HOME>/qrcode.jpg`；手机确认后自动完成统一认证与各业务站会话初始化。
2. **网页登录（`--web` / `--headless` / `--show` / `--keep` / `--cdp-url`）**：调用本机 Chromium/Edge/Chrome，或启动无头浏览器配合本地交互桥接页完成登录（支持滑块、短信、扫码）。若启用 `CUC_OPAC_AUTO_AUTH`（默认开启），登录后还会后台刷新馆藏检索 `opac.json`。
3. **密码登录（`--password` / `--password-stdin` / `--user` / `CUC_PASSWORD`）**：使用 AES-128-CBC 加密口令并勾选 7 天免登录提交 CAS 表单；若触发滑块或新设备二次验证会提示改用微信扫码或 `--web`。

### 参数列表

| 选项 | 类型 | 说明 |
| --- | --- | --- |
| `--qr` | 布尔 | 显式指定微信扫码登录（默认方式） |
| `--open` | 布尔 | 微信扫码时自动调用系统看图软件打开 `qrcode.jpg` |
| `--web` | 布尔 | 网页浏览器登录 |
| `--headless` | 布尔 | 强制使用无头浏览器 + 本地桥接页（不能与 `--show` 同用） |
| `--show` | 布尔 | 强制显示桌面浏览器窗口（不能与 `--headless` 同用） |
| `--no-open` | 布尔 | 使用本地桥接页时只打印 URL，不自动拉起系统浏览器 |
| `--keep` | 布尔 | 网页登录成功后保留自启动浏览器窗口 |
| `--cdp-url URL` | 字符串 | 复用已开启远程调试端口的浏览器（如 `http://127.0.0.1:9222`） |
| `--password` | 布尔 | 终端交互输入密码登录 |
| `--user 学号` | 字符串 | 指定用户名（也可通过 `CUC_USERNAME` 或 `config.json` 提供） |
| `--password-stdin` | 布尔 | 从标准输入管道读取密码（禁止交互式 TTY） |

---

## `logout` — 清除本地会话

清除 `<CUC_CLI_HOME>/session.json`。

> [!NOTE]
> `cuc logout` **不会**删除独立会话文件 `inet.json`（校园网）、`mail.json`（校内邮箱）、`opac.json`（馆藏检索），也不会清理 `browser-profile/`。

---

## `status` — 检查会话可用性

并发探活统一认证、课表、校园卡、畅课、活动平台、消息中心与访客门户会话；如发现部分站点过期而统一认证仍有效，会自动刷新并回写 `session.json`。

### 调用示例

```bash
cuc status --json
curl -H "X-API-Key: <KEY>" http://127.0.0.1:8787/status
```

MCP 调用：
```json
{ "name": "cuc_status", "arguments": {} }
```

### 响应字段（`--json`）

未登录时：

```json
{
  "loggedIn": false
}
```

已登录时：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `loggedIn` | boolean | 是否存在本地会话文件 |
| `valid` | boolean | `sso` 或任一子站点可用即为 `true` |
| `sso` | boolean | `sso.cuc.edu.cn` 会话是否有效 |
| `source` | string | 登录来源：`wechat` / `web` / `password` |
| `updatedAt` | string \| null | 会话最后保存时间（ISO 8601） |
| `timetable` | boolean | 课表（`bkjw`）是否可用 |
| `card` | boolean | 校园卡（`pcard`）是否可用 |
| `lms` | boolean | 畅课（`courses`）是否可用 |
| `activity` | boolean | 活动平台（`apps` JWT）是否可用 |
| `message` | boolean | 消息中心（`i.cuc`）是否可用 |
| `visitor` | boolean | 访客门户（`apps` JWT）是否可用 |
| `profile` | object \| null | 课表可用时返回：`studentId`、`name`、`college`、`major`、`className`（`studentId` 与 `name` 默认脱敏） |
| `errors` | object | 各站点探活失败时的错误消息映射 |

---

## `qrcode` — 校园身份二维码

- **上游系统**：`https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do`（复用 `session.json` 统一认证会话）
- **命令别名**：`cuc qr`、`cuc idcode`

### 子命令与参数

| 子命令 | CLI 用法 | HTTP 路由 | MCP `cuc_qrcode` `action` |
| --- | --- | --- | --- |
| 获取动态二维码 | `cuc qrcode show [--scene ID\|名称] [--open]` | `GET /qrcode/show[?scene=...]` | `show` |
| 查看元数据与场景 | `cuc qrcode info`（别名 `scenes`） | `GET /qrcode/info` | `info` |

- `scene` / `--scene`（也支持作为 `cuc qrcode show` 的位置参数）：指定场景 ID（如 `1167033975810387968`）、场景名称或描述关键词；不传时默认选择首个启用场景（`status === 1`）。
- `--open`（仅本机 CLI 终端模式有效，HTTP / MCP 禁用）：将 PNG 原图保存至 `<CUC_CLI_HOME>/identity-qrcode.png`（权限 `0600`）并调用系统看图软件打开。
- 终端输出时默认解码 PNG 并直接渲染字符二维码矩阵。

### 响应字段（`--json` / HTTP / MCP）

**`qrcode info`** 返回结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `enabled` | boolean | 校园身份二维码功能是否启用 |
| `user` | object | `{ name, studentId, category, org, sex }`（`name` 与 `studentId` 默认脱敏；`sex` 为 `"male"` \| `"female"` \| `null`） |
| `scenes` | array | 可用场景列表：`[{ id, name, type, description, descriptions, status }]` |
| `helpDesc` | string \| null | 帮助说明文案 |
| `configDesc` | string \| null | 用途提示文案 |
| `usageLogEnabled` | boolean | 上游使用记录功能是否启用 |

**`qrcode show`** 在上述字段基础上额外包含：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `scene` | object | 本次生成所使用的场景对象 |
| `validTime` | number \| null | 二维码有效时长（秒，上游通常为 `15`） |
| `generatedAt` | string | 生成时间（ISO 8601） |
| `expiresAt` | string \| null | 预计过期时间（ISO 8601，`generatedAt + validTime * 1000`） |
| `qrMimeType` | string | 图片 MIME 类型（如 `"image/png"`） |
| `qrBase64` | string | PNG 图片的 Base64 编码（无 `data:` 前缀；MCP `cuc_qrcode(action="show")` 会将其拆分为独立的 `image` 内容块返回，文本摘要中省略该字段） |
