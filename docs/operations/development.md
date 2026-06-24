# 本地开发命令

## 环境检查

```bash
bash scripts/test-check-environment.sh
```

## 前端

```bash
cd apps/web
pnpm test src/app/page.test.tsx
pnpm lint
pnpm build
```

## 后端 API

```bash
cd services/api
python3 -m pip install --user --trusted-host pypi.org --trusted-host files.pythonhosted.org -e '.[dev]'
python3 -m pytest app/tests/test_health.py -q
```
