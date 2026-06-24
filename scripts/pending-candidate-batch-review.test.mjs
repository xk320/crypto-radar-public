import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { tmpdir } from 'node:os';

import {
  buildReviewEvidence,
  classifyPendingCandidate,
  reviewPendingCandidatesBatch,
} from './pending-candidate-batch-review.mjs';

test('classifies candidate as verified when official page contains required evidence', async () => {
  const candidate = {
    candidate_id: 10,
    raw_name: 'GoodNet',
    platform: 'public_airdropalert',
    candidate_url: 'https://airdropalert.com/airdrops/goodnet/',
    raw_candidate: {
      name: 'GoodNet',
      source: 'public_airdropalert',
      run_id: '20260624T120000Z',
      evidence: [
        {
          source_url: 'https://airdropalert.com/airdrops/goodnet/',
          quote_text: 'GoodNet airdrop campaign links to official website.',
          source_type: 'airdrop_site',
          supports_fact: 'candidate_project',
          access_status: 'accessible',
          claim: '聚合站发现候选。',
        },
      ],
    },
  };
  const pages = new Map([
    ['https://airdropalert.com/airdrops/goodnet/', '<a href="https://goodnet.example/docs">Official docs</a>'],
    ['https://goodnet.example/docs', [
      '<h1>GoodNet is a modular L2 network.</h1>',
      '<p>GoodNet testnet is live and open to users.</p>',
      '<p>Network RPC endpoint is https://rpc.goodnet.example.</p>',
      '<p>Users can earn testnet rewards by completing tasks.</p>',
      '<p>Rewards and network parameters may change during upgrades.</p>',
    ].join('\n')],
  ]);

  const result = await classifyPendingCandidate(candidate, {
    runId: '20260624T120000Z',
    now: new Date('2026-06-24T12:00:00Z'),
    fetchImpl: fakeFetch(pages),
  });

  assert.equal(result.status, 'verified');
  assert.equal(result.candidate.name, 'GoodNet');
  assert.equal(result.candidate.verification_method, 'local_agent_cross_source_review');
  assert.equal(result.candidate.verification_audit.decision_json.lifecycle_stage, 'testnet');
  assert.equal(result.candidate.evidence.length, 5);
});

test('classifies candidate as unverified when no official source can be confirmed', async () => {
  const candidate = {
    candidate_id: 11,
    raw_name: 'RumorCoin',
    platform: 'public_bitcointalk_altcoins',
    candidate_url: 'https://bitcointalk.org/index.php?topic=1.0',
    raw_candidate: {
      name: 'RumorCoin',
      source: 'public_bitcointalk_altcoins',
      run_id: '20260624T120000Z',
      evidence: [
        {
          source_url: 'https://bitcointalk.org/index.php?topic=1.0',
          quote_text: '[ANN] RumorCoin mining soon',
          source_type: 'bitcointalk_altcoin_announcement',
          supports_fact: 'candidate_project',
          access_status: 'accessible',
          claim: '论坛发现候选。',
        },
      ],
    },
  };

  const result = await classifyPendingCandidate(candidate, {
    runId: '20260624T120000Z',
    now: new Date('2026-06-24T12:00:00Z'),
    fetchImpl: fakeFetch(new Map([
      ['https://bitcointalk.org/index.php?topic=1.0', '<html>[ANN] RumorCoin mining soon</html>'],
    ])),
  });

  assert.equal(result.status, 'unverified');
  assert.equal(result.reviewResult.candidate_id, 11);
  assert.match(result.reviewResult.reason, /无法从官方或可信来源/);
});

test('batch review fetches pending candidates concurrently and submits verified plus unresolved results', async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), 'crypto-radar-pending-review-'));
  const calls = [];
  const pages = new Map([
    ['https://source.example/a', '<a href="https://alpha.example/docs">official docs</a>'],
    ['https://alpha.example/docs', [
      'Alpha is an Ethereum L2 network.',
      'Alpha mainnet is live.',
      'Chain status is active on Ethereum.',
      'Users can earn points rewards.',
      'Points rewards may change and are not guaranteed.',
    ].join('\n')],
    ['https://source.example/b', 'Beta only appears on this source page.'],
  ]);
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET' });
    if (String(url).endsWith('/api/discovery/pending-candidates?limit=2')) {
      return jsonResponse({
        total: 2,
        candidates: [
          pendingCandidate(1, 'Alpha', 'https://source.example/a'),
          pendingCandidate(2, 'Beta', 'https://source.example/b'),
        ],
      });
    }
    if (String(url).endsWith('/api/discovery/candidates')) {
      const body = JSON.parse(options.body);
      assert.equal(body.candidates.length, 1);
      assert.equal(body.candidates[0].name, 'Alpha');
      return jsonResponse({ accepted_count: 1, rejected_count: 0, decisions: [] });
    }
    if (String(url).endsWith('/api/discovery/candidate-review-results')) {
      const body = JSON.parse(options.body);
      assert.equal(body.results.length, 1);
      assert.equal(body.results[0].candidate_id, 2);
      return jsonResponse({ updated_count: 1, skipped_count: 0, results: [] });
    }
    return fakeFetch(pages)(url, options);
  };

  const result = await reviewPendingCandidatesBatch({
    projectRoot,
    apiBaseUrl: 'http://api.example',
    tokenValue: 'token',
    limit: 2,
    concurrency: 2,
    runId: '20260624T120000Z',
    now: new Date('2026-06-24T12:00:00Z'),
    fetchImpl,
  });

  assert.equal(result.total, 2);
  assert.equal(result.verifiedCount, 1);
  assert.equal(result.unverifiedCount, 1);
  assert.ok(calls.some((call) => call.url.endsWith('/api/discovery/candidates')));
  assert.ok(calls.some((call) => call.url.endsWith('/api/discovery/candidate-review-results')));

  const rawCandidates = JSON.parse(await readFile(join(result.runDir, 'raw-candidates.json'), 'utf8'));
  const aiReview = JSON.parse(await readFile(join(result.runDir, 'ai-review.json'), 'utf8'));
  const pipelineResult = JSON.parse(await readFile(join(result.runDir, 'pipeline-result.json'), 'utf8'));
  assert.equal(rawCandidates.pending_source.status, 'exported_from_server_pending_queue');
  assert.equal(rawCandidates.pending_source.exported_count, 2);
  assert.equal(aiReview.reviews.length, 2);
  assert.equal(pipelineResult.status, 'pending_candidate_review_completed');
  assert.equal(pipelineResult.submissionSummary.accepted_count, 1);
  assert.equal(pipelineResult.submissionSummary.rejected_count, 1);
});

test('buildReviewEvidence extracts exact quotes for required fact types', () => {
  const evidence = buildReviewEvidence({
    name: 'QuoteNet',
    officialUrl: 'https://quotenet.example/docs',
    text: [
      'QuoteNet is a decentralized compute network.',
      'QuoteNet testnet is live.',
      'RPC endpoint is https://rpc.quotenet.example.',
      'Participants can mine rewards with GPU workers.',
      'Rewards may change and hardware costs are not guaranteed.',
    ].join('\n'),
    capturedAt: '2026-06-24T12:00:00Z',
  });

  assert.deepEqual(
    evidence.map((item) => item.supports_fact),
    ['project_exists', 'testnet_status', 'network_params', 'risk_assessment', 'mining_reward'],
  );
});

function pendingCandidate(id, name, url) {
  return {
    candidate_id: id,
    raw_name: name,
    platform: 'public_airdropalert',
    candidate_url: url,
    decision_status: 'pending_ai_review',
    raw_candidate: {
      name,
      source: 'public_airdropalert',
      run_id: 'old-run',
      evidence: [
        {
          source_url: url,
          quote_text: `${name} candidate source page.`,
          source_type: 'airdrop_site',
          supports_fact: 'candidate_project',
          access_status: 'accessible',
          claim: '发现候选。',
        },
      ],
    },
  };
}

function fakeFetch(pages) {
  return async (url) => {
    const key = String(url);
    if (!pages.has(key)) return textResponse('', 404);
    return textResponse(pages.get(key), 200);
  };
}

function textResponse(body, status) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  };
}

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  };
}
