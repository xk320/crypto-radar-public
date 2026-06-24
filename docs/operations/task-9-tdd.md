# 任务 9 测试驱动开发记录

## 范围

任务 9 将 6 个公开页面从骨架页升级为接近效果图的信息密集型深色金融 SaaS 工作台：

- 雷达首页
- 项目库
- 项目详情
- 机会中心
- 分析入口
- ROI复盘

本阶段目标是完成页面结构、信息密度、主要面板、筛选、表格、指标、环形图/折线图占位和响应式基础，为后续像素级对齐继续迭代。

## RED

命令：

```bash
cd apps/web
pnpm test src/__tests__/page-fidelity.test.tsx
```

结果：

```text
6 failed
```

原因：当时 6 个页面仍是骨架页，缺少效果图中的关键区块，例如市场监控、来源状态、机会概览、快速洞察、项目头、时间线、任务清单、证据队列、收益曲线等。

## GREEN

处理内容：

- 新增 `HighFidelityScreens.tsx`，集中实现 6 个公开页面的高保真结构。
- 雷达首页补齐 6 个市场指标、来源状态、最近发现、机会概览、高潜项目、机会提醒、风险提醒。
- 项目库补齐筛选条、项目评分表、快速洞察、机会分布、风险分布。
- 项目详情补齐项目头、综合评分、时间线、机会雷达、风险摘要、证据来源、团队与融资、相关提及。
- 机会中心补齐机会筛选、机会表、任务清单和机会日历。
- 分析入口补齐新建分析表单、来源选择、评分维度、分析预览、证据队列、AI 摘要、评分预览、最近分析。
- ROI复盘补齐收益指标、类型表现、收益曲线、成本构成、项目阶段分布、经验记录和项目复盘。
- 更新 CSS，使页面具有深色工作台、密集表格、状态色、8px 圆角、面板、筛选按钮、环形图和折线占位。

命令：

```bash
cd apps/web
pnpm test src/__tests__/page-fidelity.test.tsx
```

结果：

```text
page-fidelity.test.tsx: 6 passed
```

## 当前验证

已通过：

- `pnpm test`：3 个测试文件，12 个测试通过。
- `pnpm lint`：ESLint 与 TypeScript 通过。
- `pnpm build`：Next 生产构建通过。
- `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3100 pnpm exec playwright test tests/mobile-layout.spec.ts tests/visual-regression.spec.ts --project=chromium`：7 个 Playwright 测试通过。
- `git diff --check`：通过。

已生成实现截图：

- `design/implementation-screenshots/task9/01-radar-home.png`
- `design/implementation-screenshots/task9/02-project-library.png`
- `design/implementation-screenshots/task9/03-project-detail.png`
- `design/implementation-screenshots/task9/04-opportunities.png`
- `design/implementation-screenshots/task9/05-analysis-entry.png`
- `design/implementation-screenshots/task9/06-roi-review.png`

## 已知差距

- 当前是高保真结构还原，不是最终像素级 1:1。后续还需要继续用效果图和实现截图做视觉复审，调整间距、面板比例、表格密度、图表形态和首屏内容位置。
