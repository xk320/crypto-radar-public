import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Home from './page';

describe('Home page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the radar shell and heading', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [] }),
    })));

    render(await Home());

    expect(screen.getByRole('heading', { name: '雷达首页' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeInTheDocument();
  });

  it('reads opportunities as the radar discovery source so pages stay consistent', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('/api/opportunities')
        ? ({
            items: [{
              project_slug: 'casper-network',
              project_name: 'Casper Network',
              opportunity_type: 'mining_reward',
              title: 'Casper Network 测试网验证者奖励',
              priority: 90,
              risk_level: 'medium',
              confidence: 0.8,
              deadline_at: null,
              expected_cost_amount: null,
              expected_reward_text: null,
              recommended_action: '按官方规则确认节点资格。',
              status: 'discovered',
              tracking_decision: 'track',
              lifecycle_stage: 'testnet',
              stop_reason: null,
              is_seed: false,
            }],
          })
        : ({ items: [] }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(await Home());

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/projects?page_size=100'), expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/opportunities?page_size=100'), expect.any(Object));
    expect(screen.getAllByText('Casper Network').length).toBeGreaterThan(0);
    expect(screen.getAllByText('测试网').length).toBeGreaterThan(0);
    expect(screen.getAllByText('状态').length).toBeGreaterThan(0);
    expect(screen.getAllByText('窗口').length).toBeGreaterThan(0);
  });
});
