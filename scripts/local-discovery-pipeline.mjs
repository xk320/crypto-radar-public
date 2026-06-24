#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runLocalProfileEnrichment } from './local-profile-enrichment.mjs';
import { runPublicSourceDiscovery } from './local-public-source-discovery.mjs';
import { runLocalVerifiedDiscovery } from './local-verified-discovery.mjs';
import { runProductionAcceptanceCheck } from './production-acceptance-check.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function runLocalDiscoveryPipeline(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runId = options.runId || utcRunId();
  const runDir = resolve(projectRoot, 'runs/local-discovery', runId);
  const fetchImpl = options.fetchImpl || fetch;
  const submit = Boolean(options.submit);
  const runProductionAcceptance = options.runProductionAcceptance !== false;
  const runtimeEnv = { ...process.env, ...(options.env || {}) };
  const tokenEnv = options.tokenEnv || 'DISCOVERY_INGEST_TOKEN';
  const tokenValue = runtimeEnv[tokenEnv] || '';
  const steps = [];

  await mkdir(runDir, { recursive: true });

  let publicDiscovery = null;
  if (!options.skipPublicDiscovery) {
    publicDiscovery = await runPublicSourceDiscovery(
      {
        ...runtimeEnv,
        PUBLIC_DISCOVERY_RUN_ID: runId,
        PUBLIC_DISCOVERY_LOG_PATH: options.publicLog || runtimeEnv.PUBLIC_DISCOVERY_LOG_PATH || 'logs/local-public-source-discovery.log',
      },
      { fetchImpl, projectRoot },
    );
    steps.push({ step: 'public_discovery', status: publicDiscovery.status, count: publicDiscovery.payload?.candidates?.length || 0 });
  } else {
    steps.push({ step: 'public_discovery', status: 'skipped' });
  }

  let xCollector = null;
  if (options.xCollectorResult) {
    xCollector = options.xCollectorResult;
    steps.push({ step: 'x_collector', status: xCollector.status, exit_code: xCollector.exitCode ?? null });
  } else if (!options.skipX) {
    xCollector = await runXCollector({ projectRoot, runId, env: runtimeEnv });
    steps.push({ step: 'x_collector', status: xCollector.status, exit_code: xCollector.exitCode });
  } else {
    steps.push({ step: 'x_collector', status: 'skipped' });
  }

  const existingRawCandidates = await readJson(resolve(runDir, 'raw-candidates.json'), null);
  const channelHealth = buildChannelHealth({ xCollector, publicDiscovery, options, existingRawCandidates, runId });
  steps.push({ step: 'channel_health', status: channelHealth.ok ? 'ok' : 'attention_required', issues: channelHealth.issues });

  let merge = null;
  if (!options.skipMerge) {
    merge = await runLocalVerifiedDiscovery({
      projectRoot,
      runId,
      fromLog: options.xLog || resolve(projectRoot, 'logs/local-x-collector.log'),
      publicLog: options.publicLog || resolve(projectRoot, 'logs/local-public-source-discovery.log'),
      verifiedInput: resolve(runDir, 'verified-input.json'),
      fetchImpl,
    });
    steps.push({ step: 'merge_candidates', status: 'completed', raw_candidates: merge.rejectedCount + merge.verifiedCount });
  } else {
    steps.push({ step: 'merge_candidates', status: 'skipped' });
  }

  const profile = await runLocalProfileEnrichment({
    projectRoot,
    runId,
    rawCandidatesPath: resolve(runDir, 'raw-candidates.json'),
    reviewPath: options.reviewPath || resolve(runDir, 'ai-review.json'),
    fetchImpl,
    serverPreflightUrl: submit && tokenValue ? `${(options.apiBaseUrl || runtimeEnv.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '')}/api/discovery/evidence/preflight` : undefined,
    serverPreflightToken: submit && tokenValue ? tokenValue : undefined,
  });
  steps.push({ step: 'profile_enrichment', status: profile.verifiedCount ? 'verified' : 'needs_ai_review', verified_count: profile.verifiedCount, rejected_count: profile.rejectedCount });

  const rawPayloadForSubmit = await readJson(resolve(runDir, 'raw-candidates.json'), { candidates: [] });
  const rawCandidateCount = Array.isArray(rawPayloadForSubmit?.candidates) ? rawPayloadForSubmit.candidates.length : 0;
  let submission = null;
  let submissionSummary = null;
  let submitAttempted = false;
  if ((profile.verifiedCount > 0 || rawCandidateCount > 0) && submit) {
    if (!tokenValue) {
      submissionSummary = { ok: false, reason: 'token_missing', accepted_count: 0, rejected_count: 0, raw_persisted_count: 0, missing_record_ids: [] };
      steps.push({ step: 'submit_candidates', status: 'token_missing' });
    } else {
      submitAttempted = true;
      submission = await runLocalVerifiedDiscovery({
        projectRoot,
        runId,
        fromLog: options.xLog || resolve(projectRoot, 'logs/local-x-collector.log'),
        publicLog: options.publicLog || resolve(projectRoot, 'logs/local-public-source-discovery.log'),
        verifiedInput: resolve(runDir, 'verified-input.json'),
        submit: true,
        apiBaseUrl: options.apiBaseUrl,
        tokenEnv,
        tokenValue,
        fetchImpl,
      });
      submissionSummary = profile.verifiedCount > 0
        ? summarizeSubmission(submission, profile.verifiedCount)
        : submission.submissionSummary;
      steps.push({
        step: 'submit_candidates',
        status: submissionSummary.ok ? 'submitted' : 'failed',
        responses: submission.serverResponses,
        raw_responses: submission.rawServerResponses,
        summary: submissionSummary,
      });
    }
  } else {
    steps.push({ step: 'submit_candidates', status: profile.verifiedCount || rawCandidateCount ? 'skipped_submit_disabled' : 'skipped_no_candidates' });
  }

  const shouldRunProductionAcceptance = runProductionAcceptance && (!profile.verifiedCount || Boolean(submissionSummary?.ok));
  let productionAcceptance = null;
  if (shouldRunProductionAcceptance) {
    productionAcceptance = await runProductionAcceptanceCheck({
      apiBaseUrl: options.apiBaseUrl,
      webBaseUrl: options.webBaseUrl,
      expectedSubmission: submission,
      fetchImpl,
    });
    steps.push({ step: 'production_acceptance', status: productionAcceptance.ok ? 'passed' : 'failed', failures: productionAcceptance.failures });
  } else if (runProductionAcceptance && profile.verifiedCount && !submissionSummary?.ok) {
    steps.push({ step: 'production_acceptance', status: 'skipped_without_successful_submission' });
  } else {
    steps.push({ step: 'production_acceptance', status: 'skipped' });
  }

  const productionReadiness = buildProductionReadiness({ channelHealth, options });
  const status = deriveStatus({ profile, submissionSummary, submit, productionAcceptance, publicDiscovery });
  const result = {
    runId,
    runDir,
    status,
    channelHealth,
    productionReadiness,
    publicDiscovery,
    xCollector,
    merge,
    profile,
    submitAttempted,
    submission,
    submissionSummary,
    productionAcceptance,
    steps,
  };
  await writeJson(resolve(runDir, 'pipeline-result.json'), result);
  await writeFile(resolve(runDir, 'pipeline-report.md'), buildReport(result), 'utf8');
  return result;
}

function deriveStatus({ profile, submissionSummary, submit, productionAcceptance, publicDiscovery }) {
  if (publicDiscovery?.status === 'public_discovery_failed') return 'source_discovery_failed';
  if (!profile.verifiedCount) return 'ai_review_required';
  if (submit && submissionSummary?.reason === 'token_missing') return 'token_missing';
  if (submit && submissionSummary && !submissionSummary.ok) return 'submit_failed';
  if (productionAcceptance && !productionAcceptance.ok) return 'production_acceptance_failed';
  if (productionAcceptance?.ok) return 'production_acceptance_passed';
  return 'verified_candidates_ready';
}

function buildChannelHealth({ xCollector, publicDiscovery, options, existingRawCandidates = null, runId = null }) {
  const xStatus = options.skipX ? 'skipped' : (xCollector?.status || 'no_log');
  const xReadyStatuses = new Set(['dry_run', 'submitted', 'indexed_x_dry_run', 'indexed_x_submitted', 'no_x_candidates']);
  const recoveredXStatus = recoverSkippedChannelStatus({
    skipped: options.skipX,
    status: xStatus,
    latestLog: existingRawCandidates?.latest_log,
    runId,
  });
  const xReady = xReadyStatuses.has(recoveredXStatus);
  const publicStatus = options.skipPublicDiscovery ? 'skipped' : (publicDiscovery?.status || 'no_log');
  const recoveredPublicStatus = recoverSkippedChannelStatus({
    skipped: options.skipPublicDiscovery,
    status: publicStatus,
    latestLog: existingRawCandidates?.latest_public_log,
    runId,
  });
  const publicSubmitted = Number(publicDiscovery?.submitted || existingRawCandidates?.latest_public_log?.submitted || 0);
  const publicReady = recoveredPublicStatus !== 'public_discovery_failed' && publicSubmitted > 0;
  const issues = [];
  if (!xReady) issues.push(`x_channel_not_ready:${recoveredXStatus}`);
  if (!publicReady) issues.push(publicSubmitted > 0 ? `public_channel_not_ready:${recoveredPublicStatus}` : 'public_candidates_missing');
  return {
    ok: issues.length === 0,
    issues,
    x: {
      status: recoveredXStatus,
      ready: xReady,
      submitted: Number(xCollector?.submitted || existingRawCandidates?.latest_log?.submitted || 0),
      required: Boolean(options.requireXReady),
      recovered_from_raw_candidates: recoveredXStatus !== xStatus || undefined,
    },
    public: {
      status: recoveredPublicStatus,
      ready: publicReady,
      submitted: publicSubmitted,
      recovered_from_raw_candidates: recoveredPublicStatus !== publicStatus || undefined,
    },
  };
}

function recoverSkippedChannelStatus({ skipped, status, latestLog, runId }) {
  if (!skipped || status !== 'skipped') return status;
  if (!latestLog || latestLog.run_id !== runId || !latestLog.status || latestLog.status === 'skipped') {
    return status;
  }
  return latestLog.status;
}

function buildProductionReadiness({ channelHealth, options }) {
  const requiredIssues = [];
  if (options.requireXReady && !channelHealth.x.ready) {
    requiredIssues.push(`x_channel_not_ready:${channelHealth.x.status}`);
  }
  return {
    ok: requiredIssues.length === 0,
    required_issues: requiredIssues,
  };
}

async function runXCollector({ projectRoot, runId, env }) {
  return new Promise((resolvePromise) => {
    let settled = false;
    const child = spawn('bash', ['scripts/run-local-x-collector.sh'], {
      cwd: projectRoot,
      env: { ...process.env, ...env, X_COLLECTOR_RUN_ID: runId, X_COLLECTOR_DRY_RUN: env.X_COLLECTOR_DRY_RUN || 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timeoutMs = Number.parseInt(env.LOCAL_DISCOVERY_X_TIMEOUT_MS || '120000', 10);
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolvePromise({ status: 'x_collector_timeout', exitCode: null, stdout: trimOutput(stdout), stderr: `timeout after ${timeoutMs}ms` });
    }, timeoutMs);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', async (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const latestLog = await latestXLog(resolve(projectRoot, 'logs/local-x-collector.log'), runId);
      resolvePromise({
        status: latestLog?.status || (exitCode === 0 ? 'completed' : 'failed'),
        submitted: Number(latestLog?.submitted || 0),
        exitCode,
        stdout: trimOutput(stdout),
        stderr: trimOutput(stderr),
      });
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolvePromise({ status: 'failed_to_start', exitCode: null, stdout: '', stderr: error.message });
    });
  });
}

function summarizeSubmission(submission, expectedAcceptedCount) {
  const responses = Array.isArray(submission?.serverResponses) ? submission.serverResponses : [];
  if (!responses.length) {
    return { ok: false, reason: 'no_server_response', accepted_count: 0, rejected_count: 0, missing_record_ids: [] };
  }
  const acceptedCount = responses.reduce((sum, item) => sum + Number(item.response?.accepted_count || 0), 0);
  const rejectedCount = responses.reduce((sum, item) => sum + Number(item.response?.rejected_count || 0), 0);
  const decisions = responses.flatMap((item) => (Array.isArray(item.response?.decisions) ? item.response.decisions : []));
  const verifiedDecisionCount = decisions.filter((decision) => decision.verification_status === 'verified').length;
  const missingRecordIds = decisions
    .filter((decision) => decision.verification_status === 'verified')
    .filter((decision) => !decision.project_id || !decision.candidate_id || !decision.analysis_id)
    .map((decision) => decision.project_name || '<unknown>');
  const httpOk = responses.every((item) => item.ok);
  const ok = httpOk && acceptedCount >= expectedAcceptedCount && rejectedCount === 0 && verifiedDecisionCount >= expectedAcceptedCount && missingRecordIds.length === 0;
  let reason = 'ok';
  if (!httpOk) reason = 'http_failed';
  else if (acceptedCount < expectedAcceptedCount) reason = 'accepted_count_too_low';
  else if (rejectedCount > 0) reason = 'server_rejected_candidates';
  else if (verifiedDecisionCount < expectedAcceptedCount) reason = 'missing_record_ids';
  else if (missingRecordIds.length) reason = 'missing_record_ids';
  return {
    ok,
    reason,
    accepted_count: acceptedCount,
    rejected_count: rejectedCount,
    missing_record_ids: missingRecordIds,
  };
}

async function latestXLog(path, runId) {
  try {
    const text = await readFile(path, 'utf8');
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return null;
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const parsed = JSON.parse(lines[index]);
      if (parsed.run_id === runId) {
        return parsed;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function readJson(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

function buildReport(result) {
  const lines = [
    `# 本地发现流水线报告 ${result.runId}`,
    '',
    `- 总状态：${result.status}`,
    `- 运行目录：${result.runDir}`,
    `- 已验证画像数量：${result.profile.verifiedCount}`,
    `- 候选库入库数量：${result.submissionSummary?.raw_persisted_count ?? 0}`,
    `- 待正式项目库核验数量：${result.profile.rejectedCount}`,
    `- 待 AI 核验数量：${result.profile.aiReviewQueueCount ?? 0}`,
    `- 是否尝试提交：${result.submitAttempted ? '是' : '否'}`,
    `- 提交验收：${result.submissionSummary ? `${result.submissionSummary.reason}；accepted=${result.submissionSummary.accepted_count}；rejected=${result.submissionSummary.rejected_count}` : '未提交'}`,
    `- 生产验收：${result.productionAcceptance ? (result.productionAcceptance.ok ? '通过' : '失败') : '未执行'}`,
    `- X/Twitter 渠道：${result.channelHealth.x.ready ? '可用' : '不可用'}（${result.channelHealth.x.status}）`,
    `- 公开来源渠道：${result.channelHealth.public.ready ? '可用' : '不可用'}（${result.channelHealth.public.status}）`,
    `- 生产就绪：${result.productionReadiness.ok ? '通过' : '未通过'}`,
    '',
    '## 步骤',
    '',
    ...result.steps.map((step) => `- ${step.step}：${step.status}`),
    '',
    '## 渠道与生产就绪问题',
    '',
    ...(result.productionReadiness.required_issues.length ? result.productionReadiness.required_issues.map((issue) => `- ${issue}`) : ['- 无必需渠道阻塞。']),
    '',
    '## 画像拒绝原因',
    '',
    ...formatRejected(result.runDir),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

function formatRejected(runDir) {
  try {
    const payload = JSON.parse(readFileSyncUtf8(resolve(runDir, 'profile-rejected-candidates.json')));
    const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
    return candidates.length
      ? candidates.map((candidate) => `- ${candidate.name}：${candidate.rejection_rule_id}；${candidate.reason}`)
      : ['- 无。'];
  } catch {
    return ['- 未生成画像拒绝清单。'];
  }
}

function readFileSyncUtf8(path) {
  return readFileSync(path, 'utf8');
}

function trimOutput(value) {
  return value.length > 4000 ? `${value.slice(0, 4000)}...` : value;
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function utcRunId() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--submit') options.submit = true;
    if (arg === '--skip-x') options.skipX = true;
    if (arg === '--skip-public-discovery') options.skipPublicDiscovery = true;
    if (arg === '--skip-merge') options.skipMerge = true;
    if (arg === '--skip-production-acceptance') options.runProductionAcceptance = false;
    if (arg === '--review-file') options.reviewPath = argv[++index];
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--web-base-url') options.webBaseUrl = argv[++index];
    if (arg === '--token-env') options.tokenEnv = argv[++index];
    if (arg === '--require-ingest') options.requireIngest = true;
    if (arg === '--require-x-ready') options.requireXReady = true;
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runLocalDiscoveryPipeline(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify({ runId: result.runId, runDir: result.runDir, status: result.status, verifiedCount: result.profile.verifiedCount, rejectedCount: result.profile.rejectedCount }, null, 2)}\n`);
      if (
        ['source_discovery_failed', 'token_missing', 'submit_failed', 'production_acceptance_failed'].includes(result.status) ||
        (parseArgs(process.argv.slice(2)).requireXReady && !result.productionReadiness.ok) ||
        (parseArgs(process.argv.slice(2)).requireIngest && result.status !== 'production_acceptance_passed')
      ) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
