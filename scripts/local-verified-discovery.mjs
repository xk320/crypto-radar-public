#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function runLocalVerifiedDiscovery(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runId = options.runId || utcRunId();
  const runDir = resolve(projectRoot, 'runs/local-discovery', runId);
  const fetchImpl = options.fetchImpl || fetch;
  const apiBaseUrl = (options.apiBaseUrl || process.env.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
  const tokenEnv = options.tokenEnv || 'DISCOVERY_INGEST_TOKEN';
  const fromLog = options.fromLog || resolve(projectRoot, 'logs/local-x-collector.log');
  const publicLog = options.publicLog || resolve(projectRoot, 'logs/local-public-source-discovery.log');
  const verifiedInput = options.verifiedInput || resolve(runDir, 'verified-input.json');

  await mkdir(runDir, { recursive: true });

  const existingRawPayload = await readJson(resolve(runDir, 'raw-candidates.json'), { candidates: [] });
  const latestLog = await readLatestJsonLine(fromLog, runId);
  const latestPublicLog = await readLatestJsonLine(publicLog, runId);
  const effectiveLatestLog = latestLog || (existingRawPayload?.latest_log?.run_id === runId ? existingRawPayload.latest_log : null);
  const effectiveLatestPublicLog = latestPublicLog || (existingRawPayload?.latest_public_log?.run_id === runId ? existingRawPayload.latest_public_log : null);
  const rawCandidates = mergeCandidates([
    ...(Array.isArray(existingRawPayload?.candidates) ? existingRawPayload.candidates : []),
    ...(effectiveLatestLog?.payload?.candidates || []),
    ...(effectiveLatestPublicLog?.payload?.candidates || []),
  ]);
  const verifiedPayload = await readJson(verifiedInput, { candidates: [] });
  const verifiedCandidates = Array.isArray(verifiedPayload.candidates) ? verifiedPayload.candidates : [];
  const rejectedCandidates = buildRejectedCandidates(rawCandidates, verifiedCandidates, latestLog);

  const payload = { candidates: verifiedCandidates.map((candidate) => normalizeVerifiedCandidate(candidate, runId)) };
  const rawPayload = { candidates: rawCandidates.map((candidate) => normalizeRawCandidate(candidate, runId)) };
  const payloadHash = hashJson(payload);
  let rawServerResponses = [];
  let serverResponses = [];
  let submissionSummary = null;

  if (options.submit) {
    const tokenValue = options.tokenValue ?? process.env[tokenEnv] ?? '';
    if (!tokenValue) {
      throw new Error(`${tokenEnv} is required when submit=true`);
    }
    if (rawPayload.candidates.length) {
      const rawResponse = await fetchImpl(`${apiBaseUrl}/api/discovery/raw-candidates`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Discovery-Ingest-Token': tokenValue,
        },
        body: JSON.stringify(rawPayload),
      });
      const rawBodyText = await rawResponse.text();
      rawServerResponses = [
        {
          http_status: rawResponse.status,
          ok: rawResponse.ok,
          response: safeJson(rawBodyText),
          payload_hash: hashJson(rawPayload),
        },
      ];
    }
    if (payload.candidates.length || rawPayload.candidates.length === 0) {
      const response = await fetchImpl(`${apiBaseUrl}/api/discovery/candidates`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Discovery-Ingest-Token': tokenValue,
        },
        body: JSON.stringify(payload),
      });
      const bodyText = await response.text();
      serverResponses = [
        {
          http_status: response.status,
          ok: response.ok,
          response: safeJson(bodyText),
          payload_hash: payloadHash,
        },
      ];
      submissionSummary = summarizeSubmission(serverResponses, payload.candidates.length);
    } else {
      submissionSummary = {
        ok: rawServerResponses.every((item) => item.ok),
        accepted_count: 0,
        rejected_count: 0,
        verified_decision_count: 0,
        missing_record_id_count: 0,
        raw_persisted_count: rawServerResponses.reduce((sum, item) => sum + Number(item.response?.persisted_count || 0), 0),
      };
    }
  }

  await writeJson(resolve(runDir, 'raw-candidates.json'), {
    candidates: rawCandidates,
    latest_log: effectiveLatestLog,
    latest_public_log: effectiveLatestPublicLog,
  });
  await writeJson(resolve(runDir, 'verified-submissions.json'), payload);
  await writeJson(resolve(runDir, 'raw-candidate-submissions.json'), rawPayload);
  await writeJson(resolve(runDir, 'rejected-candidates.json'), { candidates: rejectedCandidates });
  await writeJson(resolve(runDir, 'raw-candidate-responses.json'), rawServerResponses);
  await writeJson(resolve(runDir, 'server-responses.json'), serverResponses);
  await writeFile(
    resolve(runDir, 'execution-checklist.md'),
    buildChecklist({
      runId,
      latestLog: effectiveLatestLog,
      latestPublicLog: effectiveLatestPublicLog,
      rawCandidates,
      verifiedCandidates: payload.candidates,
      rejectedCandidates,
      rawServerResponses,
      serverResponses,
      payloadHash,
    }),
    'utf8',
  );

  return {
    runId,
    runDir,
    verifiedCount: payload.candidates.length,
    rejectedCount: rejectedCandidates.length,
    serverResponses,
    rawServerResponses,
    submissionSummary,
    payloadHash,
  };
}

function buildRejectedCandidates(rawCandidates, verifiedCandidates, latestLog) {
  const verifiedNames = new Set(verifiedCandidates.map((candidate) => candidate.name));
  const rejected = rawCandidates
    .filter((candidate) => !verifiedNames.has(candidate.name))
    .map((candidate) => ({
      ...candidate,
      rejection_rule_id: isXOnly(candidate) ? 'x_only' : 'needs_ai_review',
      reason: isXOnly(candidate) ? '只有 X/Twitter 线索，缺少非 X 可验证证据。' : '公开来源已发现候选，等待 AI/智能体核验官方来源和机会有效性。',
    }));
  if (!rawCandidates.length && latestLog?.status && latestLog.status !== 'dry_run') {
    rejected.push({
      name: latestLog.status,
      source: 'local_x_collector',
      rejection_rule_id: latestLog.status,
      reason: `采集停止：${latestLog.status}`,
    });
  }
  return rejected;
}

function mergeCandidates(candidates) {
  const byName = new Map();
  const merged = [];
  for (const candidate of candidates) {
    const key = `${candidate.name || ''}`.trim().toLowerCase();
    if (!key) {
      continue;
    }
    const existing = byName.get(key);
    if (!existing) {
      const copy = { ...candidate };
      if (candidate.metadata) copy.metadata = { ...candidate.metadata };
      copy.evidence = Array.isArray(candidate.evidence) ? candidate.evidence.map((item) => ({ ...item })) : [];
      byName.set(key, copy);
      merged.push(copy);
      continue;
    }
    existing.evidence = mergeEvidence(existing.evidence, candidate.evidence);
    existing.metadata = { ...(existing.metadata || {}), ...(candidate.metadata || {}) };
  }
  return merged;
}

function mergeEvidence(first = [], second = []) {
  const result = Array.isArray(first) ? first.map((item) => ({ ...item })) : [];
  const seen = new Set(result.map(evidenceKey));
  for (const item of Array.isArray(second) ? second : []) {
    const key = evidenceKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ ...item });
  }
  return result;
}

function evidenceKey(item = {}) {
  return `${item.source_url || ''}::${item.supports_fact || ''}::${item.quote_text || ''}`.toLowerCase();
}

function normalizeVerifiedCandidate(candidate, runId) {
  if (!candidate.verification_audit || !Array.isArray(candidate.evidence)) {
    throw new Error(`verified candidate ${candidate.name || '<unknown>'} is missing verification_audit or evidence`);
  }
  if (candidate.run_id && candidate.run_id !== runId) {
    throw new Error(`verified candidate ${candidate.name || '<unknown>'} run_id does not match current run`);
  }
  if (candidate.verification_audit.run_id && candidate.verification_audit.run_id !== runId) {
    throw new Error(`verified candidate ${candidate.name || '<unknown>'} verification_audit.run_id does not match current run`);
  }
  return {
    ...candidate,
    run_id: candidate.run_id || runId,
    evidence: candidate.evidence.map((item) => ({ ...item })),
  };
}

function normalizeRawCandidate(candidate, runId) {
  return {
    name: candidate.name,
    source: candidate.source || 'unknown',
    run_id: candidate.run_id || runId,
    idempotency_key: candidate.idempotency_key || stableRawCandidateKey(candidate),
    evidence: Array.isArray(candidate.evidence) ? candidate.evidence.map((item) => ({ ...item })) : [],
    metadata: candidate.metadata ? { ...candidate.metadata } : undefined,
  };
}

function stableRawCandidateKey(candidate) {
  const firstSourceUrl = Array.isArray(candidate.evidence) ? candidate.evidence.find((item) => item?.source_url)?.source_url : '';
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({
      name: String(candidate.name || '').trim().toLowerCase(),
      source_url: firstSourceUrl || '',
    }))
    .digest('hex');
}

function isXOnly(candidate) {
  const evidence = Array.isArray(candidate.evidence) ? candidate.evidence : [];
  return evidence.length > 0 && evidence.every((item) => isXUrl(item.source_url));
}

function isXUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(host);
  } catch {
    return false;
  }
}

function buildChecklist({ runId, latestLog, latestPublicLog, rawCandidates, verifiedCandidates, rejectedCandidates, rawServerResponses, serverResponses, payloadHash }) {
  const query = latestLog?.query || '未执行';
  const status = latestLog?.status || 'no_log';
  const publicStatus = latestPublicLog?.status || 'no_log';
  const publicCount = latestPublicLog?.payload?.candidates?.length || 0;
  const aiReviewQueueStatus = rawCandidates.length > 0 && verifiedCandidates.length === 0 ? '等待 AI 核验' : (verifiedCandidates.length > 0 ? '已有 verified-input' : '无候选');
  const rawPersistedCount = Array.isArray(rawServerResponses)
    ? rawServerResponses.reduce((sum, item) => sum + Number(item.response?.persisted_count || 0), 0)
    : 0;
  const candidateStorePendingCount = Array.isArray(rawServerResponses) && rawServerResponses.length ? 0 : rawCandidates.length;
  const lines = [
    `# 本地发现执行清单 ${runId}`,
    '',
    `- 运行时间：${new Date().toISOString()}`,
    `- 采集入口：scripts/run-local-x-collector.sh；scripts/local-public-source-discovery.mjs`,
    `- X/CDP 状态：${status}`,
    `- 公开来源状态：${publicStatus}`,
    `- 公开来源候选数量：${publicCount}`,
    `- 查询词：${query}`,
    `- 候选数量：${rawCandidates.length}`,
    `- 候选库入库数量：${rawPersistedCount}`,
    `- 候选库待提交数量：${candidateStorePendingCount}`,
    `- 正式项目库入库数量：${verifiedCandidates.length}`,
    `- 待正式项目库核验数量：${rejectedCandidates.length}`,
    `- AI 核验队列状态：${aiReviewQueueStatus}`,
    `- payload hash：${payloadHash}`,
    `- 非 X 搜索失败：${publicStatus === 'public_discovery_failed' ? '是' : '否'}`,
    '',
    '## 门禁字段',
    '',
    '- 来源 URL：已记录在 raw/verified/rejected JSON。',
    '- 证据摘录：已记录在 evidence.quote_text。',
    '- 有效期检查：由本地智能体和服务器门禁复核。',
    '- 冲突检查：由本地智能体和服务器门禁复核。',
    '- 待核验规则 ID：见 rejected-candidates.json。',
    '- AI 审计 ID：见 verified-submissions.json 的 verification_audit；服务器记录 ID 见 server-responses.json。',
    '- 服务器响应记录 ID：见下方候选库服务器响应、正式项目库服务器响应、raw-candidate-responses.json 与 server-responses.json。',
    '- DB 记录：候选库入库成功后必须在 raw-candidate-responses.json 回填 candidate_id；正式项目库入库成功后必须在 server-responses.json 回填 project_id / candidate_id / analysis_id。',
    '',
    '## 已验证候选',
    '',
    ...verifiedCandidates.map((candidate) => `- ${candidate.name}：${candidate.evidence?.map((item) => item.source_url).filter(Boolean).join(', ') || '无证据 URL'}`),
    '',
    '## 待正式项目库核验候选',
    '',
    ...rejectedCandidates.map((candidate) => `- ${candidate.name}：待核验规则 ID=${candidate.rejection_rule_id}；原因=${candidate.reason}`),
    '',
    '## 候选库服务器响应',
    '',
    ...(Array.isArray(rawServerResponses) && rawServerResponses.length ? rawServerResponses.flatMap(formatRawServerResponse) : ['- 未提交或无响应。']),
    '',
    '## 正式项目库服务器响应',
    '',
    ...(serverResponses.length ? serverResponses.flatMap(formatServerResponse) : ['- 未提交或无响应。']),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

function formatRawServerResponse(item) {
  const response = item.response || {};
  const lines = [
    `- HTTP ${item.http_status}；ok=${item.ok}；discovered_count=${response.discovered_count ?? '未知'}；persisted_count=${response.persisted_count ?? '未知'}`,
  ];
  const candidates = Array.isArray(response.candidates) ? response.candidates : [];
  lines.push(
    ...candidates.map((candidate) => {
      const name = candidate.name || '<unknown>';
      const candidateId = candidate.candidate_id ?? 'null';
      const status = candidate.decision_status || 'unknown';
      return `- ${name}：candidate_id=${candidateId}；status=${status}`;
    }),
  );
  return lines;
}

function formatServerResponse(item) {
  const lines = [`- HTTP ${item.http_status}；ok=${item.ok}`];
  const decisions = Array.isArray(item.response?.decisions) ? item.response.decisions : [];
  if (!decisions.length) {
    return lines;
  }
  lines.push(
    ...decisions.map((decision) => {
      const name = decision.project_name || '<unknown>';
      const projectId = decision.project_id ?? 'null';
      const candidateId = decision.candidate_id ?? 'null';
      const analysisId = decision.analysis_id ?? 'null';
      return `- ${name}：project_id=${projectId}；candidate_id=${candidateId}；analysis_id=${analysisId}；status=${decision.verification_status || 'unknown'}`;
    }),
  );
  return lines;
}

function summarizeSubmission(serverResponses, expectedAcceptedCount) {
  const acceptedCount = serverResponses.reduce((sum, item) => sum + Number(item.response?.accepted_count || 0), 0);
  const rejectedCount = serverResponses.reduce((sum, item) => sum + Number(item.response?.rejected_count || 0), 0);
  const decisions = serverResponses.flatMap((item) => (Array.isArray(item.response?.decisions) ? item.response.decisions : []));
  const verifiedDecisionCount = decisions.filter((decision) => decision.verification_status === 'verified').length;
  const missingRecordIds = decisions
    .filter((decision) => decision.verification_status === 'verified')
    .filter((decision) => !decision.project_id || !decision.candidate_id || !decision.analysis_id);
  const httpOk = serverResponses.every((item) => item.ok);
  const ok = httpOk && acceptedCount >= expectedAcceptedCount && rejectedCount === 0 && verifiedDecisionCount >= expectedAcceptedCount && missingRecordIds.length === 0;
  return {
    ok,
    accepted_count: acceptedCount,
    rejected_count: rejectedCount,
    verified_decision_count: verifiedDecisionCount,
    missing_record_id_count: missingRecordIds.length,
  };
}

async function readLatestJsonLine(path, runId) {
  try {
    const text = await readFile(path, 'utf8');
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return null;
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const parsed = JSON.parse(lines[index]);
      if (!runId || parsed.run_id === runId) {
        return parsed;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function hashJson(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function utcRunId() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--submit') options.submit = true;
    if (arg === '--from-log') options.fromLog = argv[++index];
    if (arg === '--public-log') options.publicLog = argv[++index];
    if (arg === '--verified-input') options.verifiedInput = argv[++index];
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--token-env') options.tokenEnv = argv[++index];
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runLocalVerifiedDiscovery(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      if (result.submissionSummary && !result.submissionSummary.ok) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
