# X/Twitter 浏览器自动化安全说明

## 运行原则

- 允许系统级发现调度器按低频策略自动触发搜索，但 X/Twitter 采集仍必须遵守本文件的只读、限频和风控门禁。
- 默认低频扫描：每次扫描最多打开 1 个 X 搜索页，每轮最多读取 10 条公开结果。
- 两次搜索最小间隔 90 秒。
- 每小时最多 6 次搜索，每日最多 30 次搜索。
- 限频状态持久化到本地 `storage/x-automation-state.json`，进程重启后仍生效。
- 同一时间只允许一个 X 自动化任务持有全局锁。

## 风控处理

- 遇到登录页、验证码、异常访问、账号风控提示时立即停止。
- 出现登录页、验证码或风控页面后进入 12 小时冷却。
- 不绕过验证码，不模拟人工验证，不尝试规避平台风控。

## 数据边界

- 只读取公开搜索结果文本、公开链接、公开作者和公开时间。
- 不读取、不保存 cookie、localStorage、通知、私信、账号设置或完整会话信息。
- 日志只记录 `scan_run_id`、查询词、公开 URL、结果数量、停止原因和耗时。

## 禁止动作

- 不点赞。
- 不关注。
- 不转发。
- 不评论。
- 不发私信。
- 不加入社群。
- 不执行钱包、合约或资产相关动作。

## Chrome 接管边界

如果 `http://127.0.0.1:9222/json/version` 不可访问，系统返回 `chrome_cdp_unavailable`，不会自动重启用户浏览器，也不会发起高频登录流程。

需要用户手动用 remote debugging port 重新打开 Chrome 后，系统才可以尝试接管已有登录态：

```bash
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222 --user-data-dir="$HOME/Library/Application Support/Google/Chrome"
```

更推荐使用项目提供的独立可见 Chrome 资料目录，避免影响日常浏览器窗口，也避免 headless：

```bash
bash scripts/open-local-x-browser.sh
```

该脚本只打开一个可见 Chrome 窗口并暴露本地 CDP 端口；它不会自动登录 X，不会复制默认浏览器 cookie，也不会点赞、关注、转发、评论或发私信。首次使用需要在该独立窗口里手动完成 X 登录。登录后可用以下命令验证 CDP 是否可用：

```bash
curl -fsS http://127.0.0.1:9222/json/version
```

## 本地 Mac 定时采集任务

X/Twitter 不在服务器 headless 环境采集。服务器只负责调度非 X 来源、接收本地 X 候选、AI/证据核验和公开展示。

当前状态（2026-06-23 01:53，Asia/Shanghai）：

- Codex 本地自动化 `cryptoradar-x` 已启用，每 2 小时运行一次。
- 已新增 `scripts/open-local-x-browser.sh`，使用独立可见 Chrome 资料目录 `storage/chrome-x-profile` 暴露 `http://127.0.0.1:9222`。
- 本机环境存在 `http_proxy` / `https_proxy` / `all_proxy`，采集器已强制给本地 CDP 补充 `NO_PROXY=127.0.0.1,localhost,::1`，避免 localhost CDP 被代理返回 `502`。
- 最新页面诊断显示，X 搜索页会跳转到 `https://x.com/i/jf/onboarding/web?...mode=login`，页面包含中文登录文案“看看正在发生什么 / 电子邮箱或用户名”。因此当前不是“没有候选”，而是独立 Chrome 未登录 X。
- 采集器已修复中文登录 onboarding 检测；最新本地 X 采集 run_id `20260622T162619Z-xlogin` 返回 `x_risk_or_login_required`，不再误报 `no_x_candidates`。
- 最新本地流水线 run_id `20260622T162633Z-xlogin-pipeline` 有 1 个画像完整项目，但该项目缺少空投、测试网任务、挖矿或激励证据，因此按机会项目口径记为 `verifiedOpportunityCount=0`。线上机会项目库当前为空；旧的 `EZMoney`、`Panoptic V2`、`MegaETH` 只能作为历史画像/候选记录，不再进入公开机会项目库。同一轮 X/Twitter 原始状态为 `x_risk_or_login_required`，说明独立 Chrome 未登录 X。
- 提交阶段会使用 `--skip-x --skip-public-discovery` 重跑同一 `run_id` 执行画像提交和生产回读。流水线现在会从 `raw-candidates.json.latest_log.status` 和 `raw-candidates.json.latest_public_log.status` 恢复同一轮原始 X/公开来源状态，避免最终 `pipeline-result.json` / `pipeline-report.md` 把真实的 X 未登录、风控或公开来源失败覆盖成 `skipped`。
- `pnpm check:local-discovery` 仍保留状态恢复兜底：如果历史运行产物已被旧版本覆盖，会从 `raw-candidates.json` 恢复原始渠道状态，避免把 X 未登录误报为通过或跳过。
- 如果提交重跑覆盖公开来源状态，而原始公开来源为 `public_discovery_failed`，`pnpm check:local-discovery` 会恢复并输出 `public_channel_not_ready:public_discovery_failed`，不得把公开来源失败误报为通过。
- 已新增本地自动化状态审计入口 `pnpm check:local-discovery`。该命令读取最近一轮 `pipeline-result.json`，主动检查最近运行是否超过 130 分钟、X/公开来源渠道是否就绪、AI 审核是否完成、已验证机会项目数量、提交和生产验收是否存在、执行产物是否完整，以及最近是否连续多轮没有已验证机会项目；同时检查 Codex 自动化配置是否为 `ACTIVE`、每 2 小时、本地执行、工作目录正确、prompt 包含 `--require-x-ready`、`pnpm check:local-discovery`、`pnpm check:production-goal` 和机会证据要求。
- 当前真实输出为失败：自动化配置检查通过；公开来源、执行产物和生产展示验收通过；失败项为 `x_channel_not_ready:x_risk_or_login_required`、`verified_opportunity_missing`、`consecutive_no_verified_projects:9`。
- 已新增总目标全功能验收入口 `pnpm check:production-goal`。当前真实输出为失败：`no_output_streak`、`x_collection_channel`、`ai_profile_verification`、`server_ingest_roundtrip` 未通过；服务器展示、自动化配置、本地状态兜底、执行产物、生产多维复审、最近本地运行、公开来源和提交后生产验收通过。
- 已新增执行产物门禁：最新 run 必须包含 `execution-checklist.md`，并且清单必须记录 `X/CDP 状态`、`公开来源状态`、`候选数量`、`候选库入库数量`、`待正式项目库核验数量`；如果画像阶段存在待正式项目库核验候选，`profile-rejected-candidates.json` 必须存在且数量覆盖 `profile.rejectedCount`。
- 总目标验收要求 X/Twitter 渠道不仅 ready，还必须有本轮 X 候选产出；`no_x_candidates` 或 `submitted=0` 不能作为完整目标通过。
- 已新增连续无有效机会项目门禁：从最近一轮向前连续 `2` 轮没有带空投、测试网任务、挖矿或激励证据的已验证机会项目时，`pnpm check:local-discovery` 会输出 `consecutive_no_verified_projects:<轮数>`，并写入 `.codex/local-discovery-blockers-latest.md`；`pnpm check:production-goal` 会通过 `no_output_streak` 门禁失败。该清单用于解释每轮为什么没有项目入库，不能用“任务执行了”或“普通主网画像完整”替代“发现了真实有效机会项目”。
- 已新增生产多维复审门禁：`pnpm check:production-goal` 会读取 `.codex/production-review-report.json`，要求产品、工程、数据真实性、测试验收四个维度全部 `PASS`，`blockers` 为空，且 `reviewed_at` 默认不超过 `24` 小时；否则通过 `production_review` 门禁失败。
- 已新增部署一致性门禁：正式部署会生成线上 `/deployment.json` 源码指纹；`production-acceptance-check.mjs` 会把线上指纹与当前本地关键源码指纹比对。缺失或不一致时，线上展示验收和总目标验收失败。
- Codex 本地自动化 `cryptoradar-x` 已更新，每轮最后必须同时运行 `pnpm check:local-discovery` 和 `pnpm check:production-goal`，AI 审核必须确认空投、测试网任务、挖矿或激励证据，并在触发连续无有效机会项目时报告 `.codex/local-discovery-blockers-latest.md`。
- 已尝试安装 macOS `launchd` 任务，但项目位于 `~/Documents/Project/code/crypto-radar` 时被 macOS 隐私权限拦截，日志为 `Operation not permitted`；该 `launchd` 任务已卸载，避免制造周期性失败。
- 在未授予相应文件访问权限或未迁移到 `launchd` 可访问目录前，不得把 macOS `launchd` 作为可用生产自动化。
- 启用 `LOCAL_DISCOVERY_REQUIRE_X_READY=true` 后，流水线会把 `chrome_cdp_unavailable`、`x_risk_or_login_required`、`skipped` 等状态标记为生产就绪失败；公开来源仍可继续发现项目，但不能把整套“含 X 渠道”能力声明为完成。

当前已启用的本地任务由 Codex 本地 cron 自动化执行：

- 自动化名称：`CryptoRadar 多渠道本地采集`
- 自动化 ID：`cryptoradar-x`
- 执行目录：`<PROJECT_DIR>`
- 执行间隔：每 `2` 小时。
- 执行入口：`scripts/local-discovery-pipeline.mjs`
- 流水线目录：`runs/local-discovery/<run_id>/`
- 流程：公开来源采集、X dry-run 采集、候选合并、AI/智能体审核文件 `ai-review.json`、画像核验、服务器提交、生产验收。
- 每轮最后必须运行：`pnpm check:local-discovery` 和 `pnpm check:production-goal`，防止“任务运行过但失败原因只藏在日志里”，也防止“页面验收通过但总目标未完成”。如果连续 `2` 轮没有已验证机会项目，必须报告 `.codex/local-discovery-blockers-latest.md` 的阻塞原因摘要；如果生产多维复审缺失、有阻塞或超过 `24` 小时，必须报告 `production_review` 失败原因；如果部署指纹缺失或不一致，必须报告部署一致性失败。
- 每轮必须保留执行清单和待核验明细。没有 `execution-checklist.md`，或有待正式项目库核验候选但没有 `profile-rejected-candidates.json`，本地状态和总目标验收都会失败。

ANTPOOL/Bitmain PoW 社区短生命周期帖子使用独立高频任务：

- 自动化名称：`CryptoRadar ANTPOOL PoW 社区高频采集`
- 自动化 ID：`cryptoradar-antpool-pow`
- 执行目录：`<PROJECT_DIR>`
- 执行间隔：每 `5` 分钟。
- 页面入口：`https://www.antpool.com/powCommunity`
- 数据接口：`https://www.antpool.com/wp-json/wp/v2/posts`
- 执行入口：`pnpm collect:antpool-pow`
- 流水线目录：`runs/local-discovery/<run_id>/`
- 流程：只采集 `antpool_pow` 来源、跳过 X、跳过生产验收、生成 `raw-candidates.json`、`rejected-candidates.json`、`execution-checklist.md` 和 `pipeline-result.json`。
- 该任务必须保留项目名、币种符号、官方链接、挖矿奖励/活动说明、原帖链接和删除前文本快照。
- 该任务不得直接入库；所有候选仍必须经过 AI/智能体交叉核验，拿到可回读的项目官方来源和机会证据后，才允许由主流水线提交服务器。
- 如果 ANTPOOL 接口超时、返回 503、无候选或 `raw-candidates.json` 为空，本轮必须标记为失败或待核验，不能声明“已发现项目”。

`local-discovery-pipeline.mjs` 不会自行伪造 AI 审核。缺少 `ai-review.json` 时，本轮会标记为 `ai_review_required`，并写入拒绝清单；只有 Codex 自动化在本轮真实搜索和审核后写入 `ai-review.json`，流水线才会生成 `verified-input.json` 并提交服务器。

生产门禁：

- 公开来源日志、X 日志、AI 审核、画像核验、提交响应必须绑定同一个 `run_id`。
- 传入 `run_id` 后，候选合并只读取同一轮日志；旧日志、其他轮次日志和没有 `run_id` 的旧格式日志不得参与本轮入库。
- 提交前必须从环境变量或 `storage/local-x-collector.env` 读取 `DISCOVERY_INGEST_TOKEN`；缺失时状态为 `token_missing`，不得空 token 提交。
- 服务器 HTTP 200 不等于入库成功；只有 `accepted_count` 覆盖本轮 verified 数量、`rejected_count=0`，并且 accepted 决策返回 `project_id`、`candidate_id`、`analysis_id`，才算提交通过。
- 生产验收只能作为提交后的回读证明，不能掩盖本轮提交失败。

备用方案是 macOS `launchd`。如果项目位于 `~/Documents`，`launchd` 可能被 macOS 隐私权限拦截并返回 `Operation not permitted`；只有在授予相应文件访问权限后才建议启用。`launchd` 只能执行脚本门禁，不能替代 Codex 的 AI 审核；没有 `ai-review.json` 时会生成清单但不会提交项目。

```bash
bash scripts/install-local-x-collector-launchd.sh
```

`launchd` 安装后生成：

- `~/Library/LaunchAgents/com.crypto-radar.local-discovery.plist`
- 每 `7200` 秒执行一次。
- 运行入口：`scripts/run-local-discovery-pipeline.sh`
- 采集脚本：`scripts/local-x-collector.mjs`
- 状态文件：`storage/local-x-collector-state.json`
- 日志文件：`logs/local-x-collector.log`
- 流水线报告：`runs/local-discovery/<run_id>/pipeline-report.md`

卸载：

```bash
bash scripts/uninstall-local-x-collector-launchd.sh
```

可选配置写入 `storage/local-x-collector.env`，示例：

```bash
CRYPTO_RADAR_API_BASE_URL=http://YOUR_SERVER_IP:8010
CRYPTO_RADAR_WEB_BASE_URL=http://YOUR_SERVER_IP:3000
X_COLLECTOR_CDP_URL=http://127.0.0.1:9222
X_COLLECTOR_CHROME_PROFILE_DIR=storage/chrome-x-profile
X_COLLECTOR_QUERIES=crypto testnet airdrop,web3 testnet rewards,testnet incentive program,crypto points program,airdrop points campaign,web3 quest campaign,faucet testnet rewards,node testnet rewards,depin mining rewards,liquidity mining campaign,new coin mining rewards,pow mining rewards,proof of work mining launch,cpu pow mining,gpu pow mining,cpu mining new coin,gpu mining new coin,cpupow new coin,gpupow new coin,retrodrop campaign,加密 测试网 空投,web3 积分 活动,撸空投 测试网,挖矿 新币 活动,PoW 挖矿 新币,CPU 挖矿 新币,GPU 挖矿 新币
X_COLLECTOR_MAX_RESULTS=10
X_COLLECTOR_SCROLL_PAGES=4
X_COLLECTOR_SCROLL_WAIT_MS=1200
X_COLLECTOR_DRY_RUN=true
LOCAL_DISCOVERY_SUBMIT=false
LOCAL_DISCOVERY_SKIP_X=false
LOCAL_DISCOVERY_REQUIRE_INGEST=true
LOCAL_DISCOVERY_REQUIRE_X_READY=true
PUBLIC_DISCOVERY_SOURCES=airdrops_io,airdropalert,cryptorank_drophunting,dropstab,antpool_pow,bitcointalk_altcoins
PUBLIC_DISCOVERY_MAX_CANDIDATES=120
PUBLIC_DISCOVERY_BITCOINTALK_MAX_TOPIC_AGE_DAYS=3
```

本地流水线的行为边界：

- 只连接用户已经手动打开且已登录的普通 Chrome。
- 只打开 1 个 X 搜索页。
- 每轮 X 渠道默认在关键词搜索后采集首屏并继续滚动 `4` 屏，允许配置为 `3-5` 屏；每屏等待 `1200ms` 后合并 status URL 去重，最多抽取 10 条公开搜索结果。非 X 公开源默认使用 `airdrops_io,airdropalert,cryptorank_drophunting,dropstab,antpool_pow,bitcointalk_altcoins`，最多进入 120 个候选，并按来源轮询合并，避免单一来源挤占全部候选名额。`bitcointalk_altcoins` 采集 Bitcointalk 的 `Announcements (Altcoins)` 前几页，但必须进入主题页读取首帖发布时间，只保留首帖发布时间在最近 `3` 天内的主题；`ANN`、`RE-ANN`、`PRE-ANN` 视为新项目公告强信号，即使标题没有 mining 词也允许进入候选，标题含 CPU/GPU/PoW/algorithm/mining/hashrate 等词时才标为挖矿候选。论坛内容只能作为候选线索，后续必须由 AI 核验官网、代码、链参数、矿池和收益风险。DefiLlama、CoinGecko、GitHub Search、BITMAIN Support 不再默认启用，防止普通主网项目和技术资料污染机会库。
- 2026-06-23 实测：本机可访问 `https://bitcointalk.org/index.php?board=159.0`，服务器 `YOUR_SERVER_IP` 解析到 `243.185.187.39/2001::1` 后连接超时。因此 Bitcointalk 默认纳入本地 2 小时自动化任务；服务器端若单独运行该来源并返回 `public_discovery_failed`，不得把它解释为“无候选”，必须按网络不可达处理。
- 默认 `X_COLLECTOR_DRY_RUN=true`，只把候选项目名、公开 status URL、公开文本摘录写入本地日志。
- 默认 `LOCAL_DISCOVERY_SUBMIT=false`，launchd 只生成本地清单；Codex 定时自动化完成 AI 审核后才会以 `--submit` 提交服务器。
- 默认 `LOCAL_DISCOVERY_REQUIRE_INGEST=true`，因此 launchd 如果没有完成本轮入库和生产验收，会以非 0 退出，不能把“只生成清单/等待 AI 审核”误判为生产成功。
- 不读取 cookie、localStorage、私信、通知或账号设置。
- 不点赞、不关注、不转发、不评论、不发私信。
- 发现登录页、验证码、异常访问或账号风控文案时停止，并记录 `x_risk_or_login_required`。

服务器接收入口：

```text
POST /api/discovery/candidates
```

本地 X 候选不会直接进入项目库。Codex 本地自动化任务会读取 dry-run 候选，对每个候选搜索官网、文档、可信数据站或其他公开来源；只有拿到非 X 交叉验证证据后，才把 `X 证据 + 交叉验证证据` 一起提交给服务器。服务器对 X-only 候选标记为 `unverified` 并拒绝入库；对带非 X 可验证证据的候选才允许进入公开项目库。
