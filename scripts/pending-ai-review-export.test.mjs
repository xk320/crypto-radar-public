import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/pending-ai-review-export.mjs')).href;
const { exportPendingAiReviewQueue } = await import(moduleUrl);

test('exports server pending candidates into a new local review run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pending-export-'));
  const runId = '20260624T030000Z';
  const calls = [];

  const result = await exportPendingAiReviewQueue({
    projectRoot: root,
    runId,
    apiBaseUrl: 'http://api.example',
    tokenValue: 'test-token',
    limit: 2,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), options });
      assert.equal(options.headers['X-Discovery-Ingest-Token'], 'test-token');
      return jsonResponse({
        total: 1,
        candidates: [
          {
            candidate_id: 91,
            raw_name: 'Pending Project',
            decision_status: 'pending_ai_review',
            raw_candidate: {
              name: 'Pending Project',
              source: 'public_airdropalert',
              run_id: '20260624T001500Z',
              idempotency_key: 'airdropalert-pending-project',
              evidence: [
                {
                  source_url: 'https://airdropalert.com/airdrops/pending-project/',
                  quote_text: 'Pending Project rewards are live.',
                  source_type: 'airdropalert',
                  supports_fact: 'airdrop_program',
                  access_status: 'candidate_only',
                  claim: '聚合站发现候选。',
                },
              ],
              metadata: { original_run_id: '20260624T001500Z' },
            },
          },
        ],
      });
    },
  });

  assert.equal(result.exportedCount, 1);
  assert.equal(calls[0].url, 'http://api.example/api/discovery/pending-candidates?limit=2');
  const raw = JSON.parse(await readFile(join(root, 'runs/local-discovery', runId, 'raw-candidates.json'), 'utf8'));
  assert.equal(raw.candidates[0].name, 'Pending Project');
  assert.equal(raw.candidates[0].run_id, runId);
  assert.equal(raw.candidates[0].metadata.original_run_id, '20260624T001500Z');
  assert.equal(raw.candidates[0].metadata.server_candidate_id, 91);
  assert.equal(raw.pending_source.status, 'exported_from_server_pending_queue');
});

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  };
}
