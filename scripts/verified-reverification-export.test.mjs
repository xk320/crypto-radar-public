import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/verified-reverification-export.mjs')).href;
const { exportVerifiedReverificationQueue, needsReverification } = await import(moduleUrl);

test('marks verified project for re-verification when opportunity evidence is older than 24 hours', () => {
  const result = needsReverification({
    now: new Date('2026-06-24T12:00:00Z'),
    project: {
      freshness_status: 'fresh',
      verified_at: '2026-06-24T10:00:00Z',
      evidence: [
        {
          claim_type: 'airdrop_program',
          captured_at: '2026-06-23T10:00:00Z',
        },
      ],
    },
  });

  assert.equal(result.required, true);
  assert.deepEqual(result.reasons, ['opportunity_evidence_stale:airdrop_program:26h']);
});

test('does not mark fresh project when phase and opportunity evidence are within policy windows', () => {
  const result = needsReverification({
    now: new Date('2026-06-24T12:00:00Z'),
    project: {
      freshness_status: 'fresh',
      verified_at: '2026-06-24T10:00:00Z',
      evidence: [
        {
          claim_type: 'testnet_task',
          captured_at: '2026-06-24T06:00:00Z',
        },
      ],
    },
  });

  assert.equal(result.required, false);
  assert.deepEqual(result.reasons, []);
});

test('exports stale verified projects into raw candidate queue for the same AI review pipeline', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-reverify-'));
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/api/projects?')) {
      return jsonResponse({
        items: [
          {
            slug: 'stale-project',
            canonical_name: 'Stale Project',
            freshness_status: 'fresh',
            verified_at: '2026-06-24T10:00:00Z',
          },
          {
            slug: 'fresh-project',
            canonical_name: 'Fresh Project',
            freshness_status: 'fresh',
            verified_at: '2026-06-24T10:00:00Z',
          },
        ],
        total: 2,
      });
    }
    if (String(url).endsWith('/api/projects/stale-project')) {
      return jsonResponse({
        project_id: 10,
        slug: 'stale-project',
        canonical_name: 'Stale Project',
        freshness_status: 'fresh',
        verified_at: '2026-06-24T10:00:00Z',
        evidence: [
          {
            source_url: 'https://docs.example.com/stale',
            quote_text: 'Stale Project has an active points program.',
            captured_at: '2026-06-23T10:00:00Z',
            evidence_type: 'official_docs',
            claim_type: 'points_program',
            claim: '官方文档曾确认积分计划。',
          },
        ],
      });
    }
    if (String(url).endsWith('/api/projects/fresh-project')) {
      return jsonResponse({
        project_id: 11,
        slug: 'fresh-project',
        canonical_name: 'Fresh Project',
        freshness_status: 'fresh',
        verified_at: '2026-06-24T10:00:00Z',
        evidence: [
          {
            source_url: 'https://docs.example.com/fresh',
            quote_text: 'Fresh Project has an active testnet task.',
            captured_at: '2026-06-24T06:00:00Z',
            evidence_type: 'official_docs',
            claim_type: 'testnet_task',
            claim: '官方文档确认测试网任务。',
          },
        ],
      });
    }
    throw new Error(`unexpected url ${url}`);
  };

  const result = await exportVerifiedReverificationQueue({
    projectRoot: root,
    runId: '20260624T120000Z',
    now: new Date('2026-06-24T12:00:00Z'),
    apiBaseUrl: 'http://api.example',
    fetchImpl,
  });

  assert.equal(result.exportedCount, 1);
  assert.ok(calls.includes('http://api.example/api/projects/stale-project'));
  const raw = JSON.parse(await readFile(join(result.runDir, 'raw-candidates.json'), 'utf8'));
  assert.equal(raw.pending_source.status, 'exported_from_verified_reverification');
  assert.equal(raw.candidates[0].name, 'Stale Project');
  assert.equal(raw.candidates[0].source, 'server_verified_reverification');
  assert.equal(raw.candidates[0].metadata.slug, 'stale-project');
  assert.deepEqual(raw.candidates[0].metadata.reverify_reasons, ['opportunity_evidence_stale:points_program:26h']);
});

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  };
}
