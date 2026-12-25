# 校园网自助平台

校园网使用独立会话。先用 `cuc_net` 的 `status` 看账户、流量和套餐；统一认证可用不代表校园网已认证。若需登录，让本人在服务所在机器运行 `cuc net login --web`，不要收集密码或验证码。这些接口查询账户信息，不执行网络接入、设备下线或套餐订购。

- `devices` 查在线设备；`mac` 查无感知认证及授权设备，两者不能互相代替。只在必要时给出掩码后的设备标识。
- `profile` 查账户状态与有效流量包，`packages` 查流量和套餐，`suspension` 查报停状态与记录。
- `auth-log` 查认证，`detail-log` 查使用明细，`pay-log` 查缴费。`from`、`to` 用 YYYY-MM-DD。区分流量、时长和费用，保留原始单位；查询失败不能推断未联网或欠费。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_net`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| status | `GET /net/status` | — |
| devices | `GET /net/devices` | — |
| profile | `GET /net/profile` | — |
| mac | `GET /net/mac` | — |
| packages | `GET /net/packages` | — |
| suspension | `GET /net/suspension` | — |
| auth-log | `GET /net/auth-log` | `from:str`，`to:str`，`page:int 1..`，`size:int 1..100`，`all:bool` |
| detail-log | `GET /net/detail-log` | `from:str`，`to:str`，`page:int 1..`，`size:int 1..100`，`all:bool` |
| pay-log | `GET /net/pay-log` | `from:str`，`to:str`，`type:all/account/product/package`，`page:int 1..`，`size:int 1..100`，`all:bool` |
