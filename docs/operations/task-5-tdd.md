# 任务 5 测试驱动开发记录

## 范围

任务 5 实现分析、LLM adapter 边界和评分服务。由于当前没有可用外部 AI API，MVP 默认使用本地 deterministic analyzer；真实 provider 只保留清晰插槽，不写入任何 API Key。

## RED

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_analysis_service.py app/tests/test_llm_adapter.py app/tests/test_scoring_service.py -q
```

结果：

```text
ModuleNotFoundError: No module named 'app.services.analysis_service'
```

原因：先写了分析、adapter 和评分测试，当时服务模块还不存在。

## GREEN

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_analysis_service.py app/tests/test_llm_adapter.py app/tests/test_scoring_service.py -q
```

结果：

```text
8 passed
```

覆盖点：

- deterministic analyzer 输出 `summary`、`opportunities`、`risks`、`citations`、`confidence`、`input_hash`、`output_hash`。
- evidence 中出现 `testnet` 或 `测试网` 时生成 `testnet` 机会。
- evidence 中出现 `airdrop` 或 `空投` 时生成 `airdrop` 机会。
- evidence 中出现 `KYC` 时生成 KYC 风险。
- adapter 在 `AI_PROVIDER=disabled` 时走本地 deterministic analyzer。
- provider 插槽接收结构化 prompt、schema version、timeout 和最大输入字符数。
- provider 报错或超时时降级到 deterministic analyzer，并降低 `confidence`。
- provider 报错或超时时标记 `fallback_used=true`，并把结果归因为 `fallback/local-rules`，避免伪装成真实 provider 输出。
- provider 返回的 `confidence` 会限制在 `0-1` 契约范围内。
- 评分服务稳定输出 8 个维度、总分、推荐动作和理由。

## 全量验证

命令：

```bash
cd services/api && python3 -m pytest app/tests -q
```

结果：

```text
41 passed, 1 skipped
```

跳过项仍是未配置真实 MySQL 测试库的迁移权限测试。
