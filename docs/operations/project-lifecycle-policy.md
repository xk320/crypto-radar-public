# 项目生命周期与停止跟踪策略

## 目标

项目监控不能只根据早期关键词持续推荐机会。项目进入主网、空投结算、收益复盘后，系统必须重新判断是否还值得跟踪，避免把已经过期或反撸的机会继续推给用户执行。

## 生命周期字段

当前实现使用领域规则层 `tracking_policy` 统一输出以下字段：

- `lifecycle_stage`：`unknown`、`testnet`、`mainnet`。
- `tracking_decision`：`track`、`watch`、`archive`、`stop_tracking`。
- `opportunity_status`：沿用机会卡状态，如 `discovered`、`watching`、`expired`、`rejected`。
- `stop_reason`：停止或归档原因，例如 `mainnet_launched_testnet_expired`、`airdrop_anti_sybil_or_negative_roi`。

## 判定规则

1. 如果证据显示项目已经主网上线，旧的 `testnet` 机会不再作为可执行机会推荐。
2. 主网上线后的测试网任务状态改为 `expired`，跟踪决策为 `archive`，只保留复盘。
3. 主网上线后的项目仍可继续观察，但观察对象应改为主网生态、治理、真实收益、开发者活动等新信号。
4. 如果空投已经结算，且出现反撸、女巫过滤、无奖励、失败或净收益为负，机会状态改为 `rejected`，跟踪决策为 `stop_tracking`。
5. 被停止跟踪的机会不再进入“今日执行”或“加入跟踪”，只进入 ROI/风险复盘。
6. 如果只是社区传闻提到反撸、女巫、无奖励或负收益，但没有结算、申领、分配或失败证据，不能直接停止跟踪，只能降为 `watch`。
7. `/api/opportunities` 默认只返回仍可跟踪的机会；`rejected`、`expired`、`stop_tracking`、`archive` 机会不进入公开机会列表。

## 当前公开项目处理

当前所有缺少来源验证的 seed/mock 项目均不进入公开项目库。包括曾用于展示的旧 Monad 示例，也不再作为真实项目展示。系统允许项目库为空；只有自动化任务发现并经 AI 核实为 `verified` 的项目，才能进入公开 API 和页面。

## 后续扩展

- 数据库可在下一次非破坏性迁移中为项目和机会增加显式字段：`lifecycle_stage`、`tracking_decision`、`stop_reason`。
- 浏览器自动化采集应优先核验官网文档、公告和官方 X 账号，再用社区讨论作为辅助证据。
- 反撸判断不能凭单条社区传闻定性；没有可靠来源时只能标记为“待复核”，不能直接停止跟踪。
- 默认确定性采集器不得伪造 `testnet airdrop` 机会文本；没有真实证据时只生成中性主网生态观察证据。
