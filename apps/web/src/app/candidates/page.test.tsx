import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import CandidatesPage from './page';

describe('Candidates page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads pending candidates for the candidate review workspace', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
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
          updated_at: '2026-06-24T02:15:00Z',
        }],
        total: 12,
        status_counts: { pending_ai_review: 7, verified: 3, rejected: 2 },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(await CandidatesPage());

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/projects/candidates?page_size=50&status=pending_ai_review'), expect.any(Object));
    expect(screen.getByRole('heading', { name: '候选核验' })).toBeInTheDocument();
    expect(screen.getAllByText('Forum PoW Project').length).toBeGreaterThan(0);
    expect(screen.getByText('待核验 7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '交给 Codex 核验 Forum PoW Project' })).toBeInTheDocument();
  });
});
