import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/local-verified-discovery.mjs')).href;
const { runLocalVerifiedDiscovery } = await import(moduleUrl);

test('generates checklist and rejected candidates for x-only dry run', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const logPath = join(root, 'logs/local-x-collector.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    logPath,
    `${JSON.stringify({
      run_id: '20260622T120000Z',
      status: 'dry_run',
      query: 'crypto testnet airdrop',
      payload: {
        candidates: [
          {
            name: '@example',
            source: 'x_local_collector',
            evidence: [
              {
                source_url: 'https://x.com/example/status/1',
                quote_text: 'Example mentions a possible campaign.',
                source_type: 'x',
                supports_fact: 'project_exists',
                access_status: 'accessible',
                claim: 'X 帖子提到候选项目。',
              },
            ],
          },
        ],
      },
    })}\n`,
    'utf8',
  );

  const result = await runLocalVerifiedDiscovery({
    projectRoot: root,
    fromLog: logPath,
    runId: '20260622T120000Z',
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  const checklist = await readFile(join(root, 'runs/local-discovery/20260622T120000Z/execution-checklist.md'), 'utf8');
  assert.match(checklist, /查询词/);
  assert.match(checklist, /待核验规则 ID/);
  assert.doesNotMatch(checklist, /未入库/);
  assert.match(checklist, /payload hash/);
  assert.match(checklist, /服务器响应记录 ID/);
  assert.match(checklist, /DB 记录/);
});

test('writes verified submissions from verified input without fabricating evidence', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const verifiedInput = join(root, 'verified-input.json');
  await writeFile(
    verifiedInput,
    JSON.stringify({
      candidates: [
        {
          name: 'Example Project',
          source: 'local_public_search',
          run_id: '20260622T120000Z',
          idempotency_key: 'example-project-20260622T120000Z',
          verification_method: 'local_agent_cross_source_review',
          verification_audit: {
            provider: 'codex_agent',
            model: 'gpt-5',
            started_at: '2026-06-22T12:00:00Z',
            completed_at: '2026-06-22T12:00:10Z',
            input_hash: 'a'.repeat(64),
            decision_json: { decision: 'verified', lifecycle_stage: 'unknown', tracking_decision: 'watch', risk_flags: [], reason: 'verified' },
            degradation_status: 'none',
            run_id: '20260622T120000Z',
          },
          evidence: [
            {
              source_url: 'https://docs.example.invalid/example-project',
              quote_text: 'Official docs confirm Example Project exists.',
              source_type: 'official_docs',
              supports_fact: 'project_exists',
              access_status: 'accessible',
              claim: '官方文档确认项目存在。',
              captured_at: '2026-06-22T12:00:00Z',
            },
          ],
        },
      ],
    }),
    'utf8',
  );

  const result = await runLocalVerifiedDiscovery({
    projectRoot: root,
    runId: '20260622T120000Z',
    verifiedInput,
  });

  assert.equal(result.verifiedCount, 1);
  const payload = JSON.parse(await readFile(join(root, 'runs/local-discovery/20260622T120000Z/verified-submissions.json'), 'utf8'));
  assert.equal(payload.candidates[0].verification_audit.provider, 'codex_agent');
  assert.equal(payload.candidates[0].evidence[0].source_url, 'https://docs.example.invalid/example-project');
});

test('does not auto-fill missing evidence captured_at in verified submissions', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const verifiedInput = join(root, 'verified-input.json');
  await writeFile(
    verifiedInput,
    JSON.stringify({
      candidates: [
        {
          name: 'Missing Capture Time',
          source: 'local_public_search',
          run_id: '20260622T120000Z',
          idempotency_key: 'missing-capture-time-20260622T120000Z',
          verification_method: 'local_agent_cross_source_review',
          verification_audit: {
            provider: 'codex_agent',
            model: 'gpt-5',
            started_at: '2026-06-22T12:00:00Z',
            completed_at: '2026-06-22T12:00:10Z',
            input_hash: 'a'.repeat(64),
            decision_json: { decision: 'verified', lifecycle_stage: 'unknown', tracking_decision: 'watch', risk_flags: [], reason: 'verified' },
            degradation_status: 'none',
            run_id: '20260622T120000Z',
          },
          evidence: [
            {
              source_url: 'https://docs.example.invalid/missing-time',
              quote_text: 'Official docs confirm the project exists.',
              source_type: 'official_docs',
              supports_fact: 'project_exists',
              access_status: 'accessible',
              claim: '官方文档确认项目存在。',
            },
          ],
        },
      ],
    }),
    'utf8',
  );

  await runLocalVerifiedDiscovery({ projectRoot: root, runId: '20260622T120000Z', verifiedInput });

  const payload = JSON.parse(await readFile(join(root, 'runs/local-discovery/20260622T120000Z/verified-submissions.json'), 'utf8'));
  assert.equal(Object.hasOwn(payload.candidates[0].evidence[0], 'captured_at'), false);
});

test('records server responses when submit is enabled', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const verifiedInput = join(root, 'verified-input.json');
  await writeFile(verifiedInput, JSON.stringify({ candidates: [] }), 'utf8');

  const result = await runLocalVerifiedDiscovery({
    projectRoot: root,
    runId: '20260622T120000Z',
    verifiedInput,
    submit: true,
    tokenValue: 'test-token',
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ detail: 'missing or invalid discovery ingest token' }),
    }),
  });

  assert.equal(result.serverResponses.length, 1);
  const responses = JSON.parse(await readFile(join(root, 'runs/local-discovery/20260622T120000Z/server-responses.json'), 'utf8'));
  assert.equal(responses[0].http_status, 401);
});

test('submits raw candidates for database dedupe before AI verification', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const publicLogPath = join(root, 'logs/local-public-source-discovery.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    publicLogPath,
    `${JSON.stringify({
      run_id: '20260622T120000Z',
      status: 'dry_run',
      payload: {
        candidates: [
          {
            name: 'Forum PoW Project',
            source: 'public_bitcointalk_altcoins',
            evidence: [
              {
                source_url: 'https://bitcointalk.org/index.php?topic=5588001.0',
                quote_text: '[ANN] Forum PoW Project - CPU mining',
                source_type: 'bitcointalk_altcoin_announcement',
                supports_fact: 'candidate_project',
                access_status: 'candidate_only',
                claim: '论坛主题发现候选项目。',
              },
            ],
            metadata: { topic_created_at: '2026-06-22T11:59:00Z', mining_signal: true },
          },
        ],
      },
    })}\n`,
    'utf8',
  );
  const calls = [];

  const result = await runLocalVerifiedDiscovery({
    projectRoot: root,
    publicLog: publicLogPath,
    runId: '20260622T120000Z',
    submit: true,
    tokenValue: 'test-token',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), body: JSON.parse(options.body) });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ discovered_count: 1, persisted_count: 1, candidates: [{ name: 'Forum PoW Project', candidate_id: 77, decision_status: 'pending_ai_review' }] }),
      };
    },
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/api\/discovery\/raw-candidates$/);
  assert.equal(calls[0].body.candidates[0].name, 'Forum PoW Project');
  assert.equal(calls[0].body.candidates[0].run_id, '20260622T120000Z');
  const rawResponses = JSON.parse(await readFile(join(root, 'runs/local-discovery/20260622T120000Z/raw-candidate-responses.json'), 'utf8'));
  assert.equal(rawResponses[0].response.persisted_count, 1);
  const checklist = await readFile(join(root, 'runs/local-discovery/20260622T120000Z/execution-checklist.md'), 'utf8');
  assert.match(checklist, /候选库入库数量：1/);
  assert.match(checklist, /待正式项目库核验数量：1/);
  assert.match(checklist, /候选库服务器响应/);
  assert.match(checklist, /persisted_count=1/);
  assert.doesNotMatch(checklist, /未入库/);
});

test('rejects submit when ingest token is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const verifiedInput = join(root, 'verified-input.json');
  await writeFile(verifiedInput, JSON.stringify({ candidates: [] }), 'utf8');
  let submitCalls = 0;

  await assert.rejects(
    runLocalVerifiedDiscovery({
      projectRoot: root,
      runId: '20260622T120000Z',
      verifiedInput,
      submit: true,
      tokenEnv: 'MISSING_DIRECT_INGEST_TOKEN',
      fetchImpl: async () => {
        submitCalls += 1;
        return { ok: true, status: 200, text: async () => '{}' };
      },
    }),
    /DISCOVERY_INGEST_TOKEN|MISSING_DIRECT_INGEST_TOKEN/,
  );
  assert.equal(submitCalls, 0);
});

test('rejects verified input from a different run id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const verifiedInput = join(root, 'verified-input.json');
  await writeFile(
    verifiedInput,
    JSON.stringify({
      candidates: [
        {
          name: 'Old Run Project',
          source: 'local_public_search',
          run_id: '20260622T110000Z',
          idempotency_key: 'old-run-project-20260622T110000Z',
          verification_method: 'local_agent_cross_source_review',
          verification_audit: {
            provider: 'codex_agent',
            model: 'gpt-5',
            started_at: '2026-06-22T11:00:00Z',
            completed_at: '2026-06-22T11:00:10Z',
            input_hash: 'a'.repeat(64),
            decision_json: { decision: 'verified', lifecycle_stage: 'mainnet', tracking_decision: 'watch', risk_flags: [], reason: 'verified' },
            degradation_status: 'none',
            run_id: '20260622T110000Z',
          },
          evidence: [
            {
              source_url: 'https://docs.example.invalid/old',
              quote_text: 'Old project.',
              source_type: 'official_docs',
              supports_fact: 'project_exists',
              access_status: 'accessible',
              claim: 'old',
            },
          ],
        },
      ],
    }),
    'utf8',
  );

  await assert.rejects(
    runLocalVerifiedDiscovery({
      projectRoot: root,
      runId: '20260622T120000Z',
      verifiedInput,
    }),
    /run_id/,
  );
});

test('checklist includes persisted database record ids from server response', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const verifiedInput = join(root, 'verified-input.json');
  await writeFile(verifiedInput, JSON.stringify({ candidates: [] }), 'utf8');

  await runLocalVerifiedDiscovery({
    projectRoot: root,
    runId: '20260622T120000Z',
    verifiedInput,
    submit: true,
    tokenValue: 'test-token',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          accepted_count: 1,
          rejected_count: 0,
          decisions: [
            {
              project_name: 'Example Project',
              project_id: 11,
              candidate_id: 22,
              analysis_id: 33,
              verification_status: 'verified',
            },
          ],
        }),
    }),
  });

  const checklist = await readFile(join(root, 'runs/local-discovery/20260622T120000Z/execution-checklist.md'), 'utf8');
  assert.match(checklist, /Example Project/);
  assert.match(checklist, /project_id=11/);
  assert.match(checklist, /candidate_id=22/);
  assert.match(checklist, /analysis_id=33/);
});

test('generates checklist for x risk and search failure paths', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const logPath = join(root, 'logs/local-x-collector.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(logPath, `${JSON.stringify({ run_id: '20260622T120000Z', status: 'x_risk_or_login_required', query: 'crypto mainnet launch' })}\n`, 'utf8');

  await runLocalVerifiedDiscovery({ projectRoot: root, fromLog: logPath, runId: '20260622T120000Z' });

  const checklist = await readFile(join(root, 'runs/local-discovery/20260622T120000Z/execution-checklist.md'), 'utf8');
  assert.match(checklist, /x_risk_or_login_required/);
  assert.match(checklist, /非 X 搜索失败/);
});

test('continues with public candidates when x collector is unavailable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const xLogPath = join(root, 'logs/local-x-collector.log');
  const publicLogPath = join(root, 'logs/local-public-source-discovery.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(xLogPath, `${JSON.stringify({ run_id: '20260622T120000Z', status: 'chrome_cdp_unavailable', cdp_url: 'http://127.0.0.1:9222' })}\n`, 'utf8');
  await writeFile(
    publicLogPath,
    `${JSON.stringify({
      run_id: '20260622T120000Z',
      status: 'dry_run',
      sources: ['defillama'],
      payload: {
        candidates: [
          {
            name: 'Public Protocol',
            source: 'public_defillama',
            evidence: [
              {
                source_url: 'https://defillama.com/protocol/public-protocol',
                quote_text: 'Public Protocol is a DeFi project.',
                source_type: 'defillama',
                supports_fact: 'project_exists',
                access_status: 'candidate_only',
                claim: 'DefiLlama 发现候选项目。',
                captured_at: '2026-06-22T12:00:00Z',
              },
            ],
          },
        ],
      },
    })}\n`,
    'utf8',
  );

  const result = await runLocalVerifiedDiscovery({
    projectRoot: root,
    fromLog: xLogPath,
    publicLog: publicLogPath,
    runId: '20260622T120000Z',
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 1);
  const raw = JSON.parse(await readFile(join(root, 'runs/local-discovery/20260622T120000Z/raw-candidates.json'), 'utf8'));
  assert.equal(raw.candidates[0].name, 'Public Protocol');
  assert.equal(raw.latest_log.status, 'chrome_cdp_unavailable');
  assert.equal(raw.latest_public_log.status, 'dry_run');
  const checklist = await readFile(join(root, 'runs/local-discovery/20260622T120000Z/execution-checklist.md'), 'utf8');
  assert.match(checklist, /公开来源状态：dry_run/);
  assert.match(checklist, /公开来源候选数量：1/);
  assert.match(checklist, /AI 核验队列状态：等待 AI 核验/);
  assert.doesNotMatch(checklist, /非 X 搜索失败：是或未提供 verified-input\.json/);
});

test('preserves existing raw candidates when submit rerun has no fresh collector logs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'raw-candidates.json'), `${JSON.stringify({
    candidates: [
      {
        name: 'Existing Opportunity',
        source: 'codex_public_web_search',
        evidence: [
          {
            source_url: 'https://docs.example.invalid/opportunity',
            quote_text: 'Existing Opportunity is running a testnet reward program.',
            source_type: 'official_docs',
            supports_fact: 'testnet_task',
            access_status: 'candidate_only',
            claim: '公开来源发现测试网机会候选。',
            captured_at: '2026-06-22T12:00:00Z',
          },
        ],
      },
    ],
    latest_log: { run_id: runId, status: 'x_risk_or_login_required', submitted: 0 },
    latest_public_log: { run_id: runId, status: 'dry_run', submitted: 1, payload: { candidates: [{ name: 'Existing Opportunity' }] } },
  }, null, 2)}\n`, 'utf8');
  const verifiedInput = join(runDir, 'verified-input.json');
  await writeFile(verifiedInput, JSON.stringify({ candidates: [] }), 'utf8');

  await runLocalVerifiedDiscovery({
    projectRoot: root,
    runId,
    verifiedInput,
    fromLog: join(root, 'logs/missing-x.log'),
    publicLog: join(root, 'logs/missing-public.log'),
  });

  const raw = JSON.parse(await readFile(join(runDir, 'raw-candidates.json'), 'utf8'));
  assert.equal(raw.candidates.length, 1);
  assert.equal(raw.candidates[0].name, 'Existing Opportunity');
  assert.equal(raw.latest_log.status, 'x_risk_or_login_required');
  assert.equal(raw.latest_public_log.status, 'dry_run');
});

test('ignores collector log entries from a different run id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-local-discovery-'));
  const xLogPath = join(root, 'logs/local-x-collector.log');
  const publicLogPath = join(root, 'logs/local-public-source-discovery.log');
  await mkdir(join(root, 'logs'), { recursive: true });
  await writeFile(
    xLogPath,
    `${JSON.stringify({
      run_id: '20260622T110000Z',
      status: 'dry_run',
      query: 'old x run',
      payload: { candidates: [{ name: 'Old X Project', source: 'x_local_collector', evidence: [] }] },
    })}\n`,
    'utf8',
  );
  await writeFile(
    publicLogPath,
    `${JSON.stringify({
      run_id: '20260622T110000Z',
      status: 'dry_run',
      payload: { candidates: [{ name: 'Old Public Project', source: 'public_defillama', evidence: [] }] },
    })}\n`,
    'utf8',
  );

  const result = await runLocalVerifiedDiscovery({
    projectRoot: root,
    fromLog: xLogPath,
    publicLog: publicLogPath,
    runId: '20260622T120000Z',
  });

  assert.equal(result.verifiedCount, 0);
  assert.equal(result.rejectedCount, 0);
  const raw = JSON.parse(await readFile(join(root, 'runs/local-discovery/20260622T120000Z/raw-candidates.json'), 'utf8'));
  assert.deepEqual(raw.candidates, []);
  assert.equal(raw.latest_log, null);
  assert.equal(raw.latest_public_log, null);
});
