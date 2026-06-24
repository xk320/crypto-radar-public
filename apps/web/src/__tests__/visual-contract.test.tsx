import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Home from '../app/page';
import { AppShell } from '../components/layout/AppShell';
import { DataTable } from '../components/ui/DataTable';
import { MetricCard } from '../components/ui/MetricCard';
import { StatusBadge } from '../components/ui/StatusBadge';

const repoRoot = process.cwd();

function cssBlock(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{(?<body>[^}]+)\\}`));
  return match?.groups?.body ?? '';
}

describe('V3 用户行动视觉系统契约', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('定义 C 端加密机会应用 token 和 8px 卡片圆角上限', () => {
    const css = readFileSync(join(repoRoot, 'src/app/globals.css'), 'utf8');

    expect(css).toContain('--app-bg: #f4f1ea');
    expect(css).toContain('--surface: #ffffff');
    expect(css).toContain('--sidebar-bg: #0a0b0d');
    expect(css).toContain('--text: #11100e');
    expect(css).toContain('--blue: #0b6bcb');
    expect(css).toContain('--cyan: #19c2ff');
    expect(css).toContain('--green: #0e9f6e');
    expect(css).toContain('--amber: #d58700');
    expect(css).toContain('--red: #cf2e3a');
    expect(css).toContain('--radius-card: 8px');
    expect(css).toContain('--font-mono');
    expect(css).toContain('overflow-x: hidden');
    expect(css).toContain(':focus-visible');

    for (const selector of ['.main-nav a,\n.sidebar-section a,\n.sidebar-footer a', '.global-search', '.kpi-card,\n.panel,\n.board-card,\n.evidence-card,\n.safe-box', '.status-badge']) {
      expect(cssBlock(css, selector), `${selector} 必须使用 8px 圆角`).toContain('border-radius: var(--radius-card);');
    }
  });

  it('AppShell 包含固定导航、顶部状态栏、数据源和免责声明', () => {
    render(
      <AppShell>
        <section aria-label="加载态">加载中</section>
      </AppShell>,
    );

    expect(screen.getByRole('navigation', { name: '主导航' })).toBeInTheDocument();
    for (const item of ['雷达首页', '项目监控', '机会分析', '趋势洞察', 'ROI 复盘', '数据源管理']) {
      expect(screen.getByRole('link', { name: item })).toBeInTheDocument();
    }
    expect(screen.queryByRole('link', { name: '智能追踪' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '风险监测' })).not.toBeInTheDocument();
    for (const source of ['X / Twitter', 'Farcaster', 'Mirror', 'DefiLlama', 'GitHub', '官网']) {
      expect(screen.getByText(source)).toBeInTheDocument();
    }
    expect(screen.getByRole('searchbox', { name: '搜索项目、URL 或来源正文' })).toBeInTheDocument();
    expect(screen.getByLabelText('情报搜索')).toBeInTheDocument();
    expect(screen.getByText('项目 / URL / 来源')).toBeInTheDocument();
    expect(screen.getByText('⌘K')).toBeInTheDocument();
    expect(screen.queryByText('公开信息，无需登录')).not.toBeInTheDocument();
    expect(screen.getAllByText(/仅供研究，不构成投资建议/).length).toBeGreaterThan(0);
    expect(screen.getByRole('main')).toHaveClass('app-main');
  });

  it('AppShell 主导航不展示指向同一页面的重复入口', () => {
    render(
      <AppShell>
        <section aria-label="加载态">加载中</section>
      </AppShell>,
    );

    const nav = screen.getByRole('navigation', { name: '主导航' });
    const pagePaths = within(nav).getAllByRole('link').map((link) => {
      const href = link.getAttribute('href') ?? '';
      return new URL(href, 'http://localhost').pathname;
    });

    expect(pagePaths).toEqual(Array.from(new Set(pagePaths)));
  });

  it('基础 UI 组件保留语义、状态和长文本可读结构', () => {
    const longUrl =
      'https://example.com/research/sources/very-long-project-announcement-with-query?campaign=airdrop-follow-up-and-risk-review';
    const longRisk =
      '风险说明：该项目仍处在早期测试网阶段，代币经济模型、真实用户留存、任务成本和最终发放规则都未完全确定，必须分散投入并持续复核证据。';

    render(
      <>
        <MetricCard title="今日推荐" value="12" tone="green" detail="可执行行动" />
        <StatusBadge tone="amber">中风险</StatusBadge>
        <DataTable
          caption="项目表格"
          columns={[
            { key: 'name', header: '项目' },
            { key: 'score', header: '评分' },
            { key: 'url', header: '来源 URL' },
            { key: 'risk', header: '风险说明' },
          ]}
          rows={[{
            id: '1',
            name: 'Very Long Project Name That Must Wrap Cleanly',
            score: '86',
            url: longUrl,
            risk: longRisk,
          }]}
          emptyMessage="暂无项目"
        />
      </>,
    );

    expect(screen.getByRole('table', { name: '项目表格' })).toBeInTheDocument();
    expect(screen.getByText('今日推荐')).toBeInTheDocument();
    expect(screen.getByText('中风险')).toHaveClass('status-badge');
    expect(screen.getByText(longUrl)).toBeInTheDocument();
    expect(screen.getByText(longRisk)).toBeInTheDocument();

    const css = readFileSync(join(repoRoot, 'src/app/globals.css'), 'utf8');
    expect(cssBlock(css, 'th,\ntd')).toContain('overflow-wrap: anywhere;');
  });

  it('首页包含核心行动驾驶舱和免责声明，不展示登录说明', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [] }),
    })));

    render(await Home());

    expect(screen.getByRole('heading', { name: '雷达首页' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '今日行动驾驶舱' })).toBeInTheDocument();
    expect(screen.queryByText('公开信息，无需登录')).not.toBeInTheDocument();
    expect(screen.getAllByText(/仅供研究，不构成投资建议/).length).toBeGreaterThan(0);
  });

  it('视觉回归基建固定 1536x1024 视口和 6 个 V2 效果图映射', () => {
    const spec = readFileSync(join(repoRoot, 'tests/visual-regression.spec.ts'), 'utf8');
    const mobileSpec = readFileSync(join(repoRoot, 'tests/mobile-layout.spec.ts'), 'utf8');
    const compareScript = readFileSync(join(repoRoot, 'scripts/compare-screenshot.mjs'), 'utf8');

    expect(spec).toContain('viewport: { width: 1536, height: 1024 }');
    expect(spec).toContain('deviceScaleFactor: 1');
    expect(spec).toContain('mkdir');
    expect(spec).toContain('page.screenshot({ path: outputPath');
    expect(spec).toContain('image2-high-fidelity-v2/07-roi-review.png');
    expect(mobileSpec).toContain('width: 390');
    expect(mobileSpec).toContain('document.documentElement.scrollWidth');

    for (const mapping of [
      ['/radar', '../../design/effects/image2-high-fidelity-v2/01-radar-home.png'],
      ['/projects', '../../design/effects/image2-high-fidelity-v2/02-project-library.png'],
      ['/opportunities', '../../design/effects/image2-high-fidelity-v2/04-opportunities.png'],
      ['/analyze', '../../design/effects/image2-high-fidelity-v2/05-analysis-entry.png'],
      ['/insights', '../../design/effects/image2-high-fidelity-v2/06-trend-insights.png'],
      ['/roi', '../../design/effects/image2-high-fidelity-v2/07-roi-review.png'],
    ]) {
      expect(spec).toContain(mapping[0]);
      expect(spec).toContain(mapping[1]);
      expect(compareScript).toContain(mapping[0]);
      expect(compareScript).toContain(mapping[1]);
    }
  });
});
