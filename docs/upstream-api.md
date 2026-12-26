# 中国传媒大学（CUC）上游原始接口参考

本文档整理了本仓库已对接并实现的**学校各上游系统原始 HTTP / RPC / HTML 接口**规范，内容完全对应代码库中实际发起的上游请求与解析逻辑，**不包含**本项目二次封装后的 CLI、HTTP 网关（`cuc-server`）、MCP 工具或归一化（`normalize`）接口说明。

> [!IMPORTANT]
> 本项目对所有业务系统均仅调用**只读查询**或**认证换票**接口；下文未列出的上游写操作端点（如报名、审核、充值、删改等）均未在本项目中实现。

## 目录与上游系统总览

| 章节 | 上游系统 | Origin / Base URL | 协议与数据格式 | 认证 / 签名机制 | 对应源码 |
| --- | --- | --- | --- | --- | --- |
| [一](#一统一身份认证与微信联合扫码) | 金智统一身份认证、微信扫码与校园身份二维码 | `https://sso.cuc.edu.cn`<br>`https://open.weixin.qq.com` | HTML 表单 / 内联 Vue 数据 / JSON / JS 长轮询 | CAS `CASTGC`/`TGC` + AES-128-CBC 密码加密 | [cas.js](../src/auth/cas.js)、[wechat.js](../src/auth/wechat.js)、[identity-qrcode.js](../src/identity-qrcode.js)、[crypto.js](../src/crypto.js) |
| [二](#二本科教务与课表系统) | 金智本科教务（`dtjwapp`） | `https://bkjw.cuc.edu.cn` | Form POST + JSON 包络 | CAS 会话 + `_WEU` 角色切换 | [bkjw.js](../src/bkjw.js)、[timetable.js](../src/timetable.js)、[academic.js](../src/academic.js) |
| [三](#三畅课平台tronclass-lms) | 畅课平台（TronClass） | `https://courses.cuc.edu.cn` | REST JSON（含 2 个匿名端点） | CAS 登录建立站内 Cookie | [lms.js](../src/lms.js) |
| [四](#四超星智慧图书馆门户) | 超星智慧图书馆门户 | `https://ilib.cuc.edu.cn` | REST JSON | 公开只读，无需登录 | [library.js](../src/library.js) |
| [五](#五汇文馆藏检索系统opac) | 汇文馆藏检索（OPAC） | `https://lib.cuc.edu.cn` | Form POST JSON / GET JSON / SSR HTML | WAF 人机检测 Cookie（`wengine_new_ticket`、`JSESSIONID`）；个人借阅另需 CAS | [library-opac.js](../src/library-opac.js)、[opac-auth.js](../src/opac-auth.js) |
| [六](#六图书馆座位预约系统) | 图书馆座位预约 | `https://wxlib.cuc.edu.cn/jsq` | JSON POST | CAS 换取 `token` + AES-CBC 解密 + HMAC-SHA256 签名头 | [library-seat.js](../src/library-seat.js) |
| [七](#七图书馆空间预约系统) | 图书馆空间预约 | `https://rc.cuc.edu.cn/spa` | REST JSON | CAS 换取 `token`（`Authorization` 请求头） | [library-space.js](../src/library-space.js) |
| [八](#八校园卡服务大厅) | 校园卡服务大厅 | `https://pcard.cuc.edu.cn/servicehall` | JSON POST（加密信封）+ HTML 引导页 | CAS 会话 + `openid` + RSA/AES-128-ECB 双向加解密 | [card.js](../src/card.js)、[crypto.js](../src/crypto.js) |
| [九](#九空闲教室预约系统) | 教室借用预约系统 | `https://workflow.cuc.edu.cn/reservation` | GET JSON | CAS 跳转登录 | [classroom.js](../src/classroom.js) |
| [十](#十深澜校园网自助服务平台) | 深澜校园网自助平台 | `https://inet.cuc.edu.cn` | Yii2 表单 + SSR HTML 页面 | 独立账号密码 + 图形/短信验证码 + RSA-PKCS1；校外需过 `ng1.cuc.edu.cn` 网关 | [inet-auth.js](../src/inet-auth.js)、[inet.js](../src/inet.js) |
| [十一](#十一校内邮箱网易企业邮-coremail-js6) | 校内邮箱（网易企业邮） | `https://apps.cuc.edu.cn`<br>`https://entry.qiye.163.com`<br>`https://mail*.qiye.163.com` | Coremail JS6 `text/x-json` RPC | CAS 单点跳邮箱 + 可选短信 2FA + `sid` & Webmail Cookie | [mail-auth.js](../src/mail-auth.js)、[mail.js](../src/mail.js) |
| [十二](#十二icuc-融合门户校园公告与消息中心) | i.cuc 融合门户 / 公告 / 消息 | `https://i.cuc.edu.cn` | REST JSON / 卡片 RPC / 表单 POST | CAS 会话（门户、公告、消息各自建站会话） | [portal.js](../src/portal.js)、[message.js](../src/message.js) |
| [十三](#十三appscuceduen-应用平台活动与访客) | 应用平台（活动 & 访客） | `https://apps.cuc.edu.cn` | REST JSON | CAS `ticket` 换取 JWT（`Authorization: JWT <access>`） | [apps-portal.js](../src/apps-portal.js)、[activity.js](../src/activity.js)、[visitor.js](../src/visitor.js) |

### 通用客户端约定（`src/http.js`）

本项目通过 `HttpClient` 请求所有上游接口，具备以下公共传输特征：

- **默认请求头**：
  - `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36`
  - `Accept-Language: zh-CN,zh;q=0.9,en;q=0.8`
- **重定向策略**：手动处理 `301`、`302`、`303`、`307`、`308`，最多跟踪 `10` 次；`303` 或非 `GET/HEAD` 的 `301/302` 重定向会转为 `GET` 并清空请求体，同时逐跳维护 Cookie Jar。
- **CAS 登录页识别（`isLoginHtml`）**：上游会话失效时常直接返回 `200` 的统一认证 HTML，命中以下任一特征即判定为未登录：
  - `<form[^>]*action=["'][^"']*\/authserver\/login`
  - `id=["']pwdEncryptSalt["']`
  - `<title[^>]*>\s*(?:统一身份认证|登录)\s*</title>`

---

## 一、统一身份认证与微信联合扫码

- **Base URL**：`https://sso.cuc.edu.cn`（CAS）/ `https://open.weixin.qq.com`（微信开放平台）
- **源码参考**：[cas.js](../src/auth/cas.js)、[wechat.js](../src/auth/wechat.js)、[identity-qrcode.js](../src/identity-qrcode.js)、[refresh.js](../src/auth/refresh.js)、[crypto.js](../src/crypto.js)

### 1.1 初始化登录页 / 探测 SSO 存活

- **请求**：`GET https://sso.cuc.edu.cn/authserver/login?service={encodedServiceUrl}`
  - 常用默认 `service`：`https://bkjw.cuc.edu.cn/dtjwapp/sys/wdkb/*default/index.do`
- **用途 A（拉取登录页隐藏参数）**：跟随重定向获取 HTML，解析：
  - `execution`：`<input id|name="execution" value="...">`
  - `pwdEncryptSalt`：`<input id|name="pwdEncryptSalt" value="...">`（16 字符 AES 密钥）
  - `captchaSwitch`：JS 变量 `captchaSwitch = "1"`（`'1'` 表示字符图形验证码，否则为滑块验证码）
- **用途 B（探测 `CASTGC` / `TGC` 存活，`ssoAlive`）**：设置 `follow: false`、`storeCookies: false`，携带本地 Cookie 请求。若响应 `302 Location` 指向非 `sso.cuc.edu.cn` 域且 query 中包含 `ticket` 参数，说明统一认证会话仍有效。

### 1.2 检查是否需要验证码

- **请求**：`GET https://sso.cuc.edu.cn/authserver/checkNeedCaptcha.htl?username={username}`
- **请求头**：`Accept: application/json, text/javascript, */*; q=0.01`、`X-Requested-With: XMLHttpRequest`
- **响应**：JSON `{ "isNeed": boolean }`。

### 1.3 获取字符验证码图片

- **请求**：`GET https://sso.cuc.edu.cn/authserver/getCaptcha.htl?{timestampMs}`
- **请求头**：`Accept: image/avif,image/webp,image/apng,image/*,*/*;q=0.8`、`Referer: https://sso.cuc.edu.cn/authserver/login?service=...`
- **响应**：图片二进制流（仅当 `captchaSwitch === '1'` 时可直接识别输入；否则为滑块验证，非浏览器无法提交）。

### 1.4 账密登录提交

- **请求**：`POST https://sso.cuc.edu.cn/authserver/login?service={encodedServiceUrl}`
- **请求头**：
  - `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`
  - `Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8`
  - `Origin: https://sso.cuc.edu.cn`
  - `Referer: https://sso.cuc.edu.cn/authserver/login?service={encodedServiceUrl}`
  - `Upgrade-Insecure-Requests: 1`
- **表单参数**：

| 参数名 | 值 / 构造方式 |
| --- | --- |
| `username` | 学号 / 工号 |
| `password` | AES-128-CBC 加密后的 Base64 字符串（见下方算法） |
| `lt` | `""`（空字符串） |
| `execution` | 登录页提取的 `execution` |
| `_eventId` | `"submit"` |
| `cllt` | `"userNameLogin"` |
| `dllt` | `"generalLogin"` |
| `rememberMe` | `"true"` |
| `captcha` | 可选，需要验证码时填入 |

- **密码加密算法（金智 CAS `encryptCasPassword`）**：
  - 字符表 `CAS_ALPHABET = "ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678"`
  - 算法：`AES-128-CBC`，`PKCS7` 填充
  - Key：页面提取的 `pwdEncryptSalt`（必须为 16 字节 UTF-8）
  - IV：从 `CAS_ALPHABET` 随机抽取 16 个字符
  - 明文：从 `CAS_ALPHABET` 随机抽取 64 个字符 + 原始密码明文
  - 输出：密文 Base64 编码
- **响应判定**：
  - 若最终 URL 仍在 `sso.cuc.edu.cn` 且路径不是 `/authserver/login`：触发了新设备/二次验证。
  - 若仍在 `/authserver/login`：从 HTML `id="showErrorTip"` 元素提取错误文案。
  - 成功时在 `sso.cuc.edu.cn` 域下发会话 Cookie（如 `CASTGC`/`TGC`），并 302 跳转至 `service?ticket=...`。

### 1.5 微信联合扫码登录流程

1. **获取微信扫码入口**：
   - `GET https://sso.cuc.edu.cn/authserver/combinedLogin.do?type=weixin&success={encodedServiceUrl}`（`follow: false`，`Referer` 为 CAS 登录页）
   - 响应 `302 Location` 指向 `https://open.weixin.qq.com/connect/qrconnect?appid=...&redirect_uri=...&state=...`
2. **拉取微信二维码页面**：
   - `GET {qrConnectUrl}`（不携带学校 Cookie，`Referer: https://sso.cuc.edu.cn/`）
   - HTML 解析：
     - 二维码 `uuid`：匹配 `/connect/qrcode/([A-Za-z0-9_-]+)` 或 `G = "([A-Za-z0-9_-]{8,})"`
     - `redirect_uri` / `state`：优先取第 1 步 URL 参数，缺失时回退正则提取 `/authserver/callback` URL 与 `state`
     - 轮询域切换：`window.usenewdomain = false` 时使用 `https://long.open.weixin.qq.com`，否则使用 `https://lp.open.weixin.qq.com`
3. **下载二维码图片 / 手机确认地址**：
   - 图片地址：`GET https://open.weixin.qq.com/connect/qrcode/{uuid}`（`Referer: https://open.weixin.qq.com/`）
   - 手机扫码确认链接：`https://open.weixin.qq.com/connect/confirm?uuid={uuid}`
4. **长轮询扫码状态**：
   - `GET https://{lp|long}.open.weixin.qq.com/connect/l/qrconnect?uuid={uuid}[&last={lastCode}]&_={timestampMs}`
   - `timeout` 约 35s，响应为 JS 脚本片段，正则提取 `wx_errcode` 与 `wx_code`：

| `wx_errcode` | 含义 | 后续动作 |
| --- | --- | --- |
| `408` | 等待扫码 | 继续轮询 |
| `404` | 已扫码，待手机确认 | 携带 `last=404` 继续长轮询 |
| `403` | 用户在手机端取消 | 携带 `last=403` 继续等待重新扫码 |
| `402` / `500` | 二维码过期 | 重新发起第 1 步刷新二维码 |
| `405` | 已确认登录 | 读取 `wx_code` 进入第 5 步回调 |

5. **完成回调换取 CAS 会话**：
   - `GET {redirect_uri}?code={wx_code}&state={state}`（`Referer: https://open.weixin.qq.com/`）
   - 若返回页面未直接种下 `CASTGC`/`TGC`，需继续跟随响应 HTML 中的 JS `location.href = "..."` 或 `<meta http-equiv="refresh" content="...;url=...">` 完成最终认证跳转。

### 1.6 校园身份二维码页面与场景配置

- **请求**：`GET https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do`
- **认证行为**：需携带有效 `sso.cuc.edu.cn` 登录会话 Cookie（`CASTGC` / `MOD_AUTH_CAS` 等）；未登录时 `302` 重定向至 `https://sso.cuc.edu.cn/authserver/login?service=...`。
  - **注意**：本接口与 CAS 登录页同处于 `sso.cuc.edu.cn` 域名，判定登录失效必须检查 `/authserver/login` 路径或登录页 HTML 特征，不能仅凭域名是否为 `sso.cuc.edu.cn` 判断。
- **响应格式**：服务端渲染 HTML（`text/html;charset=UTF-8`），核心业务状态与用户元数据以内联 `new Vue({ el: '#bodyContent', data() { return { ... } } })` 脚本形式下发（提取时需忽略 `// ...` 注释行）：

| Vue `data()` 字段 | 类型 / 示例 | 含义 |
| --- | --- | --- |
| `enable` | `"1"` / `"0"` | 功能是否启用（`"0"` 时页面显示链接已失效） |
| `userName` | 字符串 | 用户姓名 |
| `userId` | 字符串 | 学工号 |
| `userOrg` | 字符串 | 所属组织路径（如 `学生/本专科生/...`） |
| `categoryName` | 字符串 | 身份类别（如 `本专科生`） |
| `sex` | `"0"` / `"1"` | 性别编码（`"0"` 男，`"1"` 女） |
| `helpDesc` | 字符串 | 帮助弹窗标题文案 |
| `configDesc` | 字符串 | 页面顶部用途提示文案 |
| `contextPathHtl` | `"/authserver/identityQrCode/getExIdentityQrCodePhoto.htl"` | 动态二维码生成接口路径 |
| `usageLogEnable` | `"0"` / `"1"` | 使用记录功能开关（校方当前为 `"0"`） |
| `tabList` | HTML 实体转义（`&quot;`）的 JSON 数组字符串 | 场景列表，元素字段见下表 |

- **`tabList[]` 元素结构**：
  - `wid`：场景唯一 ID（如 `"1167033975810387968"`，用于调用取码接口 `sceneWid`）
  - `sceneName`：场景名称（如 `"通行·消费·就医"`）
  - `qrcodeType`：二维码类型（如 `"identity"`）
  - `sceneDesc`：主描述（如 `"可用于学校大门通行"`）
  - `sceneDescList`：用途说明数组（如 `["可用于学校大门通行", "可用于学校食堂消费", "可用于校医院挂号就医"]`）
  - `status`：状态整数（`1` 为启用）

### 1.7 生成动态校园身份二维码图片

- **请求**：`POST https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCodePhoto.htl`
- **请求头**：
  - `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`
  - `X-Requested-With: XMLHttpRequest`
  - `Accept: application/json, text/javascript, */*; q=0.01`
  - `Origin: https://sso.cuc.edu.cn`
  - `Referer: https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCode.do`
- **表单参数**：`sceneWid={wid}`（来自 `1.6` 页面 `tabList[].wid`）
- **响应**：`application/json;charset=UTF-8`

| `errcode` | 含义 | 其余响应字段 |
| --- | --- | --- |
| `"0"` | 生成成功 | `validTime`（整数秒，实测为 `15`）、`qrCodeImageBase64`（`data:image/png;base64,...`；实测为 400×400 8-bit RGB PNG，无静区、49×49 模块） |
| `"666"` | 场景无效或暂不可用 | `validTime`、`qrCodeImageBase64` 为 `"data:image/png;base64,null"` |
| `"999"` | 未登录会话、缺少 `sceneWid` 或请求上下文无效 | 无业务字段 |

### 1.8 身份二维码使用记录接口（校方当前未启用）

- **请求**：`POST https://sso.cuc.edu.cn/authserver/identityQrCode/getExIdentityQrCodeUsageLog.htl`
- **请求体参数**（页面前端代码定义）：
  - 外层预览：`searchType=out_log`
  - 分页列表：`searchType=in_log`、`pageNumber`（1-based）、`pageSize=10`、`searchTime`（如 `"2026年12月"`）
- **实测状态**：页面 `usageLogEnable` 当前固定为 `"0"`，直接调用该接口返回 `{"errcode":"999"}`，故本项目未开放对应查询命令。

---

## 二、本科教务与课表系统

- **Base URL**：`https://bkjw.cuc.edu.cn`（金智 `dtjwapp`）
- **源码参考**：[bkjw.js](../src/bkjw.js)、[timetable.js](../src/timetable.js)、[academic.js](../src/academic.js)、[normalize/timetable.js](../src/normalize/timetable.js)、[normalize/academic.js](../src/normalize/academic.js)

### 2.1 公共接入与角色初始化协议

金智教务按微应用（`{app}`）划分模块，涉及 `wdkb`、`studentWdksapApp`、`cjcx`、`xywccx`、`jwpubapp`、`xjxxbg` 共 6 个微应用：

1. **微应用壳页入口**：
   - `GET https://bkjw.cuc.edu.cn/dtjwapp/sys/{app}/*default/index.do`
   - 用于经 CAS 自动建立该应用 Cookie，并从页面 HTML 提取 `APPID`（`APPID: "(\d+)"`）及学号 `XH`。
2. **角色选择初始化（模块接口返回 HTTP 403 时必须执行）**：
   - 获取应用配置：`GET https://bkjw.cuc.edu.cn/dtjwapp/sys/funauthapp/api/getAppConfig/{app}-{appId}.do`
     - 从返回 JSON `HEADER.dropMenu` 数组取 `active` 为真或第一项的 `id` 作为 `roleId`。
   - 切换应用角色：`POST https://bkjw.cuc.edu.cn/dtjwapp/sys/funauthapp/api/changeAppRole/{app}/{roleId}.do`
     - 表单：`selectedRoleId={roleId}`
     - 返回 `{ "success": true }`，并在响应 `Set-Cookie` 中换发 `_WEU` Cookie；此后原业务接口才不再返回 403。
3. **业务接口公共约定**：
   - 方法：`POST https://bkjw.cuc.edu.cn/dtjwapp/sys/{app}{path}`
   - 请求头：
     - `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`
     - `X-Requested-With: XMLHttpRequest`
     - `Accept: application/json, text/javascript, */*; q=0.01`
   - 统一响应包络：
     ```json
     {
       "code": "0",
       "msg": "",
       "datas": {
         "<key>": {
           "rows": [],
           "totalSize": 0,
           "extParams": { "code": 1, "msg": "" }
         }
       }
     }
     ```
   - 会话失效判定：HTTP `401`、重定向到 `sso.cuc.edu.cn`、返回登录页 HTML 或 JSON 顶层含 `loginURL` 字段。

### 2.2 我的课表微应用（`app = wdkb`）

| 接口路径 | `datas` 键 | 表单参数 | 用途与关键原始返回字段 |
| --- | --- | --- | --- |
| `/modules/jshkcb/dqxnxq.do` | `dqxnxq` | 无（`{}`） | 查询当前学年学期：`rows[0]` 含 `DM`（如 `2026-2027-1`）、`MC`、`XNDM`、`XQDM` |
| `/modules/jshkcb/xnxqcx.do` | `xnxqcx` | `*order=-DM` | 查询全部学年学期列表：同上字段 |
| `/modules/jshkcb/dqzc.do` | `dqzc` | `XN`（学年如 `2026-2027`）、`XQ`（学期 `1`/`2`）、`RQ`（`YYYY-MM-DD`） | 查询指定日期所在教学周与星期几：`rows[0]` 含 `ZC`（周次，非教学周<=0）、`XQJ`（星期几） |
| `/modules/jshkcb/jc.do` | `jc` | 无（`{}`） | 查询节次时间表：`DM`（节次序号）、`MC`/`MCJC`（节次名）、`KSSJ`（开始时间）、`JSSJ`（结束时间） |
| `/modules/jshkcb/cxjcs.do` | `cxjcs` | `XN`、`XQ` | 查询作息节数配置：`rows[0]` 含 `SFJJ`（上午节数）、`XFJJ`（下午节数）、`WSJJ`（晚上节数）、`ZZC`、`ZJXZC`、`XQKSRQ` |
| `/modules/xskcb/cxxsjbxx.do` | `cxxsjbxx` | `XH`（学号） | 课表页学生简况：`XH`、`XM`、`YXDM_DISPLAY`/`YXMC`、`ZYDM_DISPLAY`/`ZYMC`、`BJDM_DISPLAY`/`BJMC` |
| `/modules/xskcb/cxxljc.do` | `cxxljc` | `XN`、`XQ` | 校历总周数与开课日：`rows[0]` 含 `ZZC`（总周数）、`ZJXZC`（教学周数）、`XQKSRQ`（学期开始日期） |
| `/modules/xskcb/cxxszhxqkb.do` | `cxxszhxqkb` | `XNXQDM`（学年学期代码）、可选 `SKZC`（周次） | 学生学期综合课表：`KCH`、`KXH`、`KCM`、`TYXMDM_DISPLAY`、`XF`、`XS`、`SKXQ`、`KSJC`、`JSJC`、`SKZC`（`0`/`1` 位串表示各周是否上课）、`ZCMC`、`JASMC`、`XXXQDM_DISPLAY`、`JXLDM_DISPLAY`、`SKJS`、`SKBJ`、`KCLBDM_DISPLAY`、`KCXZDM_DISPLAY`、`ISTK`、`SFZFXB`、`JXBID`、`XNXQDM` |
| `/modules/xskcb/xsdkkc.do` | `xsdkkc` | `XNXQDM`、`*order=-SQSJ`、可选 `SKZC` | 学生调停补课记录：`WID`、`KCH`、`KCM`、`KXH`、`JXBID`、`TKLXDM`（`01`=调课，`02`=停课，其他=补课）、`SQSJ`；原安排 `SKXQ`/`SKZC`/`ZCMC`/`KSJC`/`JSJC`/`JASMC`/`YSKJS`；新安排 `XSKXQ`/`XSKZC`/`XZCMC`/`XKSJC`/`XJSJC`/`XJASMC`/`XSKJS` |
| `/modules/xskcb/xswpkc.do` | `xswpkc` | `XNXQDM` | 未排时间/地点课程：`KCH`、`KCM`、`KXH`、`XF`、`XS`、`SKZC`、`SKJS`、`JXBID` |

### 2.3 我的考试安排（`app = studentWdksapApp`）

| 接口路径 | `datas` 键 | 表单参数 | 用途与关键原始返回字段 |
| --- | --- | --- | --- |
| `/WdksapController/cxxsksap.do` | `cxxsksap` | `requestParamStr`（JSON 字符串：`{"XNXQDM":"...","*order":"-KSRQ,-KSSJMS"}`） | 已排考课程列表：`KSMC`、`KCH`、`KCM`、`KSLXDM_DISPLAY`、`KSRQ`、`KSSJMS`、`JASMC`、`ZWH`、`ZJJSXM`、`TSYYDM_DISPLAY` |
| `/modules/wdksap/cxwapdksrw.do` | `cxwapdksrw` | `XNXQDM`、`pageSize`（如 `100`）、`pageNumber`（1-based） | 未安排考试任务分页列表：`KCH`、`KCM`、`SKJS`、`ZJJSXM`、`KSMC`、`XF` |
| `/modules/wdksap/cxwapdksrwtj.do` | `cxwapdksrwtj` | `XNXQDM` | 考试安排汇总统计：`rows[0]` 含 `KSMC`、`YAPKSKC`（已排数）、`WAPKSKC`（未排数） |

### 2.4 成绩查询（`app = cjcx`）

| 接口路径 | `datas` 键 | 表单参数 | 用途与关键原始返回字段 |
| --- | --- | --- | --- |
| `/modules/cjcx/xscjcx.do` | `xscjcx` | `querySetting="[]"`、`pageSize`、`pageNumber`（1-based） | 全量学生成绩分页查询：`XNXQDM`、`KCH`、`KCM`、`KXH`、`ZCJ`（总成绩）、`XFJD`（绩点）、`XF`、`XS`、`KCLBDM_DISPLAY`/`KCLBDM`、`KCXZDM_DISPLAY`/`KCXZDM`、`SJKSRQ`、`SFYX`（`"1"` 有效）、`SFJG`（`"1"` 及格） |

### 2.5 学业完成情况与培养方案（`app = xywccx` / `jwpubapp`）

| 微应用 | 接口路径 | `datas` 键 | 表单参数 | 用途与关键原始返回字段 |
| --- | --- | --- | --- | --- |
| `xywccx` | `/modules/xywccx/cxxsscfa.do` | `cxxsscfa` | `SCLBDM="04"` | 查询学生所修培养方案：`rows[0]` 含 `XH`、`PYFADM`、`PYFAMC`、`SCLBDM`、`BYNJDM`、`YQXF`、`WCXF`、`XKXF` |
| `xywccx` | `/modules/xywccx/cxscfakz.do` | `cxscfakz` | `XH`、`PYFADM`、`BYNJDM`、`SCLBDM="04"`、`XNXQDM` | 学业各课组进度：`KZH`、`KZM`、`KZLXDM`（`01`=课组，`02`=平台）、`KZLXDM_DISPLAY`、`KCLBDM_DISPLAY`、`YQXF`、`WCXF`、`XKXF`（上游此字段恒返回 `0`）、`SFTG`（`"1"` 通过） |
| `xywccx` | `/modules/xywccx/cxfakzyxxfgj.do` | `cxfakzyxxfgj` | 基础参数同上；查单组时追加 `KZLXDM`、`KZH` | 查询总已选学分或指定课组已选学分：`rows[0].XKXF` |
| `jwpubapp` | `/modules/pyfa/kzcx.do` | `kzcx` | `PYFADM` | 培养方案课组列表：`KZH`、`KZM`、`KZLXDM_DISPLAY`、`KCLBDM_DISPLAY`、`KCXZDM_DISPLAY`、`ZSXDXF`、`FKZH` |
| `jwpubapp` | `/modules/pyfa/kzkccx.do` | `kzkccx` | `PYFADM` | 培养方案课组内课程清单：`KCH`、`KCM`、`XF`、`XS`、`KCXZDM_DISPLAY`、`KZM`、`KZH`、`XNXQ`、`XNXQ_DISPLAY`、`KKDWDM_DISPLAY` |

### 2.6 学籍信息（`app = xjxxbg`）

| 接口路径 | `datas` 键 | 表单参数 | 用途与关键原始返回字段 |
| --- | --- | --- | --- |
| `/modules/xsxxbgsq/cxxsjbxx.do` | `cxxsjbxx` | 无（`{}`） | 学籍基本信息：`XH`、`XM`、`YXDM_DISPLAY`/`TGYXDM_DISPLAY`/`YXMC`、`ZYDM_DISPLAY`/`NDZYMC`/`ZYMC`、`BJDM_DISPLAY`/`BJMC`、`XZNJ_DISPLAY`/`RXNJ_DISPLAY` |

---

## 三、畅课平台（TronClass LMS）

- **Base URL**：`https://courses.cuc.edu.cn`
- **源码参考**：[lms.js](../src/lms.js)、[normalize/lms.js](../src/normalize/lms.js)

### 3.1 会话建立与通用规范

- **登录入口**：`GET https://courses.cuc.edu.cn/login?next=/user/index`
  - 若本地无畅课会话，访问该入口会经 CAS 自动跳回并种下站内会话 Cookie；若最终落地在 `sso.cuc.edu.cn` 或 `/login` 路径则表示需要重新登录统一认证。
- **请求头**：
  - 所有请求：`Accept: application/json, text/plain, */*`
  - `POST` 请求额外附加：`Content-Type: application/json; charset=UTF-8`、`X-Requested-With: XMLHttpRequest`
- **错误识别**：非 `2xx` HTTP 状态码，或 JSON 中 `meta.code !== 200` / 存在 `error` / `message` 字段。

### 3.2 已实现接口清单（不含登录入口）

| 方法 | 路径 | 参数（Query / JSON Body） | 认证 | 原始返回核心字段 |
| --- | --- | --- | --- | --- |
| `POST` | `/api/my-courses` | JSON `{ page, page_size, conditions?: { semester_id } }` | 需登录 | `courses[]`（`id`, `name`, `course_code`, `credit`, `course_type`, `compulsory`, `department`, `instructors[]`, `semester`, `academic_year`, `course_attributes.student_count`, `study_completeness`, `start_date`, `end_date`, `url`）、`total`、`page`、`page_size` |
| `GET` | `/api/my-semesters-all` | 无 | 需登录 | `semesters[]`（`id`, `code`, `name`, `real_name`, `academic_year_id`, `is_active`） |
| `GET` | `/api/todos` | 无 | 需登录 | `todo_list[]`（`id`, `course_id`, `course_name`, `course_code`, `title`, `type`, `end_time`, `is_locked`） |
| `GET` | `/api/activities/{id}` | 待办 `id` | 需登录 | 活动对象；`data.description` 为正文，`uploads[]` 含 `id/name/size/type/allow_download`；`score_percentage`、`submit_times` 也可能位于 `data` 内 |
| `GET` | `/api/uploads/{id}/blob` | 附件 `id` | 需登录 | 读取 3xx `Location`，相对路径按请求地址解析；登录重定向不作为下载链接。客户端不跟随下载 |
| `GET` | `/api/courses/{courseId}` | 路径参数 `courseId` | 需登录 | 单个课程对象，字段同 `my-courses` 单项 |
| `GET` | `/api/courses/{courseId}/modules` | 路径参数 `courseId` | 需登录 | `modules[]`（`id`, `name`, `sort`, `is_hidden`, `syllabuses[]` 含 `id`, `summary`, `teaching_type`, `teaching_week`） |
| `GET` | `/api/course/{courseId}/knowledge-nodes/exists` | 本人课程 ID | 需登录 | `{ exists: boolean }` |
| `GET` | `/api/course/{courseId}/knowledge-nodes` | 本人课程 ID | 需登录 | `items[]`（`id`, `name`, `cognitive_dimension`, `children[]`），客户端仅保留知识树必要字段 |
| `GET` | `/api/courses/{courseId}/bulletins` | 路径参数 `courseId` | 需登录 | `bulletins[]`（`id`, `title`, `created_at`, `start_time`, `end_time`, `content` HTML, `uploads[]`） |
| `GET` | `/api/courses/{courseId}/bulletins/{bulletinId}` | 路径参数 `courseId`, `bulletinId` | 需登录 | 单个公告对象 |
| `GET` | `/api/courses/{courseId}/activities` | Query: `page`, `page_size` | 需登录 | `activities[]`（`id`, `title`, `type`, `module_id`, `start_time`, `end_time`, `deadline`, `is_closed`, `score_percentage`, `score_published`, `uploads[]`, `data.description` HTML） |
| `GET` | `/api/courses/{courseId}/exams` | 路径参数 `courseId` | 需登录 | `exams[]`（`id`, `title`, `type`, `start_time`, `end_time`, `published`, `is_started`, `is_closed`, `score_percentage`） |
| `GET` | `/api/course/{courseId}/score` | 路径参数 `courseId`（**注意单数 `/course/`**） | 需登录 | `{ id, total_score, bonus, published, roles }` |
| `GET` | `/api/courses/{courseId}/score-items` | 路径参数 `courseId` | 需登录 | `items[]`（`id`, `name`, `type`, `percentage`, `scored`, `is_in_progress`, `weight`） |
| `GET` | `/api/courses/{courseId}/student/score-item-groups` | 路径参数 `courseId` | 需登录 | `items[]`（`id`, `name`, `percentage`, `items[]`） |
| `GET` | `/api/course/{courseId}/online-video-completeness/score` | 路径参数 `courseId`（**注意单数 `/course/`**） | 需登录 | `{ complete_rate, score, rule }` |
| `GET` | `/api/courses/public` | Query: `classification_full_display=true`, `course_status=all`, `course_type=all`, `display_studio_list=false`, `keyword`, `page`, `page_size`, `public_and_launch=""`, `statuses=all` | 需登录 | `courses[]`（`id`, `display_name`, `name`, `course_attributes.student_count`, `start_date`, `end_date`, `status`, `is_started`, `is_closed`, `small_cover`, `cover`）、`total`、`page`、`page_size` |
| `GET` | `/anonymous-api/courses/public/hot` | Query: `limit` | **无需登录** | `courses[]`（字段同公开课） |
| `GET` | `/anonymous-api/courses/public/latest` | Query: `limit` | **无需登录** | `courses[]`（字段同公开课） |

---

## 四、超星智慧图书馆门户

- **Base URL**：`https://ilib.cuc.edu.cn`
- **认证要求**：全部为**公开只读**接口，无需登录。
- **公共请求头**：`Accept: application/json, text/plain, */*`、`Referer: https://ilib.cuc.edu.cn/`
- **成功响应码**：JSON `code` 为 `1`（数据引擎与物联网接口）或 `1000`（数据库导航接口）。
- **源码参考**：[library.js](../src/library.js)、[normalize/library.js](../src/normalize/library.js)

### 4.1 门户数据引擎接口（`engine2`）

- **请求**：`GET https://ilib.cuc.edu.cn/engine2/data/api-v2/0/type/datas`
- **公共 Query**：`e={engineId}&t=&ap={size}&sw=`；分页模式追加 `p2={size}&p={page}&nv=true&m=0`
- **已接入的 `engineId` 常量**：

| 业务含义 | `engineId` (`e`) | 原始返回结构（`data.datas`） |
| --- | --- | --- |
| 实时在馆人数 | `608c2dd9050fe111f00888f10bbd087343c1` | `datas[0]["1"].value` 为 `"当前/总量"` 比率字符串 |
| 实时座位占用 | `08faf6e515100111f00888f25334f994d77c` | `datas[0]["1"].value` 为 `"已用/总量"` 比率字符串 |
| 图书馆新闻资讯 | `c76e2c123a1a0311ef28b098df0b9aa9dda0` | `totalRecords`、`pageNum`、`totalPage`、`datas[]`；每行键 `101`=链接、`102`=标题、`103`=发布账号、`104`=发布时间、`105`=封面图 |

### 4.2 物联网与数据库导航接口

| 方法 | 路径与 Query | 原始返回核心结构 |
| --- | --- | --- |
| `GET` | `/app/zcwlw/avg-temperature` | `data.results[0].fields[]` 中 `key === "平均温度"` 的 `value` |
| `GET` | `/app/zcwlw/notice-num` | `data.results[0].fields[]` 中 `key === "未读消息总数"` 的 `value` |
| `GET` | `/db/api/newDbsList?sw=&type=&intranet=false` | `data[]`：`id`, `dbName`, `dbAliases`, `languagesNames`, `procurementModesNames`, `trialStatus`, `trialStartTime`, `trialEndTime`, `resTypeNames`, `disciplineNames`, `firstLetter`, `newSign`, `click`, `dbLogo` |
| `GET` | `/db/api/getDbById?dbid={dbid}` | `data`：含 `dbIntro`（字符串或 `{ dbIntro, importantNotification, instructions }` HTML）、`insertTime`、`updateTime` 等 |
| `GET` | `/db/api/getDbpByDbIdAndType?dbid={dbid}&type=0` | `data[]`：访问入口数组 `{ title, dbUrl, type, sortNum }` |

---

## 五、汇文馆藏检索系统（OPAC）

- **Base URL**：`https://lib.cuc.edu.cn`
- **认证与 WAF 机制**：受图书馆网关人机检测保护（检测页面含 `wengine-auth/human-detect`、`真人检测中`、`自动检测请求`、`lds-roller`）。须通过真实浏览器访问检索引导页以获取有效 `wengine_new_ticket` 与 `JSESSIONID` Cookie；所有检索请求需携带 `Referer: https://lib.cuc.edu.cn/search-full-result1.html`。
- **源码参考**：[library-opac.js](../src/library-opac.js)、[opac-auth.js](../src/opac-auth.js)、[normalize/library.js](../src/normalize/library.js)

### 5.1 检索引导页（用于过 WAF 人机检测）

- **请求**：`GET https://lib.cuc.edu.cn/search-full-result1.html?keyword=%E4%BC%A0%E6%92%AD%E5%AD%A6&solrType=TEXTALL`

### 5.2 全文/字段检索

- **请求**：`POST https://lib.cuc.edu.cn/search-full-result.json`
- **请求头**：`Content-Type: application/x-www-form-urlencoded; charset=UTF-8`、`X-Requested-With: XMLHttpRequest`、`Accept: application/json, text/plain, */*`、`Referer: https://lib.cuc.edu.cn/search-full-result1.html`
- **表单参数**：
  - `keyword`（检索词）、`solrType`、`pageNo`（1-based）、`pageSize`
  - 其余固定/空置表单参数：`xiaoqu=""`, `classSearch="0"`, `word_publisher_facet=""`, `type_publisher_facet=""`, `word_subject_facet=""`, `type_subject_facet=""`, `word_classno_facet=""`, `type_classno_facet=""`, `word_material_facet=""`, `type_material_facet=""`, `limit_publisher_facet=""`, `limit_subject_facet=""`, `limit_classno_facet=""`, `limit_material_facet=""`, `searchPrecision=""`, `sort=""`
- **`solrType` 枚举值**：
  - `TEXTALL`（全部字段）、`TITLE`（题名）、`AUTHOR`（责任者）、`PUBLISHER`（出版社）、`ISN_SHOW`（ISBN/ISSN）、`SUBJECT`（主题词）、`CLASSNO`（分类号）、`SUMMARY`（简介）、`PUBDATE`（出版年）、`TITLE_ABS1`（精确题名）
- **响应**：`{ result: { code: 0, msg }, total, pageNo, totalPage, data: [...] }`
  - `data[]` 原始字段：`recCtrlId`, `title`, `authors`, `isn`, `publisher`, `pubdateDate`, `guancangCount`, `kejieCount`, `bookSearchNo`, `commentCount`, `imgUrl`

### 5.3 书目详情与馆藏状态（SSR HTML）

- **请求**：`GET https://lib.cuc.edu.cn/bookInfo_{recCtrlId}.html`
- **请求头**：`Accept: text/html,application/xhtml+xml`、`Referer: https://lib.cuc.edu.cn/search-full-result1.html`
- **HTML DOM 提取规范**：
  - 题名：`<h3>`
  - 书目元数据：`<p>{标签}：<span class="space">{值}</span></p>`（标签包括 `ISBN/ISSN`、`价格`、`出版`、`载体形态`、`丛编`、`附注`、`简介`、`中图分类号`、`责任者`）
  - 统计与封面：`借阅：<span>N</span>人`、`收藏：<span>N</span>人`、`<div class="col-md-3 col-sm-3"><img src="...">`
  - 主题词：`ul.catogary li`
  - 馆藏明细表：`tbody#guancanglist tr` 下 7 列 `<td>`：分馆、馆藏地、条码号、索书号、登录号、卷期、馆藏状态。

### 5.4 年度借阅趋势

- **请求**：`GET https://lib.cuc.edu.cn/bookBorrow.json?bookid={recCtrlId}`
- **响应**：`{ result: { code: 0 }, data: [{ operateDate, bcount }] }`

### 5.5 读者登录、我的借阅与历史

以下接口及畅课活动、附件协议对照 cucbell `d5a1fb2` 的 `OpacClient.kt`、`LmsClient.kt`。

1. `GET /caslogin.html`，复用当前 profile 的 OPAC 和统一认证 Cookie。CAS `service` 可能登记为 HTTP，向 `lib.cuc.edu.cn` 发送回跳票据前升级至 HTTPS。若停留在统一认证或二次验证页面，需要重新登录；WAF 检测页面按 OPAC 会话失效处理。
2. 当前借阅 `POST /reader-borrowinfo.json`，历史 `POST /reader-history.json`。表单 `pageNo`、`pageSize`（1–20），`X-Requested-With: XMLHttpRequest`，Referer 为对应的 `.html` 页面。
3. 响应 `{ result: { code: 0 }, pageNo, totalPage, total, data[] }`。记录字段：`recCtrlId`、`title`、`isn`、`bookBarcode`、`bookSearchNo`、`depName`、`statusDesc`、`mydate`（应还日期）、`guoqi`（大于 0 代表逾期）。

---

## 六、图书馆座位预约系统

- **Base URL**：`https://wxlib.cuc.edu.cn/jsq`
- **源码参考**：[library-seat.js](../src/library-seat.js)、[normalize/library.js](../src/normalize/library.js)

### 6.1 换票认证与 HMAC 签名协议

1. **获取系统配置与加密盐**：
   - `POST https://wxlib.cuc.edu.cn/jsq/static/public/cg/getSysSet/PC`（空 JSON `{}`）
   - 返回 `data`：`hmac`（`1` 表示启用 HMAC）、`hmacKey`（Base64 密文）、`makePrefix`（AES Key）、`makeSuffix`（AES IV）、`vueConfig.CASSSERVICE`（默认 `https://wxlib.cuc.edu.cn/rem`）、`vueConfig.VUESERVICE`（默认 `https://wxlib.cuc.edu.cn/jsq-v`）。
2. **CAS 跳转拿临时 `token`**：
   - `GET {CASSSERVICE}/static/sso/login?redirectUrl={encodedVUESERVICE}`
   - 携带 CAS 会话跟随重定向后，从最终 URL query 提取 `token`（即 `casToken`）。
3. **CAS 临时票据换业务 `token`**：
   - `POST https://wxlib.cuc.edu.cn/jsq/static/public/auth/cas/{casToken}`
   - 请求体：`{ "token": casToken, "loginType": "PC" }`（需带由系统配置解密出的初始 HMAC 签名头）
   - 返回 `data`：`token`、`userInfoRes.hmacKey`（优先用此密文替换系统配置的 `hmacKey`）。
4. **业务请求加密与签名算法**：
   - **密钥解密（`aesDecryptKey`）**：使用 `AES-128/192/256-CBC`（按 `makePrefix` UTF-8 字节长度 16/24/32 自动选型），以 `makePrefix` 为 Key、`makeSuffix` 为 IV 解密 Base64 编码的 `hmacKey`，得到明文密钥 `hmacKeyPlain`。
   - **签名头生成（`buildHmacHeaders`）**：
     - `X-request-id`: 随机 UUID v4
     - `X-request-date`: 毫秒级时间戳字符串
     - 签名载荷：`seat::{requestId}::{requestDate}::{METHOD}`（本系统业务请求均为 `POST`）
     - `X-hmac-request-key`: `HMAC-SHA256(hmacKeyPlain, payload)` 的十六进制小写摘要
   - **通用请求头**：`Content-Type: application/json;charset=UTF-8`、`Accept: application/json, text/plain, */*`、`loginType: PC`、`Referer: https://wxlib.cuc.edu.cn/jsq-v/`、`token: {token}` 及上述 3 个签名头。
5. **响应与失效判定**：
   - 成功包络：`{ status: true, code, message, data }`
   - 令牌失效：HTTP `401` 或 JSON `code == "20003"` / `401`。

### 6.2 业务接口（均为 `POST`）

| 路径 | 请求体 JSON | 原始返回 `data` 核心字段 |
| --- | --- | --- |
| `/static/frontApi/res/buildingFloorDate` | `{}` | `buildings[]`（`id`, `name`）、`dates[]`（可选日期 `YYYY-MM-DD` 数组） |
| `/static/frontApi/res/findRoomDuration/{buildingId}/{date}` | `{ beginMinute: -1, currentPage: 1, endMinute: 0, floorId: "", minMinute: 0, pageSize: 100, power: false, roomType: false, sortField: "", sortType: "", windows: false }` | `pageList[]`：`id`, `buildingId`, `buildingName`, `floorId`, `floorName`, `floorNameE`, `name`, `type`, `seatTotal`, `seatFree`, `seatLock`, `seatPower`, `seatWindows`, `seatComputer`, `enabled` |
| `/static/frontApi/res/querySeatLayout/{roomId}/0` | `{}`；从区域列表取得 `roomId` | `data` 为 JSON 对象或带尾部附加标记的 JSON 字符串；只提取座位几何、标签、电源标记，不返回图片或人员数据 |
| `/static/frontApi/user/currentUseMake` | `{}` | 当前有效预约单对象（无则为空/null）：`id`, `receipt`, `location`, `seatLabel`, `makeDateStr`, `makeBeginStr`, `makeEndStr`, `actualStr`, `awayRange`, `status` |
| `/static/frontApi/user/lastMake` | `{}` | 最近预约记录数组（字段同上） |
| `/static/frontApi/user/history/{page}/{size}` | `{}` | `{ count, list: [...] }`（字段同上） |
| `/static/frontApi/user/breach/{page}/{size}` | `{}` | `{ count, list: [...] }`：含 `id`, `location`, `seatLabel`, `makeDateStr`, `makeBeginStr`, `makeEndStr`, `actualStr`, `status`, `breachReason`, `reason`, `isExpire` |

> [!NOTE]
> 座位预约 `status` 原始枚举值：`CHECK_IN`（履约中）、`LEAVE_EARLY`（早退）、`AWAY`（暂离）、`RESERVE`（预约）、`STOP`（已结束）、`MISS`（失约）、`CANCEL`（已取消）、`NO_STOP`（未签退）。

---

## 七、图书馆空间预约系统

- **Base URL**：`https://rc.cuc.edu.cn/spa`
- **源码参考**：[library-space.js](../src/library-space.js)、[normalize/library.js](../src/normalize/library.js)

### 7.1 认证与通用规范

1. **CAS 换取业务 `token`**：
   - 第 1 步：`GET https://rc.cuc.edu.cn/remote/static/sso/login?redirectUrl=https%3A%2F%2Frc.cuc.edu.cn%2F%23%2Flogin`，从落地 URL 提取 `token`（即 `casToken`）。
   - 第 2 步：`GET https://rc.cuc.edu.cn/spa/static/public/api/remoteCasLogin?token={casToken}&noAuth=true`
   - 返回 `data.token`。
2. **通用请求头与响应**：
   - 请求头：`Authorization: {token}`（**不带** `Bearer ` 前缀）、`Accept: application/json, text/plain, */*`、`Referer: https://rc.cuc.edu.cn/`（`POST` 另加 `Content-Type: application/json;charset=UTF-8`）。
   - 响应包络：`{ status: true, code, message, data }`；HTTP `401` 或 `code === 401` 表示令牌过期。

### 7.2 业务接口清单

| 方法 | 路径 | 参数（Query / JSON Body） | 原始返回 `data` 核心字段 |
| --- | --- | --- | --- |
| `GET` | `/static/api/book/getVenueList?schoolId=` | `schoolId=""` | 场馆数组：`id`, `name`, `nameEn` |
| `GET` | `/static/api/book/getRoomTypeList` | Query: `venueId` | 空间类型数组：`id`, `name`, `nameEn` |
| `GET` | `/static/api/book/getOpenDateList` | Query: `venueId`, `roomTypeId` | 可预约日期字符串数组（`YYYY-MM-DD`） |
| `POST` | `/static/api/book/getRoomList` | JSON `{ venueId, roomTypeId, selectDate, currentPage: 1, pageSize: 100 }` | `pageList[]`：`id`, `name`, `venue`, `roomType`, `floor`, `address`, `galleryful`（容量）, `area`, `timeType`（`SLICE`/`FIXED`）, `bookPolicy`（`minTime`, `maxTime`, `minUser`, `maxUser`, `isCheck`）, `roomTimeSliceDtoList[]`（`date`, `openTime`, `closeTime`, `timeSlice`, `disableTime: [[startMin, endMin]]`）, `roomTimeFixedDtoList[]`（`startMinute`, `endMinute`, `status`） |
| `POST` | `/static/api/user/getUserReservationList` | JSON `{ currentPage, pageSize }` | `{ totalCount, currentPage, pageSize, totalPage, pageList[] }`：`id`, `room`, `roomName`, `seatNo`, `onDate`, `begin`, `end`, `status`, `statusDes`, `signDesc`, `otherReservationList[]`（`fullName`/`name`/`userName`, `username`/`userId`/`studentId`, `master`） |
| `POST` | `/static/api/user/getUserBreachRecordList` | JSON `{ currentPage, pageSize }` | `pageList[]`：`id`, `reservation`, `roomName`, `onDate`, `begin`, `end`, `createdDate`, `breachType`（`0`=失约，`1`=签到人数不足）, `reason` |
| `POST` | `/static/api/user/getUserBlackRecordList` | JSON `{ currentPage, pageSize }` | `pageList[]`：`id`, `createdDate`, `endDate`, `reason` |

> [!NOTE]
> 空间接口中的所有时间段字段（`openTime`、`closeTime`、`disableTime`、`startMinute`、`endMinute`、`begin`、`end`）均为距离当日 `00:00` 的**分钟整数**（如 `1440` 表示 `24:00`）。空间预约 `status` 枚举：`-4` 失约不计违约、`-3` 失约、`-2` 审核未通过、`-1` 取消、`0` 预约成功、`1` 待审核、`2` 已结束、`3` 已完成、`4` 使用中、`5` 暂离。

---

## 八、校园卡服务大厅

- **Base URL**：`https://pcard.cuc.edu.cn/servicehall`
- **源码参考**：[card.js](../src/card.js)、[crypto.js](../src/crypto.js)、[normalize/card.js](../src/normalize/card.js)

### 8.1 上下文引导与双向加解密协议

1. **会话引导页（获取 `openid`、`idserial`、RSA 公钥及交易类型枚举）**：
   - 依次访问以下 HTML 页面提取页面参数：
     - `GET /casClient/login`（CAS 建会话）
     - `GET /ykt/myaccount?code=5`
     - `GET /home/openHomePage[?openid=...]`
     - `GET /ykt/query?code=5[&openid=...]`（同时解析 `<select id="tradetype"><option>` 的中文与代码映射）
   - 若仍缺 RSA 公钥（`rasPublicKey`/`publicKey`），请求 `GET /index`：
     - **重要特性**：请求 `/index` 时**必须携带当前登录 Cookie**（确保负载均衡落到同一后端节点，不同节点公钥可能不一致），但**必须丢弃响应 `Set-Cookie`**（`storeCookies: false`，否则匿名会话会覆盖登录态）。
2. **业务接口公共格式**：
   - 全部业务接口为 `POST https://pcard.cuc.edu.cn/servicehall{path}?openid={openid}`
   - 请求头：`Content-Type: application/json`、`x-requested-with: XMLHttpRequest`、`Accept: application/json, text/javascript, */*; q=0.01`
3. **响应信封解密（`unwrapCardEnvelope`）**：
   - 若响应外层 JSON 的 `data` 字段为长度大于 16 的字符串：
     - 前 16 个字符为 `AES-128-ECB/PKCS7` 密钥
     - 第 17 个字符起为 Base64 编码密文
     - 解密后重新 `JSON.parse` 得到真实业务包络 `{ success: boolean, message: string, resultData: any }`。

### 8.2 业务接口清单（金额字段原始单位均为「分」）

| 路径 | 请求体 JSON | 原始返回 `resultData` 核心字段 |
| --- | --- | --- |
| `/business/getCardUserInfoByIdserial` | `{ data, aesKey }`（生成随机 16 字节 `aesKey`：`data` 为 `AES-128-ECB/PKCS7` 加密 `{"idserial":"..."}` 的 Base64；`aesKey` 为 RSA `RSA_PKCS1_PADDING` 公钥加密该 16 字节密钥的 Base64） | `accountinfo`（`balance` 分, `accstatus`, `cardUserinfo.username`）、`cardinfos[]`（`effectdate`）、`qrcodeinfo`（`effectdate`） |
| `/bill/queryUserMonthlybillHalfOfYear` | `{ startdate: "YYYY-MM", enddate: "YYYY-MM", dateArray: ["YYYY-MM", ...], openid }` | 与 `dateArray` 一一对应的整型数组（每月消费总额，单位分） |
| `/business/thirdQuerSelfTrade` | `{ starttime: "YYYY-MM-DD", endtime: "YYYY-MM-DD", tradetype, datetype: "1", pageNumber, pageSize, idserial }`（注意 `pageNumber` 为 **0-based**） | `{ total, rows: [{ mername, txname, txamt, balance, txdate, txcode }] }`（`txdate` 为毫秒时间戳） |
| `/business/queryCommon` | `{ names: "merchant,station,txcode" }` | 对应字典映射数据（商户、站点、交易码） |

> [!NOTE]
> `accstatus` 枚举：`1` 正常、`2` 挂失、`3` 冻结、`4` 注销、`5` 预售、`6` 人工冻结。`tradetype` 默认值：`-1` 全部、`1` 消费、`2` 充值、`3` 补助、`4` 转账。

---

## 九、空闲教室预约系统

- **Base URL**：`https://workflow.cuc.edu.cn/reservation`
- **源码参考**：[classroom.js](../src/classroom.js)、[normalize/classroom.js](../src/normalize/classroom.js)

### 9.1 会话与通用规范

- **登录入口**：`GET https://workflow.cuc.edu.cn/reservation/api/login/main?redirect_url=https%3A%2F%2Fworkflow.cuc.edu.cn%2Freservation%2Ffe%2Fsite%2Fspecial%2Fspecial%3Fid%3D33`
- **请求头**：`Accept: application/json, text/javascript, */*; q=0.01`、`X-Requested-With: XMLHttpRequest`
- **响应包络**：`{ e: "OK" | "UN_AUTH" | ..., m: any, d: any }`（`e === "UN_AUTH"` 表示会话过期）。

### 9.2 业务接口清单

| 方法 | 路径与 Query | 原始返回 `d` 核心字段 |
| --- | --- | --- |
| `GET` | `/api/topic/resource-list?id=33&page=1&perpage=100` | `data[]`：专题 `33`（教室借用）下的教学楼/分组列表，含 `id`、`name`（如 `教室借用（一教）`、`教室借用（48教）`） |
| `GET` | `/site/batch/calendar?id={groupId}&date={json}`（`date` 为 JSON 字符串 `{"start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD"}`） | `time[]`（`id`, `str_time`, `start_time`, `end_time`）、`resource[]`（`id`, `name` 形如 `一教104@座位数量65`）、`data[]`（`resource_id`, `time_id`, `status`, `amount`） |

> [!NOTE]
> 教室时段 `status` 枚举：`0` 可预约、`1` 未开放、`2` 已过期、`3` 约满、`4` 已禁用。

---

## 十、深澜校园网自助服务平台

- **Base URL**：`https://inet.cuc.edu.cn`
- **校外网关特性**：校外访问时可能被网关 `302` 重定向至 `ng1.cuc.edu.cn` 或 `/wengine-auth/` 路径，此时须携带有效统一认证（CAS）Cookie 重新访问目标路径以通过校外 WebVPN 网关，并保留网关下发的认证 Cookie。
- **源码参考**：[inet-auth.js](../src/inet-auth.js)、[inet.js](../src/inet.js)、[crypto.js](../src/crypto.js)、[normalize/inet.js](../src/normalize/inet.js)

### 10.1 独立登录流程（Yii2 表单 + RSA）

| 步骤 | 方法与路径 | 参数 / 提取内容 / 响应 |
| --- | --- | --- |
| 1. 获取登录页 | `GET /` | 从 HTML 提取 CSRF Token（`<meta name="csrf-token">` 或 `input[name="_csrf-8800"]`）、RSA 公钥（`#public` 的 `value`）及图形验证码路径（`#loginform-verifycode-image` 的 `src`，默认 `/site/captcha`） |
| 2. 获取验证码 | `GET /site/captcha` | 返回图形验证码图片 |
| 3. 校验账密 | `POST /site/validate-user` | 请求头：`X-Requested-With: XMLHttpRequest`、`X-CSRF-Token: {csrf}`、`Referer: https://inet.cuc.edu.cn/`；表单：`_csrf-8800`, `LoginForm[username]`, `LoginForm[password]`（**RSA PKCS#1 v1.5 公钥加密后 Base64**）, `LoginForm[verifyCode]`；返回 JSON `{ success, message, inputSms }` |
| 4. 短信验证（按需） | `POST /site/validate-smscode` | 当第 3 步 `inputSms` 为真时调用；表单 `uname`, `code`；返回 `{ success, message }` |
| 5. 提交登录 | `POST /` | 表单：`_csrf-8800`, `LoginForm[username]`, `LoginForm[password]`, `LoginForm[verifyCode]`, `LoginForm[smsCode]`；成功后重定向到 `/home` |

### 10.2 业务 HTML 接口清单（均为服务端渲染 HTML）

| 方法 | 路径与 Query | 页面 DOM 提取目标（选择器与表格列顺序） |
| --- | --- | --- |
| `GET` | `/home` | `.query-user li.list-group-item`（账号概览：学工号、用户真名、账户状态、总可用流量、无感知认证、在线设备数量）；`.query-online table` / `table.home-device-table`（在线设备表：`data-key` 为 `sessionId`，6 列依次为 IP、上线时间、已用流量、产品名、MAC、备注）；`#w5-container table`（产品与子表 `.kv-expand-detail-row` 流量包明细）；`.home-billing-explanation`（计费说明） |
| `GET` | `/user/center` | `.center-profile-details`（`h1`、`p.center-group`、学工号）；`.center-field-grid`（`.center-field-label` / `.center-field-value`）；`.center-status-grid`（账户状态、结算日期）；`table.center-package-table`（已购流量包 5 列：名称、产品、购买时间、剩余流量、到期时间） |
| `GET` | `/user/mac-auth` | `a.auth-switch[aria-checked]`（无感知认证开关）；`table.auth-device-table`（绑定设备 4 列：设备名、MAC、添加时间、操作含 `unlock-mac`/`lock-mac` 判定锁定态） |
| `GET` | `/user/package` | `.current-package-card`（`.pkg-title`、`.pkg-desc`、`#package-online-count`、`#package-max-online`）；`#package-connection-notice`；`#package-cards label.pkg-card`（可购套餐列表） |
| `GET` | `/user/stop-sign` | `.suspension-status-title`、`.suspension-status-desc`、`table.suspension-table`（4 列：报停时间、恢复时间、时长、状态） |
| `GET` | `/log/auth` | Query：`AuthLogSearch[start_time]`、`AuthLogSearch[end_time]`、`page`、`per-page`；解析 `table.records-table`（5 列：时间、IP、MAC、结果、原因）与 `.summary` / `ul.pagination` |
| `GET` | `/log/detail` | Query：`DetailLogSearch[start_time]`、`DetailLogSearch[end_time]`、`page`、`per-page`；解析 `table.records-table`（10 列：账号、上线时间、下线时间、MAC、系统、IPv4、IPv6、产品、已用流量、在线时长） |
| `GET` | `/log/pay` | Query：`from`、`to`、`record_type`（`0`=账户充值、`1`=产品充值、`2`=套餐购买）、`page`、`per-page`；解析 `table.records-table`（`data-key` 为订单 ID，5 列：时间、类型、金额、方式、状态） |

---

## 十一、校内邮箱（网易企业邮 Coremail JS6）

- **相关域名**：`https://apps.cuc.edu.cn`、`https://entry.qiye.163.com`、`https://mail*.qiye.163.com`
- **源码参考**：[mail-auth.js](../src/mail-auth.js)、[mail.js](../src/mail.js)、[normalize/mail.js](../src/normalize/mail.js)

### 11.1 统一认证跳转与短信二次验证

1. **发起邮箱单点登录**：
   - `GET https://apps.cuc.edu.cn/api/sso/go/mail/`（携带 CAS 会话跟随重定向）
   - **分支 A（免验证直达）**：落地到 `https://mail*.qiye.163.com/...`，从 URL 参数、HTML 内联或 `Coremail.sid` Cookie 提取 `sid` 与邮箱原点 `origin`（会话 Cookie 包括 `Coremail`、`Coremail.sid`、`QIYE_SESS`、`NTES_SESS`）。
   - **分支 B（触发短信 2FA）**：落地到 `https://entry.qiye.163.com/static/login/sms/...?domain=...&account_name=...&mobile=...&force2fa=...&webHost=...&uid=...`。
2. **发送短信验证码**（分支 B）：
   - `GET https://entry.qiye.163.com/login/sms/send_code.jsp?r={Math.random()}&domain={domain}&account_name={accountName}`
   - 请求头：`Referer: {challengeUrl}`、`X-Requested-With: XMLHttpRequest`
   - 响应纯文本整数：`0` 发送成功、`2` 发送过于频繁、`1` 验证会话过期。
3. **提交短信验证码**（分支 B）：
   - `POST https://entry.qiye.163.com/login/mobileLogin{challenge.search}`
   - 表单：`domain`, `account_name`, `_version=""`, `autoEntry="true"`, `code`（6 位数字）, `pass_2fa`（`force2fa` 为真时为空，信任设备传 `"1"` 否则 `"0"`）
   - 若 URL 含 `msg=wrongcode` 表示验证码错误；成功则跳转至 Webmail 并下发 `sid` 与 Cookie。

### 11.2 Coremail JS6 RPC 接口

- **统一端点**：`POST {mailOrigin}/js6/s?sid={sid}&func={func}`
- **请求头**：
  - `Content-Type: text/x-json`
  - `Accept: text/x-json`
  - `Origin: {mailOrigin}`
  - `Referer: {mailOrigin}/js6/main.jsp?sid={sid}`
- **通用响应**：`{ code: "S_OK", var: ..., total?: number }`
- **会话失效判定**：HTTP `401`/`403` 或 JSON `code` 为 `FA_INVALID_SESSION`、`FA_UNAUTHORIZED`、`FA_SECURITY`。

| `func` 参数 | 请求体 JSON | 返回 `var` 核心字段 |
| --- | --- | --- |
| `mbox:getAllFolders` | `{ stats: true, threads: false }` | 文件夹数组：`id`（系统目录：`1`=收件箱、`2`=草稿箱、`3`=已发送、`4`=已删除、`5`=垃圾邮件）、`name`、`parent`、`flags.system`、`stats`（`messageCount`, `unreadMessageCount`, `messageSize`） |
| `mbox:listMessages` | `{ fid, order: "date", desc: true, returnTotal: true, topFirst: true, start, limit, filter?: { flags: { read: false } } }` | 邮件摘要数组（`total` 在响应顶层）：`id`, `fid`, `subject`, `from`, `to`, `sentDate`, `receivedDate`, `flags`（`read`, `attached`, `inlineAttached`, `flagged`）, `priority`, `size` |
| `mbox:readMessage` | `{ id, mode: "both", markRead: false, autoName: true, returnImageInfo: true }` | 邮件详情对象：`fid`, `subject`, `from`, `to`, `cc`, `sentDate`, `receivedDate`, `priority`, `text.content`, `html.content`, `attachments[]`（`id`, `filename`/`name`, `contentType`, `estimateSize`/`contentLength`, `inlined`） |

---

## 十二、i.cuc 融合门户、校园公告与消息中心

- **Base URL**：`https://i.cuc.edu.cn`
- **源码参考**：[portal.js](../src/portal.js)、[message.js](../src/message.js)、[normalize/portal.js](../src/normalize/portal.js)、[normalize/message.js](../src/normalize/message.js)

### 12.1 门户主站与卡片引擎

- **CAS 登录入口**：`GET https://sso.cuc.edu.cn/authserver/login?service=https%3A%2F%2Fi.cuc.edu.cn%2F`
- **成功响应码**：`errcode === "0"`（失败见 `errmsg`）。

| 方法与路径 | 请求体 | 用途与原始返回核心字段 |
| --- | --- | --- |
| `GET /getLoginUser` | 无 | 当前登录用户：`data` 含 `userAccount`、`userName`、`phone`、`email`、`categoryName`、`deptName`、`enterSchoolDate`、`lifeCycle`、`orgs[]` |
| `POST /execCardMethod/{cardWid}/{cardId}` | JSON `{ cardId, cardWid, method: "renderData", param: { fromMaster: true } }` | 执行门户卡片渲染方法，返回 `data`（各卡片结构见下表） |

**已接入的门户卡片 ID 常量（共 13 张）**：

| 业务用途 | `cardWid` | `cardId` | 返回 `data` 核心结构 |
| --- | --- | --- | --- |
| 行政待办（1） | `3975554421158002` | `CUS_CARD_CUC_TODOTASK` | 待办数组或 `{ list/rows/records/todos/tasks/data, total/count/todoCount }` |
| 行政待办（2） | `7693985190950889` | `CUS_CARD_CUC_TODOTASK` | 同上 |
| 畅课课程待办 | `11855493230140535` | `CUS_CARD_COURSES` | JSON 字符串或对象 `{ todos: [{ id, course_id, course_code, course_name, title, type, end_time, url, h5_url }] }` |
| 今日课表卡片 | `3217103983915798` | `CUS_CARD_CUC_TODAYCOURSE` | `lessonConfig[]`（`lessonCode`, `lessonStartTime`, `lessonEndTime`）、`datas`（按 `YYYY-MM-DD` 键分组的课程数组） |
| 个人扩展档案 | `07317711133575344` | `CUS_CARD_CUC_PERSONALDATA` | `stuRegistrationWid`、`personalInfo`（`isDisplay`, `infoList[]`） |
| 校园热线配置 | `03729336862067423` | `CUS_CARD_CUC_HOTLINE` | `config`（可能为双重 JSON 字符串编码的对象，含 `phoneUrl`、`safetyUrl`） |
| 门户服务卡片 ×7 | `7046215954091439`<br>`5949200134181549`<br>`8586175090159077`<br>`40808624777206526`<br>`2808161962974586`<br>`28493383089291446`<br>`017296487922430104` | 前 3 张：`CUS_CARD_HOMESERVICE`<br>后 4 张：`CUS_CARD_CUC_SERVICEBUS` | `classifyData[]`（`typeId`, `typeName`）、`appData[]`（`serviceId`/`appId`, `serviceName`/`appName`, `typeId`, `typeName`, `pcAccessUrl`/`mobileAccessUrl`/`serviceUrl`/`appUrl`/`pcUrl`/`url`, `serviceDesc`/`description`） |

### 12.2 校园通知公告（`/qljggfw/sys/lwPsTzggApp`）

- **认证特性**：`casp/user/*` 接口复用 `i.cuc.edu.cn` 会话并通过 query 参数 `encoid = Base64(userAccount)` 鉴权；详情接口 `ggll/loadNoticeDetailInfo.do` 需额外访问一次 CAS 入口 `https://sso.cuc.edu.cn/authserver/login?service=https%3A%2F%2Fi.cuc.edu.cn%2Fqljggfw%2Fsys%2FlwPsTzggApp%2Findex.do` 建立微应用会话。
- **成功响应码**：`String(code) === "0"`。

| 方法与路径 | 参数 | 原始返回核心字段 |
| --- | --- | --- |
| `GET /qljggfw/sys/lwPsTzggApp/casp/user/getColumnList.do` | Query: `encoid`, `data={}` | `data[]`：`LMDM`, `LMMC`, `LMMC_YW`, `ZTMS`, `LLQX`, `PX` |
| `POST /qljggfw/sys/lwPsTzggApp/casp/user/getNoticeListByColumnId.do` | Query: `encoid`, `pageNum`, `pageSize`；Form: `data=JSON({ LMDM? })` | `totalCount`, `totalPage`, `data[]`：`GGDM`, `GGBT`, `GGZY`, `LMDM`, `LMDM_DISPLAY`, `FBBM`, `FBR`, `FBRXM`, `FBSJ`, `YXSJ`, `SFYD`（`"1"` 已读）, `SFZD`（`"1"` 置顶）, `PCURL`, `YDURL`, `FJ`, `FILE_NAME` |
| `POST /qljggfw/sys/lwPsTzggApp/ggll/loadNoticeDetailInfo.do` | Form: `data=JSON({ GGDM })`（Header 含 `X-Requested-With: XMLHttpRequest`） | `data.GG_DATA`（含 `GGNR` HTML 正文、`TXFS_DISPLAY`、`YDS` 阅读数、`FBBM_DISPLAY` 等）与 `data.FJ_LIST[]`（`FJ`/`WID`, `FILE_NAME`, `URL`） |

### 12.3 消息中心（`/message_pocket_web`）

- **CAS 登录入口**：`https://sso.cuc.edu.cn/authserver/login?service=https%3A%2F%2Fi.cuc.edu.cn%2Fmessage_pocket_web%2FinboxController%3FlastParam%3D...`
- **成功响应码**：`code === "0000"`。

| 方法与路径 | Query 参数 | 原始返回 `data` 核心字段 |
| --- | --- | --- |
| `GET /message_pocket_web/getCurrentUser` | 无 | `{ userName, ... }` |
| `GET /message_pocket_web/user/app` | 可选 `searchContent` | 应用数组：`appId`, `tagId`, `appName`, `total`, `unReadMsgCount`, `unexpiredUnreadNum`, `latestMsgSendDate`, `latestMsgContent`, `lastMessage` |
| `GET /message_pocket_web/user/msg` | `current`（页码）, `size`, `sendType=-1`, 可选 `appId`（全部为 `"-1"`；**查收藏时不可传 `appId`**）, `unread=0`（仅未读）, `collected=1`（仅收藏）, `searchContent` | `{ current, size, total, pages, unreadCount, records: [{ id, msgId, appId, appName, msgTitle, msgContent, msgSendDate, isReaded, collected, msgType, pcUrl, mobileUrl, inboxUrl }] }` |
| `GET /message_pocket_web/user/msg/msgDetail` | `id`, `msgId`, `appId` | `{ msgId, appName, msgTitle, msgContent, msgSendDate, sendType[], pcRedirectUrl, mobileRedirectUrl, urlDesc, attachments: [{ id, originalFileName, fileName, fileSize, fileType }] }` |

> [!NOTE]
> 消息中心 `sendType` 渠道码：`2` 中传 APP、`3` 邮箱、`4` 短信、`5` 企业微信、`7` 微信服务号。

---

## 十三、apps.cuc.edu.cn 应用平台（活动与访客）

- **Base URL**：`https://apps.cuc.edu.cn`
- **源码参考**：[apps-portal.js](../src/apps-portal.js)、[activity.js](../src/activity.js)、[visitor.js](../src/visitor.js)、[normalize/activity.js](../src/normalize/activity.js)、[normalize/visitor.js](../src/normalize/visitor.js)

### 13.1 CAS 换取 JWT 与刷新协议

1. **获取 CAS `ticket`**：
   - `GET https://sso.cuc.edu.cn/authserver/login?service=https%3A%2F%2Fapps.cuc.edu.cn%2Flogin`（`follow: false`）
   - 从 `302 Location` 提取 query 参数 `ticket`。
2. **换取 `access` / `refresh` JWT**：
   - `POST https://apps.cuc.edu.cn/api/system/cas/login/`
   - 请求体 JSON：`{ "ticket": "...", "service": "https://apps.cuc.edu.cn/login" }`
   - 响应：`{ code: 2000, data: { access, refresh } }`
3. **刷新 `access` JWT**：
   - `POST https://apps.cuc.edu.cn/api/token/refresh/`
   - 请求体 JSON：`{ "refresh": "..." }`
   - 响应：`{ access, refresh? }`
4. **通用认证头与错误判定**：
   - 业务请求头：`Authorization: JWT {access}`（**注意前缀为 `JWT`，非 `Bearer`**）、`Accept: application/json`
   - 成功码：`json.code === 2000`
   - 鉴权失效判定：HTTP `401`、或 `json.code === 401`、或 `json.code === 4000` 且 `msg` 匹配 `/身份|登录|认证|token/i`。

### 13.2 系统用户与活动平台接口（共 9 个 GET 接口）

| 路径 | Query 参数 | 原始返回核心字段 |
| --- | --- | --- |
| `/api/system/user/user_info/` | 无 | `data`：`username`, `name`, `dept_info.dept_name` |
| `/api/activity/portal/` | `page`, `limit`, 可选 `search`, `category`, `time`, `semester` | `total`, `data[]`：`id`, `title`, `category`, `category_name`, `cover`, `banner_image`, `summary`, `location`, `start_time`, `end_time`, `registration_start`, `registration_end`, `max_participants`, `current_participants`, `available_slots`, `status`, `status_label`, `effective_status`, `effective_status_label`, `has_credit`, `organizer_dept_name`, `tags[]`, `registration_type`, `attachment_required`, `is_featured`, `is_favorited`, `user_registration_status` |
| `/api/activity/portal/home/` | 无 | `data`：`stats`（`total_activities`, `my_registrations`, `my_waitlist`, `my_favorites`, `my_credits`）、`featured[]`、`upcoming[]`、`ongoing[]`、`categories[]` |
| `/api/activity/portal/{id}/` | 路径参数 `id` | `data`：在列表字段基础上增加 `description`, `content`, `contact_person`, `target_audience`, `cancel_deadline_hrs`, `require_checkin`, `require_checkout`, `allow_alumni`, `create_datetime`, `update_datetime`, `sessions[]` |
| `/api/activity/portal/categories/` | 无 | `data[]`：`id`, `name`, `code`, `icon`, `sort`, `is_active` |
| `/api/activity/portal/my/registrations/` | `page`, `limit`, 可选 `status=1` | `total`, `data[]`：`id`, `activity`, `activity_title`, `activity_cover`, `activity_start_time`, `activity_end_time`, `activity_location`, `status`（`0`/`6` 已报名、`1` 候补、`2`/`3` 已完成）, `status_label`, `waitlist_position`, `create_datetime`, `sessions[]` |
| `/api/activity/portal/my/favorites/` | `page`, `limit` | `total`, `data[]`：`activity`/`id`, `activity_title`/`title`, `activity_cover`/`cover`, `activity_start_time`/`start_time`, `activity_end_time`/`end_time`, `activity_location`/`location`, `category_name`, `create_datetime` |
| `/api/activity/portal/my/tickets/` | 无 | `data[]`：`id`, `ticket_no`, `activity_title`, `session_name`, `checkin_status_label` 等 |
| `/api/activity/portal/calendar/` | `start_date`, `end_date`（`YYYY-MM-DD`） | `data[]`：`activity_id`/`id`, `title`, `location`, `start_time`, `end_time`, `category`, `cover`, `registration_status` |

### 13.3 访客门户接口（共 5 个 GET 接口）

| 路径 | Query 参数 | 原始返回 `data` 核心字段 |
| --- | --- | --- |
| `/api/visitor/my-visitors/` | `page`, `limit`, 可选 `keyword`, `status`（`0`–`6`）, `start_date`, `end_date` | `total`, `items[]`：`id`, `visitor_name`, `visitor_phone_masked`, `visitor_id_number_masked`, `visitor_detail`（`name`, `phone`, `id_number`）, `host_name`, `host_no`, `host_dept`, `visit_date`, `visit_period`（`am`/`pm`/`full`/`multi`）, `period_label`, `stay_days`, `valid_until`, `reason`, `has_car`, `plate_number`, `status`（`0` 待审核、`1` 已通过、`2` 已拒绝、`3` 已取消、`4` 已入校、`5` 已离校、`6` 已过期）, `status_label`, `source`（`wechat_self`/`staff_batch`/`public_day`/`activity`/`group`/`invite`/`history`）, `review_remark`, `review_datetime`, `create_datetime`, `notify_channel` |
| `/api/visitor/review/pending/` | 无 | `{ total, items[] }`（待本人审批的访客申请，字段同上） |
| `/api/visitor/my-invite/` | 无 | `{ can_invite, allow_vehicle, daily_limit, monthly_limit }` |
| `/api/visitor/team/can-use/` | 无 | `{ can_use: boolean }`（团体预约权限） |
| `/api/visitor/visitor-admin/can-use/` | 无 | `{ can_use: boolean }`（访客管理员权限） |
