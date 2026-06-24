# 验证记录

## 2026-06-22 Task 3 数据模型与迁移

已执行：

```bash
cd services/api && python3 -m pytest app/tests/test_models_schema.py -q
```

结果：

```text
14 passed
```

已执行：

```bash
cd services/api && python3 -m pytest app/tests/test_mysql_migration_permissions.py -q
```

结果：

```text
1 skipped
```

跳过原因：本地未配置 `TEST_MYSQL_*` 测试库环境变量。该测试包含真实 MySQL 迁移和 app 用户权限验证，必须在 `YOUR_SERVER_IP` 上创建项目测试库后补跑。

补跑要求：

- 使用独立测试库，库名以 `test_` 开头或以 `_test` 结尾。
- 不得指向默认生产库名 `crypto_radar`。
- app 用户必须只能执行 DML，不能执行 `CREATE TABLE`、`ALTER TABLE`、`DROP TABLE`。
- `ALTER` 和 `DROP` 权限验证使用隔离 probe 表，不直接修改核心业务表。
- 迁移用户必须能执行 `alembic upgrade head`。

已执行：

```bash
cd services/api && python3 -m compileall app/models app/migrations
```

结果：通过。

## 2026-06-22 Task 6 手动扫描真实 MySQL 验证

已在 `YOUR_SERVER_IP` 上创建独立测试库 `test_crypto_radar` 和局域网测试用户，执行：

```bash
cd services/api
python3 -m pytest app/tests/test_scan_e2e_mysql.py app/tests/test_mysql_migration_permissions.py -q
```

结果：

```text
2 passed
```

结论：

- `POST /api/scans/manual` 可通过 API 触发同步扫描。
- 扫描结果真实写入 MySQL 的 `scan_runs`、`scan_observations`、`evidence_items`、`analyses`、`scores`、`score_components`、`opportunities`。
- app 测试用户可执行 DML，不能执行 `CREATE TABLE`、`ALTER TABLE`、`DROP TABLE`。

已执行：

```bash
git diff --check
```

结果：通过。

## 2026-06-22 生产 MySQL 初始化与部署前验证

目标 MySQL：

- 主机：`YOUR_SERVER_IP`
- 数据库：`crypto_radar`
- 应用账号：`crypto_radar_app`
- 迁移账号：`crypto_radar_migrator`

已执行：

- 创建/确认生产库 `crypto_radar`。
- 创建/重置项目专用账号 `crypto_radar_app` 和 `crypto_radar_migrator`。
- 为服务器本机连接授权：`'crypto_radar_app'@'YOUR_SERVER_IP'`、`'crypto_radar_app'@'localhost'`、`'crypto_radar_migrator'@'YOUR_SERVER_IP'`、`'crypto_radar_migrator'@'localhost'`。
- 为当前工作站验证连接授权：`'crypto_radar_app'@'192.168.31.166'`、`'crypto_radar_migrator'@'192.168.31.166'`。

授权摘要：

- `crypto_radar_app`：仅拥有 `crypto_radar` 库上的 `SELECT, INSERT, UPDATE, DELETE`。
- `crypto_radar_migrator`：拥有 `crypto_radar` 库上的 `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES`。
- 未使用 root 作为应用运行账号或迁移账号。

敏感信息处理：

- 真实密码未写入仓库。
- 真实生产环境文件仅保存在本机仓库外：`/tmp/crypto-radar-production.env`，权限 `0600`。
- 部署配置已拆分运行时环境文件和迁移环境文件，systemd API/Web 服务只加载运行时账号密码，不长期持有迁移账号密码。
- 尚未完成 root 账户安全收口验证；当前仍可从本机以 root 空密码连接 MySQL。部署前必须设置 root 密码或禁用远程 root 登录。

已执行生产库迁移：

```bash
set -a; . /tmp/crypto-radar-production.env; set +a
cd services/api
python3 -m alembic upgrade head
```

结果：

```text
Running upgrade  -> 0001_initial_schema, Initial MySQL schema.
```

已执行 API 生产库配置验证：

```bash
set -a; . /tmp/crypto-radar-production.env; set +a
cd services/api
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8010
curl -fsS http://127.0.0.1:8010/health
curl -fsS http://127.0.0.1:8010/api/projects
```

结果：

```text
/health: 200 OK
/api/projects: 200 OK
```

部署阻塞：

- SSH 到 `YOUR_SERVER_IP` 仍失败：`Permission denied (publickey,password)`。
- 因此当前已完成数据库侧生产准备和本机生产配置验证，但尚未能把 Web/API 文件安装到 `YOUR_SERVER_IP` 的 systemd 服务中。

## 2026-06-22 Task 10 Web UI V2 还原验证

实施范围：

- 按 `design/effects/image2-high-fidelity-v2/` 的 7 张效果图推进 Web 端公开页面。
- 覆盖路由：`/radar`、`/projects`、`/projects/monad-testnet`、`/opportunities`、`/analyze`、`/insights`、`/roi`。
- 新增 `/insights` 趋势洞察页。
- 公开页面不设置登录墙；保存、关注、个人配置等写入动作显示“保存需登录”或“关注需登录”。
- 分析入口明确浏览器自动化边界：不自动关注、不转发、不入群、不执行链上操作、仅读取公开页面内容。

已执行：

```bash
pnpm --filter @crypto-radar/web test
```

结果：

```text
Test Files  3 passed (3)
Tests  13 passed (13)
```

已执行：

```bash
pnpm --filter @crypto-radar/web lint
```

结果：ESLint 和 TypeScript 检查通过。

已执行：

```bash
pnpm --filter @crypto-radar/web build
```

结果：Next.js 构建通过，静态路由包含 `/insights`。

已执行：

```bash
pnpm --filter @crypto-radar/web test:e2e
```

结果：

```text
8 passed
```

Playwright 已通过 `webServer` 自动启动本地 Web，覆盖 7 个 V2 路由和移动端首页无横向溢出检查。

实现截图已生成：

```text
design/implementation-screenshots/task10/01-radar-home.png
design/implementation-screenshots/task10/02-project-library.png
design/implementation-screenshots/task10/03-project-detail.png
design/implementation-screenshots/task10/04-opportunities.png
design/implementation-screenshots/task10/05-analysis-entry.png
design/implementation-screenshots/task10/06-trend-insights.png
design/implementation-screenshots/task10/07-roi-review.png
```

截图尺寸：全部为 `1536x1024`。

已执行：

```bash
pnpm test
```

结果：根级测试通过；环境检查仍输出本机缺少 `mysql` CLI、SSH 到 `YOUR_SERVER_IP` 失败，但测试脚本对必需标签检查通过。

多智能体复审：

- 视觉/产品复审：PASS。
- 工程/验证复审：PASS。

## 2026-06-22 项目生命周期与反撸停止跟踪修复

问题：

- Monad 已进入主网阶段，但系统仍在公开页面、种子 API 数据和机会列表中展示为测试网任务。
- 分析服务只根据 `testnet`、`airdrop` 关键词生成机会，缺少主网上线后归档测试网机会、空投结算后停止跟踪反撸/负收益机会的规则。

修复：

- 新增 `tracking_policy` 领域规则，输出生命周期、机会状态、跟踪决策和停止原因。
- 分析服务在主网证据出现时不再继续输出 `testnet` 可执行机会，改为 `mainnet_ecosystem` 观察。
- 空投结算后如出现反撸、女巫过滤、失败或负收益，机会状态改为 `rejected`，跟踪决策为 `stop_tracking`。
- Monad 种子数据和 Web 高保真页面改为主网观察，旧测试网任务只保留归档复盘。
- 公开机会卡补充 `tracking_decision`、`lifecycle_stage`、`stop_reason`，避免 API 只能展示模糊 `status`。
- `/api/opportunities` 默认过滤 `rejected`、`expired`、`stop_tracking`、`archive` 机会，被反撸或过期机会不再进入公开机会列表。
- 默认确定性采集器不再伪造 `testnet airdrop` 文本，改为中性主网生态观察证据。
- 空投停止跟踪必须有结算、申领、分配或失败证据；单纯社区负面传闻只降为观察，不直接 `stop_tracking`。

已执行：

```bash
cd services/api
python3 -m pytest -q
```

结果：

```text
62 passed, 2 skipped
```

已执行：

```bash
cd services/api
python3 -m pytest app/tests/test_public_api.py app/tests/test_analysis_service.py app/tests/test_tracking_decision.py app/tests/test_scan_service.py -q
```

结果：

```text
18 passed
```

已执行：

```bash
pnpm --filter @crypto-radar/web test -- --run src/__tests__/page-fidelity.test.tsx
pnpm --filter @crypto-radar/web test
pnpm --filter @crypto-radar/web lint
pnpm --filter @crypto-radar/web build
```

结果：

```text
Test Files  3 passed (3)
Tests  13 passed (13)
ESLint 和 TypeScript 检查通过
Next.js 构建通过
```

多智能体复审：

- 产品/风控复审：首次 FAIL，指出默认采集器伪造 `testnet airdrop`、反撸停止跟踪缺少结算证据、公开机会列表未隔离停止跟踪机会。已按意见修复并补测试。
- 工程/测试复审：首次 FAIL，指出 `tracking_decision/lifecycle_stage/stop_reason` 未贯穿到公开机会卡。已按意见修复并补测试。

## 2026-06-22 系统级数据真实性约束

新增：

- 根目录 `AGENTS.md`：约束整个仓库的数据真实性、验证状态、自动化采集门禁、页面展示和测试要求。
- `docs/operations/data-verification-policy.md`：定义 `unverified`、`verified`、`stale`、`conflicting`、`rejected` 状态，说明自动化验证来源优先级和门禁。

核心要求：

- 所有进入 API、数据库、页面、评分、机会列表、ROI 复盘或风险提示的数据都必须有验证状态或等价信息。
- 未验证必须标记“未验证”，已验证才能标记“已验证通过”。
- 主网/测试网、空投、反撸、负收益等高风险事实不得仅靠关键词判断。
- 默认采集器、mock、seed、demo 不得伪造成真实生产数据。

已执行：

```bash
git diff --check
```

结果：通过。

## 2026-06-22 清空未验证项目与自动发现任务骨架

背景：

- 当前系统中的项目、机会、ROI 与 Web 高保真列表主要来自 seed/mock/static 数据，没有真实来源验证。
- 根据根目录 `AGENTS.md`，未验证数据不得作为真实项目展示。

修复：

- 清空公开 seed 项目、机会、证据、评分和 ROI fallback。
- Web 页面中的静态项目名、机会名、收益数字全部改为空态，不再伪装成真实项目数据。
- `GET /api/projects` 在没有已验证自动发现结果时返回空列表。
- `GET /api/opportunities` 只返回已验证项目下仍可跟踪的机会。
- 手动扫描仍可写入扫描流水线，但不会直接发布到公开项目库。
- 新增 `POST /api/discovery/run` 手动发现任务入口；脚本只输出候选，AI verifier 决定真实性、阶段和是否继续挖掘。
- 新增 discovery 单元测试，覆盖“脚本候选未验证则拒绝”和“AI 核实通过才进入项目库”。

已执行：

```bash
cd services/api
python3 -m pytest -q
```

结果：

```text
66 passed, 2 skipped
```

已执行：

```bash
pnpm --filter @crypto-radar/web test
pnpm --filter @crypto-radar/web lint
pnpm --filter @crypto-radar/web build
```

结果：

```text
Test Files  3 passed (3)
Tests  13 passed (13)
ESLint 和 TypeScript 检查通过
Next.js 构建通过
```

## 2026-06-22 自动发现调度器

修复：

- 新增进程内 `DiscoveryScheduler`，API 服务启动后自动运行发现任务。
- 默认配置：
  - `DISCOVERY_AUTO_ENABLED=true`
  - `DISCOVERY_INTERVAL_SECONDS=7200`
  - `DISCOVERY_INITIAL_DELAY_SECONDS=10`
- 新增 `GET /api/discovery/status`，可查看是否启用、运行状态、间隔、运行次数、上次结果和下次运行时间。
- 保留 `POST /api/discovery/run` 作为手动补跑入口。
- 调度器只调用 `DiscoveryService.run_once()`；脚本候选仍必须经过 AI verifier 核实，未验证项目不会进入公开项目库。

已执行：

```bash
cd services/api
python3 -m pytest -q
```

结果：

```text
69 passed, 2 skipped
```

已执行：

```bash
pnpm --filter @crypto-radar/web test
pnpm --filter @crypto-radar/web lint
pnpm --filter @crypto-radar/web build
```

结果：

```text
Test Files  3 passed (3)
Tests  13 passed (13)
ESLint 和 TypeScript 检查通过
Next.js 构建通过
```

策略文档：

- `docs/operations/project-lifecycle-policy.md`

复审备注：

- 当前已覆盖 V2 7 张效果图的核心结构、路由和截图资产。
- `apps/web/scripts/compare-screenshot.mjs` 已切换到 V2 7 图映射，但仍不是实际像素差异比较脚本；后续如要把“1:1”提升为自动像素门禁，需要补强真实图像差异计算。

## 2026-06-22 部署重试

已执行：

```bash
ssh -o BatchMode=yes -o ConnectTimeout=5 luweiming@YOUR_SERVER_IP 'hostname && pwd'
```

结果：

```text
luweiming@YOUR_SERVER_IP: Permission denied (publickey,password).
```

已执行：

```bash
mysql --version
```

结果：

```text
zsh:1: command not found: mysql
```

已执行端口探测：

```bash
nc -vz -G 3 YOUR_SERVER_IP 22
nc -vz -G 3 YOUR_SERVER_IP 3306
nc -vz -G 3 YOUR_SERVER_IP 3000
nc -vz -G 3 YOUR_SERVER_IP 8000
```

结果：

```text
22/tcp: succeeded
3306/tcp: succeeded
3000/tcp: Connection refused
8000/tcp: Connection refused
```

当前部署状态：

- Web UI V2 代码、部署脚本和 systemd 配置均已在本地仓库完成。
- 仍无法通过 SSH 登录 `YOUR_SERVER_IP`，因此不能执行 `/opt/crypto-radar` 文件同步、systemd 安装、服务启动和远端健康检查。
- `YOUR_SERVER_IP:3000` 和 `YOUR_SERVER_IP:8000` 当前未监听，说明 Web/API 尚未在目标服务器启动。
- MySQL root 空密码远程可连的问题此前已确认；该安全收口属于真实数据库账号高风险变更，仍需用户明确授权后才能设置 root 密码或禁用远程 root 登录。

## 2026-06-22 root SSH 部署完成

用户确认应使用 root 登录 Ubuntu 服务器后，已执行：

```bash
ssh root@YOUR_SERVER_IP 'hostname && id && lsb_release -a'
```

结果：

```text
ubuntu22
uid=0(root) gid=0(root) groups=0(root)
Ubuntu 22.04.5 LTS
```

服务器准备：

- 安装 Node.js `v22.23.0`，满足项目 `pnpm@11.8.0` 要求。
- 使用服务器已有 `python3.11` / `python3.11-venv` 创建 API 虚拟环境。
- 创建低权限部署用户 `crypto-radar-deploy`。
- 创建服务运行用户 `crypto-radar`。
- 项目同步到 `/opt/crypto-radar`。
- 生产环境文件写入 `/etc/crypto-radar/crypto-radar-runtime.env` 和 `/etc/crypto-radar/crypto-radar-migration.env`，权限 `0600`，真实密码未写入仓库。

部署脚本修复：

- `corepack enable` 改为 root 执行，依赖安装和构建仍由 `crypto-radar-deploy` 执行。
- API venv 改用 `PYTHON_BIN=python3.11`，并用 `venv --clear` 避免复用 Python 3.10 venv。
- Alembic 迁移改为在 `services/api` 工作目录执行。
- Web systemd 改为直接执行 `node node_modules/next/dist/bin/next start`，避免生产运行期依赖 Corepack/pnpm 缓存。

端口调整：

- 服务器已有 gunicorn 占用 `127.0.0.1:8000`。
- 本项目 API 实际使用 `API_PORT=8010`。
- Web 使用 `WEB_PORT=3000`。

已执行部署：

```bash
ssh root@YOUR_SERVER_IP 'cd /opt/crypto-radar; DEPLOY_USER=crypto-radar-deploy bash infra/deploy/deploy-local.sh'
```

结果：

- `pnpm install --frozen-lockfile` 通过。
- `pnpm --filter @crypto-radar/web build` 通过。
- API Python 依赖安装通过。
- Alembic 生产库迁移通过。
- `crypto-radar-api.service` 和 `crypto-radar-web.service` 已启用并启动。

systemd 延迟验证：

```bash
systemctl is-active crypto-radar-api.service crypto-radar-web.service
ss -ltnp | grep -E ':(3000|8010|8000)'
```

结果：

```text
active
active
0.0.0.0:8010  uvicorn
0.0.0.0:3000  next-server
127.0.0.1:8000  服务器既有 gunicorn 服务
```

服务器本机健康检查：

```bash
curl -fsS http://127.0.0.1:8010/health
curl -fsS http://127.0.0.1:8010/api/projects
curl -fsS http://127.0.0.1:3000/radar
```

结果：

```text
/health: 200 OK
/api/projects: 200 OK
/radar: 200 OK
```

局域网健康检查：

```bash
curl -fsS http://YOUR_SERVER_IP:8010/health
curl -fsS http://YOUR_SERVER_IP:3000/radar
```

结果：

```text
/health: 200 OK
/radar: 200 OK
```

当前可访问地址：

- Web：`http://YOUR_SERVER_IP:3000/radar`
- API：`http://YOUR_SERVER_IP:8010/health`

剩余生产安全事项：

- MySQL root 空密码远程可连的问题此前已确认；该安全收口属于真实数据库账号高风险变更，仍需用户明确授权后才能设置 root 密码或禁用远程 root 登录。

## 2026-06-22 本地优先发现链路生产验收

部署修正：

- Web systemd 使用 `node node_modules/next/dist/bin/next start`，不再依赖运行期 Corepack/pnpm 缓存。
- 部署 env 校验只输出 `ENV_OK`，不输出密码或 token。
- Alembic 迁移通过 `infra/deploy/run_migrations.py` 执行，密钥只进入子进程环境变量，不进入 argv，不经过 shell `source`。
- 部署脚本增加部署后门禁：`/health`、`/radar`、`/api/discovery/run=403`、`/api/discovery/status.enabled=false`。

上线前验证：

- `python3 -m pytest -q`：`108 passed, 11 skipped`
- 远程 MySQL 临时库集成：`10 passed`，临时库已清理。
- `pnpm test`：前端 `4 files / 18 tests passed`
- `pnpm --filter @crypto-radar/web build`：通过，`/projects` 为动态页面。
- `node --test scripts/local-verified-discovery.test.mjs`：`6 passed`
- 多轮只读复审：数据库追溯 PASS，部署安全 PASS。

生产回读：

- `systemctl is-active crypto-radar-api.service crypto-radar-web.service`：`active / active`
- `GET http://YOUR_SERVER_IP:8010/health`：`200`
- `GET http://YOUR_SERVER_IP:8010/api/discovery/status`：`enabled=false`
- `POST http://YOUR_SERVER_IP:8010/api/discovery/run`：`403`
- `GET http://YOUR_SERVER_IP:3000/projects`：`200`

真实项目入库：

- `MegaETH` 已通过官网和官方文档服务器回读核验。
- `projects.id=1`，`verification_status=verified`，`freshness_status=fresh`，`tracking_decision=watch`。
- `project_candidates.id=1` 已关联 `project_id=1`。
- `analyses.id=1` 已关联 `project_id=1` 与 `candidate_id=1`，`review_status=agent_reviewed`。
- `/api/projects` 返回 `MegaETH`，前端 `/projects` 页面包含 `MegaETH`。

生产拒收：

- 无 token：`401`
- 缺少本地 AI/智能体核验审计：`422`
- 假 URL：`source_verification_failed`，未入项目库。
- X-only：`x_only`，未入项目库。
