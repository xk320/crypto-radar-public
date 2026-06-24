# 任务 6 测试驱动开发记录

## 范围

任务 6 实现手动扫描入口和同步扫描闭环。当前没有启用后台任务，也没有连接真实 X/Twitter 自动化；扫描使用确定性网页来源连接器。服务支持进程内仓库用于快速单元测试，也支持 SQLAlchemy/MySQL 仓库用于真实写入验证。

新增接口：

- `POST /api/scans/manual`

新增模块：

- `app/services/scan_service.py`
- `app/connectors/base.py`
- `app/connectors/web_source.py`
- `app/api/scans.py`

## RED

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_scan_service.py app/tests/test_scan_e2e.py -q
```

结果：

```text
ModuleNotFoundError: No module named 'app.services.scan_service'
```

原因：先写了 scan service 和端到端测试，当时扫描服务、连接器和路由还不存在。

## GREEN

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_scan_service.py app/tests/test_scan_e2e.py -q
```

结果：

```text
4 passed
```

覆盖点：

- 只使用 `query_text`、`entry_url`、`scan_type` 三个字段生成稳定 SHA256 `idempotency_key`，采用结构化 JSON 编码避免裸字符串拼接碰撞。
- 相同输入重复触发不会重复创建 scan_run。
- 手动扫描写入 scan_runs、scan_observations、evidence_items、analyses、scores、score_components、opportunities。
- scan_run 创建后先处于 `running`，所有产物写入后才标记为 `completed`；异常时标记为 `failed`。
- `POST /api/scans/manual` 返回 `scan_run_id` 和 `status=completed`。
- 扫描出的非 seed 项目可被 `GET /api/projects` 读取。
- 扫描出的非 seed 机会可被 `GET /api/opportunities` 读取。
- 公开项目列表对同一 slug 去重，优先展示扫描结果；详情、证据和评分也优先读取扫描结果，避免 seed/scanned 混淆。

## 真实 MySQL 验证

已在 `YOUR_SERVER_IP` 上创建独立测试库 `test_crypto_radar` 和局域网测试用户，执行：

```bash
cd services/api
python3 -m pytest app/tests/test_scan_e2e_mysql.py app/tests/test_mysql_migration_permissions.py -q
```

结果：

```text
2 passed
```

验证内容：

- `POST /api/scans/manual` 通过 API 触发扫描。
- SQLAlchemy/MySQL 仓库真实写入 `scan_runs`。
- 数据库中存在对应 `scan_observations`、`evidence_items`、`analyses`、`scores`、`score_components`、`opportunities`。
- app 用户权限测试同步通过，确认 app 用户不能执行 `CREATE TABLE`、`ALTER TABLE`、`DROP TABLE`。

## 全量验证

命令：

```bash
cd services/api && python3 -m pytest app/tests -q
```

结果：

```text
45 passed, 2 skipped
```

跳过项是默认本地环境未配置 `TEST_MYSQL_*` 时的真实 MySQL 迁移权限测试和扫描 e2e 测试；上面的真实 MySQL 验证已单独补跑通过。
