# 数据库迁移

Alembic 从 `app.core.config.Settings.migration_database_url` 读取迁移连接串。

迁移用户必须使用 `MYSQL_MIGRATION_USER=crypto_radar_migrator`，不得使用 `root` 或运行时应用用户。当前任务只建立迁移基础结构，暂不包含模型迁移文件。
