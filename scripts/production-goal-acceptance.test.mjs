import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/production-goal-acceptance.mjs')).href;
const { evaluateProductionGoalAcceptance, runProductionGoalAcceptance, writeProductionGoalAcceptanceReport } = await import(moduleUrl);

test('fails total production goal when web acceptance passes but x channel is not ready', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'ezmoney', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: false,
      latestRun: { runId: '20260622T162633Z-xlogin-pipeline', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 1, rejectedCount: 1 },
      channels: {
        x: { status: 'x_risk_or_login_required', ready: false },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: { ok: true, failures: [] },
      failures: ['x_channel_not_ready:x_risk_or_login_required'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.summary.acceptedProjectCount, 1);
  assert.deepEqual(result.failedChecks, ['x_collection_channel']);
  assert.equal(result.checks.find((item) => item.id === 'server_display_acceptance').ok, true);
  assert.equal(result.checks.find((item) => item.id === 'x_collection_channel').reason, 'x_channel_not_ready:x_risk_or_login_required');
});

test('passes only when every production capability gate is satisfied', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: true,
      latestRun: { runId: '20260622T120000Z', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 1, rejectedCount: 0 },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: { ok: true, failures: [] },
      failures: [],
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failedChecks, []);
});

test('fails total production goal when x opened but produced no candidates', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: true,
      latestRun: { runId: '20260622T120000Z', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 1, rejectedCount: 0 },
      channels: {
        x: { status: 'no_x_candidates', ready: true, submitted: 0 },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: { ok: true, failures: [] },
      failures: [],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'x_collection_channel').reason, 'x_candidates_missing:no_x_candidates');
  assert.deepEqual(result.failedChecks, ['x_collection_channel']);
});

test('fails total production goal for unmodelled local discovery failures', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: false,
      latestRun: { runId: '20260622T120000Z', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 1, rejectedCount: 0 },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: { ok: true, failures: [] },
      failures: ['new_future_gate_failed'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'local_discovery_status').reason, 'new_future_gate_failed');
  assert.deepEqual(result.failedChecks, ['local_discovery_status']);
});

test('fails total production goal when execution checklist artifact is missing', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: false,
      latestRun: { runId: '20260622T120000Z', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 1, rejectedCount: 0 },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: { ok: false, failures: ['execution_checklist_missing'] },
      failures: ['execution_checklist_missing'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'execution_artifacts').reason, 'execution_checklist_missing');
  assert.deepEqual(result.failedChecks, ['execution_artifacts']);
});

test('fails total production goal when recent runs have no verified projects', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: false,
      latestRun: { runId: '20260622T120000Z', status: 'ai_review_required', verifiedCount: 0, verifiedOpportunityCount: 0, rejectedCount: 3 },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: null,
      productionAcceptance: null,
      artifacts: { ok: true, failures: [] },
      noOutputStreak: { active: true, count: 2, failures: ['consecutive_no_verified_projects:2'] },
      failures: ['ai_review_required', 'production_acceptance_missing', 'consecutive_no_verified_projects:2'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'no_output_streak').reason, 'consecutive_no_verified_projects:2');
  assert.ok(result.failedChecks.includes('no_output_streak'));
});

test('fails total production goal when verified profiles have no actionable opportunity evidence', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: false,
      latestRun: { runId: '20260622T120000Z', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 0, rejectedCount: 0 },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 1 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: { ok: true, failures: [] },
      failures: ['verified_opportunity_missing'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.summary.verifiedOpportunityCount, 0);
  assert.equal(result.checks.find((item) => item.id === 'ai_profile_verification').reason, 'verified_opportunity_missing');
  assert.equal(result.checks.find((item) => item.id === 'server_ingest_roundtrip').reason, 'verified_opportunity_project_missing');
  assert.ok(result.failedChecks.includes('ai_profile_verification'));
  assert.ok(result.failedChecks.includes('server_ingest_roundtrip'));
});

test('fails total production goal when discovered candidates are still pending ai review', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'ethereal', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: {
      ok: false,
      latestRun: {
        runId: '20260622T120000Z',
        status: 'production_acceptance_passed',
        verifiedCount: 1,
        verifiedOpportunityCount: 1,
        rejectedCount: 2,
        aiReviewQueueCount: 2,
      },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 12 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: {
        ok: false,
        failures: ['ai_review_queue_pending:2'],
        aiReviewQueue: { pendingReviewCount: 2 },
      },
      failures: ['ai_review_queue_pending:2'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.summary.aiReviewQueueCount, 2);
  assert.equal(result.checks.find((item) => item.id === 'ai_profile_verification').reason, 'ai_review_queue_pending:2');
  assert.ok(result.failedChecks.includes('ai_profile_verification'));
});

test('passes total production goal when undisposed candidates are persisted in server pending queue', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: {
        projects: [{ slug: 'ethereal', ok: true, failures: [] }],
        unverifiedCandidateNames: ['Pending Protocol'],
        pages: [{ path: '/projects', ok: true, failures: [] }],
      },
    },
    localDiscoveryStatus: {
      ok: true,
      latestRun: {
        runId: '20260622T120000Z',
        status: 'production_acceptance_passed',
        verifiedCount: 1,
        verifiedOpportunityCount: 1,
        rejectedCount: 2,
        aiReviewQueueCount: 2,
      },
      channels: {
        x: { status: 'dry_run', ready: true, submitted: 1 },
        public: { status: 'dry_run', ready: true, submitted: 12 },
      },
      automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
      submission: { ok: true, accepted_count: 1, rejected_count: 0 },
      productionAcceptance: { ok: true, failures: [] },
      artifacts: {
        ok: true,
        failures: [],
        aiReviewQueue: {
          pendingReviewCount: 0,
          persistedPendingNames: ['Pending Protocol'],
        },
      },
      failures: [],
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failedChecks, []);
  assert.equal(result.checks.find((item) => item.id === 'ai_profile_verification').ok, true);
});

test('fails total production goal when production review report is missing', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: passingLocalDiscoveryStatus(),
    productionReview: {
      ok: false,
      failures: ['production_review_missing'],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'production_review').reason, 'production_review_missing');
  assert.ok(result.failedChecks.includes('production_review'));
});

test('fails total production goal when production review has blockers', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: passingLocalDiscoveryStatus(),
    productionReview: {
      ok: false,
      failures: ['production_review_blockers:1'],
      blockers: [{ area: '数据真实性', issue: '阶段证据缺失。' }],
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'production_review').reason, 'production_review_blockers:1');
  assert.ok(result.failedChecks.includes('production_review'));
});

test('passes production review gate when required review dimensions are approved', () => {
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: passingLocalDiscoveryStatus(),
    productionReview: {
      ok: true,
      failures: [],
      reviews: {
        product: { status: 'PASS' },
        engineering: { status: 'PASS' },
        data_authenticity: { status: 'PASS' },
        testing_acceptance: { status: 'PASS' },
      },
      blockers: [],
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.checks.find((item) => item.id === 'production_review').ok, true);
});

test('fails total production goal when production review report is stale', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-goal-'));
  await mkdir(join(root, '.codex'), { recursive: true });
  await writeFile(join(root, '.codex/production-review-report.json'), `${JSON.stringify({
    reviewed_at: '2026-06-20T12:00:00Z',
    reviews: {
      product: { status: 'PASS' },
      engineering: { status: 'PASS' },
      data_authenticity: { status: 'PASS' },
      testing_acceptance: { status: 'PASS' },
    },
    blockers: [],
  }, null, 2)}\n`, 'utf8');

  const result = await runProductionGoalAcceptance({
    projectRoot: root,
    productionAcceptance: {
      ok: true,
      failures: [],
      details: { projects: [{ slug: 'megaeth', ok: true, failures: [] }], pages: [{ path: '/projects', ok: true, failures: [] }] },
    },
    localDiscoveryStatus: passingLocalDiscoveryStatus(),
    now: new Date('2026-06-22T12:00:00Z'),
    maxReviewAgeHours: 24,
  });

  assert.equal(result.ok, false);
  assert.equal(result.checks.find((item) => item.id === 'production_review').reason, 'production_review_stale:48h');
  assert.ok(result.failedChecks.includes('production_review'));
});

test('writes Chinese report with failed production gates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-goal-'));
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance: { ok: false, failures: ['page:/projects:forbidden_text:unknown'], details: { projects: [], pages: [] } },
    localDiscoveryStatus: {
      ok: false,
      latestRun: null,
      channels: {},
      automation: { ok: false, failures: ['automation_missing'] },
      submission: null,
      productionAcceptance: null,
      artifacts: { ok: false, failures: ['execution_checklist_missing'] },
      failures: ['latest_run_missing', 'automation_missing'],
    },
  });

  await mkdir(join(root, '.codex'), { recursive: true });
  await writeProductionGoalAcceptanceReport(root, result, { checkedAt: '2026-06-22T12:00:00.000Z' });
  const report = await readFile(join(root, '.codex/production-goal-acceptance-latest.md'), 'utf8');

  assert.match(report, /# 生产目标全功能验收/);
  assert.match(report, /结论：未通过/);
  assert.match(report, /server_display_acceptance/);
  assert.match(report, /automation_schedule/);
});

function passingLocalDiscoveryStatus() {
  return {
    ok: true,
    latestRun: { runId: '20260622T120000Z', status: 'production_acceptance_passed', verifiedCount: 1, verifiedOpportunityCount: 1, rejectedCount: 0 },
    channels: {
      x: { status: 'dry_run', ready: true, submitted: 1 },
      public: { status: 'dry_run', ready: true, submitted: 1 },
    },
    automation: { ok: true, rrule: 'FREQ=HOURLY;INTERVAL=2' },
    submission: { ok: true, accepted_count: 1, rejected_count: 0 },
    productionAcceptance: { ok: true, failures: [] },
    artifacts: { ok: true, failures: [] },
    noOutputStreak: { active: false, count: 0, failures: [] },
    failures: [],
  };
}
