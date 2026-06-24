import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/local-discovery-status.mjs')).href;
const { runLocalDiscoveryStatus } = await import(moduleUrl);

test('fails when latest local discovery run is older than the required interval', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    runId,
    status: 'production_acceptance_passed',
    channelHealth: { x: { status: 'dry_run', ready: true }, public: { status: 'dry_run', ready: true } },
    publicDiscovery: { status: 'dry_run', submitted: 1, source_statuses: [{ source: 'dropstab', status: 'ok', count: 1 }] },
    productionReadiness: { ok: true, required_issues: [] },
    profile: { verifiedCount: 1, rejectedCount: 2 },
    submissionSummary: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T15:00:01Z'),
    maxAgeMinutes: 120,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.latestRun.runId, runId);
  assert.equal(result.latestRun.ageMinutes, 180);
  assert.deepEqual(result.failures, ['latest_run_stale:180m']);
});

test('ignores antpool-only auxiliary runs when selecting latest full discovery status', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T120000Z', passingPipeline('20260622T120000Z'));
  await writePipelineResult(root, '20260622T120500Z', {
    runId: '20260622T120500Z',
    status: 'source_discovery_failed',
    channelHealth: {
      ok: false,
      issues: ['x_channel_not_ready:skipped', 'public_candidates_missing'],
      x: { status: 'skipped', ready: false, required: false, submitted: 0 },
      public: { status: 'public_discovery_failed', ready: false, submitted: 0 },
    },
    publicDiscovery: {
      status: 'public_discovery_failed',
      sources: ['antpool_pow'],
      submitted: 0,
      source_statuses: [{ source: 'antpool_pow', status: 'failed', reason: 'timeout', count: 0 }],
    },
    profile: { verifiedCount: 0, rejectedCount: 0, aiReviewQueueCount: 0 },
    submissionSummary: null,
    productionAcceptance: null,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, true);
  assert.equal(result.latestRun.runId, '20260622T120000Z');
  assert.equal(result.channels.x.status, 'dry_run');
  assert.equal(result.channels.public.status, 'dry_run');
  assert.equal(result.ignoredAuxiliaryRunCount, 1);
});

test('ignores bitcointalk-only auxiliary runs when selecting latest full discovery status', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T120000Z', passingPipeline('20260622T120000Z'));
  await writePipelineResult(root, '20260622T121500Z', {
    runId: '20260622T121500Z',
    status: 'ai_review_required',
    channelHealth: {
      ok: false,
      issues: ['x_channel_not_ready:skipped'],
      x: { status: 'skipped', ready: false, required: false, submitted: 0 },
      public: { status: 'dry_run', ready: true, submitted: 3 },
    },
    publicDiscovery: {
      status: 'dry_run',
      sources: ['bitcointalk_altcoins'],
      submitted: 3,
      source_statuses: [{ source: 'bitcointalk_altcoins', status: 'ok', reason: 'recent ANN topics', count: 3 }],
    },
    profile: { verifiedCount: 0, rejectedCount: 3, aiReviewQueueCount: 3 },
    submissionSummary: null,
    productionAcceptance: null,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, true);
  assert.equal(result.latestRun.runId, '20260622T120000Z');
  assert.equal(result.channels.x.status, 'dry_run');
  assert.equal(result.channels.public.status, 'dry_run');
  assert.equal(result.ignoredAuxiliaryRunCount, 1);
});

test('ignores pending-review-queue consumption runs when selecting latest full discovery status', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T120000Z', passingPipeline('20260622T120000Z'));
  await writePipelineResult(root, '20260622T122000Z', {
    runId: '20260622T122000Z',
    status: 'production_acceptance_passed',
    channelHealth: {
      ok: true,
      issues: [],
      x: { status: 'skipped', ready: false, required: false, submitted: 0 },
      public: { status: 'skipped', ready: true, submitted: 0 },
    },
    publicDiscovery: {
      status: 'skipped',
      submitted: 0,
      source_statuses: [],
    },
    profile: { verifiedCount: 1, rejectedCount: 0, aiReviewQueueCount: 29 },
    submissionSummary: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
  });
  await writeRawCandidates(root, '20260622T122000Z', {
    run_id: '20260622T122000Z',
    pending_source: {
      status: 'exported_from_server_pending_queue',
      total: 132,
      exported_count: 30,
    },
    candidates: [{ name: 'Pending Queue Project', source: 'public_airdropalert' }],
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, true);
  assert.equal(result.latestRun.runId, '20260622T120000Z');
  assert.equal(result.channels.x.status, 'dry_run');
  assert.equal(result.channels.public.status, 'dry_run');
  assert.equal(result.ignoredAuxiliaryRunCount, 1);
});

test('ignores pending-review-queue submit reruns after raw pending marker is stripped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T120000Z', passingPipeline('20260622T120000Z'));
  await writePipelineResult(root, '20260622T122500Z', {
    runId: '20260622T122500Z',
    status: 'production_acceptance_passed',
    channelHealth: {
      ok: false,
      issues: ['x_channel_not_ready:skipped', 'public_candidates_missing'],
      x: { status: 'skipped', ready: false, required: false, submitted: 0 },
      public: { status: 'skipped', ready: false, submitted: 0 },
    },
    publicDiscovery: null,
    profile: { verifiedCount: 1, rejectedCount: 29, aiReviewQueueCount: 29 },
    submissionSummary: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
    steps: [
      { step: 'public_discovery', status: 'skipped' },
      { step: 'x_collector', status: 'skipped' },
      { step: 'merge_candidates', status: 'skipped' },
      { step: 'profile_enrichment', status: 'verified', verified_count: 1, rejected_count: 29 },
    ],
  });
  await writeRawCandidates(root, '20260622T122500Z', {
    latest_public_log: null,
    latest_log: null,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, true);
  assert.equal(result.latestRun.runId, '20260622T120000Z');
  assert.equal(result.ignoredAuxiliaryRunCount, 1);
});

test('reports latest x login failure and ai review required without treating it as success', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T162633Z';
  await writePipelineResult(root, runId, {
    runId,
    status: 'ai_review_required',
    channelHealth: {
      ok: false,
      issues: ['x_channel_not_ready:x_risk_or_login_required'],
      x: { status: 'x_risk_or_login_required', ready: false, required: true },
      public: { status: 'dry_run', ready: true },
    },
    productionReadiness: {
      ok: false,
      required_issues: ['x_channel_not_ready:x_risk_or_login_required'],
    },
    publicDiscovery: { status: 'dry_run', submitted: 2, source_statuses: [{ source: 'dropstab', status: 'ok', count: 2 }] },
    profile: { verifiedCount: 0, rejectedCount: 2 },
    submissionSummary: null,
    productionAcceptance: null,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T17:00:00Z'),
    maxAgeMinutes: 120,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.latestRun.status, 'ai_review_required');
  assert.equal(result.channels.x.status, 'x_risk_or_login_required');
  assert.equal(result.channels.public.status, 'dry_run');
  assert.deepEqual(result.failures, [
    'x_channel_not_ready:x_risk_or_login_required',
    'ai_review_required',
    'production_acceptance_missing',
  ]);
});

test('fails when newest pipeline directory has non-standard run id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T120000Z', passingPipeline('20260622T120000Z'));
  await writePipelineResult(root, 'manual-dropstab-20260623', {
    ...passingPipeline('manual-dropstab-20260623'),
    runId: 'manual-dropstab-20260623',
    status: 'ai_review_required',
    publicDiscovery: { status: 'dry_run', submitted: 20, source_statuses: [{ source: 'dropstab', status: 'ok', count: 20 }] },
    profile: { verifiedCount: 0, rejectedCount: 20, aiReviewQueueCount: 20 },
    submissionSummary: null,
    productionAcceptance: null,
  }, { mtime: new Date('2026-06-22T12:30:00Z') });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:40:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('latest_run_id_invalid:manual-dropstab-20260623'));
});

test('fails when run id only embeds a timestamp but is not exactly timestamp formatted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = 'manual-20260622T130000Z-casper';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    runId,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T13:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.latestRun, null);
  assert.ok(result.failures.includes(`latest_run_id_invalid:${runId}`));
  assert.ok(result.failures.includes('latest_run_missing'));
});

test('fails when public discovery produced zero candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    status: 'ai_review_required',
    publicDiscovery: { status: 'no_public_candidates', submitted: 0, source_statuses: [{ source: 'dropstab', status: 'ok', count: 0 }] },
    channelHealth: {
      ok: true,
      issues: [],
      x: { status: 'dry_run', ready: true, required: true },
      public: { status: 'no_public_candidates', ready: true },
    },
    profile: { verifiedCount: 0, rejectedCount: 0, aiReviewQueueCount: 0 },
    submissionSummary: null,
    productionAcceptance: null,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.channels.public.submitted, 0);
  assert.ok(result.failures.includes('public_candidates_missing'));
});

test('passes automation contract when cron is active every 2 hours and prompt includes gates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const automationPath = join(root, 'automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.automation.ok, true);
  assert.equal(result.automation.status, 'ACTIVE');
  assert.equal(result.automation.rrule, 'FREQ=HOURLY;INTERVAL=2');
});

test('fails automation contract when prompt omits required gates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const automationPath = join(root, 'automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run local discovery',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
  });

  assert.equal(result.ok, false);
  assert.equal(result.automation.ok, false);
  assert.deepEqual(result.failures, [
    'automation_prompt_missing:--require-x-ready',
    'automation_prompt_missing:pnpm check:local-discovery',
    'automation_prompt_missing:pnpm check:production-goal',
    'automation_prompt_missing:空投、测试网任务、挖矿或激励证据',
    'automation_prompt_missing:pending-ai-review-export.mjs',
  ]);
});

test('fails pending review contract when dedicated pending automation is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.pendingAutomation.ok, false);
  assert.ok(result.failures.includes('pending_automation_missing'));
});

test('passes pending review contract when dedicated pending automation consumes and submits queue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const pendingRunId = '20260622T122000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writePendingQueueConsumption(root, pendingRunId, {
    total: 5,
    exportedCount: 2,
    acceptedCount: 1,
    rejectedCount: 1,
  });
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.pendingAutomation.ok, true);
  assert.equal(result.pendingQueueConsumption.ok, true);
  assert.equal(result.pendingQueueConsumption.latestRun.runId, pendingRunId);
  assert.equal(result.pendingQueueConsumption.latestRun.exportedCount, 2);
  assert.equal(result.ok, true);
});

test('accepts pending review automation interval shorter than one hour', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const pendingRunId = '20260622T122000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writePendingQueueConsumption(root, pendingRunId, {
    total: 5,
    exportedCount: 2,
    acceptedCount: 1,
    rejectedCount: 1,
  });
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    rrule: 'FREQ=MINUTELY;INTERVAL=30',
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.pendingAutomation.ok, true);
  assert.equal(result.ok, true);
});

test('fails when pending review automation exists but no recent queue consumption run is present', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.ok, false);
  assert.equal(result.pendingQueueConsumption.ok, false);
  assert.ok(result.failures.includes('pending_queue_consumption_missing'));
});

test('fails when latest pending queue consumption run is stale', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const pendingRunId = '20260622T100000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writePendingQueueConsumption(root, pendingRunId, { total: 3, exportedCount: 1, acceptedCount: 1 });
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    pendingQueueMaxAgeMinutes: 90,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.ok, false);
  assert.equal(result.pendingQueueConsumption.latestRun.ageMinutes, 150);
  assert.ok(result.failures.includes('pending_queue_consumption_stale:150m'));
});

test('fails when pending queue candidates were exported but not reviewed and submitted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const pendingRunId = '20260622T122000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writePendingQueueConsumption(root, pendingRunId, {
    total: 2,
    exportedCount: 2,
    aiReview: false,
    pipeline: false,
  });
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:50:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('pending_queue_ai_review_missing'));
  assert.ok(result.failures.includes('pending_queue_submit_missing'));
});

test('treats a freshly exported pending queue batch as running instead of failed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const pendingRunId = '20260622T122000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writePendingQueueConsumption(root, pendingRunId, {
    total: 12,
    exportedCount: 20,
    aiReview: false,
    pipeline: false,
  });
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:25:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.pendingQueueConsumption.ok, true);
  assert.equal(result.pendingQueueConsumption.latestRun.inProgress, true);
  assert.equal(result.pendingQueueConsumption.latestRun.stage, 'awaiting_ai_review');
  assert.ok(!result.failures.includes('pending_queue_ai_review_missing'));
  assert.ok(!result.failures.includes('pending_queue_submit_missing'));
});

test('treats pending queue submit rerun with server candidate metadata as completed queue consumption', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const pendingRunId = '20260622T122000Z';
  const automationPath = join(root, 'automation.toml');
  const pendingAutomationPath = join(root, 'pending-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writePendingQueueConsumption(root, '20260622T121000Z', {
    total: 5,
    exportedCount: 2,
    aiReview: false,
    pipeline: false,
  });
  await writePendingQueueSubmitRerun(root, pendingRunId, {
    exportedCount: 30,
    acceptedCount: 1,
  });
  await writeFile(automationPath, automationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs then --require-x-ready then pnpm check:local-discovery and pnpm check:production-goal; AI 审核必须确认空投、测试网任务、挖矿或激励证据',
  }), 'utf8');
  await writeFile(pendingAutomationPath, pendingAutomationToml({
    cwd: root,
    prompt: 'run pending-ai-review-export.mjs, write ai-review.json, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath,
    pendingAutomationPath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.pendingQueueConsumption.latestRun.runId, pendingRunId);
  assert.equal(result.pendingQueueConsumption.latestRun.exportedCount, 30);
  assert.equal(result.pendingQueueConsumption.latestRun.submission.acceptedCount, 1);
});

test('recovers original x failure from raw candidates after submit rerun skips x', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    runId,
    status: 'production_acceptance_passed',
    channelHealth: {
      ok: false,
      issues: ['x_channel_not_ready:skipped'],
      x: { status: 'skipped', ready: false, required: false },
      public: { status: 'skipped', ready: true },
    },
    productionReadiness: { ok: true, required_issues: [] },
    profile: { verifiedCount: 1, rejectedCount: 1 },
    submissionSummary: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
  });
  await writeRawCandidates(root, runId, {
    latest_log: {
      run_id: runId,
      status: 'x_risk_or_login_required',
      page_url: 'https://x.com/i/jf/onboarding/web?mode=login',
    },
    latest_public_log: {
      run_id: runId,
      status: 'dry_run',
      submitted: 2,
    },
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.channels.x.status, 'x_risk_or_login_required');
  assert.equal(result.channels.public.status, 'dry_run');
  assert.deepEqual(result.failures, ['x_channel_not_ready:x_risk_or_login_required']);
});

test('recovers original public failure from raw candidates after submit rerun skips public discovery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    runId,
    status: 'production_acceptance_passed',
    channelHealth: {
      ok: true,
      issues: [],
      x: { status: 'dry_run', ready: true, required: true },
      public: { status: 'skipped', ready: true },
    },
    productionReadiness: { ok: true, required_issues: [] },
    profile: { verifiedCount: 1, rejectedCount: 1 },
    submissionSummary: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
  });
  await writeRawCandidates(root, runId, {
    latest_log: {
      run_id: runId,
      status: 'dry_run',
      submitted: 1,
    },
    latest_public_log: {
      run_id: runId,
      status: 'public_discovery_failed',
      submitted: 0,
    },
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.channels.public.status, 'public_discovery_failed');
  assert.equal(result.channels.public.ready, false);
  assert.deepEqual(result.failures, ['public_channel_not_ready:public_discovery_failed', 'public_candidates_missing']);
});

test('fails when latest run is missing execution checklist artifact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, passingPipeline(runId), { artifacts: false });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.artifacts.checklist.exists, false);
  assert.deepEqual(result.failures, ['execution_checklist_missing']);
});

test('fails when rejected candidates are not explained by profile rejected artifact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    profile: { verifiedCount: 1, rejectedCount: 2 },
  }, { profileRejected: false });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.artifacts.profileRejected.exists, false);
  assert.deepEqual(result.failures, ['profile_rejected_candidates_missing']);
});

test('fails when rejected candidates are missing ai review queue artifact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    status: 'ai_review_required',
    publicDiscovery: { status: 'dry_run', submitted: 2, source_statuses: [{ source: 'dropstab', status: 'ok', count: 2 }] },
    profile: { verifiedCount: 0, rejectedCount: 2, aiReviewQueueCount: 2 },
    submissionSummary: null,
    productionAcceptance: null,
  }, { aiReviewQueue: false });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.artifacts.aiReviewQueue.exists, false);
  assert.ok(result.failures.includes('ai_review_queue_missing'));
});

test('does not require ai review queue when rejected candidates were already decided', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    status: 'production_acceptance_passed',
    publicDiscovery: { status: 'dry_run', submitted: 2, source_statuses: [{ source: 'dropstab', status: 'ok', count: 2 }] },
    profile: { verifiedCount: 1, rejectedCount: 2, aiReviewQueueCount: 0 },
    productionAcceptance: { ok: true, failures: [] },
  }, { aiReviewQueue: false });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, true);
  assert.equal(result.artifacts.aiReviewQueue.expectedCount, 0);
  assert.ok(!result.failures.some((failure) => failure.startsWith('ai_review_queue_')));
});

test('fails when ai review queue entries are incomplete', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    status: 'ai_review_required',
    publicDiscovery: { status: 'dry_run', submitted: 2, source_statuses: [{ source: 'dropstab', status: 'ok', count: 2 }] },
    profile: { verifiedCount: 0, rejectedCount: 2, aiReviewQueueCount: 2 },
    submissionSummary: null,
    productionAcceptance: null,
  }, {
    aiReviewQueueCandidates: [
      { name: 'Candidate 1', status: 'needs_ai_review', discovery_evidence_urls: ['https://example.com/1'] },
      { name: 'Candidate 2', status: 'queued', discovery_evidence_urls: [], required_output_contract: '' },
    ],
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('ai_review_queue_entry_incomplete:Candidate 1'));
  assert.ok(result.failures.includes('ai_review_queue_entry_incomplete:Candidate 2'));
});

test('fails when candidates are still pending ai review even if a verified project was submitted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    profile: { verifiedCount: 1, rejectedCount: 2, aiReviewQueueCount: 2 },
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.latestRun.aiReviewQueueCount, 2);
  assert.equal(result.artifacts.aiReviewQueue.pendingReviewCount, 2);
  assert.ok(result.failures.includes('ai_review_queue_pending:2'));
});

test('does not fail local discovery when pending candidates are persisted in server queue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, {
    ...passingPipeline(runId),
    profile: { verifiedCount: 1, rejectedCount: 5, aiReviewQueueCount: 5 },
  }, {
    aiReviewQueueCandidates: [
      { name: 'Resolved A', status: 'needs_ai_review', discovery_evidence_urls: ['https://example.com/a'], required_output_contract: 'review' },
      { name: 'Unresolved B', status: 'needs_ai_review', discovery_evidence_urls: ['https://example.com/b'], required_output_contract: 'review' },
      { name: 'worm.wtf', status: 'needs_ai_review', discovery_evidence_urls: ['https://example.com/worm'], required_output_contract: 'review' },
      { name: 'Resolved C', status: 'needs_ai_review', discovery_evidence_urls: ['https://example.com/c'], required_output_contract: 'review' },
      { name: 'Local Only D', status: 'needs_ai_review', discovery_evidence_urls: ['https://example.com/d'], required_output_contract: 'review' },
    ],
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
    productionAcceptance: {
      ok: true,
      failures: [],
      details: {
        projects: [
          { name: 'Resolved A', slug: 'resolved-a', ok: true },
          { name: 'Resolved C', slug: 'resolved-c', ok: true },
          { name: 'Worm', slug: 'worm', ok: true },
        ],
        unverifiedCandidateNames: ['Unresolved B', 'worm.wtf'],
      },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.artifacts.aiReviewQueue.pendingReviewCount, 1);
  assert.deepEqual(result.artifacts.aiReviewQueue.persistedPendingNames, ['Unresolved B']);
  assert.deepEqual(result.artifacts.aiReviewQueue.resolvedByProductionNames, ['Resolved A', 'worm.wtf', 'Resolved C']);
  assert.ok(result.failures.includes('ai_review_queue_pending:1'));
  assert.ok(!result.failures.includes('ai_review_queue_pending:5'));
});

test('fails and writes blocker report after two consecutive runs without verified projects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T100000Z', {
    ...passingPipeline('20260622T100000Z'),
    status: 'ai_review_required',
    profile: { verifiedCount: 0, rejectedCount: 2 },
    submissionSummary: null,
    productionAcceptance: null,
  });
  await writePipelineResult(root, '20260622T120000Z', {
    ...passingPipeline('20260622T120000Z'),
    status: 'ai_review_required',
    profile: { verifiedCount: 0, rejectedCount: 3 },
    submissionSummary: null,
    productionAcceptance: null,
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.noOutputStreak.count, 2);
  assert.ok(result.noOutputStreak.reportPath.endsWith('.codex/local-discovery-blockers-latest.md'));
  assert.ok(result.failures.includes('consecutive_no_verified_projects:2'));
  const report = await readFile(join(root, '.codex/local-discovery-blockers-latest.md'), 'utf8');
  assert.match(report, /# 本地自动化阻塞清单/);
  assert.match(report, /20260622T120000Z/);
  assert.match(report, /20260622T100000Z/);
});

test('does not report no-output streak when latest run has verified projects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  await writePipelineResult(root, '20260622T100000Z', {
    ...passingPipeline('20260622T100000Z'),
    status: 'ai_review_required',
    profile: { verifiedCount: 0, rejectedCount: 2 },
    submissionSummary: null,
    productionAcceptance: null,
  });
  await writePipelineResult(root, '20260622T120000Z', passingPipeline('20260622T120000Z'));

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.noOutputStreak.count, 0);
  assert.equal(result.noOutputStreak.active, false);
  assert.ok(!result.failures.some((failure) => failure.startsWith('consecutive_no_verified_projects')));
});

test('fails when latest verified profile has no actionable opportunity evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  await writePipelineResult(root, runId, passingPipeline(runId), {
    verifiedInputFacts: ['project_exists', 'mainnet_status', 'network_params', 'risk_assessment'],
  });

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
  });

  assert.equal(result.ok, false);
  assert.equal(result.latestRun.verifiedCount, 1);
  assert.equal(result.latestRun.verifiedOpportunityCount, 0);
  assert.ok(result.failures.includes('verified_opportunity_missing'));
});

test('passes verified re-verification contract when automation recently exported zero stale projects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const reverifyRunId = '20260622T122000Z';
  const reverifyAutomationPath = join(root, 'reverify-automation.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));
  await writeVerifiedReverificationRun(root, reverifyRunId, {
    total: 3,
    exportedCount: 0,
  });
  await writeFile(reverifyAutomationPath, reverifyAutomationToml({
    cwd: root,
    prompt: 'run verified-reverification-export.mjs, write ai-review.json when needed, submit with --skip-public-discovery --skip-x --skip-merge, then pnpm check:local-discovery and pnpm check:production-goal',
  }), 'utf8');

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
    reverifyAutomationPath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.reverifyAutomation.ok, true);
  assert.equal(result.reverifyConsumption.ok, true);
  assert.equal(result.reverifyConsumption.latestRun.runId, reverifyRunId);
  assert.equal(result.reverifyConsumption.latestRun.exportedCount, 0);
});

test('fails verified re-verification contract when automation is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-status-'));
  const runId = '20260622T120000Z';
  const reverifyAutomationPath = join(root, 'missing-reverify.toml');
  await writePipelineResult(root, runId, passingPipeline(runId));

  const result = await runLocalDiscoveryStatus({
    projectRoot: root,
    now: new Date('2026-06-22T12:30:00Z'),
    maxAgeMinutes: 130,
    automationPath: false,
    reverifyAutomationPath,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reverifyAutomation.ok, false);
  assert.ok(result.failures.includes('reverification_automation_missing'));
});

async function writePipelineResult(root, runId, payload, options = {}) {
  const dir = join(root, 'runs/local-discovery', runId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'pipeline-result.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  if (options.artifacts !== false) {
    await writeFile(join(dir, 'execution-checklist.md'), [
      `# 本地发现执行清单 ${runId}`,
      '',
      '- X/CDP 状态：dry_run',
      '- 公开来源状态：dry_run',
      `- 公开来源候选数量：${payload.publicDiscovery?.submitted ?? 1}`,
      '- 候选数量：1',
      `- AI 核验队列数量：${payload.profile?.aiReviewQueueCount ?? 0}`,
      `- 候选库入库数量：${payload.profile?.rawPersistedCount ?? payload.profile?.rejectedCount ?? 0}`,
      `- 待正式项目库核验数量：${payload.profile?.rejectedCount || 0}`,
      '',
    ].join('\n'), 'utf8');
  }
  if (options.profileRejected !== false && Number(payload.profile?.rejectedCount || 0) > 0) {
    await writeFile(join(dir, 'profile-rejected-candidates.json'), `${JSON.stringify({
      candidates: Array.from({ length: payload.profile.rejectedCount }, (_, index) => ({
        name: `Rejected ${index + 1}`,
        rejection_rule_id: 'profile_rule_missing',
        reason: '测试拒绝原因。',
      })),
    }, null, 2)}\n`, 'utf8');
  }
  if (options.verifiedInput !== false && Number(payload.profile?.verifiedCount || 0) > 0) {
    const facts = options.verifiedInputFacts || ['project_exists', 'mainnet_status', 'network_params', 'risk_assessment', 'mining_reward'];
    await writeFile(join(dir, 'verified-input.json'), `${JSON.stringify({
      candidates: Array.from({ length: payload.profile.verifiedCount }, (_, index) => ({
        name: `Verified ${index + 1}`,
        evidence: facts.map((supports_fact) => ({ supports_fact })),
      })),
    }, null, 2)}\n`, 'utf8');
  }
  const aiQueueExpected = Number(payload.profile?.aiReviewQueueCount ?? 0);
  if (options.aiReviewQueue !== false && aiQueueExpected > 0) {
    await writeFile(join(dir, 'ai-review-queue.json'), `${JSON.stringify({
      run_id: runId,
      candidates: options.aiReviewQueueCandidates || Array.from({ length: aiQueueExpected }, (_, index) => ({
        name: `Rejected ${index + 1}`,
        status: 'needs_ai_review',
        reason: 'profile_rule_missing',
        discovery_evidence_urls: [`https://example.com/rejected-${index + 1}`],
        required_output_contract: '在本运行目录 ai-review.json 的 reviews[] 写入审核结果。',
      })),
    }, null, 2)}\n`, 'utf8');
  }
  if (options.mtime) {
    await utimes(join(dir, 'pipeline-result.json'), options.mtime, options.mtime);
  }
}

async function writeRawCandidates(root, runId, payload) {
  const dir = join(root, 'runs/local-discovery', runId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'raw-candidates.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

async function writePendingQueueConsumption(root, runId, options = {}) {
  const dir = join(root, 'runs/local-discovery', runId);
  const exportedCount = Number(options.exportedCount ?? 1);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'raw-candidates.json'), `${JSON.stringify({
    run_id: runId,
    pending_source: {
      status: 'exported_from_server_pending_queue',
      total: Number(options.total ?? exportedCount),
      exported_count: exportedCount,
    },
    candidates: Array.from({ length: exportedCount }, (_, index) => ({
      name: `Pending ${index + 1}`,
      source: 'server_pending_queue',
      run_id: runId,
    })),
  }, null, 2)}\n`, 'utf8');
  if (options.aiReview !== false && exportedCount > 0) {
    await writeFile(join(dir, 'ai-review.json'), `${JSON.stringify({
      run_id: runId,
      reviews: Array.from({ length: exportedCount }, (_, index) => ({
        name: `Pending ${index + 1}`,
        verification_status: index < Number(options.acceptedCount ?? 0) ? 'verified' : 'rejected',
      })),
    }, null, 2)}\n`, 'utf8');
  }
  if (options.pipeline !== false) {
    await writeFile(join(dir, 'pipeline-result.json'), `${JSON.stringify({
      runId,
      status: 'production_acceptance_passed',
      steps: [
        { step: 'public_discovery', status: 'skipped' },
        { step: 'x_collector', status: 'skipped' },
        { step: 'merge_candidates', status: 'skipped' },
      ],
      channelHealth: {
        ok: true,
        issues: [],
        x: { status: 'skipped', ready: false, required: false },
        public: { status: 'skipped', ready: true },
      },
      publicDiscovery: { status: 'skipped', submitted: 0, source_statuses: [] },
      profile: { verifiedCount: Number(options.acceptedCount ?? 0), rejectedCount: Number(options.rejectedCount ?? 0), aiReviewQueueCount: 0 },
      submissionSummary: {
        ok: true,
        accepted_count: Number(options.acceptedCount ?? 0),
        rejected_count: Number(options.rejectedCount ?? 0),
      },
      productionAcceptance: { ok: true, failures: [] },
    }, null, 2)}\n`, 'utf8');
  }
}

async function writePendingQueueSubmitRerun(root, runId, options = {}) {
  const dir = join(root, 'runs/local-discovery', runId);
  const exportedCount = Number(options.exportedCount ?? 1);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'raw-candidates.json'), `${JSON.stringify({
    candidates: Array.from({ length: exportedCount }, (_, index) => ({
      name: `Pending ${index + 1}`,
      source: 'server_pending_queue',
      run_id: runId,
      metadata: {
        server_candidate_id: 100 + index,
        server_decision_status: 'pending_ai_review',
      },
    })),
  }, null, 2)}\n`, 'utf8');
  await writeFile(join(dir, 'ai-review.json'), `${JSON.stringify({
    run_id: runId,
    reviews: [{
      name: 'Pending 1',
      verification_status: 'verified',
    }],
  }, null, 2)}\n`, 'utf8');
  await writeFile(join(dir, 'pipeline-result.json'), `${JSON.stringify({
    runId,
    status: 'production_acceptance_passed',
    steps: [
      { step: 'public_discovery', status: 'skipped' },
      { step: 'x_collector', status: 'skipped' },
      { step: 'merge_candidates', status: 'skipped' },
      { step: 'submit_candidates', status: 'submitted' },
    ],
    channelHealth: {
      ok: true,
      issues: [],
      x: { status: 'skipped', ready: false, required: false },
      public: { status: 'skipped', ready: true },
    },
    publicDiscovery: { status: 'skipped', submitted: 0, source_statuses: [] },
    profile: { verifiedCount: Number(options.acceptedCount ?? 0), rejectedCount: 0, aiReviewQueueCount: exportedCount - Number(options.acceptedCount ?? 0) },
    submissionSummary: {
      ok: true,
      accepted_count: Number(options.acceptedCount ?? 0),
      rejected_count: Number(options.rejectedCount ?? 0),
    },
    productionAcceptance: { ok: true, failures: [] },
  }, null, 2)}\n`, 'utf8');
}

async function writeVerifiedReverificationRun(root, runId, options = {}) {
  const dir = join(root, 'runs/local-discovery', runId);
  const exportedCount = Number(options.exportedCount ?? 0);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'raw-candidates.json'), `${JSON.stringify({
    run_id: runId,
    pending_source: {
      status: 'exported_from_verified_reverification',
      total: Number(options.total ?? exportedCount),
      exported_count: exportedCount,
    },
    candidates: Array.from({ length: exportedCount }, (_, index) => ({
      name: `Reverify ${index + 1}`,
      source: 'server_verified_reverification',
      run_id: runId,
    })),
  }, null, 2)}\n`, 'utf8');
  await writeFile(join(dir, 'verified-reverification-report.md'), `# 已验证项目定期复核导出 ${runId}\n`, 'utf8');
  if (options.aiReview !== false && exportedCount > 0) {
    await writeFile(join(dir, 'ai-review.json'), `${JSON.stringify({
      run_id: runId,
      reviews: Array.from({ length: exportedCount }, (_, index) => ({
        name: `Reverify ${index + 1}`,
        verification_status: index < Number(options.acceptedCount ?? 0) ? 'verified' : 'rejected',
      })),
    }, null, 2)}\n`, 'utf8');
  }
  if (options.pipeline !== false && exportedCount > 0) {
    await writeFile(join(dir, 'pipeline-result.json'), `${JSON.stringify({
      runId,
      status: 'production_acceptance_passed',
      steps: [
        { step: 'public_discovery', status: 'skipped' },
        { step: 'x_collector', status: 'skipped' },
        { step: 'merge_candidates', status: 'skipped' },
      ],
      channelHealth: {
        ok: true,
        issues: [],
        x: { status: 'skipped', ready: false, required: false },
        public: { status: 'skipped', ready: true },
      },
      publicDiscovery: { status: 'skipped', submitted: 0, source_statuses: [] },
      profile: { verifiedCount: Number(options.acceptedCount ?? 0), rejectedCount: Number(options.rejectedCount ?? 0), aiReviewQueueCount: 0 },
      submissionSummary: {
        ok: true,
        accepted_count: Number(options.acceptedCount ?? 0),
        rejected_count: Number(options.rejectedCount ?? 0),
      },
      productionAcceptance: { ok: true, failures: [] },
    }, null, 2)}\n`, 'utf8');
  }
}

function passingPipeline(runId) {
  return {
    runId,
    status: 'production_acceptance_passed',
    channelHealth: {
      ok: true,
      issues: [],
      x: { status: 'dry_run', ready: true, required: true },
      public: { status: 'dry_run', ready: true },
    },
    publicDiscovery: { status: 'dry_run', submitted: 1, source_statuses: [{ source: 'dropstab', status: 'ok', count: 1 }] },
    productionReadiness: { ok: true, required_issues: [] },
    profile: { verifiedCount: 1, rejectedCount: 0 },
    submissionSummary: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
  };
}

function automationToml({ cwd, prompt }) {
  return [
    'version = 1',
    'id = "cryptoradar-ai"',
    'kind = "cron"',
    'name = "CryptoRadar 多渠道本地采集"',
    `prompt = ${JSON.stringify(prompt)}`,
    'status = "ACTIVE"',
    'rrule = "FREQ=HOURLY;INTERVAL=2"',
    'execution_environment = "local"',
    `cwds = [${JSON.stringify(cwd)}]`,
    '',
  ].join('\n');
}

function pendingAutomationToml({ cwd, prompt, rrule = 'FREQ=HOURLY;INTERVAL=1' }) {
  return [
    'version = 1',
    'id = "cryptoradar-pending-ai-review"',
    'kind = "cron"',
    'name = "CryptoRadar 待核验队列消化"',
    `prompt = ${JSON.stringify(prompt)}`,
    'status = "ACTIVE"',
    `rrule = ${JSON.stringify(rrule)}`,
    'execution_environment = "local"',
    `cwds = [${JSON.stringify(cwd)}]`,
    '',
  ].join('\n');
}

function reverifyAutomationToml({ cwd, prompt }) {
  return [
    'version = 1',
    'id = "cryptoradar-reverify"',
    'kind = "cron"',
    'name = "CryptoRadar 已验证项目定期复核"',
    `prompt = ${JSON.stringify(prompt)}`,
    'status = "ACTIVE"',
    'rrule = "FREQ=HOURLY;INTERVAL=6"',
    'execution_environment = "local"',
    `cwds = [${JSON.stringify(cwd)}]`,
    '',
  ].join('\n');
}
