#!/usr/bin/env node
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runProductionAcceptanceCheck } from './production-acceptance-check.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ACTIONABLE_OPPORTUNITY_FACTS = new Set([
  'airdrop_claim',
  'airdrop_program',
  'testnet_task',
  'incentive_program',
  'points_program',
  'mining_reward',
  'mining_program',
  'campaign_window',
]);

export async function runLocalDiscoveryStatus(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runsRoot = resolve(projectRoot, 'runs/local-discovery');
  const now = options.now || new Date();
  const maxAgeMinutes = Number(options.maxAgeMinutes ?? process.env.LOCAL_DISCOVERY_MAX_AGE_MINUTES ?? 130);
  const runs = await findRuns(runsRoot, now);
  const primaryRuns = runs.filter((run) => !isAuxiliaryDiscoveryRun(run));
  const ignoredAuxiliaryRunCount = runs.length - primaryRuns.length;
  const latestRun = primaryRuns[0] || null;
  const invalidLatestRun = await findNewestInvalidRun(runsRoot, latestRun);
  const automation = await evaluateAutomationContract({ projectRoot, automationPath: options.automationPath });
  const pendingAutomation = await evaluatePendingAutomationContract({ projectRoot, automationPath: options.automationPath, pendingAutomationPath: options.pendingAutomationPath });
  const reverifyAutomation = await evaluateReverificationAutomationContract({ projectRoot, automationPath: options.automationPath, reverifyAutomationPath: options.reverifyAutomationPath });
  const pendingQueueConsumption = await evaluatePendingQueueConsumption({
    runsRoot,
    now,
    enabled: pendingAutomation.checked && pendingAutomation.ok,
    maxAgeMinutes: Number(options.pendingQueueMaxAgeMinutes ?? process.env.PENDING_QUEUE_MAX_AGE_MINUTES ?? 90),
    inProgressGraceMinutes: Number(options.pendingQueueInProgressGraceMinutes ?? process.env.PENDING_QUEUE_IN_PROGRESS_GRACE_MINUTES ?? 20),
  });
  const reverifyConsumption = await evaluateReverificationConsumption({
    runsRoot,
    now,
    enabled: reverifyAutomation.checked && reverifyAutomation.ok,
    maxAgeMinutes: Number(options.reverifyMaxAgeMinutes ?? process.env.REVERIFY_MAX_AGE_MINUTES ?? 390),
  });
  const failures = [];
  failures.push(...automation.failures);
  failures.push(...pendingAutomation.failures);
  failures.push(...reverifyAutomation.failures);
  failures.push(...pendingQueueConsumption.failures);
  failures.push(...reverifyConsumption.failures);
  if (invalidLatestRun) {
    failures.push(`latest_run_id_invalid:${invalidLatestRun.runId}`);
  }

  if (!latestRun) {
    failures.push('latest_run_missing');
    return await writeStatus(projectRoot, {
      ok: false,
      checkedAt: now.toISOString(),
      maxAgeMinutes,
      latestRun: null,
      channels: {},
      submission: {},
      automation,
      pendingAutomation,
      reverifyAutomation,
      pendingQueueConsumption,
      reverifyConsumption,
      ignoredAuxiliaryRunCount,
      noOutputStreak: emptyNoOutputStreak(projectRoot, options),
      invalidLatestRun,
      failures,
    }, options);
  }

  if (latestRun.ageMinutes > maxAgeMinutes) {
    failures.push(`latest_run_stale:${latestRun.ageMinutes}m`);
  }

  const channels = buildChannels(latestRun);
  const channelIssues = buildChannelIssues(latestRun, channels);
  failures.push(...channelIssues);
  if (Number(channels.public?.submitted || 0) <= 0) {
    failures.push('public_candidates_missing');
  }
  if (latestRun.status === 'ai_review_required') failures.push('ai_review_required');
  if (latestRun.status === 'token_missing') failures.push('token_missing');
  if (latestRun.status === 'submit_failed') failures.push('submit_failed');
  if (latestRun.status === 'production_acceptance_failed') failures.push('production_acceptance_failed');
  if (latestRun.status === 'source_discovery_failed') failures.push('source_discovery_failed');
  const opportunityOutput = await evaluateOpportunityOutput(latestRun);
  failures.push(...opportunityOutput.failures);
  const productionAcceptance = await resolveProductionAcceptance(latestRun, options);
  if (!productionAcceptance?.ok) failures.push('production_acceptance_missing');
  const artifacts = await evaluateRunArtifacts(latestRun, { productionAcceptance });
  failures.push(...artifacts.failures);
  const noOutputStreak = await evaluateNoOutputStreak(primaryRuns, projectRoot, options);
  failures.push(...noOutputStreak.failures);

  const status = {
    ok: failures.length === 0,
    checkedAt: now.toISOString(),
    maxAgeMinutes,
    latestRun: {
      runId: latestRun.runId,
      runDir: latestRun.runDir,
      status: latestRun.status,
      ageMinutes: latestRun.ageMinutes,
      verifiedCount: latestRun.result.profile?.verifiedCount || 0,
      verifiedOpportunityCount: opportunityOutput.verifiedOpportunityCount,
      rejectedCount: latestRun.result.profile?.rejectedCount || 0,
      aiReviewQueueCount: latestRun.result.profile?.aiReviewQueueCount || artifacts.aiReviewQueue?.count || 0,
    },
    channels: {
      x: channels.x,
      public: channels.public,
    },
    submission: latestRun.result.submissionSummary || null,
    productionAcceptance,
    opportunityOutput,
    artifacts,
    noOutputStreak,
    automation,
    pendingAutomation,
    reverifyAutomation,
    pendingQueueConsumption,
    reverifyConsumption,
    ignoredAuxiliaryRunCount,
    invalidLatestRun,
    failures: [...new Set(failures)],
  };
  status.ok = status.failures.length === 0;
  return await writeStatus(projectRoot, status, options);
}

async function resolveProductionAcceptance(latestRun, options) {
  if (options.productionAcceptance) return options.productionAcceptance;
  if (!options.refreshProductionAcceptance) return latestRun.result.productionAcceptance || null;
  try {
    return await runProductionAcceptanceCheck({
      apiBaseUrl: options.apiBaseUrl,
      webBaseUrl: options.webBaseUrl,
      latestRunDir: latestRun.runDir,
      fetchImpl: options.productionAcceptanceFetchImpl,
      requireDeploymentFingerprint: options.requireDeploymentFingerprint,
    });
  } catch (error) {
    return {
      ok: false,
      failures: [`production_acceptance_refresh_failed:${error.message}`],
    };
  }
}

async function evaluateNoOutputStreak(runs, projectRoot, options) {
  const threshold = Number(options.noOutputThreshold ?? process.env.LOCAL_DISCOVERY_NO_OUTPUT_THRESHOLD ?? 2);
  const reportPath = resolve(projectRoot, options.blockerReportPath || '.codex/local-discovery-blockers-latest.md');
  const streakRuns = [];
  for (const run of runs) {
    const opportunityOutput = await evaluateOpportunityOutput(run);
    const verifiedCount = opportunityOutput.verifiedOpportunityCount;
    if (verifiedCount > 0) break;
    const channels = buildChannels(run);
    streakRuns.push({
      runId: run.runId,
      status: run.status,
      verifiedCount,
      rawVerifiedCount: Number(run.result.profile?.verifiedCount || 0),
      rejectedCount: Number(run.result.profile?.rejectedCount || 0),
      xStatus: channels.x?.status || 'unknown',
      publicStatus: channels.public?.status || 'unknown',
      checklistExists: Boolean(await readText(resolve(run.runDir, 'execution-checklist.md'))),
      profileRejectedExists: Boolean(await readJson(resolve(run.runDir, 'profile-rejected-candidates.json'))),
    });
  }
  const active = streakRuns.length >= threshold;
  return {
    active,
    count: streakRuns.length,
    threshold,
    reportPath,
    runs: streakRuns,
    failures: active ? [`consecutive_no_verified_projects:${streakRuns.length}`] : [],
  };
}

async function evaluatePendingQueueConsumption({ runsRoot, now, enabled, maxAgeMinutes, inProgressGraceMinutes }) {
  if (!enabled) {
    return {
      checked: false,
      ok: true,
      maxAgeMinutes,
      inProgressGraceMinutes,
      latestRun: null,
      failures: [],
    };
  }
  const runs = await findPendingQueueRuns(runsRoot, now);
  const latestRun = runs[0] || null;
  const failures = [];
  if (!latestRun) {
    failures.push('pending_queue_consumption_missing');
    return {
      checked: true,
      ok: false,
      maxAgeMinutes,
      inProgressGraceMinutes,
      latestRun: null,
      failures,
    };
  }
  if (latestRun.ageMinutes > maxAgeMinutes) {
    failures.push(`pending_queue_consumption_stale:${latestRun.ageMinutes}m`);
  }
  if (latestRun.total > 0 && latestRun.exportedCount === 0) {
    failures.push(`pending_queue_export_empty_with_pending_total:${latestRun.total}`);
  }
  const pendingOutputMissing = latestRun.exportedCount > 0 && (
    !latestRun.aiReview.exists ||
    latestRun.aiReview.reviewCount <= 0 ||
    !latestRun.submission.exists ||
    latestRun.submission.decidedCount <= 0
  );
  const inProgress = pendingOutputMissing && latestRun.ageMinutes <= inProgressGraceMinutes;
  latestRun.inProgress = inProgress;
  latestRun.stage = pendingQueueStage(latestRun);
  if (latestRun.exportedCount > 0 && !latestRun.aiReview.exists && !inProgress) {
    failures.push('pending_queue_ai_review_missing');
  } else if (latestRun.exportedCount > 0 && latestRun.aiReview.reviewCount <= 0 && !inProgress) {
    failures.push('pending_queue_ai_review_empty');
  }
  if (latestRun.exportedCount > 0 && !latestRun.submission.exists && !inProgress) {
    failures.push('pending_queue_submit_missing');
  } else if (latestRun.exportedCount > 0 && latestRun.submission.decidedCount <= 0 && !inProgress) {
    failures.push('pending_queue_submit_empty');
  } else if (latestRun.exportedCount > 0 && latestRun.submission.ok === false) {
    failures.push('pending_queue_submit_failed');
  }
  return {
    checked: true,
    ok: failures.length === 0,
    maxAgeMinutes,
    inProgressGraceMinutes,
    latestRun,
    failures,
  };
}

function pendingQueueStage(run) {
  if (run.exportedCount <= 0) return 'exported_empty';
  if (!run.aiReview.exists || run.aiReview.reviewCount <= 0) return 'awaiting_ai_review';
  if (!run.submission.exists || run.submission.decidedCount <= 0) return 'awaiting_submit';
  if (run.submission.ok === false) return 'submit_failed';
  return 'completed';
}

async function evaluateReverificationConsumption({ runsRoot, now, enabled, maxAgeMinutes }) {
  if (!enabled) {
    return {
      checked: false,
      ok: true,
      maxAgeMinutes,
      latestRun: null,
      failures: [],
    };
  }
  const runs = await findReverificationRuns(runsRoot, now);
  const latestRun = runs[0] || null;
  const failures = [];
  if (!latestRun) {
    failures.push('reverification_run_missing');
    return {
      checked: true,
      ok: false,
      maxAgeMinutes,
      latestRun: null,
      failures,
    };
  }
  if (latestRun.ageMinutes > maxAgeMinutes) {
    failures.push(`reverification_run_stale:${latestRun.ageMinutes}m`);
  }
  if (latestRun.exportedCount > 0 && !latestRun.aiReview.exists) {
    failures.push('reverification_ai_review_missing');
  } else if (latestRun.exportedCount > 0 && latestRun.aiReview.reviewCount <= 0) {
    failures.push('reverification_ai_review_empty');
  }
  if (latestRun.exportedCount > 0 && !latestRun.submission.exists) {
    failures.push('reverification_submit_missing');
  } else if (latestRun.exportedCount > 0 && latestRun.submission.decidedCount <= 0) {
    failures.push('reverification_submit_empty');
  } else if (latestRun.exportedCount > 0 && latestRun.submission.ok === false) {
    failures.push('reverification_submit_failed');
  }
  return {
    checked: true,
    ok: failures.length === 0,
    maxAgeMinutes,
    latestRun,
    failures,
  };
}

async function evaluateOpportunityOutput(latestRun) {
  const rawVerifiedCount = Number(latestRun.result.profile?.verifiedCount || 0);
  const verifiedInputPath = resolve(latestRun.runDir, 'verified-input.json');
  const payload = await readJson(verifiedInputPath);
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const verifiedOpportunityCount = candidates.filter((candidate) =>
    Array.isArray(candidate.evidence) &&
    candidate.evidence.some((item) => ACTIONABLE_OPPORTUNITY_FACTS.has(item.supports_fact || item.claim_type)),
  ).length;
  const failures = [];
  if (rawVerifiedCount > 0 && verifiedOpportunityCount === 0) {
    failures.push('verified_opportunity_missing');
  }
  return {
    ok: failures.length === 0,
    path: verifiedInputPath,
    rawVerifiedCount,
    verifiedOpportunityCount,
    failures,
  };
}

function emptyNoOutputStreak(projectRoot, options) {
  return {
    active: false,
    count: 0,
    threshold: Number(options.noOutputThreshold ?? process.env.LOCAL_DISCOVERY_NO_OUTPUT_THRESHOLD ?? 2),
    reportPath: resolve(projectRoot, options.blockerReportPath || '.codex/local-discovery-blockers-latest.md'),
    runs: [],
    failures: [],
  };
}

async function evaluateRunArtifacts(latestRun, options = {}) {
  const failures = [];
  const checklistPath = resolve(latestRun.runDir, 'execution-checklist.md');
  const checklistText = await readText(checklistPath);
  const checklist = {
    path: checklistPath,
    exists: Boolean(checklistText),
    ok: true,
    missingMarkers: [],
  };
  if (!checklist.exists) {
    checklist.ok = false;
    failures.push('execution_checklist_missing');
  } else {
    for (const marker of ['X/CDP 状态', '公开来源状态', '候选数量', 'AI 核验队列', '候选库入库数量', '待正式项目库核验数量']) {
      if (!checklistText.includes(marker)) {
        checklist.missingMarkers.push(marker);
      }
    }
    if (checklist.missingMarkers.length) {
      checklist.ok = false;
      failures.push(`execution_checklist_incomplete:${checklist.missingMarkers.join('|')}`);
    }
  }

  const expectedRejectedCount = Number(latestRun.result.profile?.rejectedCount || 0);
  const profileRejectedPath = resolve(latestRun.runDir, 'profile-rejected-candidates.json');
  const profileRejectedJson = await readJson(profileRejectedPath);
  const profileRejectedCount = Array.isArray(profileRejectedJson?.candidates) ? profileRejectedJson.candidates.length : 0;
  const profileRejected = {
    path: profileRejectedPath,
    exists: Boolean(profileRejectedJson),
    expectedCount: expectedRejectedCount,
    count: profileRejectedCount,
    ok: true,
  };
  if (expectedRejectedCount > 0 && !profileRejected.exists) {
    profileRejected.ok = false;
    failures.push('profile_rejected_candidates_missing');
  } else if (expectedRejectedCount > 0 && profileRejectedCount < expectedRejectedCount) {
    profileRejected.ok = false;
    failures.push(`profile_rejected_candidates_incomplete:${profileRejectedCount}/${expectedRejectedCount}`);
  }

  const expectedAiQueueCount = Number(latestRun.result.profile?.aiReviewQueueCount || 0);
  const aiReviewQueuePath = resolve(latestRun.runDir, 'ai-review-queue.json');
  const aiReviewQueueJson = await readJson(aiReviewQueuePath);
  const aiReviewQueueCandidates = Array.isArray(aiReviewQueueJson?.candidates) ? aiReviewQueueJson.candidates : [];
  const incompleteQueueEntries = aiReviewQueueCandidates.filter((candidate) =>
    candidate.status !== 'needs_ai_review' ||
    !Array.isArray(candidate.discovery_evidence_urls) ||
    candidate.discovery_evidence_urls.length === 0 ||
    !candidate.required_output_contract,
  );
  const productionResolution = buildProductionResolution(options.productionAcceptance);
  const resolvedByProduction = aiReviewQueueCandidates.filter((candidate) =>
    candidate.status === 'needs_ai_review' && isCandidateResolvedByProduction(candidate, productionResolution),
  );
  const persistedPending = aiReviewQueueCandidates.filter((candidate) =>
    candidate.status === 'needs_ai_review' &&
    !isCandidateResolvedByProduction(candidate, productionResolution) &&
    isCandidatePersistedPending(candidate, productionResolution),
  );
  const unresolvedPendingCandidates = aiReviewQueueCandidates.filter((candidate) =>
    candidate.status === 'needs_ai_review' &&
    !isCandidateResolvedByProduction(candidate, productionResolution) &&
    !isCandidatePersistedPending(candidate, productionResolution),
  );
  const aiReviewQueue = {
    path: aiReviewQueuePath,
    exists: Boolean(aiReviewQueueJson),
    expectedCount: expectedAiQueueCount,
    count: aiReviewQueueCandidates.length,
    pendingReviewCount: 0,
    pendingReviewNames: [],
    resolvedByProductionNames: resolvedByProduction.map((candidate) => candidate.name || '<unknown>'),
    persistedPendingNames: persistedPending.map((candidate) => candidate.name || '<unknown>'),
    incompleteEntries: incompleteQueueEntries.map((candidate) => candidate.name || '<unknown>'),
    ok: true,
  };
  if (expectedAiQueueCount > 0 && !aiReviewQueue.exists) {
    aiReviewQueue.ok = false;
    failures.push('ai_review_queue_missing');
  } else if (expectedAiQueueCount > 0 && aiReviewQueue.count < expectedAiQueueCount) {
    aiReviewQueue.ok = false;
    failures.push(`ai_review_queue_incomplete:${aiReviewQueue.count}/${expectedAiQueueCount}`);
  }
  for (const name of aiReviewQueue.incompleteEntries) {
    aiReviewQueue.ok = false;
    failures.push(`ai_review_queue_entry_incomplete:${name}`);
  }
  aiReviewQueue.pendingReviewCount = unresolvedPendingCandidates.length;
  aiReviewQueue.pendingReviewNames = unresolvedPendingCandidates.map((candidate) => candidate.name || '<unknown>');
  if (aiReviewQueue.pendingReviewCount > 0) {
    aiReviewQueue.ok = false;
    failures.push(`ai_review_queue_pending:${aiReviewQueue.pendingReviewCount}`);
  }

  return {
    ok: failures.length === 0,
    checklist,
    profileRejected,
    aiReviewQueue,
    failures,
  };
}

function buildProductionResolution(productionAcceptance) {
  const details = productionAcceptance?.details || {};
  const projects = Array.isArray(details.projects) ? details.projects : [];
  const verifiedAliases = new Set();
  for (const project of projects) {
    if (project.ok === false) continue;
    for (const alias of nameAliases(project.name || project.canonical_name || project.slug)) {
      verifiedAliases.add(alias);
    }
  }
  const unverifiedNames = Array.isArray(details.unverifiedCandidateNames)
    ? new Set(details.unverifiedCandidateNames.flatMap((name) => nameAliases(name)))
    : null;
  if (!verifiedAliases.size && !unverifiedNames) return null;
  return { verifiedAliases, unverifiedNames };
}

function isCandidateResolvedByProduction(candidate, productionResolution) {
  if (!productionResolution) return false;
  const aliases = nameAliases(candidate.name);
  return aliases.some((alias) => productionResolution.verifiedAliases.has(alias));
}

function isCandidatePersistedPending(candidate, productionResolution) {
  if (!productionResolution?.unverifiedNames) return false;
  return nameAliases(candidate.name).some((alias) => productionResolution.unverifiedNames.has(alias));
}

function nameAliases(value) {
  const normalized = normalizeName(value);
  const aliases = normalized ? [normalized] : [];
  const raw = String(value || '').trim().toLowerCase();
  if (raw.includes('.')) {
    const first = raw.split('.')[0];
    const firstAlias = normalizeName(first);
    if (firstAlias) aliases.push(firstAlias);
  }
  return [...new Set(aliases)];
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function buildChannels(latestRun) {
  const x = { ...(latestRun.result.channelHealth?.x || { status: 'unknown', ready: false }) };
  const publicChannel = { ...(latestRun.result.channelHealth?.public || { status: 'unknown', ready: false }) };
  const originalXLog = latestRun.rawCandidates?.latest_log || {};
  const originalPublicLog = latestRun.rawCandidates?.latest_public_log || {};
  const originalXStatus = originalXLog.status;
  if (Number.isFinite(Number(originalXLog.submitted)) && x.submitted === undefined) {
    x.submitted = Number(originalXLog.submitted);
  }
  if (originalXStatus && originalXStatus !== 'skipped' && originalXStatus !== x.status) {
    x.status = originalXStatus;
    x.ready = ['dry_run', 'submitted', 'indexed_x_dry_run', 'indexed_x_submitted', 'no_x_candidates'].includes(originalXStatus);
    x.recovered_from_raw_candidates = true;
  }
  const originalPublicStatus = originalPublicLog.status;
  if (Number.isFinite(Number(originalPublicLog.submitted)) && publicChannel.submitted === undefined) {
    publicChannel.submitted = Number(originalPublicLog.submitted);
  }
  if (Number.isFinite(Number(latestRun.result.publicDiscovery?.submitted)) && publicChannel.submitted === undefined) {
    publicChannel.submitted = Number(latestRun.result.publicDiscovery.submitted);
  }
  if (Array.isArray(latestRun.result.publicDiscovery?.source_statuses)) {
    publicChannel.source_statuses = latestRun.result.publicDiscovery.source_statuses;
  }
  if (publicChannel.status === 'skipped' && originalPublicStatus && originalPublicStatus !== 'skipped') {
    publicChannel.status = originalPublicStatus;
    publicChannel.ready = originalPublicStatus !== 'public_discovery_failed';
    publicChannel.recovered_from_raw_candidates = true;
  }
  return {
    x,
    public: publicChannel,
  };
}

function buildChannelIssues(latestRun, channels) {
  const issues = new Set(latestRun.result.channelHealth?.issues || []);
  if (channels.x?.recovered_from_raw_candidates) {
    for (const issue of [...issues]) {
      if (issue.startsWith('x_channel_not_ready:')) issues.delete(issue);
    }
    if (!channels.x.ready) {
      issues.add(`x_channel_not_ready:${channels.x.status}`);
    }
  }
  if (channels.public?.recovered_from_raw_candidates) {
    issues.delete('public_channel_not_ready:skipped');
    if (!channels.public.ready) {
      issues.add(`public_channel_not_ready:${channels.public.status}`);
    }
  }
  if (Number(channels.public?.submitted || 0) <= 0) {
    issues.add('public_candidates_missing');
  }
  return [...issues];
}

function isAuxiliaryDiscoveryRun(run) {
  const sources = run.result.publicDiscovery?.sources || [];
  const xStatus = run.result.channelHealth?.x?.status || run.result.xCollector?.status || 'unknown';
  const publicStatus = run.result.channelHealth?.public?.status || run.result.publicDiscovery?.status || 'unknown';
  const pendingSourceStatus = run.rawCandidates?.pending_source?.status;
  const skippedSteps = skippedDiscoverySteps(run);
  if (
    pendingSourceStatus === 'exported_from_server_pending_queue' &&
    ['skipped', 'unknown'].includes(xStatus) &&
    ['skipped', 'unknown'].includes(publicStatus)
  ) {
    return true;
  }
  if (
    skippedSteps.publicDiscovery &&
    skippedSteps.xCollector &&
    skippedSteps.mergeCandidates &&
    ['skipped', 'unknown'].includes(xStatus) &&
    ['skipped', 'unknown'].includes(publicStatus)
  ) {
    return true;
  }
  const auxiliarySources = new Set(['antpool_pow', 'bitcointalk_altcoins']);
  return sources.length === 1 && auxiliarySources.has(sources[0]) && ['skipped', 'unknown'].includes(xStatus);
}

function skippedDiscoverySteps(run) {
  const steps = Array.isArray(run.result.steps) ? run.result.steps : [];
  const statusFor = (stepName) => steps.find((step) => step.step === stepName)?.status;
  return {
    publicDiscovery: statusFor('public_discovery') === 'skipped',
    xCollector: statusFor('x_collector') === 'skipped',
    mergeCandidates: statusFor('merge_candidates') === 'skipped',
  };
}

async function evaluateAutomationContract({ projectRoot, automationPath }) {
  if (automationPath === false) {
    return { checked: false, ok: true, failures: [] };
  }
  const path = resolveAutomationPath(automationPath);
  const text = await readText(path);
  const failures = [];
  if (!text) {
    return { checked: true, ok: false, path, failures: ['automation_missing'] };
  }
  const parsed = {
    path,
    status: stringValue(text, 'status'),
    rrule: stringValue(text, 'rrule'),
    executionEnvironment: stringValue(text, 'execution_environment'),
    cwds: arrayValue(text, 'cwds'),
    prompt: stringValue(text, 'prompt') || '',
  };
  if (parsed.status !== 'ACTIVE') failures.push(`automation_not_active:${parsed.status || 'missing'}`);
  if (parsed.rrule !== 'FREQ=HOURLY;INTERVAL=2') failures.push(`automation_interval_not_2h:${parsed.rrule || 'missing'}`);
  if (parsed.executionEnvironment !== 'local') failures.push(`automation_environment_not_local:${parsed.executionEnvironment || 'missing'}`);
  if (!parsed.cwds.includes(projectRoot)) failures.push('automation_cwd_mismatch');
  for (const required of ['--require-x-ready', 'pnpm check:local-discovery', 'pnpm check:production-goal', '空投、测试网任务、挖矿或激励证据', 'pending-ai-review-export.mjs']) {
    if (!parsed.prompt.includes(required)) {
      failures.push(`automation_prompt_missing:${required}`);
    }
  }
  return {
    checked: true,
    ok: failures.length === 0,
    path,
    status: parsed.status,
    rrule: parsed.rrule,
    executionEnvironment: parsed.executionEnvironment,
    cwds: parsed.cwds,
    failures,
  };
}

async function evaluatePendingAutomationContract({ projectRoot, automationPath, pendingAutomationPath }) {
  if (pendingAutomationPath === false || automationPath === false) {
    return { checked: false, ok: true, failures: [] };
  }
  if (!pendingAutomationPath && automationPath) {
    return { checked: false, ok: true, failures: [] };
  }
  const path = resolvePendingAutomationPath(pendingAutomationPath);
  const text = await readText(path);
  const failures = [];
  if (!text) {
    return { checked: true, ok: false, path, failures: ['pending_automation_missing'] };
  }
  const parsed = {
    path,
    status: stringValue(text, 'status'),
    rrule: stringValue(text, 'rrule'),
    executionEnvironment: stringValue(text, 'execution_environment'),
    cwds: arrayValue(text, 'cwds'),
    prompt: stringValue(text, 'prompt') || '',
  };
  if (parsed.status !== 'ACTIVE') failures.push(`pending_automation_not_active:${parsed.status || 'missing'}`);
  if (!pendingAutomationIntervalAtMostOneHour(parsed.rrule)) failures.push(`pending_automation_interval_gt_1h:${parsed.rrule || 'missing'}`);
  if (parsed.executionEnvironment !== 'local') failures.push(`pending_automation_environment_not_local:${parsed.executionEnvironment || 'missing'}`);
  if (!parsed.cwds.includes(projectRoot)) failures.push('pending_automation_cwd_mismatch');
  for (const required of ['pending-ai-review-export.mjs', 'ai-review.json', '--skip-public-discovery --skip-x --skip-merge', 'pnpm check:local-discovery', 'pnpm check:production-goal']) {
    if (!parsed.prompt.includes(required)) {
      failures.push(`pending_automation_prompt_missing:${required}`);
    }
  }
  return {
    checked: true,
    ok: failures.length === 0,
    path,
    status: parsed.status,
    rrule: parsed.rrule,
    executionEnvironment: parsed.executionEnvironment,
    cwds: parsed.cwds,
    failures,
  };
}

function pendingAutomationIntervalAtMostOneHour(rrule) {
  const value = String(rrule || '');
  if (value === 'FREQ=HOURLY;INTERVAL=1') return true;
  const minuteMatch = value.match(/^FREQ=MINUTELY;INTERVAL=(\d+)$/);
  if (!minuteMatch) return false;
  const interval = Number.parseInt(minuteMatch[1], 10);
  return Number.isFinite(interval) && interval >= 1 && interval <= 60;
}

async function evaluateReverificationAutomationContract({ projectRoot, automationPath, reverifyAutomationPath }) {
  if (reverifyAutomationPath === false || (automationPath === false && !reverifyAutomationPath)) {
    return { checked: false, ok: true, failures: [] };
  }
  if (!reverifyAutomationPath && automationPath) {
    return { checked: false, ok: true, failures: [] };
  }
  const path = resolveReverificationAutomationPath(reverifyAutomationPath);
  const text = await readText(path);
  const failures = [];
  if (!text) {
    return { checked: true, ok: false, path, failures: ['reverification_automation_missing'] };
  }
  const parsed = {
    path,
    status: stringValue(text, 'status'),
    rrule: stringValue(text, 'rrule'),
    executionEnvironment: stringValue(text, 'execution_environment'),
    cwds: arrayValue(text, 'cwds'),
    prompt: stringValue(text, 'prompt') || '',
  };
  if (parsed.status !== 'ACTIVE') failures.push(`reverification_automation_not_active:${parsed.status || 'missing'}`);
  if (parsed.rrule !== 'FREQ=HOURLY;INTERVAL=6') failures.push(`reverification_automation_interval_not_6h:${parsed.rrule || 'missing'}`);
  if (parsed.executionEnvironment !== 'local') failures.push(`reverification_automation_environment_not_local:${parsed.executionEnvironment || 'missing'}`);
  if (!parsed.cwds.includes(projectRoot)) failures.push('reverification_automation_cwd_mismatch');
  for (const required of ['verified-reverification-export.mjs', 'ai-review.json', '--skip-public-discovery --skip-x --skip-merge', 'pnpm check:local-discovery', 'pnpm check:production-goal']) {
    if (!parsed.prompt.includes(required)) {
      failures.push(`reverification_automation_prompt_missing:${required}`);
    }
  }
  return {
    checked: true,
    ok: failures.length === 0,
    path,
    status: parsed.status,
    rrule: parsed.rrule,
    executionEnvironment: parsed.executionEnvironment,
    cwds: parsed.cwds,
    failures,
  };
}

function resolveAutomationPath(automationPath) {
  return resolve(automationPath || process.env.CRYPTO_RADAR_AUTOMATION_PATH || `${homedir()}/.codex/automations/cryptoradar-ai/automation.toml`);
}

function resolvePendingAutomationPath(pendingAutomationPath) {
  return resolve(pendingAutomationPath || process.env.CRYPTO_RADAR_PENDING_AUTOMATION_PATH || `${homedir()}/.codex/automations/cryptoradar/automation.toml`);
}

function resolveReverificationAutomationPath(reverifyAutomationPath) {
  return resolve(reverifyAutomationPath || process.env.CRYPTO_RADAR_REVERIFY_AUTOMATION_PATH || `${homedir()}/.codex/automations/cryptoradar-2/automation.toml`);
}

async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

function stringValue(text, key) {
  const match = text.match(new RegExp(`^${escapeRegExp(key)}\\s*=\\s*\"([\\s\\S]*?)\"\\s*$`, 'm'));
  if (!match) return '';
  return match[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
}

function arrayValue(text, key) {
  const match = text.match(new RegExp(`^${escapeRegExp(key)}\\s*=\\s*\\[(.*?)\\]\\s*$`, 'm'));
  if (!match) return [];
  return Array.from(match[1].matchAll(/"([^"]+)"/g)).map((item) => item[1]);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findRuns(runsRoot, now) {
  let entries;
  try {
    entries = await readdir(runsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const runs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const runDir = resolve(runsRoot, entry.name);
    const result = await readJson(resolve(runDir, 'pipeline-result.json'));
    if (!result) continue;
    const runTime = parseRunTime(result.runId || entry.name);
    if (!runTime) continue;
    runs.push({
      runId: result.runId || entry.name,
      runDir,
      runTime,
      ageMinutes: Math.floor((now.getTime() - runTime.getTime()) / 60000),
      status: result.status || 'unknown',
      rawCandidates: await readJson(resolve(runDir, 'raw-candidates.json')),
      result,
    });
  }
  runs.sort((a, b) => b.runTime.getTime() - a.runTime.getTime());
  return runs;
}

async function findPendingQueueRuns(runsRoot, now) {
  let entries;
  try {
    entries = await readdir(runsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const runs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const runDir = resolve(runsRoot, entry.name);
    const rawCandidates = await readJson(resolve(runDir, 'raw-candidates.json'));
    const pipeline = await readJson(resolve(runDir, 'pipeline-result.json'));
    const explicitPendingExport = rawCandidates?.pending_source?.status === 'exported_from_server_pending_queue';
    const pendingSubmitRerun = isPendingQueueSubmitRerun(rawCandidates, pipeline);
    if (!explicitPendingExport && !pendingSubmitRerun) continue;
    const runId = rawCandidates.run_id || entry.name;
    const runTime = parseRunTime(runId);
    if (!runTime) continue;
    const aiReview = await readJson(resolve(runDir, 'ai-review.json'));
    const submissionSummary = pipeline?.submissionSummary || {};
    const acceptedCount = Number(submissionSummary.accepted_count || 0);
    const rejectedCount = Number(submissionSummary.rejected_count || 0);
    const rawCandidateCount = Array.isArray(rawCandidates?.candidates) ? rawCandidates.candidates.length : 0;
    runs.push({
      runId,
      runDir,
      runTime,
      ageMinutes: Math.floor((now.getTime() - runTime.getTime()) / 60000),
      total: Number(rawCandidates.pending_source?.total ?? rawCandidateCount),
      exportedCount: Number(rawCandidates.pending_source?.exported_count ?? rawCandidateCount),
      aiReview: {
        path: resolve(runDir, 'ai-review.json'),
        exists: Boolean(aiReview),
        reviewCount: Array.isArray(aiReview?.reviews) ? aiReview.reviews.length : 0,
      },
      submission: {
        path: resolve(runDir, 'pipeline-result.json'),
        exists: Boolean(pipeline),
        ok: submissionSummary.ok,
        acceptedCount,
        rejectedCount,
        decidedCount: acceptedCount + rejectedCount,
      },
    });
  }
  runs.sort((a, b) => b.runTime.getTime() - a.runTime.getTime());
  return runs;
}

async function findReverificationRuns(runsRoot, now) {
  let entries;
  try {
    entries = await readdir(runsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const runs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const runDir = resolve(runsRoot, entry.name);
    const rawCandidates = await readJson(resolve(runDir, 'raw-candidates.json'));
    const reportText = await readText(resolve(runDir, 'verified-reverification-report.md'));
    const candidates = Array.isArray(rawCandidates?.candidates) ? rawCandidates.candidates : [];
    const explicitReverificationExport = rawCandidates?.pending_source?.status === 'exported_from_verified_reverification';
    const reverifySubmitRerun = Boolean(reportText) && candidates.some((candidate) =>
      Array.isArray(candidate?.metadata?.reverify_reasons) && candidate.metadata.reverify_reasons.length > 0,
    );
    if (!explicitReverificationExport && !reverifySubmitRerun) continue;
    const pipeline = await readJson(resolve(runDir, 'pipeline-result.json'));
    const runId = rawCandidates.run_id || entry.name;
    const runTime = parseRunTime(runId);
    if (!runTime) continue;
    const aiReview = await readJson(resolve(runDir, 'ai-review.json'));
    const submissionSummary = pipeline?.submissionSummary || {};
    const acceptedCount = Number(submissionSummary.accepted_count || 0);
    const rejectedCount = Number(submissionSummary.rejected_count || 0);
    const reportCounts = parseReverificationReportCounts(reportText);
    runs.push({
      runId,
      runDir,
      runTime,
      ageMinutes: Math.floor((now.getTime() - runTime.getTime()) / 60000),
      total: Number(rawCandidates.pending_source?.total ?? reportCounts.total ?? candidates.length),
      exportedCount: Number(rawCandidates.pending_source?.exported_count ?? reportCounts.exportedCount ?? candidates.length),
      aiReview: {
        path: resolve(runDir, 'ai-review.json'),
        exists: Boolean(aiReview),
        reviewCount: Array.isArray(aiReview?.reviews) ? aiReview.reviews.length : 0,
      },
      submission: {
        path: resolve(runDir, 'pipeline-result.json'),
        exists: Boolean(pipeline),
        ok: submissionSummary.ok,
        acceptedCount,
        rejectedCount,
        decidedCount: acceptedCount + rejectedCount,
      },
    });
  }
  runs.sort((a, b) => b.runTime.getTime() - a.runTime.getTime());
  return runs;
}

function parseReverificationReportCounts(text) {
  if (!text) return {};
  const totalMatch = text.match(/已验证项目总数：(\d+)/);
  const exportedMatch = text.match(/本轮需复核数量：(\d+)/);
  return {
    total: totalMatch ? Number(totalMatch[1]) : undefined,
    exportedCount: exportedMatch ? Number(exportedMatch[1]) : undefined,
  };
}

function isPendingQueueSubmitRerun(rawCandidates, pipeline) {
  const candidates = Array.isArray(rawCandidates?.candidates) ? rawCandidates.candidates : [];
  if (!candidates.length || !pipeline) return false;
  const skippedSteps = skippedDiscoverySteps({ result: pipeline });
  if (!skippedSteps.publicDiscovery || !skippedSteps.xCollector || !skippedSteps.mergeCandidates) return false;
  const submitStep = Array.isArray(pipeline.steps)
    ? pipeline.steps.find((step) => step.step === 'submit_candidates')
    : null;
  if (submitStep && submitStep.status !== 'submitted') return false;
  return candidates.every((candidate) =>
    candidate?.metadata?.server_candidate_id !== undefined &&
    candidate?.metadata?.server_decision_status === 'pending_ai_review',
  );
}

async function findNewestInvalidRun(runsRoot, latestValidRun) {
  let entries;
  try {
    entries = await readdir(runsRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  const invalidRuns = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const runDir = resolve(runsRoot, entry.name);
    const result = await readJson(resolve(runDir, 'pipeline-result.json'));
    if (!result) continue;
    const runId = result.runId || entry.name;
    if (parseRunTime(runId)) continue;
    const fileStat = await stat(resolve(runDir, 'pipeline-result.json')).catch(() => null);
    invalidRuns.push({ runId, runDir, mtime: fileStat?.mtime || new Date(0) });
  }
  invalidRuns.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  const newestInvalid = invalidRuns[0] || null;
  if (!newestInvalid) return null;
  if (!latestValidRun) return newestInvalid;
  return newestInvalid.mtime.getTime() > latestValidRun.runTime.getTime() ? newestInvalid : null;
}

function parseRunTime(runId) {
  const match = String(runId || '').match(/^(\d{8})T(\d{6})Z$/);
  if (!match) return null;
  const [, date, time] = match;
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

async function writeStatus(projectRoot, status, options) {
  if (options.writeReport === false) {
    return status;
  }
  const outputPath = resolve(projectRoot, options.outputPath || '.codex/local-discovery-status-latest.json');
  const reportPath = resolve(projectRoot, options.reportPath || '.codex/local-discovery-status-latest.md');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(status, null, 2)}\n`, 'utf8');
  await writeFile(reportPath, buildMarkdown(status), 'utf8');
  if (status.noOutputStreak?.reportPath) {
    await mkdir(dirname(status.noOutputStreak.reportPath), { recursive: true });
    await writeFile(status.noOutputStreak.reportPath, buildBlockerMarkdown(status), 'utf8');
  }
  return status;
}

function buildMarkdown(status) {
  const latest = status.latestRun;
  return [
    '# 本地自动化发现状态',
    '',
    `- 检查时间：${status.checkedAt}`,
    `- 结论：${status.ok ? '通过' : '未通过'}`,
    `- 最大允许间隔：${status.maxAgeMinutes} 分钟`,
    latest ? `- 最新 run_id：${latest.runId}` : '- 最新 run_id：无',
    latest ? `- 最新状态：${latest.status}` : '- 最新状态：无',
    latest ? `- 距现在：${latest.ageMinutes} 分钟` : '- 距现在：无',
    `- X/Twitter：${status.channels.x?.status || 'unknown'}；ready=${Boolean(status.channels.x?.ready)}`,
    `- 公开来源：${status.channels.public?.status || 'unknown'}；ready=${Boolean(status.channels.public?.ready)}`,
    `- 公开来源候选数量：${status.channels.public?.submitted ?? 0}`,
    `- 自动化配置：${status.automation?.checked === false ? '未检查' : (status.automation?.ok ? '通过' : '未通过')}`,
    `- 待核验队列自动化：${status.pendingAutomation?.checked === false ? '未检查' : (status.pendingAutomation?.ok ? '通过' : '未通过')}`,
    `- 待核验队列消费：${status.pendingQueueConsumption?.checked === false ? '未检查' : (status.pendingQueueConsumption?.ok ? '通过' : '未通过')}`,
    `- 已验证项目复核自动化：${status.reverifyAutomation?.checked === false ? '未检查' : (status.reverifyAutomation?.ok ? '通过' : '未通过')}`,
    `- 已验证项目复核执行：${status.reverifyConsumption?.checked === false ? '未检查' : (status.reverifyConsumption?.ok ? '通过' : '未通过')}`,
    `- 最近待核验消费 run_id：${status.pendingQueueConsumption?.latestRun?.runId || '无'}`,
    `- 最近待核验消费距现在：${status.pendingQueueConsumption?.latestRun ? `${status.pendingQueueConsumption.latestRun.ageMinutes} 分钟` : '无'}`,
    `- 服务器待核验总数：${status.pendingQueueConsumption?.latestRun?.total ?? '未知'}`,
    `- 最近导出待核验数量：${status.pendingQueueConsumption?.latestRun?.exportedCount ?? 0}`,
    `- 最近已验证项目复核 run_id：${status.reverifyConsumption?.latestRun?.runId || '无'}`,
    `- 最近已验证项目复核距现在：${status.reverifyConsumption?.latestRun ? `${status.reverifyConsumption.latestRun.ageMinutes} 分钟` : '无'}`,
    `- 最近需复核项目数量：${status.reverifyConsumption?.latestRun?.exportedCount ?? 0}`,
    `- 执行产物：${status.artifacts ? (status.artifacts.ok ? '通过' : '未通过') : '无'}`,
    `- 连续无已验证机会项目：${status.noOutputStreak ? `${status.noOutputStreak.count}/${status.noOutputStreak.threshold}` : '无'}`,
    `- 已验证画像数量：${latest?.verifiedCount ?? 0}`,
    `- 已验证机会项目数量：${latest?.verifiedOpportunityCount ?? 0}`,
    `- 待正式项目库核验数量：${latest?.rejectedCount ?? 0}`,
    `- 待 AI 核验数量：${latest?.aiReviewQueueCount ?? 0}`,
    `- 提交：${status.submission ? `accepted=${status.submission.accepted_count}; rejected=${status.submission.rejected_count}; ok=${status.submission.ok}` : '无'}`,
    `- 生产验收：${status.productionAcceptance ? (status.productionAcceptance.ok ? '通过' : '失败') : '无'}`,
    '',
    '## 失败项',
    '',
    ...(status.failures.length ? status.failures.map((failure) => `- ${failure}`) : ['- 无。']),
    '',
  ].join('\n');
}

function buildBlockerMarkdown(status) {
  const streak = status.noOutputStreak || { active: false, count: 0, threshold: 2, runs: [] };
  return [
    '# 本地自动化阻塞清单',
    '',
    `- 检查时间：${status.checkedAt}`,
    `- 结论：${streak.active ? '触发阻塞' : '未触发阻塞'}`,
    `- 连续无已验证机会项目轮数：${streak.count}/${streak.threshold}`,
    '',
    '## 涉及运行',
    '',
    ...(streak.runs.length ? streak.runs.map((run) => [
      `- run_id：${run.runId}`,
      `  - 状态：${run.status}`,
      `  - 已验证机会项目：${run.verifiedCount}`,
      `  - 待正式项目库核验候选：${run.rejectedCount}`,
      `  - X/Twitter：${run.xStatus}`,
      `  - 公开来源：${run.publicStatus}`,
    ].join('\n')) : ['- 无。']),
    '',
    '## 处理要求',
    '',
    ...(streak.active ? [
      '- 需要复核公开来源候选质量、AI 核验证据覆盖和 X/Twitter 渠道状态。',
      '- 不能把定时任务运行成功、普通画像完整或主网上线项目等同于机会项目发现成功。',
    ] : ['- 当前最近一轮已有已验证机会项目，或尚未达到连续无产出阈值。']),
    '',
  ].join('\n');
}

function parseArgs(argv) {
  const options = { refreshProductionAcceptance: true };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--max-age-minutes') options.maxAgeMinutes = Number(argv[++index]);
    if (arg === '--output') options.outputPath = argv[++index];
    if (arg === '--report') options.reportPath = argv[++index];
    if (arg === '--cached-production-acceptance') options.refreshProductionAcceptance = false;
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--web-base-url') options.webBaseUrl = argv[++index];
    if (arg === '--skip-deployment-fingerprint') options.requireDeploymentFingerprint = false;
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runLocalDiscoveryStatus(parseArgs(process.argv.slice(2)))
    .then((status) => {
      process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
      if (!status.ok) process.exitCode = 1;
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
