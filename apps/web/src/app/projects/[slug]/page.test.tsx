import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ProjectDetailPage from './page';

describe('Project detail page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the verified project detail API and renders evidence-backed detail sections', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        slug: 'megaeth',
        canonical_name: 'MegaETH',
        primary_chain: 'MegaETH Testnet',
        category: 'testnet',
        current_score: 88,
        risk_level: 'medium',
        confidence: 0.8,
        evidence_count: 1,
        last_analyzed_at: null,
        recommendation: 'track',
        is_seed: false,
        verification_status: 'verified',
        freshness_status: 'fresh',
        verified_at: '2026-06-23T12:00:00Z',
        verification_method: 'local_agent_cross_source_review',
        tracking_decision: 'track',
        verification_run_id: '20260623T120000Z',
        source_url: 'https://megaeth.example/source',
        summary: 'MegaETH 已由 AI 核验。',
        website_url: 'https://megaeth.example',
        x_handle: '@megaeth',
        evidence: [{
          evidence_type: 'official',
          claim_type: 'airdrop_program',
          claim: '官方确认测试网空投计划。',
          quote_text: 'MegaETH testnet campaign is live.',
          source_url: 'https://megaeth.example/airdrop',
          captured_at: '2026-06-23T12:00:00Z',
          credibility_score: 0.9,
          is_seed: false,
        }],
        score_components: [],
        opportunities: [{
          project_slug: 'megaeth',
          project_name: 'MegaETH',
          opportunity_type: 'airdrop_program',
          title: 'MegaETH 空投计划',
          priority: 88,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '核对官方任务入口并保留证据。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(await ProjectDetailPage({ params: Promise.resolve({ slug: 'megaeth' }) }));

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/projects/megaeth'), expect.any(Object));
    expect(screen.getByRole('heading', { name: 'MegaETH' })).toBeInTheDocument();
    expect(screen.getByText('项目资料')).toBeInTheDocument();
    expect(screen.getByText('核心链接')).toBeInTheDocument();
    expect(screen.getByText('机会与规则')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '证据来源' })).toBeInTheDocument();
    expect(screen.queryByText('生成执行清单')).not.toBeInTheDocument();
  });
});
