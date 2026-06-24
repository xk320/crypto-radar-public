# Task 2 TDD 验证记录

## RED

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_config.py -q
```

结果：失败，`4 failed`。失败原因是 `Settings` 尚未提供 `mysql_host`、`runtime_database_url` 和 `migration_database_url`，证明测试先于配置实现生效。

## GREEN

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_config.py -q
```

结果：通过，`4 passed`。

## 脚本验证

命令：

```bash
bash infra/mysql/render-init-sql.sh
APP_HOST=YOUR_SERVER_IP APP_PASSWORD=example MIGRATOR_PASSWORD=example bash infra/mysql/render-init-sql.sh
```

结果：

- 缺少 `APP_PASSWORD` / `MIGRATOR_PASSWORD` / `APP_HOST` 时失败，示例输出：`render-init-sql: APP_PASSWORD must not be empty`。
- `APP_HOST=%` 时失败，示例输出：`render-init-sql: APP_HOST must not be %`。
- 设置 `APP_HOST=YOUR_SERVER_IP APP_PASSWORD=example MIGRATOR_PASSWORD=example` 时成功输出初始化 SQL。
- 使用 `grep -n '\${'` 扫描成功渲染输出，未发现未替换占位符。

## 评审后修复验证

规格与安全评审发现以下问题：

- `crypto_radar_migrator` 权限过宽。
- 数据库排序规则不是 `utf8mb4_0900_ai_ci`。
- 初始化脚本允许 `APP_USER=root`、`MIGRATOR_USER=root` 和 MySQL host 通配符。
- `database.py` 在无数据库密码时导入会失败。

修复后命令：

```bash
cd services/api
python3 -m pytest app/tests/test_config.py -q
```

结果：通过，`10 passed`。

额外验证：

```bash
APP_HOST=YOUR_SERVER_IP APP_PASSWORD=example MIGRATOR_PASSWORD=example bash infra/mysql/render-init-sql.sh
APP_HOST='192.168.31.%' APP_PASSWORD=example MIGRATOR_PASSWORD=example bash infra/mysql/render-init-sql.sh
```

结果：

- 正常渲染 SQL 使用 `utf8mb4_0900_ai_ci`。
- 迁移账号只获得显式列出的库内权限。
- 通配 host 被拒绝。
