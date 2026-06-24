# 任务 4 测试驱动开发记录

## 范围

任务 4 实现公开只读 API 和开发种子数据，暂不接入登录、后台任务或真实扫描写库。

新增接口：

- `GET /api/projects`
- `GET /api/projects/{slug}`
- `GET /api/opportunities`
- `GET /api/projects/{slug}/evidence`
- `GET /api/projects/{slug}/scores`
- `GET /api/roi`
- `GET /api/projects/{slug}/analysis`

## RED

命令：

```bash
cd services/api && python3 -m pytest app/tests/test_public_api.py -q
```

结果：

```text
ModuleNotFoundError: No module named 'app.services'
```

原因：先写公开 API 测试，当时还没有 `services`、`schemas` 和 `api` 模块。

## GREEN

命令：

```bash
cd services/api && python3 -m pytest app/tests/test_public_api.py -q
```

结果：

```text
8 passed
```

覆盖点：

- 项目列表默认返回 seed fallback。
- 筛选无结果时返回稳定结构 `items: []`。
- 项目详情包含机会、证据和评分拆解。
- 无效 slug 返回 `404`。
- 机会列表、证据列表、评分列表和 ROI 列表可公开读取。
- 开发 seed 数据包含 9 个指定项目，且 `is_seed=true`。
- 扫描运行快照默认 `is_seed=false`，避免伪装成开发 seed。
- 扫描运行快照与 seed 项目合并时，保留 seed 原始证据链，不覆盖或改写 seed 证据。

## 全量验证

命令：

```bash
cd services/api && python3 -m pytest app/tests -q
```

结果：

```text
33 passed, 1 skipped
```

跳过项仍是未配置真实 MySQL 测试库的迁移权限测试，已在 `docs/operations/verification.md` 中记录补跑要求。
