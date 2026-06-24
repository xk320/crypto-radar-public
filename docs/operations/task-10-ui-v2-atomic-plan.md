# Web UI V2 效果图 1:1 还原实施方案

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 Web 端 7 个公开页面推进到 `design/effects/image2-high-fidelity-v2/` 的高保真视觉结构：深色侧栏、浅色内容画布、顶部筛选、高密度表格、右侧证据/风险面板和清晰的公开无需登录边界。

**Architecture:** 保持 Next.js App Router、React 和纯 CSS 实现，不引入 Redis、后台任务、登录系统或第三方 UI 组件库。共享视觉骨架由 `AppShell.tsx` 和 `globals.css` 提供，7 个页面由 `HighFidelityScreens.tsx` 暴露，`/insights` 新增为趋势洞察页。

**Tech Stack:** Next.js 16、React 19、TypeScript、CSS、Vitest、Playwright。

---

## 必做页面与效果图映射

| 路由 | 效果图 | 必须还原的核心结构 |
| --- | --- | --- |
| `/radar` | `01-radar-home.png` | 深色侧栏、顶部筛选、5 个 KPI、大表格、右侧风险/机会/热度/来源健康面板 |
| `/projects` | `02-project-library.png` | 项目筛选、密集项目表格、右侧保存视图、评分说明、保存需登录提示 |
| `/projects/monad-testnet` | `03-project-detail.png` | 项目详情头、标签页、AI 摘要、评分拆解、证据时间线、机会清单、风险评估、关键行动 |
| `/opportunities` | `04-opportunities.png` | 顶部 KPI、机会类型筛选、四列机会看板、底部机会表格、右侧执行日历/待执行清单/风险提示 |
| `/analyze` | `05-analysis-entry.png` | 三步流程、输入表单、来源选择、浏览器自动化队列、证据预览、评分草稿、scan_run 日志、安全承诺 |
| `/insights` | `06-trend-insights.png` | 筛选条、趋势图、赛道热度热图、赛道/公链榜单、信号总览、风险主题、右侧洞察解读与关键证据 |
| `/roi` | `07-roi-review.png` | KPI、时间筛选、收益趋势、机会类型表现、状态/ROI/时间分布、归因说明、复盘明细表 |

## 文件职责

- 修改 `apps/web/src/components/layout/AppShell.tsx`：V2 深色侧栏、顶部更新时间/操作、数据源分组、公开无需登录说明。
- 修改 `apps/web/src/components/pages/HighFidelityScreens.tsx`：7 个页面的 DOM 结构、数据、通用局部组件。
- 新建 `apps/web/src/app/insights/page.tsx`：趋势洞察公开路由。
- 修改 `apps/web/src/app/globals.css`：V2 浅色主画布、深色侧栏、密集表格、图表占位、看板、热图、响应式。
- 修改 `apps/web/src/__tests__/page-fidelity.test.tsx`：7 页关键结构、公开无需登录、写入需登录、安全承诺断言。
- 修改 `apps/web/src/__tests__/visual-contract.test.tsx`：V2 token、AppShell 结构、7 张 V2 效果图映射断言。
- 修改 `apps/web/tests/visual-regression.spec.ts`：映射到 `image2-high-fidelity-v2`，覆盖 `/insights`，将截图写入 `design/implementation-screenshots/task10/`。
- 修改 `apps/web/scripts/compare-screenshot.mjs`：如存在旧 6 图映射，更新为 V2 7 图映射。
- 保留并运行 `apps/web/tests/mobile-layout.spec.ts`：验证移动端无横向溢出。

## 原子任务

### Task 1: 测试契约更新

**Files:**
- Modify: `apps/web/src/__tests__/page-fidelity.test.tsx`
- Modify: `apps/web/src/__tests__/visual-contract.test.tsx`
- Modify: `apps/web/tests/visual-regression.spec.ts`
- Modify: `apps/web/playwright.config.ts`
- Modify: `apps/web/scripts/compare-screenshot.mjs`

- [ ] **Step 1: DOM 契约覆盖 7 页**

`page-fidelity.test.tsx` 必须断言：

```ts
expect(screen.getByText('公开信息，无需登录')).toBeInTheDocument();
expect(screen.getByText('保存需登录')).toBeInTheDocument();
expect(screen.getByText('不自动关注')).toBeInTheDocument();
expect(screen.getByText('不执行链上操作')).toBeInTheDocument();
expect(screen.getByRole('heading', { name: '趋势洞察' })).toBeInTheDocument();
expect(screen.getByRole('heading', { name: 'ROI 复盘' })).toBeInTheDocument();
```

- [ ] **Step 2: 视觉契约切到 V2**

`visual-contract.test.tsx` 必须从旧深色主画布断言改为 V2 token：

```ts
expect(css).toContain('--app-bg: #f6f8fb');
expect(css).toContain('--surface: #ffffff');
expect(css).toContain('--sidebar-bg: #061421');
expect(css).toContain('--text: #111827');
expect(css).toContain('--radius-card: 8px');
```

- [ ] **Step 3: Playwright 映射 7 张 V2 图并落盘**

`visual-regression.spec.ts` 必须包含：

```ts
const pages = [
  ['/radar', '../../design/effects/image2-high-fidelity-v2/01-radar-home.png', '../../design/implementation-screenshots/task10/01-radar-home.png'],
  ['/projects', '../../design/effects/image2-high-fidelity-v2/02-project-library.png', '../../design/implementation-screenshots/task10/02-project-library.png'],
  ['/projects/monad-testnet', '../../design/effects/image2-high-fidelity-v2/03-project-detail.png', '../../design/implementation-screenshots/task10/03-project-detail.png'],
  ['/opportunities', '../../design/effects/image2-high-fidelity-v2/04-opportunities.png', '../../design/implementation-screenshots/task10/04-opportunities.png'],
  ['/analyze', '../../design/effects/image2-high-fidelity-v2/05-analysis-entry.png', '../../design/implementation-screenshots/task10/05-analysis-entry.png'],
  ['/insights', '../../design/effects/image2-high-fidelity-v2/06-trend-insights.png', '../../design/implementation-screenshots/task10/06-trend-insights.png'],
  ['/roi', '../../design/effects/image2-high-fidelity-v2/07-roi-review.png', '../../design/implementation-screenshots/task10/07-roi-review.png'],
] as const;
```

并使用 `mkdir(..., { recursive: true })` 与 `page.screenshot({ path: outputPath, fullPage: false })` 写盘。

- [ ] **Step 4: Playwright 配置独立启动服务**

`playwright.config.ts` 必须增加 `webServer`，让 `pnpm --filter @crypto-radar/web test:e2e` 可独立执行：

```ts
webServer: {
  command: 'pnpm exec next dev -H 127.0.0.1 -p 3000',
  url: 'http://127.0.0.1:3000',
  reuseExistingServer: !process.env.CI,
  timeout: 120_000,
},
```

- [ ] **Step 5: 先运行测试，确认因实现未完成而失败**

Run:

```bash
pnpm --filter @crypto-radar/web test
```

Expected: 失败点应指向尚未实现的 V2 文案或 `/insights`。

### Task 2: AppShell 与共享视觉系统

**Files:**
- Modify: `apps/web/src/components/layout/AppShell.tsx`
- Modify: `apps/web/src/app/globals.css`

- [ ] **Step 1: AppShell 结构**

侧栏必须包含品牌、主导航、数据源列表、设置入口、公开免责声明；顶部必须包含搜索、更新时间、刷新、自定义筛选、设置预警。

- [ ] **Step 2: V2 CSS 基础层**

全局 token、布局、卡片、按钮、表格、徽标、筛选条、KPI、侧栏、移动端断点统一写入 `globals.css`。主画布使用浅色，侧栏使用深色。

- [ ] **Step 3: 单独运行 AppShell/视觉契约测试**

Run:

```bash
pnpm --filter @crypto-radar/web test -- src/__tests__/visual-contract.test.tsx
```

Expected: AppShell 和 token 相关断言通过；页面结构相关断言可在后续任务补齐。

### Task 3: Radar 首页

**Files:**
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: 顶部筛选和 KPI**

实现 `来源状态`、`赛道`、`机会类型`、`风险等级` 筛选；KPI 为 `公开情报`、`最新发现`、`机会评分`、`风险提醒`、`数据源健康`。

- [ ] **Step 2: 大表格 + 右侧面板**

实现 `今日新发现项目`、`推荐关注` 两个表格；右侧实现 `高风险提醒`、`机会类型分布`、`热度趋势（24h）`、`来源抓取健康度`。

### Task 4: Projects 项目库

**Files:**
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: 筛选和表格**

实现链、赛道、机会类型、评分区间、风险等级、更新时间筛选；表格列包含项目、赛道、链、机会类型、评分、信号新鲜度、证据、风险、下一步。

- [ ] **Step 2: 右侧保存视图和评分说明**

实现 `保存的视图`、`评分说明` 面板。任何保存、关注类写入动作必须显示 `保存需登录`，页面浏览仍显示 `公开信息，无需登录`。

### Task 5: Project Detail 项目详情

**Files:**
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: 详情头和标签页**

实现 Monad Testnet 详情头、项目链接、综合评分、状态、`概览/证据/机会/风险/复盘` 标签页。

- [ ] **Step 2: 分析工作台**

实现 AI 摘要、评分拆解、证据时间线、机会清单、风险评估、风险清单图表、关键行动。右侧必须同时可见机会和风险模块。

### Task 6: Opportunities 机会中心

**Files:**
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: KPI、筛选和四列看板**

实现本周机会、可参与、待验证、高风险 KPI；机会类型筛选；四列 `今日执行`、`继续观察`、`等待证据`、`暂不参与`。

- [ ] **Step 2: 底部表格和右侧执行区**

实现底部机会列表表格；右侧实现执行日历、待执行清单、风险提示。

### Task 7: Analyze 分析入口

**Files:**
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: 三步流程与输入区**

实现 `输入项目`、`浏览器搜索`、`生成评分` 三步；左侧表单包含项目名、官网、X/Twitter 链接、关键词、所属链、赛道。

- [ ] **Step 2: 浏览器自动化安全边界**

实现 `安全承诺` 面板，明确 `不自动关注`、`不转发`、`不入群`、`不执行链上操作`、`仅读取公开页面内容`。

- [ ] **Step 3: 证据和评分**

实现来源选择、浏览器自动化队列 `scan_run`、证据预览、结构化证据、B+ 评分草稿、运行日志。

### Task 8: Insights 趋势洞察

**Files:**
- Create: `apps/web/src/app/insights/page.tsx`
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: 路由**

新增 `/insights`，导出 `InsightsScreen`。

- [ ] **Step 2: 趋势洞察页面**

实现筛选条、趋势图、赛道热度热图、赛道/公链榜单、信号总览、风险主题、右侧 `洞察解读` 和 `关键证据`。

### Task 9: ROI 复盘

**Files:**
- Modify: `apps/web/src/components/pages/HighFidelityScreens.tsx`

- [ ] **Step 1: KPI 与图表**

实现时间范围、对比、导出报告；KPI 为总投入、已实现收益、未实现收益、机会命中率、中位 ROI、失败项目；中部实现收益趋势和机会类型表现。

- [ ] **Step 2: 分布、归因和明细**

实现收益状态分布、ROI 分布、时间分布、归因说明；底部表格为 `项目复盘明细（共 130 条）`。

### Task 10: 验证、截图、评审

**Files:**
- Output: `design/implementation-screenshots/task10/`

- [ ] **Step 1: 单元测试**

Run:

```bash
pnpm --filter @crypto-radar/web test
```

Expected: `PASS`。

- [ ] **Step 2: lint 和类型检查**

Run:

```bash
pnpm --filter @crypto-radar/web lint
```

Expected: `0 warnings`。

- [ ] **Step 3: 构建**

Run:

```bash
pnpm --filter @crypto-radar/web build
```

Expected: 成功生成 Next.js 构建产物。

- [ ] **Step 4: 独立运行 Playwright**

Run:

```bash
pnpm --filter @crypto-radar/web test:e2e
```

Expected: Playwright 通过 `webServer` 自动启动本地 Web，覆盖 7 个路由，截图写入 `design/implementation-screenshots/task10/`。

- [ ] **Step 5: 多智能体复审**

至少两名复审：

- 视觉复审：7 张 V2 图的核心结构是否都被 DOM 和截图覆盖。
- 工程复审：测试、构建、截图、公开无需登录、安全边界、无新增 Redis/后台任务是否满足。

## 自检结论

- 已将 `/insights` 从可选改为必做，覆盖 V2 第 6 张图。
- 已将截图落盘、`visual-contract.test.tsx`、`compare-screenshot.mjs` 纳入文件范围。
- 已把项目库、项目详情、机会中心的右侧/底部结构拆成可验收项。
- 已按页面拆分原子任务，共享 CSS 作为前置任务，避免页面任务互相覆盖视觉基础层。
