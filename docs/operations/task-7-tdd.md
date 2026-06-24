# 任务 7 测试驱动开发记录

## 范围

任务 7 实现 X/Twitter 浏览器自动化的低频安全边界。当前只实现安全策略、持久化限频状态、CDP 接管前置判断和只读公开结果抽取接口，不主动打开真实 X 页面，不执行任何社交动作。

## RED

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_x_rate_limit.py app/tests/test_x_browser_worker.py -q
```

结果：

```text
ModuleNotFoundError: No module named 'app.workers'
```

原因：先写了限频和浏览器 worker 测试，当时 `workers` 模块还不存在。

## GREEN

命令：

```bash
cd services/api
python3 -m pytest app/tests/test_x_rate_limit.py app/tests/test_x_browser_worker.py -q
```

结果：

```text
8 passed
```

覆盖点：

- 每次扫描最多 1 个 X 搜索页。
- 每轮最多 10 条公开结果。
- 两次搜索最小间隔 90 秒。
- 每小时最多 6 次搜索，每日最多 30 次搜索。
- 限频状态持久化到本地 JSON 文件，进程重启后仍生效。
- 同一时间只允许一个全局锁持有者；JSON 状态更新使用文件锁保护，并通过临时文件加 `replace` 原子写入。
- CDP 不可用时返回 `chrome_cdp_unavailable`，不启动登录流程。
- 未登录 X 时返回 `x_login_required`，并进入 12 小时冷却。
- 发现验证码、异常访问或账号风控页面时返回 `x_risk_blocked` 并进入 12 小时冷却。
- 正常路径只返回公开搜索结果文本和公开链接。
- 日志不包含 cookie、localStorage、私信、通知或完整会话信息。
- Worker 不调用点赞、关注、转发、评论、私信相关动作。

## 全量验证

命令：

```bash
cd services/api && python3 -m pytest app/tests -q
```

结果：

```text
53 passed, 2 skipped
```

跳过项是默认本地环境未配置 `TEST_MYSQL_*` 时的真实 MySQL 迁移权限测试和扫描 e2e 测试；此前已单独补跑通过。
