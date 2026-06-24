# 任务 3 测试驱动开发记录

## 范围

Task 3 实现 MySQL 数据模型层和首个 Alembic 迁移，覆盖以下 15 张核心表：

- `projects`
- `project_candidates`
- `sources`
- `project_sources`
- `project_assets`
- `scan_runs`
- `scan_observations`
- `evidence_items`
- `analyses`
- `scores`
- `score_components`
- `opportunities`
- `action_items`
- `roi_records`
- `risk_assessments`

## RED

命令：

```bash
cd services/api && python3 -m pytest app/tests/test_models_schema.py -q
```

结果：

```text
ERROR app/tests/test_models_schema.py
ModuleNotFoundError: No module named 'app.models'
1 error
```

原因：先写了 schema 测试，当时 SQLAlchemy 模型包还不存在。

## GREEN

命令：

```bash
cd services/api && python3 -m pytest app/tests/test_models_schema.py -q
```

结果：

```text
14 passed
```

模型元数据现在验证了：

- 15 张核心表均已注册。
- 所有核心表使用 `BIGINT UNSIGNED AUTO_INCREMENT` 主键。
- 所有核心表包含 `DATETIME(3)` 的 `created_at` 和 `updated_at`。
- `updated_at` 的 MySQL DDL 包含 `ON UPDATE CURRENT_TIMESTAMP(3)`。
- 所有表显式声明 `InnoDB`、`utf8mb4`、`utf8mb4_0900_ai_ci` 和 `ROW_FORMAT=DYNAMIC`。
- 关键唯一约束、必要索引、`CHAR(64) ascii_bin` hash 字段、金额/评分 decimal 精度均已覆盖。
- `scan_observations` 包含 raw 归属 CHECK 和 `scan_run_id + content_hash` 去重约束。
- `evidence_items.candidate_id` 支持候选项目阶段的证据追溯。

## MySQL 权限测试

命令：

```bash
cd services/api && python3 -m pytest app/tests/test_mysql_migration_permissions.py -q
```

本机未配置测试 MySQL 时的结果：

```text
1 skipped
```

服务器验证必须补跑以下环境变量：

- `TEST_MYSQL_HOST`
- `TEST_MYSQL_PORT`，可选，默认 `3306`
- `TEST_MYSQL_DATABASE`
- `TEST_MYSQL_APP_USER`
- `TEST_MYSQL_APP_PASSWORD`
- `TEST_MYSQL_MIGRATION_USER`
- `TEST_MYSQL_MIGRATION_PASSWORD`

安全护栏：

- `TEST_MYSQL_DATABASE` 必须以 `test_` 开头或以 `_test` 结尾。
- 如使用其他一次性隔离库，必须显式设置 `TEST_MYSQL_ALLOW_MUTATION=1`。
- 测试拒绝对默认生产库名 `crypto_radar` 执行可变更验证。

配置测试库后，测试会验证：

- 迁移用户可以执行 `alembic current` 和 `alembic upgrade head`。
- 迁移后 revision 包含 `0001_initial_schema`。
- app 用户可以对 `projects` 执行 `SELECT/INSERT/UPDATE/DELETE`。
- 迁移用户创建隔离 probe 表后，app 用户执行 `CREATE TABLE`、`ALTER TABLE` 和 `DROP TABLE` 必须以 MySQL 权限拒绝错误失败。
- `ALTER` 和 `DROP` 不作用于核心业务表，避免失败测试污染 `projects` 等核心表。

## 迁移策略

`0001_initial_schema` 是正向迁移。`downgrade()` 会抛出 `NotImplementedError`，避免 MVP 阶段要求应用用户或常规迁移路径具备 `DROP` 权限。
