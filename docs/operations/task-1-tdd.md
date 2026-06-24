# Task 1 TDD 验证记录

## 前端 RED/GREEN

RED 阶段：

```bash
cd apps/web
pnpm test src/app/page.test.tsx
```

失败过程：

- 首次执行因缺少 `@testing-library/jest-dom` 暴露测试环境依赖缺口。
- 补齐测试依赖后重新执行，失败于 `Failed to resolve import "./page"`，证明测试先于页面实现生效。

GREEN 阶段：

```bash
cd apps/web
pnpm test src/app/page.test.tsx
```

结果：通过，`1 test passed`。

## 后端 RED/GREEN

RED 阶段：

```bash
cd services/api
python3 -m pytest app/tests/test_health.py -q
```

失败过程：

- 首次执行因本机 `pydantic_core` 架构不匹配暴露依赖环境问题。
- 修复依赖环境后重新执行，失败于 `No module named 'app.main'`，证明测试先于接口实现生效。

GREEN 阶段：

```bash
cd services/api
python3 -m pytest app/tests/test_health.py -q
```

结果：通过，`1 passed`。

## 最终验证

```bash
bash scripts/test-check-environment.sh
(cd apps/web && pnpm test src/app/page.test.tsx && pnpm lint && pnpm build)
(cd services/api && python3 -m pytest app/tests/test_health.py -q)
```

上述命令必须全部通过，Task 1 才算完成。
