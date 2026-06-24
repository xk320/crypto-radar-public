#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runLocalDiscoveryStatus } from './local-discovery-status.mjs';
import { runProductionAcceptanceCheck } from './production-acceptance-check.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function runProductionGoalAcceptance(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const checkedAt = options.now || new Date();
  const localDiscoveryStatus = options.localDiscoveryStatus || await runLocalDiscoveryStatus({
    projectRoot,
    maxAgeMinutes: options.maxAgeMinutes,
    refreshProductionAcceptance: true,
    apiBaseUrl: options.apiBaseUrl,
    webBaseUrl: options.webBaseUrl,
    productionAcceptanceFetchImpl: options.productionAcceptanceFetchImpl,
    requireDeploymentFingerprint: options.requireDeploymentFingerprint,
  });
  const productionAcceptance = options.productionAcceptance || localDiscoveryStatus?.productionAcceptance || await runProductionAcceptanceCheck({
    apiBaseUrl: options.apiBaseUrl,
    webBaseUrl: options.webBaseUrl,
    latestRunDir: localDiscoveryStatus?.latestRun?.runDir,
  });
  const effectiveLocalDiscoveryStatus = localDiscoveryStatus
    ? { ...localDiscoveryStatus, productionAcceptance }
    : localDiscoveryStatus;
  const productionReview = options.productionReview || await readProductionReview(projectRoot, {
    reviewPath: options.reviewPath,
    now: checkedAt,
    maxReviewAgeHours: options.maxReviewAgeHours,
  });
  const result = evaluateProductionGoalAcceptance({
    productionAcceptance,
    localDiscoveryStatus: effectiveLocalDiscoveryStatus,
    productionReview,
    checkedAt: checkedAt.toISOString(),
  });
  await writeProductionGoalAcceptanceReport(projectRoot, result, { checkedAt: result.checkedAt });
  return result;
}

export function evaluateProductionGoalAcceptance({ productionAcceptance, localDiscoveryStatus, productionReview = { ok: true, failures: [] }, checkedAt = new Date().toISOString() }) {
  const unmodelledLocalFailures = unmodelledFailures(localDiscoveryStatus?.failures || []);
  const summary = {
    latestRunId: localDiscoveryStatus?.latestRun?.runId || null,
    latestRunStatus: localDiscoveryStatus?.latestRun?.status || null,
    verifiedOpportunityCount: Number(localDiscoveryStatus?.latestRun?.verifiedOpportunityCount || 0),
    acceptedProjectCount: Number(localDiscoveryStatus?.submission?.accepted_count || 0),
    rejectedProjectCount: Number(localDiscoveryStatus?.latestRun?.rejectedCount || 0),
    aiReviewQueueCount: Number(localDiscoveryStatus?.latestRun?.aiReviewQueueCount || localDiscoveryStatus?.artifacts?.aiReviewQueue?.pendingReviewCount || 0),
    xStatus: localDiscoveryStatus?.channels?.x?.status || 'unknown',
    publicStatus: localDiscoveryStatus?.channels?.public?.status || 'unknown',
    publicCandidateCount: Number(localDiscoveryStatus?.channels?.public?.submitted || 0),
  };
  const aiReviewPendingFailure = firstFailurePrefix(localDiscoveryStatus, 'ai_review_queue_pending:');
  const checks = [
    gate('server_display_acceptance', Boolean(productionAcceptance?.ok), joinReasons(productionAcceptance?.failures)),
    gate('automation_schedule', Boolean(localDiscoveryStatus?.automation?.ok), joinReasons(localDiscoveryStatus?.automation?.failures)),
    gate('local_discovery_status', unmodelledLocalFailures.length === 0, joinReasons(unmodelledLocalFailures)),
    gate('execution_artifacts', Boolean(localDiscoveryStatus?.artifacts?.ok), joinReasons(localDiscoveryStatus?.artifacts?.failures) || 'execution_artifacts_missing'),
    gate('no_output_streak', !localDiscoveryStatus?.noOutputStreak?.active, joinReasons(localDiscoveryStatus?.noOutputStreak?.failures) || 'ok'),
    gate('production_review', Boolean(productionReview?.ok), joinReasons(productionReview?.failures) || 'production_review_missing'),
    gate('recent_local_run', Boolean(localDiscoveryStatus?.latestRun) && !hasFailure(localDiscoveryStatus, 'latest_run_missing') && !hasFailurePrefix(localDiscoveryStatus, 'latest_run_stale:'), joinLatestRunFailure(localDiscoveryStatus)),
    gate('public_discovery_channel', publicDiscoveryReady(localDiscoveryStatus?.channels?.public), publicDiscoveryReason(localDiscoveryStatus?.channels?.public, summary.publicStatus)),
    gate('x_collection_channel', xCollectionReady(localDiscoveryStatus?.channels?.x), xCollectionReason(localDiscoveryStatus?.channels?.x, summary.xStatus)),
    gate(
      'ai_profile_verification',
      Number(localDiscoveryStatus?.latestRun?.verifiedOpportunityCount || 0) > 0 &&
        !hasFailure(localDiscoveryStatus, 'ai_review_required') &&
        !aiReviewPendingFailure &&
        !hasFailure(localDiscoveryStatus, 'verified_opportunity_missing'),
      hasFailure(localDiscoveryStatus, 'ai_review_required')
        ? 'ai_review_required'
        : (aiReviewPendingFailure || (hasFailure(localDiscoveryStatus, 'verified_opportunity_missing') ? 'verified_opportunity_missing' : 'verified_opportunity_project_missing')),
    ),
    gate(
      'server_ingest_roundtrip',
      Boolean(localDiscoveryStatus?.submission?.ok) && summary.acceptedProjectCount > 0 && summary.verifiedOpportunityCount > 0,
      summary.verifiedOpportunityCount > 0 ? (localDiscoveryStatus?.submission?.reason || 'accepted_project_missing') : 'verified_opportunity_project_missing',
    ),
    gate('post_ingest_production_acceptance', Boolean(localDiscoveryStatus?.productionAcceptance?.ok), joinReasons(localDiscoveryStatus?.productionAcceptance?.failures) || 'production_acceptance_missing'),
  ];
  const failedChecks = checks.filter((item) => !item.ok).map((item) => item.id);
  return {
    ok: failedChecks.length === 0,
    checkedAt,
    summary,
    checks,
    failedChecks,
    sourceFailures: {
      productionAcceptance: productionAcceptance?.failures || [],
      localDiscoveryStatus: localDiscoveryStatus?.failures || [],
      productionReview: productionReview?.failures || [],
    },
  };
}

async function readProductionReview(projectRoot, options = {}) {
  const reviewPath = resolve(projectRoot, options.reviewPath || '.codex/production-review-report.json');
  const now = options.now || new Date();
  const maxReviewAgeHours = Number(options.maxReviewAgeHours ?? process.env.PRODUCTION_REVIEW_MAX_AGE_HOURS ?? 24);
  let payload;
  try {
    payload = JSON.parse(await readFile(reviewPath, 'utf8'));
  } catch {
    return { ok: false, path: reviewPath, failures: ['production_review_missing'] };
  }
  const failures = [];
  const reviewedAt = new Date(payload.reviewed_at || '');
  if (!payload.reviewed_at || Number.isNaN(reviewedAt.getTime())) {
    failures.push('production_review_reviewed_at_missing');
  } else {
    const ageHours = Math.floor((now.getTime() - reviewedAt.getTime()) / 3600000);
    if (ageHours > maxReviewAgeHours) {
      failures.push(`production_review_stale:${ageHours}h`);
    }
  }
  const requiredReviews = ['product', 'engineering', 'data_authenticity', 'testing_acceptance'];
  for (const key of requiredReviews) {
    const status = String(payload.reviews?.[key]?.status || '').toUpperCase();
    if (status !== 'PASS') {
      failures.push(`production_review_dimension_failed:${key}`);
    }
  }
  const blockers = Array.isArray(payload.blockers) ? payload.blockers : [];
  if (blockers.length > 0) {
    failures.push(`production_review_blockers:${blockers.length}`);
  }
  if (Array.isArray(payload.failures)) {
    failures.push(...payload.failures.map(String));
  }
  return {
    ...payload,
    path: reviewPath,
    maxReviewAgeHours,
    blockers,
    failures: [...new Set(failures)],
    ok: failures.length === 0,
  };
}

export async function writeProductionGoalAcceptanceReport(projectRoot, result, options = {}) {
  const checkedAt = options.checkedAt || result.checkedAt || new Date().toISOString();
  const jsonPath = resolve(projectRoot, '.codex/production-goal-acceptance-latest.json');
  const markdownPath = resolve(projectRoot, '.codex/production-goal-acceptance-latest.md');
  const payload = { ...result, checkedAt };
  await mkdir(dirname(jsonPath), { recursive: true });
  await writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await writeFile(markdownPath, buildMarkdown(payload), 'utf8');
}

function gate(id, ok, reason) {
  return { id, ok, reason: ok ? 'ok' : (reason || 'failed') };
}

function hasFailure(status, failure) {
  return Array.isArray(status?.failures) && status.failures.includes(failure);
}

function hasFailurePrefix(status, prefix) {
  return Array.isArray(status?.failures) && status.failures.some((failure) => String(failure).startsWith(prefix));
}

function firstFailurePrefix(status, prefix) {
  return Array.isArray(status?.failures)
    ? status.failures.find((failure) => String(failure).startsWith(prefix))
    : null;
}

function joinReasons(reasons) {
  return Array.isArray(reasons) ? reasons.join(', ') : '';
}

function xCollectionReady(xChannel = {}) {
  return Boolean(xChannel.ready) && Number(xChannel.submitted || 0) > 0;
}

function xCollectionReason(xChannel = {}, status = 'unknown') {
  if (!xChannel.ready) return `x_channel_not_ready:${status}`;
  return `x_candidates_missing:${status}`;
}

function publicDiscoveryReady(publicChannel = {}) {
  return Boolean(publicChannel.ready) && Number(publicChannel.submitted || 0) > 0;
}

function publicDiscoveryReason(publicChannel = {}, status = 'unknown') {
  if (!publicChannel.ready) return `public_channel_not_ready:${status}`;
  return 'public_candidates_missing';
}

function unmodelledFailures(failures) {
  return failures.filter((failure) => {
    const value = String(failure);
    return ![
      'latest_run_missing',
      'ai_review_required',
      'token_missing',
      'submit_failed',
      'production_acceptance_failed',
      'production_acceptance_missing',
      'source_discovery_failed',
      'execution_checklist_missing',
      'profile_rejected_candidates_missing',
      'ai_review_queue_missing',
      'public_candidates_missing',
      'verified_opportunity_missing',
    ].includes(value) &&
      !value.startsWith('latest_run_stale:') &&
      !value.startsWith('x_channel_not_ready:') &&
      !value.startsWith('public_channel_not_ready:') &&
      !value.startsWith('execution_checklist_incomplete:') &&
      !value.startsWith('profile_rejected_candidates_incomplete:') &&
      !value.startsWith('ai_review_queue_incomplete:') &&
      !value.startsWith('ai_review_queue_entry_incomplete:') &&
      !value.startsWith('ai_review_queue_pending:') &&
      !value.startsWith('consecutive_no_verified_projects:') &&
      !value.startsWith('automation_');
  });
}

function joinLatestRunFailure(status) {
  if (!status?.latestRun) return 'latest_run_missing';
  const stale = status.failures?.find((failure) => String(failure).startsWith('latest_run_stale:'));
  return stale || 'recent_local_run_failed';
}

function buildMarkdown(result) {
  return [
    '# 生产目标全功能验收',
    '',
    `- 检查时间：${result.checkedAt}`,
    `- 结论：${result.ok ? '通过' : '未通过'}`,
    `- 最新 run_id：${result.summary.latestRunId || '无'}`,
    `- 最新 run 状态：${result.summary.latestRunStatus || '无'}`,
    `- 入库项目数：${result.summary.acceptedProjectCount}`,
    `- 有效机会项目数：${result.summary.verifiedOpportunityCount}`,
    `- 待正式项目库核验项目数：${result.summary.rejectedProjectCount}`,
    `- 待 AI 核验数量：${result.summary.aiReviewQueueCount}`,
    `- X/Twitter 状态：${result.summary.xStatus}`,
    `- 公开来源状态：${result.summary.publicStatus}`,
    '',
    '## 功能门禁',
    '',
    ...result.checks.map((check) => `- ${check.ok ? '通过' : '失败'}：${check.id}；${check.reason}`),
    '',
    '## 失败功能',
    '',
    ...(result.failedChecks.length ? result.failedChecks.map((id) => `- ${id}`) : ['- 无。']),
    '',
  ].join('\n');
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--web-base-url') options.webBaseUrl = argv[++index];
    if (arg === '--max-age-minutes') options.maxAgeMinutes = Number(argv[++index]);
    if (arg === '--max-review-age-hours') options.maxReviewAgeHours = Number(argv[++index]);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runProductionGoalAcceptance(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.ok) process.exitCode = 1;
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
