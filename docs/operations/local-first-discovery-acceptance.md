# 本地优先发现入库验收记录

## 1. 目标

将 CryptoRadar 调整为生产可运行的本地优先发现链路：

```text
本地采集 -> 本地公开搜索核验 -> 本地 AI/智能体审计 -> 执行清单 -> 服务器门禁 -> MySQL 入库 -> 公开展示
```

正式服务器 `YOUR_SERVER_IP` 只做 API、MySQL 持久化、门禁、展示和已入库数据处理。

## 2. 设计与方案评审

- 设计评审：
  - 首轮：产品 FAIL、工程 FAIL、数据真实性 FAIL。
  - 二轮：产品 PASS、工程 PASS、数据真实性 FAIL。
  - 三轮：数据真实性 PASS。
- 实施方案评审：
  - 首轮：产品 PASS、工程 FAIL、数据真实性 FAIL。
  - 二轮：产品 PASS、数据真实性 PASS、工程 FAIL。
  - 三轮工程复审：PASS。

结论：设计与实施方案已通过多维评审，审计基线提交为 `408b997 docs: approve local-first discovery plan`。

## 3. 已执行测试

截至 2026-06-22 19:12，本轮上线前后已执行：

- `python3 -m pytest -q`
  - 结果：`108 passed, 11 skipped`
  - 说明：默认本地环境未配置 `TEST_MYSQL_*` 时仍会跳过真实 MySQL 集成测试；真实 MySQL 已通过独立临时库验证。
- 真实 MySQL 集成测试
  - 测试库：临时库 `test_crypto_radar_820f2272`，已在测试后清理。
  - 命令：`python3 -m pytest services/api/app/tests/test_discovery_ingest_mysql.py services/api/app/tests/test_discovery_api_mysql.py services/api/app/tests/test_scan_e2e_mysql.py -q`
  - 结果：`10 passed`
  - 覆盖：迁移执行、discovery 入库幂等、legacy 项目级审计回填、candidate-only 审计晋升、accepted 后 rejected 重试不污染项目审计、拒绝候选审计不创建公开项目、默认服务器门禁拒绝 fake URL、`/api/discovery/candidates` token 入库、`/api/projects` 从 MySQL 回读已核验项目、旧 scan 写库但未验证项目不进入公开列表。
- `pnpm test`
  - 结果：通过，前端 Vitest `4 files passed / 18 tests passed`。
  - 环境检查提示：本机缺少 `mysql` 客户端；历史命令曾使用错误用户 `luweiming@YOUR_SERVER_IP` 导致 SSH 失败，后续部署必须使用用户明确要求的 `root@YOUR_SERVER_IP`。
- `node --test scripts/local-verified-discovery.test.mjs`
  - 结果：`6 passed`。
  - 覆盖：本地执行清单、X-only 拒绝、verified input 不伪造证据、不自动补写缺失 `captured_at`、服务器响应记录、服务器返回的 `project_id` / `candidate_id` / `analysis_id` 可追溯展示。
- `pnpm build`
  - 结果：Next.js production build 通过；`/projects` 为动态服务端页面，会从 API 读取真实项目库。
- 部署安全测试
  - `python3 -m pytest services/api/app/tests/test_deploy_env.py -q`
  - 结果：`7 passed`
  - 覆盖：部署 env 不输出密钥、拒绝 `DISCOVERY_AUTO_ENABLED=true`、迁移 runner 不把密钥放进 argv、相对 `api_dir` 正确解析、部署脚本不 `source` secret env 文件。

## 4. 阻塞评审修复记录

本轮工程/数据真实性复评曾给出 FAIL，已按阻塞项修复：

- 部署脚本允许并强校验 `DISCOVERY_INGEST_TOKEN`，token 不能为空、不能是 `change-me`、长度不能少于 32 位。
- 服务端 discovery scheduler 已硬禁用，不再受 `DISCOVERY_AUTO_ENABLED=true` 误配置影响。
- 迁移在增加唯一约束前执行重复数据 preflight；发现正式库已有重复候选指纹或重复证据 hash 时中止迁移。
- 服务器默认门禁不再信任提交方自报 `access_status=accessible`；非 X 来源必须由服务器回读 URL 并匹配证据摘录，否则拒绝为 `source_verification_failed`。
- 缺失 `captured_at` 不再自动补为当前时间；服务器门禁会按 `incomplete_evidence` 拒绝。
- 前端公开页面移除静态假 KPI、`Example Project`、示例评分、示例证据和假复盘数量；无真实数据时只显示空态。
- 前端 `/projects` 已改为服务端读取 `/api/projects`，真实入库项目可在公开页面展示；API 不可用时显示错误空态而不是假数据。
- 服务端 URL 回读禁用自动重定向，避免公开 URL 302 到内网造成 SSRF；特殊事实判断必须在服务器回读来源并匹配摘录后才生效。
- 雷达首页、机会中心、ROI 复盘不再使用静态 KPI 数字、Donut 图形或固定日期；无真实数据时只显示文字空态。
- 代码层最终复评：产品/工程/数据真实性阻塞项已清空，结论 PASS。
- 上线前追加多轮只读复审：
  - 数据追溯复审曾发现 accepted analysis 与唯一约束不一致、晋升审计字段不刷新、accepted 后 rejected 可能污染项目审计；均已修复并补 MySQL 测试。
  - 部署安全复审曾发现密钥进入 argv、`source` env 有 shell 注入风险、部署后门禁不足、新 helper 未纳入 git 跟踪；均已修复并复审 PASS。

## 5. 自动化任务

- 配置文件：`~/.codex/automations/cryptoradar-x/automation.toml`
- 频率：`FREQ=HOURLY;INTERVAL=2`
- 状态：`ACTIVE`
- 当前 prompt 已要求：
  - 先执行无需登录、无需浏览器的公开来源发现：Airdrops.io（latest、speculative、confirmed、hot）、AirdropAlert airdrops 归档、CryptoRank Drop Hunting、DropsTab activities、ANTPOOL PoW 社区资讯。
  - DefiLlama、CoinGecko、GitHub Search、BITMAIN Support 只保留为显式配置来源，不再进入默认发现链路，避免普通主网项目、市场热度项目、第三方脚本仓库和矿机规格页污染空投/测试网/新挖矿项目库。
  - 再执行本地 X dry-run；X 失败只记录渠道失败，不中断整轮公开来源候选处理。
  - 每轮生成 `runs/local-discovery/<run_id>/`。
  - 合并 `logs/local-x-collector.log` 与 `logs/local-public-source-discovery.log`。
  - 非 X 公开搜索核验。
  - 写入 `verification_audit`。
  - 缺证据、X-only、冲突、过期、旧测试网、空投传闻负面均拒绝。
  - 通过 `DISCOVERY_INGEST_TOKEN` 环境变量提交服务器，不写入 token 明文。

2026-06-22 追加修复：

- 原实现错误地把 X 作为总入口；当 `chrome_cdp_unavailable` 时整轮候选为 0。
- 已新增 `scripts/local-public-source-discovery.mjs`，公开来源不依赖浏览器自动化；默认来源聚焦 Airdrops.io、AirdropAlert、CryptoRank Drop Hunting、DropsTab activities 和 ANTPOOL PoW 社区资讯。Airdrops.io 会读取 `latest`、`speculative`、`confirmed`、`hot` 页面，提取 ongoing/confirmed/testnet/quest/points/airdrop 等机会卡片；AirdropAlert 会读取 airdrops 归档前 `10` 页，提取 active/new/potential/verified 项目卡片；CryptoRank Drop Hunting 会读取服务端渲染的 drophunting 列表，提取 potential/confirmed/verification/reward_available 状态下的 testnet、points、staking、role、social 等机会；ANTPOOL PoW 社区资讯会读取 `https://www.antpool.com/powCommunity` 对应的 `https://www.antpool.com/wp-json/wp/v2/posts` 新帖，提取项目名、币种符号、官方链接、挖矿奖励/活动说明、原帖链接和删除前文本快照。所有来源仍必须经过 AI/智能体核验和项目官方来源交叉验证后才能入库。
- 已新增测试覆盖“X/CDP 不可用但公开来源候选继续进入 raw-candidates.json”。
- 已执行真实 dry-run：
  - `PUBLIC_DISCOVERY_MAX_CANDIDATES=8 node scripts/local-public-source-discovery.mjs`
  - 结果：`status=dry_run`，公开来源候选 `8` 个。
  - 合并清单：`runs/local-discovery/multi-20260622T141614Z/execution-checklist.md`
  - 清单结果：`X/CDP 状态=chrome_cdp_unavailable`，`公开来源状态=dry_run`，`公开来源候选数量=8`，`候选数量=8`。
  - 本轮未写 `verified-input.json`，所以 8 个候选均按 `unverified` 拒绝，未提交服务器、未入项目库。

2026-06-23 追加修复：

- 用户指出比特大陆体系内存在会发布新币/新挖矿项目、官方链接和挖矿奖励说明的短生命周期帖子源，不能只依赖 2 小时全量发现。
- 已定位 ANTPOOL PoW 社区资讯模块：页面入口 `https://www.antpool.com/powCommunity`，前端调用 `https://www.antpool.com/wp-json/wp/v2/posts`。
- 已新增高频本地自动化配置：`~/.codex/automations/cryptoradar-antpool-pow/automation.toml`。
- 高频任务频率：`FREQ=MINUTELY;INTERVAL=5`。
- 高频任务入口：`pnpm collect:antpool-pow`，实际调用 `scripts/local-discovery-pipeline.mjs --skip-x --skip-production-acceptance`，只采集 `antpool_pow` 来源。
- 每轮仍生成 `runs/local-discovery/<run_id>/pipeline-result.json`、`raw-candidates.json`、`rejected-candidates.json` 和 `execution-checklist.md`，所以 ANTPOOL 候选不会停留在孤立日志里。
- 所有 ANTPOOL PoW 社区来源默认为 `candidate_only`，即使帖子包含官方链接和奖励说明，也只能进入 AI/智能体待核验流程；未完成项目真实性、生命周期、链/网络、机会证据和风险核验前不得入库。
- 默认公开发现源已调整为 `airdrops_io,airdropalert,cryptorank_drophunting,dropstab,antpool_pow,bitcointalk_altcoins`，候选池默认上限为 `120`。其中 `bitcointalk_altcoins` 监控 Bitcointalk `Announcements (Altcoins)`，必须进入主题页读取首帖发布时间，只保留最近 `3` 天内创建的主题，避免多年老帖因为最近回复被误判为新项目；`ANN`、`RE-ANN`、`PRE-ANN` 视为新项目公告强信号，标题含 CPU/GPU/PoW/algorithm/mining/hashrate 等词时再标为挖矿候选。论坛帖只能作为候选证据，后续必须由 AI 核验官网、代码、链参数、矿池和收益风险，不能直接入项目库。GitHub Search、BITMAIN Support、DefiLlama、CoinGecko 的采集器仍保留，但必须通过 `PUBLIC_DISCOVERY_SOURCES` 显式启用，且结果只能作为候选证据，不能直接入项目库。

## 6. 生产部署与真实入库验收

正式服务器：`root@YOUR_SERVER_IP`

部署命令：

```bash
rsync -az --delete ... ./ root@YOUR_SERVER_IP:/opt/crypto-radar/
ssh root@YOUR_SERVER_IP 'cd /opt/crypto-radar && DEPLOY_USER=crypto-radar-deploy bash infra/deploy/deploy-local.sh'
```

部署结果：

- `crypto-radar-api.service`：`active`
- `crypto-radar-web.service`：`active`
- `GET http://YOUR_SERVER_IP:8010/health`：`200`
- `GET http://YOUR_SERVER_IP:8010/api/discovery/status`：`enabled=false`
- `POST http://YOUR_SERVER_IP:8010/api/discovery/run`：`403`
- `GET http://YOUR_SERVER_IP:3000/projects`：`200`

真实项目端到端入库：

- 项目：`MegaETH`
- 入库 run_id：`local-20260622T104320Z`
- 核验证据：
  - `https://www.megaeth.com/`
  - `https://docs.megaeth.com/`
- 服务器回读：两个官方来源均可由服务器回读并匹配摘录。
- 入库结果：`accepted_count=1`
- MySQL 记录：
  - `projects.id=1`，`slug=megaeth`，`verification_status=verified`，`freshness_status=fresh`，`tracking_decision=watch`
  - `project_candidates.id=1`，`project_id=1`，`decision_status=verified`
  - `analyses.id=1`，`project_id=1`，`candidate_id=1`，`review_status=agent_reviewed`
- API 回读：`GET /api/projects` 返回 `MegaETH`，`total=1`
- 前端回读：`GET /projects` HTML 包含 `MegaETH`，不再显示“暂无已验证项目”。

生产拒收验收：

- 无 token 提交：`401`
- 缺少本地 AI/智能体核验审计：`422`，未入项目库。
- 假 URL：`source_verification_failed`，只写候选与审计，未入项目库。
- X-only：`x_only`，只写候选与审计，未入项目库。
- 拒收用例 DB 检查：`projects` 中 `Fake Reject%` / `X Only Reject%` / `Missing Contract%` 数量为 `0`。

## 7. 上线前硬门禁

本轮已满足：

- MySQL 集成测试在真实测试库通过。
- 至少 1 个真实项目通过搜索核验后入库：`MegaETH`。
- 执行清单、payload、服务器响应、DB 记录和公开 API 回读证据完整。
- 生产环境 `DISCOVERY_AUTO_ENABLED=false`。
- 生产环境 `DISCOVERY_INGEST_TOKEN` 已配置，且未写入仓库。
- 服务重启后项目和证据仍存在。
- 多智能体实施验收 PASS，阻塞项为零。

仍需后续治理但不阻塞本轮交付：

- 本机缺少 `mysql` 客户端，当前真实 MySQL 集成通过 Python/PyMySQL 与服务器 root shell 完成。
- MySQL root 空密码和远程可连问题属于高风险数据库安全收口，需单独授权后处理。
