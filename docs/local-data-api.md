# 本地订阅数据 API

客户端在配置数据目录后启动本地 HTTP 服务，优先监听 `8787`；若端口已被占用，实际端口保存在本地设置的 `server_port` 中。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/product-status` | 获取当前订阅数据的本地状态。 |
| `POST` | `/product/incremental-update` | 触发订阅数据增量更新。空请求体更新全部订阅；`{"product":"产品名"}` 更新指定订阅，`name` 可作为兼容字段。 |
| `GET` | `/auto-update` | 获取订阅数据自动更新开关。 |
| `POST` | `/auto-update` | 设置自动更新开关，请求体为 `{"enabled":true}` 或 `{"enabled":false}`；`isOn` 可作为兼容字段。 |
| `GET` | `/auto-trading` | 获取实盘策略调度状态。 |
| `POST` | `/auto-trading` | 本机脚本通过 `{"enabled":true}` 或 `{"enabled":false}` 切换策略调度，兼容 `isOn`。 |

`/auto-trading` 的 GET 和 POST 均以 `data.enabled` 和 `data.selectionEnabled` 表示策略调度开关，`autoUpdateEnabled` 表示数据更新开关。开启时按客户端已保存的 Plan A 配置启动数据更新和 Fusion 选股。券商委托未接入，`brokerOrdersEnabled` 固定为 `false`。切换请求请从本机脚本调用，不带浏览器 Origin 头。

暂停策略调度保留数据更新。关闭数据更新时同时暂停策略调度，已启动的计算仍会完成。页面按钮随主进程状态变化。重复开启不会重建定时任务。

所有接口均返回 JSON，成功响应包含 `code: 200`。增量更新时 Fuel 内核忙碌返回 HTTP `409`；指定了未订阅产品返回 HTTP `404`；参数不合法返回 HTTP `400`。

```powershell
# 全部订阅数据增量更新
Invoke-RestMethod -Method Post http://127.0.0.1:8787/product/incremental-update

# 单个订阅数据增量更新
Invoke-RestMethod -Method Post http://127.0.0.1:8787/product/incremental-update `
  -ContentType application/json -Body '{"product":"stock_1h"}'

# 开启自动更新并查看状态
Invoke-RestMethod -Method Post http://127.0.0.1:8787/auto-update `
  -ContentType application/json -Body '{"enabled":true}'
Invoke-RestMethod http://127.0.0.1:8787/auto-update

# 启动策略调度和数据更新，仅计算选股结果
Invoke-RestMethod -Method Post http://127.0.0.1:8787/auto-trading `
  -ContentType application/json -Body '{"enabled":true}'
```
