# 环境前置检查

## 初始化命令

```bash
corepack enable
pnpm install
(cd apps/web && pnpm exec playwright install chromium)
(cd services/api && python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt)
```

## 本地探测

运行以下命令检查本机开发前置条件：

```bash
bash scripts/check-environment.sh
```

脚本只做环境探测，不修改服务器，不登录 X，不执行部署。

## 当前风险

- `YOUR_SERVER_IP` 目前 SSH 免交互失败，涉及远端主机的流程还不能假设可自动执行。
- 本机 Chrome `9222` CDP 当前不可用时，不能直接接管已打开的 X 标签页；需要先以 remote debugging 方式启动 Chrome 或补充可用的浏览器接管方案。
