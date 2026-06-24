import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/local-discovery-pipeline.mjs')).href;
const { runLocalDiscoveryPipeline } = await import(moduleUrl);

test('runs full local pipeline without submitting when AI review is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const publicLogPath = join(root, 'logs/local-public-source-discovery.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    publicLogPath,
    `${JSON.stringify({
      run_id: runId,
      status: 'dry_run',
      payload: {
        candidates: [{ name: 'MegaETH', source: 'public_search', evidence: [] }],
      },
    })}\n`,
    'utf8',
  );

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    submit: false,
    runProductionAcceptance: false,
  });

  assert.equal(result.status, 'ai_review_required');
  assert.equal(result.profile.verifiedCount, 0);
  assert.equal(result.profile.rejectedCount, 1);
  assert.equal(result.submitAttempted, false);
  const report = await readFile(join(root, 'runs/local-discovery', runId, 'pipeline-report.md'), 'utf8');
  assert.match(report, /ai_review_required/);
  assert.match(report, /缺少独立 AI\/智能体审核文件/);
});

test('submits raw candidates to pending queue even when AI review is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const publicLogPath = join(root, 'logs/local-public-source-discovery.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    publicLogPath,
    `${JSON.stringify({
      run_id: runId,
      status: 'dry_run',
      payload: {
        candidates: [{ name: 'Rotated Airdrop', source: 'public_airdropalert', evidence: [{ source_url: 'https://airdropalert.com/airdrops/rotated-airdrop/', quote_text: 'Rotated Airdrop Active rewards.', source_type: 'airdropalert', supports_fact: 'airdrop_program', access_status: 'candidate_only' }] }],
      },
    })}\n`,
    'utf8',
  );
  let rawSubmitCalls = 0;

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    submit: true,
    runProductionAcceptance: false,
    tokenEnv: 'TEST_DISCOVERY_INGEST_TOKEN',
    env: { TEST_DISCOVERY_INGEST_TOKEN: 'test-token' },
    fetchImpl: async (url, options = {}) => {
      if (String(url).endsWith('/api/discovery/raw-candidates') && options.method === 'POST') {
        rawSubmitCalls += 1;
        const body = JSON.parse(options.body);
        assert.equal(body.candidates[0].name, 'Rotated Airdrop');
        return jsonResponse({ discovered_count: 1, persisted_count: 1, candidates: [{ name: 'Rotated Airdrop', candidate_id: 42, decision_status: 'pending_ai_review' }] });
      }
      return fakeFetch(url, options);
    },
  });

  assert.equal(result.status, 'ai_review_required');
  assert.equal(result.submitAttempted, true);
  assert.equal(rawSubmitCalls, 1);
  assert.equal(result.submission.rawServerResponses[0].response.persisted_count, 1);
  assert.equal(result.submissionSummary.raw_persisted_count, 1);
});


test('reports x channel as required readiness failure when x is skipped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const publicLogPath = join(root, 'logs/local-public-source-discovery.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    publicLogPath,
    `${JSON.stringify({
      run_id: runId,
      status: 'dry_run',
      payload: {
        candidates: [{ name: 'Public Protocol', source: 'public_defillama', evidence: [] }],
      },
    })}\n`,
    'utf8',
  );

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    submit: false,
    runProductionAcceptance: false,
    requireXReady: true,
  });

  assert.equal(result.channelHealth.x.status, 'skipped');
  assert.equal(result.channelHealth.x.ready, false);
  assert.equal(result.productionReadiness.ok, false);
  assert.deepEqual(result.productionReadiness.required_issues, ['x_channel_not_ready:skipped']);
  const report = await readFile(join(root, 'runs/local-discovery', runId, 'pipeline-report.md'), 'utf8');
  assert.match(report, /X\/Twitter 渠道：不可用/);
  assert.match(report, /x_channel_not_ready:skipped/);
});

test('records chrome cdp unavailable as x readiness failure without hiding public candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: false,
    xCollectorResult: { status: 'chrome_cdp_unavailable', exitCode: 0 },
    submit: false,
    runProductionAcceptance: false,
    requireXReady: true,
    env: {
      PUBLIC_DISCOVERY_SOURCES: 'defillama',
      LOCAL_DISCOVERY_X_TIMEOUT_MS: '5000',
    },
    fetchImpl: async (url) => {
      if (String(url).includes('api.llama.fi/protocols')) {
        return jsonResponse([{
          name: 'Public Protocol',
          url: 'https://public.example',
          slug: 'public-protocol',
          description: 'Public Protocol is a DeFi project.',
          listedAt: 1782130000,
        }]);
      }
      return textResponse('Public Protocol');
    },
  });

  assert.equal(result.channelHealth.x.status, 'chrome_cdp_unavailable');
  assert.equal(result.channelHealth.x.ready, false);
  assert.equal(result.publicDiscovery.payload.candidates.length, 1);
  assert.equal(result.productionReadiness.ok, false);
  assert.deepEqual(result.productionReadiness.required_issues, ['x_channel_not_ready:chrome_cdp_unavailable']);
});

test('records x login or risk page as required readiness failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    xCollectorResult: { status: 'x_risk_or_login_required', exitCode: 0 },
    submit: false,
    runProductionAcceptance: false,
    requireXReady: true,
  });

  assert.equal(result.channelHealth.x.status, 'x_risk_or_login_required');
  assert.equal(result.channelHealth.x.ready, false);
  assert.equal(result.productionReadiness.ok, false);
  assert.deepEqual(result.productionReadiness.required_issues, ['x_channel_not_ready:x_risk_or_login_required']);
});

test('records submitted x candidate count from collector log', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  await mkdir(join(root, 'scripts'), { recursive: true });
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    join(root, 'scripts/run-local-x-collector.sh'),
    `#!/usr/bin/env bash\nmkdir -p logs\nprintf '%s\\n' '${JSON.stringify({
      run_id: runId,
      status: 'dry_run',
      submitted: 3,
      payload: {
        candidates: [
          { name: 'X Candidate One', source: 'x_local_collector', evidence: [] },
          { name: 'X Candidate Two', source: 'x_local_collector', evidence: [] },
          { name: 'X Candidate Three', source: 'x_local_collector', evidence: [] },
        ],
      },
    })}' >> logs/local-x-collector.log\n`,
    'utf8',
  );

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipMerge: true,
    submit: false,
    runProductionAcceptance: false,
    requireXReady: true,
  });

  assert.equal(result.channelHealth.x.status, 'dry_run');
  assert.equal(result.channelHealth.x.ready, true);
  assert.equal(result.channelHealth.x.submitted, 3);
});

test('runs profile enrichment, submit, and production acceptance when review exists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Mineable L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(mineableL2Review(runId)), 'utf8');

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    skipMerge: true,
    submit: true,
    runProductionAcceptance: true,
    tokenEnv: 'TEST_DISCOVERY_INGEST_TOKEN',
    env: { TEST_DISCOVERY_INGEST_TOKEN: 'test-token' },
    fetchImpl: fakeFetch,
  });

  assert.equal(result.status, 'production_acceptance_passed');
  assert.equal(result.profile.verifiedCount, 1);
  assert.equal(result.submission.serverResponses[0].http_status, 200);
  assert.equal(result.productionAcceptance.ok, true);
  const submissions = JSON.parse(await readFile(join(runDir, 'verified-submissions.json'), 'utf8'));
  assert.equal(submissions.candidates[0].name, 'Mineable L2');
});

test('preserves original channel status when submit rerun skips collection for same run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({
      latest_log: {
        run_id: runId,
        status: 'x_risk_or_login_required',
        query: 'crypto mainnet launch',
        submitted: 0,
        page_url: 'https://x.com/i/jf/onboarding/web?mode=login',
      },
      latest_public_log: {
        run_id: runId,
        status: 'dry_run',
        submitted: 1,
      },
      candidates: [{ name: 'Mineable L2', source: 'public_search' }],
    }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(mineableL2Review(runId)), 'utf8');

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    skipMerge: true,
    submit: true,
    runProductionAcceptance: true,
    tokenEnv: 'TEST_DISCOVERY_INGEST_TOKEN',
    env: { TEST_DISCOVERY_INGEST_TOKEN: 'test-token' },
    fetchImpl: fakeFetch,
  });

  assert.equal(result.status, 'production_acceptance_passed');
  assert.equal(result.channelHealth.x.status, 'x_risk_or_login_required');
  assert.equal(result.channelHealth.x.ready, false);
  assert.equal(result.channelHealth.public.status, 'dry_run');
  assert.equal(result.channelHealth.public.ready, true);
  assert.deepEqual(result.channelHealth.issues, ['x_channel_not_ready:x_risk_or_login_required']);
  const report = await readFile(join(runDir, 'pipeline-report.md'), 'utf8');
  assert.match(report, /X\/Twitter 渠道：不可用（x_risk_or_login_required）/);
  assert.match(report, /公开来源渠道：可用（dry_run）/);
});

test('marks submit_failed when server returns 200 but accepts no candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Mineable L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(mineableL2Review(runId)), 'utf8');

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    skipMerge: true,
    submit: true,
    runProductionAcceptance: true,
    tokenEnv: 'TEST_DISCOVERY_INGEST_TOKEN',
    env: { TEST_DISCOVERY_INGEST_TOKEN: 'test-token' },
    fetchImpl: async (url, options = {}) => {
      if (String(url).endsWith('/api/discovery/candidates') && options.method === 'POST') {
        return jsonResponse({
          accepted_count: 0,
          rejected_count: 1,
          decisions: [{ project_name: 'Mineable L2', verification_status: 'rejected', reason: 'server gate rejected' }],
        });
      }
      return fakeFetch(url, options);
    },
  });

  assert.equal(result.status, 'submit_failed');
  assert.equal(result.submissionSummary.accepted_count, 0);
  assert.equal(result.productionAcceptance, null);
});

test('marks submit_failed when server accepts candidates without persisted record ids', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Mineable L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(mineableL2Review(runId)), 'utf8');

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    skipMerge: true,
    submit: true,
    runProductionAcceptance: true,
    tokenEnv: 'TEST_DISCOVERY_INGEST_TOKEN',
    env: { TEST_DISCOVERY_INGEST_TOKEN: 'test-token' },
    fetchImpl: async (url, options = {}) => {
      if (String(url).endsWith('/api/discovery/candidates') && options.method === 'POST') {
        return jsonResponse({
          accepted_count: 1,
          rejected_count: 0,
          decisions: [],
        });
      }
      return fakeFetch(url, options);
    },
  });

  assert.equal(result.status, 'submit_failed');
  assert.equal(result.submissionSummary.reason, 'missing_record_ids');
});

test('does not submit verified candidates when ingest token is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Mineable L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(mineableL2Review(runId)), 'utf8');
  let submitCalls = 0;

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    skipMerge: true,
    submit: true,
    runProductionAcceptance: false,
    tokenEnv: 'MISSING_TEST_DISCOVERY_TOKEN',
    env: {},
    fetchImpl: async (url, options = {}) => {
      if (String(url).endsWith('/api/discovery/candidates') && options.method === 'POST') {
        submitCalls += 1;
      }
      return fakeFetch(url, options);
    },
  });

  assert.equal(result.status, 'token_missing');
  assert.equal(result.submitAttempted, false);
  assert.equal(submitCalls, 0);
});

test('does not pass production acceptance when verified candidates were not submitted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(
    join(runDir, 'raw-candidates.json'),
    JSON.stringify({ candidates: [{ name: 'Mineable L2', source: 'public_search' }] }),
    'utf8',
  );
  await writeFile(join(runDir, 'ai-review.json'), JSON.stringify(mineableL2Review(runId)), 'utf8');
  let productionProjectChecks = 0;

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipPublicDiscovery: true,
    skipX: true,
    skipMerge: true,
    submit: false,
    runProductionAcceptance: true,
    fetchImpl: async (url, options = {}) => {
      if (String(url).endsWith('/api/projects')) productionProjectChecks += 1;
      return fakeFetch(url, options);
    },
  });

  assert.equal(result.status, 'verified_candidates_ready');
  assert.equal(result.submitAttempted, false);
  assert.equal(result.productionAcceptance, null);
  assert.equal(productionProjectChecks, 0);
});

test('marks source_discovery_failed when every configured public source fails and x is unavailable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-pipeline-'));
  const runId = '20260622T120000Z';

  const result = await runLocalDiscoveryPipeline({
    projectRoot: root,
    runId,
    skipX: true,
    submit: false,
    runProductionAcceptance: false,
    env: {
      PUBLIC_DISCOVERY_SOURCES: 'defillama,coingecko,github',
      PUBLIC_DISCOVERY_GITHUB_QUERIES: 'web3 testnet',
    },
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });

  assert.equal(result.status, 'source_discovery_failed');
  assert.equal(result.publicDiscovery.status, 'public_discovery_failed');
});

async function fakeFetch(url, options = {}) {
  const value = String(url);
  if (value === 'https://docs.mineable.example/readme.md') {
    return textResponse('Mineable L2 is an Ethereum L2 project with verified mainnet mining rewards.');
  }
  if (value === 'https://docs.mineable.example/user-guide/connect.md') {
    return textResponse([
      '{% tab title="Mainnet" %}',
      '| Parameter              | Value                                                                                                                                             |',
      '| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |',
      '| **Network Name**       | Mineable L2',
      '| **RPC URL**            | https://rpc.mineable.example',
      '**RPC endpoints are rate limited and may change.** Always check this page for the latest URLs and status.',
      'Users can mine protocol rewards on mainnet.',
    ].join('\n'));
  }
  if (value.endsWith('/api/discovery/candidates') && options.method === 'POST') {
    return jsonResponse({
      accepted_count: 1,
      rejected_count: 0,
      decisions: [{ project_name: 'Mineable L2', verification_status: 'verified', project_id: 1, candidate_id: 2, analysis_id: 3, run_id: '20260622T120000Z' }],
    });
  }
  if (value.endsWith('/api/discovery/evidence/preflight') && options.method === 'POST') {
    const body = JSON.parse(options.body);
    return jsonResponse({
      ok: true,
      checks: body.evidence.map((item) => ({
        source_url: item.source_url,
        supports_fact: item.supports_fact,
        status: 'verified',
        reason: '测试服务器已回读证据。',
        content_hash: 'e'.repeat(64),
      })),
    });
  }
  if (value.endsWith('/health')) return jsonResponse({ status: 'ok' });
  if (value.endsWith('/api/projects')) {
    return jsonResponse({
      items: [{
        project_id: 1,
        candidate_id: 2,
        analysis_id: 3,
        slug: 'mineable-l2',
        canonical_name: 'Mineable L2',
        verification_status: 'verified',
        freshness_status: 'fresh',
        primary_chain: 'Ethereum L2',
        category: 'mainnet',
        current_score: 72,
        risk_level: 'medium',
        verified_at: '2026-06-22T12:00:00Z',
        verification_run_id: '20260622T120000Z',
      }],
    });
  }
  if (value.endsWith('/api/opportunities')) {
    return jsonResponse({
      items: [{
        project_slug: 'mineable-l2',
        project_name: 'Mineable L2',
        opportunity_type: 'mining_reward',
        title: 'Mineable L2 mining rewards',
        priority: 90,
        risk_level: 'medium',
        confidence: 0.8,
        status: 'discovered',
        tracking_decision: 'track',
        lifecycle_stage: 'mainnet',
      }],
    });
  }
  if (value.endsWith('/api/projects/mineable-l2/evidence')) {
    return jsonResponse({
      items: ['project_exists', 'mainnet_status', 'network_params', 'risk_assessment', 'mining_reward'].map((claim_type) => ({ claim_type })),
    });
  }
  if (value.endsWith('/api/projects/mineable-l2/scores') || value.endsWith('/api/projects/mineable-l2/analysis')) {
    return jsonResponse({ items: [{ dimension: 'profile_evidence_completeness', score: 80, weight: 0.35, rationale: 'ok' }] });
  }
  return textResponse('<html>Mineable L2 挖矿奖励 verified</html>');
}

function jsonResponse(payload) {
  return { ok: true, status: 200, text: async () => JSON.stringify(payload), json: async () => payload };
}

function textResponse(payload) {
  return { ok: true, status: 200, text: async () => payload };
}

function mineableL2Review(runId) {
  return {
    reviews: [{
      name: 'Mineable L2',
      provider: 'codex_agent',
      model: 'gpt-5-codex',
      started_at: '2026-06-22T12:00:00Z',
      completed_at: '2026-06-22T12:00:00Z',
      degradation_status: 'none',
      run_id: runId,
      evidence: [
        {
          source_url: 'https://docs.mineable.example/readme.md',
          quote_text: 'Mineable L2 is an Ethereum L2 project with verified mainnet mining rewards.',
          source_type: 'official_docs',
          supports_fact: 'project_exists',
          access_status: 'accessible',
          claim: '官方文档确认 Mineable L2 是 Ethereum L2 项目。',
        },
        {
          source_url: 'https://docs.mineable.example/user-guide/connect.md',
          quote_text: '{% tab title="Mainnet" %}\n\n| Parameter              | Value                                                                                                                                             |\n| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |\n| **Network Name**       | Mineable L2',
          source_type: 'official_docs',
          supports_fact: 'mainnet_status',
          access_status: 'accessible',
          claim: '官方连接文档在 Mainnet 分页下提供 Mineable L2 网络名称。',
        },
        {
          source_url: 'https://docs.mineable.example/user-guide/connect.md',
          quote_text: '| **RPC URL**            | https://rpc.mineable.example',
          source_type: 'official_docs',
          supports_fact: 'network_params',
          access_status: 'accessible',
          claim: '官方连接文档记录 Mainnet RPC URL 参数。',
        },
        {
          source_url: 'https://docs.mineable.example/user-guide/connect.md',
          quote_text: '**RPC endpoints are rate limited and may change.** Always check this page for the latest URLs and status.',
          source_type: 'official_docs',
          supports_fact: 'risk_assessment',
          access_status: 'accessible',
          claim: '官方文档提示 RPC 限流和 URL/状态变化风险。',
        },
        {
          source_url: 'https://docs.mineable.example/user-guide/connect.md',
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
        current_score: 72,
        score_status: 'scored',
        tracking_decision: 'track',
        risk_flags: ['rpc_rate_limited', 'mining_reward'],
        reason: '官方文档可回读，且存在主网挖矿奖励。',
      },
    }],
  };
}
