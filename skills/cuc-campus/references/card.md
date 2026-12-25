# 校园卡与校园身份二维码

余额和卡状态只需 `balance`。月度趋势优先 `bills`，`source:auto` 可能回退到按流水汇总，注明实际来源。指定区间消费用 `tx`，例如 `{"action":"tx","from":"2026-10-01","to":"2026-10-07","type":"consumption","page":1}`。日期为 YYYY-MM-DD。只看近期记录要显式指定页码；未指定页码会自动取全部。合计时核对页数、正负方向和退款，不把充值、补贴或转账当消费。需要解释交易码时用 `dict`，`names` 可选 merchant、station、txcode，多个用逗号分隔。

身份码与付款码、登录码不同。场景不明先查 `info`，核对场景再用 `show`。仅本人明确要求时即时获取，优先让本人在本机终端用 `cuc qrcode show --open` 查看；仅在受信任的私密显示界面渲染。不要把 `qrBase64`、图片或码值写入聊天记录、日志或报告，不上传第三方解码，不缓存复用。以返回的有效期为准。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_card`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| balance | `GET /card/balance` | — |
| bills | `GET /card/bills` | `months:int 1..12`，`source:auto/bills/tx` |
| tx | `GET /card/tx` | `from:str`，`to:str`，`type:all/consumption/recharge/subsidy/transfer`，`page:int 1..`，`size:int 1..50`，`all:bool` |
| dict | `GET /card/dict` | `names:str` |

### `cuc_qrcode`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| show | `GET /qrcode/show` | `scene:str` |
| info | `GET /qrcode/info` | — |
