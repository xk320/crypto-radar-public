import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { candidateReviewInputHash } from './local-profile-enrichment.mjs';

const execFileAsync = promisify(execFile);

test('builds x reverification payload with server-compatible local agent audit hash', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-x-reverify-'));
  const reviewDir = join(root, '.codex/x-candidate-reverification');
  await mkdir(reviewDir, { recursive: true });
  await writeFile(
    join(reviewDir, 'reverification-summary.json'),
    JSON.stringify(
      {
        accepted_verified: [
          {
            candidate_id: 1001,
            canonical_name: 'Example Testnet',
            lifecycle_stage: 'testnet',
            opportunity_type: 'testnet_task',
            primary_chain: 'Example L1',
            risk_level: 'medium',
            official_url: 'https://docs.example.com/testnet',
            source_urls: ['https://docs.example.com/testnet'],
            evidence_quotes: [{ quote: 'Example Testnet has an active public testnet task.' }],
            summary: 'Example Testnet 已由官方文档确认测试网任务。',
            recommended_action: '查看官方测试网任务并记录成本。',
          },
        ],
        review_results: [],
      },
      null,
      2,
    ),
    'utf8',
  );

  await execFileAsync('node', ['scripts/build-x-reverification-payloads.mjs', root], { cwd: process.cwd() });

  const payload = JSON.parse(await readFile(join(reviewDir, 'verified-candidates-payload.json'), 'utf8'));
  const candidate = payload.candidates[0];
  assert.equal(candidate.name, 'Example Testnet');
  assert.equal(candidate.verification_method, 'local_agent_cross_source_review');
  assert.equal(candidate.verification_audit.input_hash, candidateReviewInputHash(candidate));
});
