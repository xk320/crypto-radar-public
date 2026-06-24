import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ProjectsPage from './page';

describe('Projects page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads opportunities, verified profiles and pending counts without showing candidate names', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('/api/projects/candidates')
        ? ({
            items: [{
              candidate_id: 101,
              raw_name: 'Forum PoW Project',
              normalized_name: 'forum-pow-project',
              candidate_url: 'https://bitcointalk.org/index.php?topic=5588001.0',
              platform: 'public_bitcointalk_altcoins',
              confidence: 0.2,
              decision_status: 'pending_ai_review',
              reason: '原始发现候选已入库，等待 AI/智能体核验。',
              run_id: '20260624T020000Z',
              discovered_at: '2026-06-24T02:00:00Z',
              updated_at: '2026-06-24T02:00:00Z',
            }],
            total: 201,
            status_counts: {
              verified: 54,
              pending_ai_review: 135,
              unverified: 12,
            },
          })
        : url.includes('/api/opportunities')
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
        : ({
            items: [
              {
                slug: 'mainnet-watch-only',
                canonical_name: 'Mainnet Watch Only',
                primary_chain: 'Ethereum',
                category: 'mainnet',
                current_score: 70,
                risk_level: 'medium',
                confidence: 0.8,
                evidence_count: 2,
                last_analyzed_at: null,
                recommendation: 'watch',
                is_seed: false,
                verification_status: 'verified',
                freshness_status: 'fresh',
                verified_at: '2026-06-22T12:00:00Z',
                verification_method: 'local_agent_cross_source_review',
                tracking_decision: 'watch',
                verification_run_id: '20260622T120000Z',
                source_url: 'https://example.com/mainnet-watch-only',
              },
            ],
          }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(await ProjectsPage());

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/projects?page_size=100'), expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/opportunities?page_size=100'), expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/projects/candidates?page_size=50&status=pending_ai_review'), expect.any(Object));
    expect(screen.getAllByText('Casper Network').length).toBeGreaterThan(0);
    expect(screen.getByText('Mainnet Watch Only')).toBeInTheDocument();
    expect(screen.getByText('example.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'example.com' })).toHaveAttribute('href', 'https://example.com/mainnet-watch-only');
    expect(screen.queryByText('Forum PoW Project')).not.toBeInTheDocument();
    expect(screen.getAllByText('挖矿奖励').length).toBeGreaterThan(0);
    expect(screen.getByText('待核验总数 135')).toBeInTheDocument();
    expect(screen.getByText('最近队列更新 暂无已核验证据')).toBeInTheDocument();
    expect(screen.getByText('待核验队列每 1 小时自动消化')).toBeInTheDocument();
  });
});
