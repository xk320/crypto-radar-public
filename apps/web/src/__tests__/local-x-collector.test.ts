import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function loadCollector() {
  return import(pathToFileURL(resolve(process.cwd(), '../../scripts/local-x-collector.mjs')).href);
}

describe('本地 X 采集器纯函数', () => {
  it('按轮转状态选择下一条低频查询词', async () => {
    const { selectNextQuery } = await loadCollector();

    expect(selectNextQuery(['airdrop', 'mainnet'], { nextQueryIndex: 0 })).toEqual({
      query: 'airdrop',
      nextQueryIndex: 1,
    });
    expect(selectNextQuery(['airdrop', 'mainnet'], { nextQueryIndex: 1 })).toEqual({
      query: 'mainnet',
      nextQueryIndex: 0,
    });
  });

  it('从 X 搜索结果构造未验证候选 payload', async () => {
    const { buildCandidatePayload, buildSearchUrl, candidateNameFromStatusUrl } = await loadCollector();

    const searchUrl = new URL(buildSearchUrl('crypto testnet'));
    expect(searchUrl.origin + searchUrl.pathname).toBe('https://x.com/search');
    expect(searchUrl.searchParams.get('q')).toBe('crypto testnet');
    expect(candidateNameFromStatusUrl('https://x.com/example_project/status/123')).toBe('@example_project');

    const payload = buildCandidatePayload([
      {
        text: 'Example Project @example_project announces a new ecosystem campaign.',
        url: 'https://x.com/crypto_researcher/status/123',
        author: '@crypto_researcher',
      },
    ]);

    expect(payload).toEqual({
      candidates: [
        {
          name: 'Example Project',
          source: 'x_local_collector',
          evidence: [
            {
              source_url: 'https://x.com/crypto_researcher/status/123',
              quote_text: 'Example Project @example_project announces a new ecosystem campaign.',
              source_type: 'x',
              supports_fact: 'project_exists',
              access_status: 'accessible',
              claim: 'X/Twitter 帖子提到候选项目。',
              captured_at: expect.any(String),
            },
          ],
          metadata: {
            x_author: '@crypto_researcher',
            x_subject_source: 'display_handle_pair',
            x_subject_confidence: 'medium',
          },
        },
      ],
    });
  });

  it('默认保持 dry-run，避免直接提交 X-only payload', async () => {
    const { resolveCollectorOptions } = await loadCollector();

    expect(resolveCollectorOptions({}).dryRun).toBe(true);
  });

  it('非 dry-run 提交必须配置 ingest token', async () => {
    const { resolveCollectorOptions } = await loadCollector();

    expect(() => resolveCollectorOptions({ X_COLLECTOR_DRY_RUN: 'false' })).toThrow(/DISCOVERY_INGEST_TOKEN/);
  });
});
