# 部署说明

本项目生产部署使用 systemd 管理前端和 API 服务，不引入 Redis、队列或额外平台组件。数据库使用 `YOUR_SERVER_IP:3306` 上的 MySQL，并且必须使用项目专用账号连接，不能使用 root 作为应用账号。

## 目标路径

建议服务器路径：

```bash
/opt/crypto-radar
```

systemd 服务：

- `crypto-radar-api.service`：FastAPI / Uvicorn，默认端口 `8000`
- `crypto-radar-web.service`：Next.js，默认端口 `3000`

如果服务器已有服务占用 `8000`，可在 `/etc/crypto-radar/crypto-radar-runtime.env` 中把 `API_PORT` 改为其他端口。本次 `YOUR_SERVER_IP` 上已有 gunicorn 占用 `127.0.0.1:8000`，实际部署使用 `API_PORT=8010`。

环境文件：

```bash
/etc/crypto-radar/crypto-radar-runtime.env
/etc/crypto-radar/crypto-radar-migration.env
```

## 数据库账号

应用运行账号：

- `crypto_radar_app`

迁移账号：

- `crypto_radar_migrator`

初始化 SQL 模板位于：

```bash
infra/mysql/
```

运行时密码只能通过 `/etc/crypto-radar/crypto-radar-runtime.env` 配置；迁移账号密码只能通过 `/etc/crypto-radar/crypto-radar-migration.env` 配置。两个文件都不允许写入仓库。

## 服务器准备

在 `YOUR_SERVER_IP` 上准备：

```bash
sudo mkdir -p /opt/crypto-radar /etc/crypto-radar
sudo chown "$USER":"$USER" /opt/crypto-radar
```

安装基础依赖：

```bash
sudo apt-get update
sudo apt-get install -y python3 python3-venv python3-pip nodejs npm
sudo corepack enable
```

如果系统没有 Node.js 20+，需要先安装较新的 Node.js，再执行部署。

## 配置环境变量

复制模板：

```bash
sudo install -D -m 0600 infra/deploy/crypto-radar-runtime.env.example /etc/crypto-radar/crypto-radar-runtime.env
sudo install -D -m 0600 infra/deploy/crypto-radar-migration.env.example /etc/crypto-radar/crypto-radar-migration.env
sudo editor /etc/crypto-radar/crypto-radar-runtime.env
sudo editor /etc/crypto-radar/crypto-radar-migration.env
```

必须替换：

- `MYSQL_PASSWORD`
- `MYSQL_MIGRATION_PASSWORD`

长期运行的 API/Web systemd 服务只加载 `crypto-radar-runtime.env`，不会持有迁移账号密码。`crypto-radar-migration.env` 只在部署脚本执行 Alembic 迁移时临时读取。

## 部署命令

将项目文件放到 `/opt/crypto-radar` 后，在服务器执行：

```bash
cd /opt/crypto-radar
DEPLOY_USER=crypto-radar-deploy bash infra/deploy/deploy-local.sh
```

部署脚本会执行：

- 安装 pnpm workspace 依赖。
- 生成 `apps/web/public/deployment.json` 源码指纹，用于线上部署版本一致性验收。
- 构建 Web。
- 创建 API Python 虚拟环境。
- 安装 API 包。
- 执行 Alembic 数据库迁移。
- 安装 systemd 单元，并显式重启 API/Web 服务，确保新构建生效。
- 部署后执行硬门禁：`/health`、`/radar`、`/deployment.json`、`/api/discovery/run=403`、`/api/discovery/status.enabled=false`。健康检查最多重试 20 秒，重试期间的瞬时连接失败不会污染日志；最终失败会退出非 0。

部署脚本必须以 root 权限运行，原因是它需要读取 root-only 的 `/etc/crypto-radar/crypto-radar-runtime.env` 和 `/etc/crypto-radar/crypto-radar-migration.env`，安装 systemd 单元，并启动系统服务。通过 root SSH 登录时直接使用 `DEPLOY_USER=crypto-radar-deploy bash ...`；通过普通用户 sudo 时使用 `sudo DEPLOY_USER=crypto-radar-deploy bash ...`。依赖安装和构建阶段会切回 `DEPLOY_USER` 执行；服务本身仍以 `crypto-radar` 低权限用户运行；脚本不会把整个 `/opt/crypto-radar` 递归改属给服务用户。

## 验证

```bash
API_PORT="$(sed -n 's/^API_PORT=//p' /etc/crypto-radar/crypto-radar-runtime.env)"
WEB_PORT="$(sed -n 's/^WEB_PORT=//p' /etc/crypto-radar/crypto-radar-runtime.env)"
curl -f "http://127.0.0.1:${API_PORT:-8000}/health"
curl -f "http://127.0.0.1:${WEB_PORT:-3000}/radar"
systemctl --no-pager status crypto-radar-api.service crypto-radar-web.service
```

局域网访问：

```text
http://YOUR_SERVER_IP:3000/radar
http://YOUR_SERVER_IP:8010/health
```

## 回滚

如果新版本异常：

```bash
sudo systemctl stop crypto-radar-api.service crypto-radar-web.service
cd /opt/crypto-radar
git log --oneline -5
git checkout <上一个可用提交>
DEPLOY_USER=crypto-radar-deploy bash infra/deploy/deploy-local.sh
```

如果数据库迁移已经执行，本项目当前迁移策略不提供自动 downgrade；回滚前必须确认迁移是否包含破坏性变更。当前初始迁移为 forward-only。
