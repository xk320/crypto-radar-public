# MySQL 初始化

本目录保存 Crypto Radar 的 MySQL 初始化模板。初始化阶段可以临时使用 root 空密码进入目标 MySQL，但只允许用于一次性创建数据库和专用账号；初始化完成后必须立即设置 root 密码，或禁用远程 root 登录。

应用运行和数据库迁移都不得使用 root：

- 运行时账号：`crypto_radar_app`
- 迁移账号：`crypto_radar_migrator`
- 默认数据库：`crypto_radar`

## 渲染初始化 SQL

密码只能通过环境变量传入，脚本只把渲染后的 SQL 输出到 stdout，不会把真实密码写入仓库。

```bash
APP_HOST=YOUR_SERVER_IP \
APP_PASSWORD='<runtime-password>' \
MIGRATOR_PASSWORD='<migration-password>' \
bash infra/mysql/render-init-sql.sh > /tmp/crypto-radar-init.sql
```

`APP_HOST` 必须显式设置，且不允许使用 `%`。`APP_PASSWORD` 和 `MIGRATOR_PASSWORD` 不能为空。

可选变量：

- `MYSQL_DATABASE`，默认 `crypto_radar`
- `APP_USER`，默认 `crypto_radar_app`
- `MIGRATOR_USER`，默认 `crypto_radar_migrator`

## 初始化后验证

初始化完成后必须执行 `infra/mysql/verify-grants.sql.template` 中的 `SHOW GRANTS` 和 root 账户查询，确认：

- `crypto_radar_app` 只拥有应用运行所需权限。
- `crypto_radar_migrator` 拥有迁移所需权限。
- root 账户已设置密码或禁用远程登录。

验证摘要必须写入 `docs/operations/verification.md`，包括执行时间、目标主机、两个账号的授权摘要，以及 root 远程登录处理结果。
