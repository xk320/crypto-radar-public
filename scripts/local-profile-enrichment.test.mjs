import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/local-profile-enrichment.mjs')).href;
const { candidateReviewInputHash, runLocalProfileEnrichment } = await import(moduleUrl);

const megaEthBodies = new Map([
  [
    'https://docs.megaeth.com/readme.md',
    'Welcome to the MegaETH documentation. MegaETH is a high-performance Ethereum L2 with \\~10ms block times and real-time transaction processing.',
  ],
  [
    'https://docs.megaeth.com/user-guide/connect.md',
    [
      '# Connect to MegaETH',
      '{% tab title="Mainnet" %}',
      '| Parameter              | Value                                                                                                                                             |',
      '| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |',
      '| **Network Name**       | MegaETH                                                                                                                                           |',
      '| **RPC URL**            | <code class="expression">space.vars.mainnet\\_rpc</code>                                                                                           |',
      '{% tab title="Testnet" %}',
      '**RPC endpoints are rate limited and may change.** Always check this page for the latest URLs and status.',
      '**Testnet is not incentivized.** Testnet tokens and transactions have no real monetary value. Everything on the chain is solely for experimental purposes.',
    ].join('\n'),
  ],
]);

test('rejects MegaETH when official evidence has no actionable airdrop or mining opportunity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'MegaETH', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(megaEthReview(runId)), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    now: '2026-06-22T12:00:00.123Z',
    fetchImpl: fakeFetch(megaEthBodies),
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /缺少空投、测试网任务、挖矿或激励证据/);
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  assert.deepEqual(payload.candidates, []);
});

test('rejects profile when required official quote cannot be re-read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(genericReview(runId)), 'utf8');
  const brokenBodies = new Map([
    ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
    ['https://docs.generic.example/network.md', 'Mainnet page is temporarily unavailable.'],
  ]);

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    now: '2026-06-22T12:00:00Z',
    fetchImpl: fakeFetch(brokenBodies),
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'official_quote_not_found');
  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.equal(queue.candidates[0].reason, 'official_quote_not_found');
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  assert.deepEqual(payload.candidates, []);
});

test('rejects MegaETH when AI review file is missing instead of fabricating audit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'MegaETH', source: 'public_search' }] }),
    'utf8',
  );

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    now: '2026-06-22T12:00:00Z',
    fetchImpl: fakeFetch(megaEthBodies),
  });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'ai_review_missing');
});

test('records explicit ai rejected review without leaving candidate pending in ai queue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'MegaETH', source: 'public_dropstab_activities' }] }),
    'utf8',
  );
  const review = megaEthReview(runId);
  review.reviews[0].decision_json = {
    decision: 'rejected',
    project_name: 'MegaETH',
    canonical_project_name: 'MegaETH',
    lifecycle_stage: 'mainnet',
    primary_chain: 'Ethereum L2',
    risk_level: 'medium',
    current_score: null,
    score_status: 'rejected',
    tracking_decision: 'skip',
    rejection_rule_id: 'no_actionable_opportunity',
    risk_flags: ['testnet_not_incentivized'],
    reason: '官方文档确认测试网不激励，当前没有空投、挖矿或激励证据，不能进入机会监控。',
  };
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    now: '2026-06-22T12:00:00Z',
    fetchImpl: fakeFetch(megaEthBodies),
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  assert.equal(result.aiReviewQueueCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'no_actionable_opportunity');
  assert.match(rejected.candidates[0].reason, /测试网不激励/);
  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.deepEqual(queue.candidates, []);
});

test('does not accept batch rejection when review only has aggregator candidate evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({
      candidates: [
        {
          name: 'Interstate',
          source: 'public_airdrops_io',
          evidence: [
            {
              source_url: 'https://airdrops.io/interstate/',
              quote_text: 'Ongoing Confirmed Interstate Actions: Complete social quests, trade and refer users to earn CLAIM AIRDROP',
              source_type: 'airdrops_io',
              supports_fact: 'airdrop_program',
              access_status: 'candidate_only',
            },
          ],
        },
      ],
    }),
    'utf8',
  );
  await writeFile(
    join(runDir, 'ai-review.json'),
    JSON.stringify({
      reviews: [
        {
          name: 'Interstate',
          source: 'public_airdrops_io',
          provider: 'codex_agent',
          model: 'gpt-5-codex',
          started_at: '2026-06-22T12:00:00Z',
          completed_at: '2026-06-22T12:00:01Z',
          degradation_status: 'none',
          run_id: runId,
          evidence: [
            {
              source_url: 'https://airdrops.io/interstate/',
              quote_text: 'Ongoing Confirmed Interstate Actions: Complete social quests, trade and refer users to earn CLAIM AIRDROP',
              source_type: 'airdrops_io',
              supports_fact: 'airdrop_program',
              access_status: 'candidate_only',
              claim: '聚合站发现候选机会。',
            },
          ],
          decision_json: {
            decision: 'rejected',
            project_name: 'Interstate',
            canonical_project_name: 'Interstate',
            lifecycle_stage: 'unknown',
            primary_chain: 'unknown',
            risk_level: 'unknown',
            current_score: 0,
            score_status: 'rejected',
            tracking_decision: 'skip',
            rejection_rule_id: 'missing_official_cross_source_profile',
            risk_flags: ['aggregator_only_signal'],
            reason: '只有聚合站线索。',
          },
        },
      ],
    }),
    'utf8',
  );

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  assert.equal(result.aiReviewQueueCount, 1);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_rejection');
  assert.match(rejected.candidates[0].reason, /非 X\/非聚合站独立证据/);
  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.equal(queue.candidates[0].name, 'Interstate');
  assert.equal(queue.candidates[0].reason, 'invalid_ai_rejection');
});

test('rejects MegaETH review without evidence instead of using hardcoded evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'MegaETH', source: 'public_search' }] }),
    'utf8',
  );
  const review = megaEthReview(runId);
  delete review.reviews[0].evidence;
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(megaEthBodies),
  });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /缺少 project_exists|缺少可回读证据数组/);
});

test('rejects dynamic review that does not cover required facts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence = review.reviews[0].evidence.filter((item) => item.supports_fact === 'project_exists');
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /mainnet_status/);
  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.equal(queue.candidates[0].reason, 'invalid_ai_review');
});

test('rejects review when lifecycle stage is not supported by matching evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].decision_json.lifecycle_stage = 'mainnet';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) =>
    item.supports_fact === 'mainnet_status' ? { ...item, supports_fact: 'testnet_status', quote_text: 'Testnet network name is Generic L2.' } : item,
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /lifecycle_stage/);
});

test('rejects unsupported lifecycle stage before server submission', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].decision_json.lifecycle_stage = 'mainnet_rewards';
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /lifecycle_stage 非法/);
});

test('rejects review evidence from x or candidate-only sources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence[0] = {
    ...review.reviews[0].evidence[0],
    source_url: 'https://x.com/example/status/1',
    source_type: 'x',
    access_status: 'candidate_only',
  };
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /source_type|access_status/);
});

test('rejects review evidence from non-whitelisted source types', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence[0].source_type = 'random_blog';
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /source_type/);
});

test('rejects review evidence from local or private source URLs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence[0].source_url = 'http://0.0.0.0/project';
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(new Map()) });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /本机或内网/);
});

test('queues every discovered candidate for AI review instead of requiring hardcoded profile rules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Unknown Protocol', source: 'public_search' }] }),
    'utf8',
  );

  const result = await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(megaEthBodies) });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].name, 'Unknown Protocol');
  assert.equal(rejected.candidates[0].rejection_rule_id, 'ai_review_missing');
  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.equal(queue.candidates.length, 1);
  assert.equal(queue.candidates[0].name, 'Unknown Protocol');
  assert.equal(queue.candidates[0].status, 'needs_ai_review');
  assert.equal(queue.candidates[0].reason, 'ai_review_missing');
  assert.match(queue.candidates[0].required_output_contract, /ai-review\.json/);
});

test('queues hardcoded candidates when the AI review file is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({
      candidates: [
        {
          name: 'MegaETH',
          source: 'public_dropstab_activities',
          evidence: [{ source_url: 'https://dropstab.com/coins/megaeth/activities', quote_text: 'MegaETH Point Farming' }],
        },
      ],
    }),
    'utf8',
  );

  await runLocalProfileEnrichment({ projectRoot: root, runId, fetchImpl: fakeFetch(megaEthBodies) });

  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.equal(queue.candidates.length, 1);
  assert.equal(queue.candidates[0].name, 'MegaETH');
  assert.equal(queue.candidates[0].reason, 'ai_review_missing');
  assert.deepEqual(queue.candidates[0].discovery_evidence_urls, ['https://dropstab.com/coins/megaeth/activities']);
});

test('project-scoped enrichment still queues other discovered candidates for AI review', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({
      candidates: [
        { name: 'MegaETH', source: 'public_search' },
        { name: 'Unknown Protocol', source: 'public_search' },
      ],
    }),
    'utf8',
  );

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    project: 'MegaETH',
    fetchImpl: fakeFetch(megaEthBodies),
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 2);
  const queue = JSON.parse(await readFile(join(runDir, 'ai-review-queue.json'), 'utf8'));
  assert.deepEqual(queue.candidates.map((item) => item.name).sort(), ['MegaETH', 'Unknown Protocol']);
  assert.deepEqual([...new Set(queue.candidates.map((item) => item.reason))], ['ai_review_missing']);
});

test('enriches a non-hardcoded project from AI review evidence when quotes verify', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  assert.equal(payload.candidates[0].name, 'Generic L2');
  assert.equal(payload.candidates[0].verification_audit.decision_json.primary_chain, 'Ethereum L2');
  assert.deepEqual(
    payload.candidates[0].evidence.map((item) => item.supports_fact).sort(),
    ['mainnet_status', 'mining_reward', 'network_params', 'project_exists', 'risk_assessment'],
  );
  assert.equal(payload.candidates[0].verification_audit.input_hash, candidateReviewInputHash(payload.candidates[0]));
});

test('accepts official launch-on-chain wording as mainnet status evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic PayFi', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic PayFi';
  review.reviews[0].decision_json.project_name = 'Generic PayFi';
  review.reviews[0].decision_json.canonical_project_name = 'Generic PayFi';
  review.reviews[0].decision_json.primary_chain = 'Solana';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) => {
    if (item.source_url.includes('/project.md')) {
      return {
        ...item,
        source_url: 'https://docs.generic.example/project.md',
        quote_text: 'Generic PayFi is a PayFi protocol built on Solana.',
      };
    }
    if (item.supports_fact === 'mainnet_status') {
      return {
        ...item,
        source_url: 'https://docs.generic.example/network.md',
        quote_text: 'Since its launch on Solana in 2024, Generic PayFi has delivered sustainable yields to liquidity providers.',
      };
    }
    return { ...item, source_url: 'https://docs.generic.example/network.md' };
  });
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic PayFi is a PayFi protocol built on Solana.'],
      ['https://docs.generic.example/network.md', 'Since its launch on Solana in 2024, Generic PayFi has delivered sustainable yields to liquidity providers. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official Hyperliquid-native wording as mainnet status evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic Hyper', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic Hyper';
  review.reviews[0].decision_json.project_name = 'Generic Hyper';
  review.reviews[0].decision_json.canonical_project_name = 'Generic Hyper';
  review.reviews[0].decision_json.primary_chain = 'Hyperliquid';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) => {
    if (item.source_url.includes('/project.md')) {
      return {
        ...item,
        source_url: 'https://docs.generic.example/project.md',
        quote_text: 'Generic Hyper is a liquid staking protocol built natively on Hyperliquid.',
      };
    }
    if (item.supports_fact === 'mainnet_status') {
      return {
        ...item,
        source_url: 'https://docs.generic.example/network.md',
        quote_text: 'The GHY token launch took place on November 27th, 2025 on Hyperliquid, representing the first major token launch in the ecosystem.',
      };
    }
    if (item.supports_fact === 'network_params') {
      return {
        ...item,
        supports_fact: 'chain_status',
        source_url: 'https://docs.generic.example/project.md',
        quote_text: 'Generic Hyper is a liquid staking protocol built natively on Hyperliquid.',
        claim: '官方文档确认项目部署链上下文。',
      };
    }
    return { ...item, source_url: 'https://docs.generic.example/network.md' };
  });
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic Hyper is a liquid staking protocol built natively on Hyperliquid.'],
      ['https://docs.generic.example/network.md', 'The GHY token launch took place on November 27th, 2025 on Hyperliquid, representing the first major token launch in the ecosystem. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official production-real-funds wording as mainnet status evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic Exchange', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic Exchange';
  review.reviews[0].decision_json.project_name = 'Generic Exchange';
  review.reviews[0].decision_json.canonical_project_name = 'Generic Exchange';
  review.reviews[0].decision_json.primary_chain = 'ZKsync Validium';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) => {
    if (item.source_url.includes('/project.md')) {
      return {
        ...item,
        source_url: 'https://docs.generic.example/getting-started',
        quote_text: 'Generic Exchange is building on ZKsync for scalability and zero gas trading.',
      };
    }
    if (item.supports_fact === 'mainnet_status') {
      return {
        ...item,
        source_url: 'https://docs.generic.example/getting-started',
        quote_text: 'Access the Generic Exchange mainnet web app (live trading UI) at: https://generic.example/ This is the production environment with real funds.',
      };
    }
    return { ...item, source_url: 'https://docs.generic.example/getting-started' };
  });
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/getting-started', 'Generic Exchange is building on ZKsync for scalability and zero gas trading. Access the Generic Exchange mainnet web app (live trading UI) at: https://generic.example/ This is the production environment with real funds. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('matches readable evidence quotes when source HTML splits text with tags', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(genericReview(runId)), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', '<p><strong>Generic L2</strong> is an Ethereum L2 project.</p>'],
      ['https://docs.generic.example/network.md', '<main>Mainnet network name is <a>Generic L2</a>. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.</main>'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official network parameter wording with ChainID and RPC Public Endpoint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) =>
    item.supports_fact === 'network_params'
      ? { ...item, quote_text: 'RPC Public Endpoint https://rpc.generic.example Explorer https://explorer.generic.example ChainID 688689' }
      : item,
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC Public Endpoint https://rpc.generic.example Explorer https://explorer.generic.example ChainID 688689 RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts chain registry evidence for network parameters', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) =>
    item.supports_fact === 'network_params'
      ? {
          ...item,
          source_url: 'https://chain-registry.example/generic-l2-testnet',
          quote_text: 'Generic L2 Testnet Chain ID 267 RPC https://267.rpc.example Explorer https://explorer.generic.example',
          source_type: 'chain_registry',
        }
      : item,
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
      ['https://chain-registry.example/generic-l2-testnet', 'Generic L2 Testnet Chain ID 267 RPC https://267.rpc.example Explorer https://explorer.generic.example'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official mainnet wording that lists currently available chains', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) =>
    item.supports_fact === 'mainnet_status'
      ? { ...item, quote_text: 'Generic L2 is currently available on Arbitrum One, Base, Optimism and Polygon PoS.' }
      : item,
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Generic L2 is currently available on Arbitrum One, Base, Optimism and Polygon PoS. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official live-for-everyone wording on named mainnet', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic Yield', source: 'public_airdropalert' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic Yield';
  review.reviews[0].decision_json.project_name = 'Generic Yield';
  review.reviews[0].decision_json.primary_chain = 'Solana Mainnet';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) => {
    if (item.supports_fact === 'project_exists') {
      return { ...item, quote_text: 'Generic Yield is a decentralized yield protocol that allows users to trade fixed and variable DeFi yields.' };
    }
    if (item.supports_fact === 'mainnet_status') {
      return { ...item, quote_text: 'Generic Yield v2 is now live for everyone on Solana mainnet, setting a new standard for portfolio construction and yield management across onchain rate markets.' };
    }
    if (item.supports_fact === 'network_params') {
      return { ...item, supports_fact: 'chain_status', quote_text: 'Generic Yield is a decentralized yield protocol through smart contracts deployed on the Solana blockchain.' };
    }
    return item;
  });
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', [
        'Generic Yield is a decentralized yield protocol that allows users to trade fixed and variable DeFi yields.',
        'Generic Yield v2 is now live for everyone on Solana mainnet, setting a new standard for portfolio construction and yield management across onchain rate markets.',
        'Generic Yield is a decentralized yield protocol through smart contracts deployed on the Solana blockchain.',
        'RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.',
      ].join('\n')],
      ['https://docs.generic.example/network.md', [
        'Generic Yield is a decentralized yield protocol that allows users to trade fixed and variable DeFi yields.',
        'Generic Yield v2 is now live for everyone on Solana mainnet, setting a new standard for portfolio construction and yield management across onchain rate markets.',
        'Generic Yield is a decentralized yield protocol through smart contracts deployed on the Solana blockchain.',
        'RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.',
      ].join('\n')],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official mainnet primary chain wording without requiring address in the same quote', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic Yield', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic Yield';
  review.reviews[0].decision_json.project_name = 'Generic Yield';
  review.reviews[0].decision_json.primary_chain = 'Ethereum Mainnet';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) => {
    if (item.supports_fact === 'project_exists') {
      return { ...item, quote_text: 'Generic Yield is a yield protocol that brings institutional-grade, market-neutral yield strategies on-chain.' };
    }
    if (item.supports_fact === 'mainnet_status') {
      return { ...item, quote_text: 'Ethereum Mainnet is the primary chain and will hold the canonical token behind a Lock & Release token pool.' };
    }
    if (item.supports_fact === 'network_params') {
      return { ...item, quote_text: 'RPC URL is https://rpc.generic.example.' };
    }
    return item;
  });
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic Yield is a yield protocol that brings institutional-grade, market-neutral yield strategies on-chain.'],
      ['https://docs.generic.example/network.md', 'Ethereum Mainnet is the primary chain and will hold the canonical token behind a Lock & Release token pool. trUSD 0xd0580192E98eA6CEB9c7b6191Ed2E27560911697 ✓ RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official RPC chain details as mainnet status for live PoW mining candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic GPU Chain', source: 'public_bitcointalk_altcoins' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic GPU Chain';
  review.reviews[0].decision_json.project_name = 'Generic GPU Chain';
  review.reviews[0].decision_json.canonical_project_name = 'Generic GPU Chain';
  review.reviews[0].decision_json.lifecycle_stage = 'mainnet';
  review.reviews[0].decision_json.primary_chain = 'Generic GPU Chain';
  review.reviews[0].decision_json.tracking_decision = 'track';
  review.reviews[0].decision_json.reason = '官方文档给出链参数、浏览器和 GPU 挖矿方式，按高风险 PoW 挖矿候选跟踪。';
  review.reviews[0].evidence = [
    {
      source_url: 'https://generic-gpu-chain.example/book',
      quote_text: 'Generic GPU Chain is a hybrid Proof-of-Work cryptocurrency powered by GPU mining.',
      source_type: 'official_docs',
      supports_fact: 'project_exists',
      access_status: 'accessible',
      claim: '官方文档确认项目主体和 GPU PoW 定位。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/quickstart',
      quote_text: 'Network Name Generic GPU Chain RPC URL https://rpc.generic.example Chain ID 70088 Symbol GGC Block Explorer https://scan.generic.example',
      source_type: 'official_docs',
      supports_fact: 'mainnet_status',
      access_status: 'accessible',
      claim: '官方文档给出可连接链参数和浏览器，证明网络已可用。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/quickstart',
      quote_text: 'Network Name Generic GPU Chain RPC URL https://rpc.generic.example Chain ID 70088 Symbol GGC Block Explorer https://scan.generic.example',
      source_type: 'official_docs',
      supports_fact: 'network_params',
      access_status: 'accessible',
      claim: '官方文档给出 RPC、Chain ID 和浏览器。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/mine',
      quote_text: 'To mine: Run GGC node Point miner to your node RPC Set your wallet as coinbase Mine blocks and receive rewards every block you find.',
      source_type: 'official_docs',
      supports_fact: 'mining_reward',
      access_status: 'accessible',
      claim: '官方文档确认挖矿参与方式和区块奖励。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/mine',
      quote_text: 'Every block all reward movement is visible on the Blockscout explorer: miner reward landing in wallet.',
      source_type: 'official_docs',
      supports_fact: 'risk_assessment',
      access_status: 'accessible',
      claim: '官方文档只说明链上奖励流转，早期 PoW 项目仍需按高风险观察。',
    },
  ];
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://generic-gpu-chain.example/book', 'Generic GPU Chain is a hybrid Proof-of-Work cryptocurrency powered by GPU mining.'],
      ['https://generic-gpu-chain.example/quickstart', 'Network Name Generic GPU Chain RPC URL https://rpc.generic.example Chain ID 70088 Symbol GGC Block Explorer https://scan.generic.example'],
      ['https://generic-gpu-chain.example/mine', [
        'To mine: Run GGC node Point miner to your node RPC Set your wallet as coinbase Mine blocks and receive rewards every block you find.',
        'Every block all reward movement is visible on the Blockscout explorer: miner reward landing in wallet.',
      ].join('\n')],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official scheduled mainnet launch evidence for early PoW mining candidates without marking them live mainnet', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic GPU Chain', source: 'public_bitcointalk_altcoins' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic GPU Chain';
  review.reviews[0].decision_json.project_name = 'Generic GPU Chain';
  review.reviews[0].decision_json.canonical_project_name = 'Generic GPU Chain';
  review.reviews[0].decision_json.lifecycle_stage = 'prelaunch';
  review.reviews[0].decision_json.primary_chain = 'Generic GPU Chain / EVM';
  review.reviews[0].decision_json.tracking_decision = 'watch';
  review.reviews[0].decision_json.reason = '官方已公布主网启动时间和 GPU PoW 挖矿机制，当前作为启动前挖矿候选观察。';
  review.reviews[0].evidence = [
    {
      source_url: 'https://generic-gpu-chain.example/',
      quote_text: 'Generic GPU Chain is a high-performance, fully EVM-compatible Layer-1 blockchain powered by GPU mining.',
      source_type: 'official_website',
      supports_fact: 'project_exists',
      access_status: 'accessible',
      claim: '官网确认项目主体和定位。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/',
      quote_text: 'MAINNET LAUNCH 01 July 2026 · 00:00 UTC',
      source_type: 'official_website',
      supports_fact: 'mainnet_status',
      access_status: 'accessible',
      claim: '官网确认主网启动时间已排期，当前不能当作已上线主网。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/',
      quote_text: 'The GPU-focused Proof-of-Work algorithm securing the Generic GPU Chain network.',
      source_type: 'official_website',
      supports_fact: 'chain_status',
      access_status: 'accessible',
      claim: '官网确认链和共识机制。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/',
      quote_text: 'WarpMiner is the official mining software for Generic GPU Chain, designed specifically for the GPU algorithm.',
      source_type: 'official_website',
      supports_fact: 'mining_program',
      access_status: 'accessible',
      claim: '官网确认官方矿工和挖矿参与方向。',
    },
    {
      source_url: 'https://generic-gpu-chain.example/',
      quote_text: 'Generic GPU Chain launched without a premine. Development funding is distributed transparently through an additional 2 coins per block during the first 5,000,000 blocks.',
      source_type: 'official_website',
      supports_fact: 'risk_assessment',
      access_status: 'accessible',
      claim: '官网披露无预挖和开发资金机制，仍需按高风险早期 PoW 项目观察。',
    },
  ];
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://generic-gpu-chain.example/', [
        'Generic GPU Chain is a high-performance, fully EVM-compatible Layer-1 blockchain powered by GPU mining.',
        'MAINNET LAUNCH 01 July 2026 · 00:00 UTC',
        'The GPU-focused Proof-of-Work algorithm securing the Generic GPU Chain network.',
        'WarpMiner is the official mining software for Generic GPU Chain, designed specifically for the GPU algorithm.',
        'Generic GPU Chain launched without a premine. Development funding is distributed transparently through an additional 2 coins per block during the first 5,000,000 blocks.',
      ].join('\n')],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  assert.equal(payload.candidates[0].verification_audit.decision_json.lifecycle_stage, 'prelaunch');
  assert.equal(payload.candidates[0].verification_audit.decision_json.tracking_decision, 'watch');
});

test('corrects prelaunch lifecycle when verified evidence says token airdrop already occurred', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Grass', source: 'public_airdrop_site' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Grass';
  review.reviews[0].decision_json.project_name = 'Grass';
  review.reviews[0].decision_json.canonical_project_name = 'Grass';
  review.reviews[0].decision_json.lifecycle_stage = 'prelaunch';
  review.reviews[0].decision_json.primary_chain = 'Solana / Grass Network';
  review.reviews[0].decision_json.reason = 'AI 审核错误地按启动前项目观察。';
  review.reviews[0].evidence = [
    {
      source_url: 'https://www.grass.io/',
      quote_text: 'Grass turns the unused part of your internet into rewards.',
      source_type: 'official_website',
      supports_fact: 'project_exists',
      access_status: 'accessible',
      claim: '官网确认 Grass 项目主体和产品定位。',
    },
    {
      source_url: 'https://www.grass.io/',
      quote_text: 'The first airdrop of Grass Tokens occurred on October 28, 2024.',
      source_type: 'official_website',
      supports_fact: 'mainnet_status',
      access_status: 'accessible',
      claim: '官网确认首轮 Grass Token 空投已经发生，不能按启动前项目展示。',
    },
    {
      source_url: 'https://www.grass.io/',
      quote_text: 'Users who were eligible to receive Grass Tokens in the initial airdrop and who did not participate as a result of not submitting their public wallet address before the airdrop deadline, will be given the opportunity to participate in future airdrops of Grass Tokens.',
      source_type: 'official_website',
      supports_fact: 'airdrop_program',
      access_status: 'accessible',
      claim: '官网说明仍可能存在后续 Grass Token 空投参与窗口。',
    },
    {
      source_url: 'https://www.coingecko.com/en/coins/grass',
      quote_text: 'GRASS tokens can be traded on centralized crypto exchanges.',
      source_type: 'coingecko',
      supports_fact: 'chain_status',
      access_status: 'accessible',
      claim: 'CoinGecko 确认 GRASS 已可交易，作为已上线状态佐证。',
    },
    {
      source_url: 'https://www.grass.io/',
      quote_text: 'Grass cannot see your private data or online activity, only the unused part of your connection is shared.',
      source_type: 'official_website',
      supports_fact: 'risk_assessment',
      access_status: 'accessible',
      claim: '官网说明隐私边界，但仍需评估带宽共享风险。',
    },
  ];
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://www.grass.io/', [
        'Grass turns the unused part of your internet into rewards.',
        'The first airdrop of Grass Tokens occurred on October 28, 2024.',
        'Users who were eligible to receive Grass Tokens in the initial airdrop and who did not participate as a result of not submitting their public wallet address before the airdrop deadline, will be given the opportunity to participate in future airdrops of Grass Tokens.',
        'Grass cannot see your private data or online activity, only the unused part of your connection is shared.',
      ].join('\n')],
      ['https://www.coingecko.com/en/coins/grass', 'GRASS tokens can be traded on centralized crypto exchanges.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  const decision = payload.candidates[0].verification_audit.decision_json;
  assert.equal(decision.lifecycle_stage, 'mainnet');
  assert.ok(decision.risk_flags.includes('lifecycle_corrected_from_evidence'));
});

test('adds official website social links as verified profile evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Casper Network', source: 'server_pending_queue' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Casper Network';
  review.reviews[0].decision_json.project_name = 'Casper Network';
  review.reviews[0].decision_json.canonical_project_name = 'Casper Network';
  review.reviews[0].decision_json.lifecycle_stage = 'testnet';
  review.reviews[0].decision_json.primary_chain = 'Casper Testnet';
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) => ({
    ...item,
    source_url: 'https://casper.network/',
    source_type: 'official_website',
  }));
  review.reviews[0].evidence[0].quote_text = 'Casper is the blockchain for builders.';
  review.reviews[0].evidence[1].quote_text = 'Casper Network introduces a follow up period of Testnet Rewards Program.';
  review.reviews[0].evidence[1].supports_fact = 'testnet_status';
  review.reviews[0].evidence[2].quote_text = 'Casper Testnet validators maintain network performance.';
  review.reviews[0].evidence[2].supports_fact = 'chain_status';
  review.reviews[0].evidence[3].quote_text = 'Validators disqualified for malicious behavior will receive no partial rewards.';
  review.reviews[0].evidence[4].quote_text = 'Node operators maintaining required performance can earn quarterly rewards.';
  review.reviews[0].evidence[4].supports_fact = 'mining_reward';
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://casper.network/', [
        'Casper is the blockchain for builders.',
        'Casper Network introduces a follow up period of Testnet Rewards Program.',
        'Casper Testnet validators maintain network performance.',
        'Validators disqualified for malicious behavior will receive no partial rewards.',
        'Node operators maintaining required performance can earn quarterly rewards.',
        '<a href="https://x.com/Casper_Network">X</a>',
        '<a href="https://discord.com/invite/caspernetwork">Discord</a>',
        '<a href="https://github.com/casper-network">GitHub</a>',
        '<a href="https://www.youtube.com/c/CasperNetwork">YouTube</a>',
        '<a href="https://www.linkedin.com/company/casper-association/">LinkedIn</a>',
      ].join('\n')],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  const socialEvidence = payload.candidates[0].evidence.filter((item) => item.supports_fact === 'social_links');
  assert.deepEqual(
    socialEvidence.map((item) => item.quote_text).sort(),
    [
      'https://discord.com/invite/caspernetwork',
      'https://github.com/casper-network',
      'https://www.linkedin.com/company/casper-association/',
      'https://www.youtube.com/c/CasperNetwork',
      'https://x.com/Casper_Network',
    ].sort(),
  );
  assert.ok(socialEvidence.every((item) => item.source_url === 'https://casper.network/'));
  assert.equal(
    payload.candidates[0].verification_audit.input_hash,
    candidateReviewInputHash(payload.candidates[0]),
  );
});

test('accepts official prelaunch status for early incentive projects before chain parameters exist', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic Offline Network', source: 'public_cryptorank_drophunting' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Generic Offline Network';
  review.reviews[0].decision_json.project_name = 'Generic Offline Network';
  review.reviews[0].decision_json.canonical_project_name = 'Generic Offline Network';
  review.reviews[0].decision_json.lifecycle_stage = 'prelaunch';
  review.reviews[0].decision_json.primary_chain = '未公布官方主链';
  review.reviews[0].decision_json.tracking_decision = 'watch';
  review.reviews[0].decision_json.reason = '官方文档确认项目处于早期节点/激励阶段，但尚未公布明确主网或测试网链参数。';
  review.reviews[0].evidence = [
    {
      source_url: 'https://docs.generic-offline.example/',
      quote_text: 'Generic Offline Network is the infrastructure layer that enables applications to operate without the internet.',
      source_type: 'official_docs',
      supports_fact: 'project_exists',
      access_status: 'accessible',
      claim: '官方文档确认项目主体和基础设施定位。',
    },
    {
      source_url: 'https://docs.generic-offline.example/support/faq',
      quote_text: 'Node operators may receive token incentives for providing coverage.',
      source_type: 'official_docs',
      supports_fact: 'prelaunch_status',
      access_status: 'accessible',
      claim: '官方 FAQ 确认仍处于节点覆盖和激励设计阶段，未作为已上线主网处理。',
    },
    {
      source_url: 'https://docs.generic-offline.example/support/faq',
      quote_text: 'Node operators may receive token incentives for providing coverage.',
      source_type: 'official_docs',
      supports_fact: 'incentive_program',
      access_status: 'accessible',
      claim: '官方 FAQ 确认节点运营者可能因覆盖贡献获得激励。',
    },
    {
      source_url: 'https://docs.generic-offline.example/support/faq',
      quote_text: 'Incentivized Participation: Rewards for relayers and participants, aligning incentives for network growth and reliability.',
      source_type: 'official_docs',
      supports_fact: 'risk_assessment',
      access_status: 'accessible',
      claim: '官方 FAQ 只描述激励参与机制，未承诺确定收益，需按高风险早期项目跟踪。',
    },
  ];
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic-offline.example/', 'Generic Offline Network is the infrastructure layer that enables applications to operate without the internet.'],
      ['https://docs.generic-offline.example/support/faq', [
        'Node operators may receive token incentives for providing coverage.',
        'Incentivized Participation: Rewards for relayers and participants, aligning incentives for network growth and reliability.',
      ].join('\n')],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('accepts official onchain settlement wording as mainnet status', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].evidence = review.reviews[0].evidence.map((item) =>
    item.supports_fact === 'mainnet_status'
      ? { ...item, quote_text: 'Rewards paid in USDC on Base · Settled on-chain' }
      : item,
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Rewards paid in USDC on Base · Settled on-chain RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 1);
});

test('rejects campaign-title candidate when AI review does not provide canonical project name', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Casper Network Testnet Rewards Program', source: 'public_dropstab_activities' }] }),
    'utf8',
  );
  const review = genericReview(runId);
  review.reviews[0].name = 'Casper Network Testnet Rewards Program';
  delete review.reviews[0].decision_json.project_name;
  delete review.reviews[0].decision_json.canonical_project_name;
  delete review.reviews[0].decision_json.canonical_name;
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(review), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'invalid_ai_review');
  assert.match(rejected.candidates[0].reason, /项目本名|活动标题/);
});

test('rejects locally verified profile when server evidence preflight fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(genericReview(runId)), 'utf8');

  const fetchImpl = async (url, options = {}) => {
    if (url === 'https://api.example.invalid/api/discovery/evidence/preflight') {
      const body = JSON.parse(options.body);
      assert.ok(Array.isArray(body.evidence));
      assert.equal(options.headers['X-Discovery-Ingest-Token'], 'test-token');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: false,
          checks: [
            { source_url: 'https://docs.generic.example/project.md', supports_fact: 'project_exists', status: 'verified', reason: 'ok' },
            { source_url: 'https://docs.generic.example/network.md', supports_fact: 'mining_reward', status: 'rejected', reason: '服务器无法访问来源。' },
          ],
        }),
      };
    }
    return fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ]))(url);
  };

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl,
    serverPreflightUrl: 'https://api.example.invalid/api/discovery/evidence/preflight',
    serverPreflightToken: 'test-token',
  });

  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'server_source_preflight_failed');
  assert.match(rejected.candidates[0].reason, /mining_reward/);
  const payload = JSON.parse(await readFile(join(runDir, 'verified-input.json'), 'utf8'));
  assert.deepEqual(payload.candidates, []);
});

test('rejects locally verified profile when server evidence preflight times out', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(genericReview(runId)), 'utf8');

  const sourceFetch = fakeFetch(new Map([
    ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
    ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
  ]));
  const fetchImpl = async (url, options = {}) => {
    if (url === 'https://api.example.invalid/api/discovery/evidence/preflight') {
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    }
    return sourceFetch(url, options);
  };

  const result = await Promise.race([
    runLocalProfileEnrichment({
      projectRoot: root,
      runId,
      fetchImpl,
      serverPreflightUrl: 'https://api.example.invalid/api/discovery/evidence/preflight',
      serverPreflightToken: 'test-token',
      serverPreflightTimeoutMs: 10,
    }),
    new Promise((resolve) => setTimeout(() => resolve('timed_out'), 100)),
  ]);

  assert.notEqual(result, 'timed_out');
  assert.equal(result.verifiedCount, 0);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'server_source_preflight_failed');
  assert.match(rejected.candidates[0].reason, /超时|aborted/i);
});

test('records rejected checklist when source fetch throws', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(genericReview(runId)), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  const rejected = JSON.parse(await readFile(join(runDir, 'profile-rejected-candidates.json'), 'utf8'));
  assert.equal(rejected.candidates[0].rejection_rule_id, 'official_quote_not_found');
  assert.match(rejected.candidates[0].reason, /network down/);
});

test('uses raw-candidates directory as output directory when explicit raw path is provided', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-profile-enrichment-'));
  const runId = '20260622T120000Z';
  const externalRunDir = join(root, 'external-run');
  await mkdir(externalRunDir, { recursive: true });
  const rawCandidatesPath = join(externalRunDir, 'raw-candidates.json');
  await writeFile(rawCandidatesPath, JSON.stringify({ candidates: [{ name: 'Generic L2', source: 'public_search' }] }), 'utf8');
  await writeFile(join(externalRunDir, 'ai-review.json'), JSON.stringify(genericReview(runId)), 'utf8');

  const result = await runLocalProfileEnrichment({
    projectRoot: root,
    runId,
    rawCandidatesPath,
    fetchImpl: fakeFetch(new Map([
      ['https://docs.generic.example/project.md', 'Generic L2 is an Ethereum L2 project.'],
      ['https://docs.generic.example/network.md', 'Mainnet network name is Generic L2. RPC URL is https://rpc.generic.example. RPC endpoints may change during upgrades. Users can mine protocol rewards on mainnet.'],
    ])),
  });

  assert.equal(result.runDir, externalRunDir);
  const payload = JSON.parse(await readFile(join(externalRunDir, 'verified-input.json'), 'utf8'));
  assert.equal(payload.candidates[0].name, 'Generic L2');
});

function fakeFetch(bodies) {
  return async (url) => {
    const body = bodies.get(url);
    return {
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      text: async () => body || '',
    };
  };
}

function megaEthReview(runId) {
  return {
    reviews: [
      {
        name: 'MegaETH',
        provider: 'codex_agent',
        model: 'gpt-5-codex',
        started_at: '2026-06-22T12:00:00Z',
        completed_at: '2026-06-22T12:00:00Z',
        degradation_status: 'none',
        run_id: runId,
        evidence: [
          {
            source_url: 'https://docs.megaeth.com/readme.md',
            quote_text: 'Welcome to the MegaETH documentation. MegaETH is a high-performance Ethereum L2 with \\~10ms block times and real-time transaction processing.',
            source_type: 'official_docs',
            supports_fact: 'project_exists',
            access_status: 'accessible',
            claim: '官方文档确认 MegaETH 是高性能 Ethereum L2 项目。',
          },
          {
            source_url: 'https://docs.megaeth.com/user-guide/connect.md',
            quote_text: '{% tab title="Mainnet" %}\n\n| Parameter              | Value                                                                                                                                             |\n| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |\n| **Network Name**       | MegaETH',
            source_type: 'official_docs',
            supports_fact: 'mainnet_status',
            access_status: 'accessible',
            claim: '官方连接文档在 Mainnet 分页下提供 MegaETH 网络名称。',
          },
          {
            source_url: 'https://docs.megaeth.com/user-guide/connect.md',
            quote_text: '| **RPC URL**            | <code class="expression">space.vars.mainnet\\_rpc</code>',
            source_type: 'official_docs',
            supports_fact: 'network_params',
            access_status: 'accessible',
            claim: '官方连接文档记录 Mainnet RPC URL 参数。',
          },
          {
            source_url: 'https://docs.megaeth.com/user-guide/connect.md',
            quote_text: '**RPC endpoints are rate limited and may change.** Always check this page for the latest URLs and status.',
            source_type: 'official_docs',
            supports_fact: 'risk_assessment',
            access_status: 'accessible',
            claim: '官方文档提示 RPC 限流和 URL/状态变化风险。',
          },
        ],
        decision_json: {
          decision: 'verified',
          lifecycle_stage: 'mainnet',
          primary_chain: 'Ethereum L2',
          risk_level: 'medium',
          current_score: 72,
          score_status: 'scored',
          tracking_decision: 'watch',
          risk_flags: ['rpc_rate_limited', 'testnet_not_incentivized'],
          reason: '官方文档可回读；主网/测试网、网络参数和风险提示均有官方来源。',
        },
      },
    ],
  };
}

function genericReview(runId) {
  return {
    reviews: [
      {
        name: 'Generic L2',
        source: 'local_ai_review',
        provider: 'codex_agent',
        model: 'gpt-5-codex',
        started_at: '2026-06-22T12:00:00Z',
        completed_at: '2026-06-22T12:00:00Z',
        degradation_status: 'none',
        run_id: runId,
        evidence: [
          {
            source_url: 'https://docs.generic.example/project.md',
            quote_text: 'Generic L2 is an Ethereum L2 project.',
            source_type: 'official_docs',
            supports_fact: 'project_exists',
            access_status: 'accessible',
            claim: '官方文档确认项目存在。',
          },
          {
            source_url: 'https://docs.generic.example/network.md',
            quote_text: 'Mainnet network name is Generic L2.',
            source_type: 'official_docs',
            supports_fact: 'mainnet_status',
            access_status: 'accessible',
            claim: '官方文档确认主网网络名称。',
          },
          {
            source_url: 'https://docs.generic.example/network.md',
            quote_text: 'RPC URL is https://rpc.generic.example.',
            source_type: 'official_docs',
            supports_fact: 'network_params',
            access_status: 'accessible',
            claim: '官方文档确认 RPC URL。',
          },
          {
            source_url: 'https://docs.generic.example/network.md',
            quote_text: 'RPC endpoints may change during upgrades.',
            source_type: 'official_docs',
            supports_fact: 'risk_assessment',
            access_status: 'accessible',
            claim: '官方文档提示 RPC 变更风险。',
          },
          {
            source_url: 'https://docs.generic.example/network.md',
            quote_text: 'Users can mine protocol rewards on mainnet.',
            source_type: 'official_docs',
            supports_fact: 'mining_reward',
            access_status: 'accessible',
            claim: '官方文档确认主网挖矿奖励。',
          },
        ],
        decision_json: {
          decision: 'verified',
          lifecycle_stage: 'mainnet',
          primary_chain: 'Ethereum L2',
          risk_level: 'medium',
          current_score: 68,
          score_status: 'scored',
          tracking_decision: 'track',
          risk_flags: ['rpc_change_risk', 'mining_reward'],
          reason: '官方文档可回读，且存在主网挖矿奖励。',
        },
      },
    ],
  };
}
