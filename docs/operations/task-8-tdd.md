# 任务 8 测试驱动开发记录

## 范围

任务 8 建立前端设计系统基础和视觉回归基建，为后续 6 个核心页面按效果图 1:1 还原做准备。当前阶段不要求像素比对通过，只验证视觉契约、映射、阈值和基础组件。

## RED

命令：

```bash
cd apps/web
pnpm test src/__tests__/visual-contract.test.tsx
```

结果：

```text
Failed to resolve import "../components/layout/AppShell"
```

原因：先写视觉契约测试，当时 `AppShell` 和基础 UI 组件还不存在。

## GREEN

命令：

```bash
cd apps/web
pnpm test src/__tests__/visual-contract.test.tsx
node scripts/compare-screenshot.mjs --self-test
pnpm lint
pnpm build
```

结果：

```text
visual-contract.test.tsx: 5 passed
compare-screenshot.mjs --self-test: passed
pnpm lint: passed
pnpm build: passed
```

覆盖点：

- `globals.css` 定义深色中性设计 token。
- 卡片圆角上限为 `8px`。
- 页面禁用横向溢出，并有可见焦点态。
- `AppShell` 包含左侧导航、顶部搜索/状态栏、主内容区和免责声明。
- `main.app-main` 是深色工作区表面，不作为带圆角边框的卡片包住内部卡片。
- 导航包含：雷达、项目库、机会、分析入口、ROI复盘。
- `/radar`、`/projects`、`/projects/monad-testnet`、`/opportunities`、`/analyze`、`/roi` 均有公开页面。
- 首页包含加载态、空态、错误态和免责声明。
- `DataTable` 使用语义化 table。
- 长项目名、长 URL、长风险说明都有换行契约。
- 视觉回归基建固定 `1536x1024` viewport 和 6 个页面到效果图的映射，并检查非 404、目标图尺寸和截图生成。
- 移动端 Playwright 契约固定 `390x844`，检查无横向溢出。
- `compare-screenshot.mjs --self-test` 输出 `{ page, diffRatio, passed }`。

## 全量验证

命令：

```bash
cd apps/web
pnpm test
node scripts/compare-screenshot.mjs --self-test
pnpm lint
pnpm build
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3100 pnpm exec playwright test tests/mobile-layout.spec.ts tests/visual-regression.spec.ts --project=chromium
git diff --check
```

结果：

```text
pnpm test: 2 passed, 6 tests passed
compare-screenshot.mjs --self-test: passed
pnpm lint: passed
pnpm build: passed
Playwright: 7 passed
git diff --check: passed
```

## 多智能体复审

第一次复审发现的问题：

- 主内容区缺少深色工作区样式。
- 圆角上限测试只检查 token，无法约束卡片类组件。
- 窄屏无横向滚动缺少真实浏览器覆盖。
- 长 URL 和长风险说明缺少测试覆盖。
- 公开导航目标路由返回 404。
- 视觉回归用例只 `page.goto`，没有非 404、目标图和截图断言。
- `@types/node` 缺失导致临时环境中的类型检查失败。
- `main.app-main` 做成圆角边框面板后形成卡片套卡片。

处理结果：

- `main.app-main` 保留深色工作区背景，但去掉圆角和边框。
- 新增公开路由骨架，保证导航目标可访问。
- 新增 `mobile-layout.spec.ts`，用真实 Chromium 验证 `390x844` 无横向溢出。
- 强化 `visual-regression.spec.ts`，检查非 404、效果图尺寸和页面截图。
- 补充 `@types/node` 类型依赖。
- 两位多智能体复审均已通过。
