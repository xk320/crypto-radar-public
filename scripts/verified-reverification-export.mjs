#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ACTIONABLE_FACTS = new Set([
  'airdrop_claim',
  'airdrop_program',
  'testnet_task',
  'incentive_program',
  'points_program',
  'mining_reward',
  'mining_program',
  'campaign_window',
]);

export async function exportVerifiedReverificationQueue(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runId = options.runId || utcRunId();
  const now = options.now || new Date();
  const apiBaseUrl = String(options.apiBaseUrl || process.env.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl || fetch;
  const phaseMaxAgeHours = Number(options.phaseMaxAgeHours ?? process.env.REVERIFY_PHASE_MAX_AGE_HOURS ?? 168);
  const opportunityMaxAgeHours = Number(options.opportunityMaxAgeHours ?? process.env.REVERIFY_OPPORTUNITY_MAX_AGE_HOURS ?? 24);
  const limit = Number(options.limit ?? process.env.REVERIFY_PROJECT_LIMIT ?? 100);

  const projects = await fetchAllProjects({ apiBaseUrl, fetchImpl, limit });
  const candidates = [];
  for (const project of projects) {
    const detail = await fetchProjectDetail({ apiBaseUrl, fetchImpl, slug: project.slug });
    const decision = needsReverification({ project: detail, now, phaseMaxAgeHours, opportunityMaxAgeHours });
    if (!decision.required) continue;
    candidates.push(buildCandidate({ project: detail, runId, reasons: decision.reasons }));
  }

  const runDir = resolve(projectRoot, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  const rawPayload = {
    run_id: runId,
    pending_source: {
      status: 'exported_from_verified_reverification',
      api_base_url: apiBaseUrl,
      total: projects.length,
      exported_count: candidates.length,
      phase_max_age_hours: phaseMaxAgeHours,
      opportunity_max_age_hours: opportunityMaxAgeHours,
    },
    candidates,
  };
  await writeJson(resolve(runDir, 'raw-candidates.json'), rawPayload);
  await writeFile(resolve(runDir, 'verified-reverification-report.md'), buildReport({
    runId,
    runDir,
    total: projects.length,
    candidates,
    phaseMaxAgeHours,
    opportunityMaxAgeHours,
  }), 'utf8');
  return {
    runId,
    runDir,
    total: projects.length,
    exportedCount: candidates.length,
  };
}

async function fetchAllProjects({ apiBaseUrl, fetchImpl, limit }) {
  const projects = [];
  let page = 1;
  while (projects.length < limit) {
    const pageSize = Math.min(100, limit - projects.length);
    const response = await fetchImpl(`${apiBaseUrl}/api/projects?page=${page}&page_size=${pageSize}`, {
      headers: { accept: 'application/json' },
    });
    const payload = await parseJsonResponse(response, `读取已验证项目列表失败：HTTP ${response.status}`);
    const items = Array.isArray(payload.items) ? payload.items : [];
    projects.push(...items);
    if (!items.length || projects.length >= Number(payload.total || 0)) break;
    page += 1;
  }
  return projects;
}

async function fetchProjectDetail({ apiBaseUrl, fetchImpl, slug }) {
  const response = await fetchImpl(`${apiBaseUrl}/api/projects/${encodeURIComponent(slug)}`, {
    headers: { accept: 'application/json' },
  });
  return await parseJsonResponse(response, `读取项目详情失败：${slug} HTTP ${response.status}`);
}

async function parseJsonResponse(response, message) {
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (!response.ok || !payload) {
    throw new Error(message);
  }
  return payload;
}

export function needsReverification({ project, now = new Date(), phaseMaxAgeHours = 168, opportunityMaxAgeHours = 24 }) {
  const reasons = [];
  const freshness = String(project.freshness_status || 'unknown').toLowerCase();
  if (freshness !== 'fresh') {
    reasons.push(`freshness_status_${freshness || 'unknown'}`);
  }
  const verifiedAt = parseDate(project.verified_at);
  if (!verifiedAt) {
    reasons.push('verified_at_missing');
  } else {
    const verifiedAgeHours = ageHours(now, verifiedAt);
    if (verifiedAgeHours > phaseMaxAgeHours) {
      reasons.push(`project_phase_stale:${verifiedAgeHours}h`);
    }
  }

  const evidence = Array.isArray(project.evidence) ? project.evidence : [];
  for (const item of evidence) {
    const fact = item.claim_type || item.supports_fact;
    if (!ACTIONABLE_FACTS.has(fact)) continue;
    const capturedAt = parseDate(item.captured_at);
    if (!capturedAt) {
      reasons.push(`opportunity_evidence_time_missing:${fact}`);
      continue;
    }
    const evidenceAgeHours = ageHours(now, capturedAt);
    if (evidenceAgeHours > opportunityMaxAgeHours) {
      reasons.push(`opportunity_evidence_stale:${fact}:${evidenceAgeHours}h`);
    }
  }
  return {
    required: reasons.length > 0,
    reasons: [...new Set(reasons)],
  };
}

function buildCandidate({ project, runId, reasons }) {
  const evidence = (Array.isArray(project.evidence) ? project.evidence : [])
    .filter((item) => item.source_url && item.quote_text)
    .map((item) => ({
      source_url: item.source_url,
      quote_text: item.quote_text,
      captured_at: item.captured_at,
      source_type: item.evidence_type || 'previous_verified_source',
      supports_fact: item.claim_type || 'project_exists',
      access_status: 'candidate_only',
      claim: item.claim || `历史已验证证据，需重新回读复核：${project.canonical_name}`,
    }));
  return {
    name: project.canonical_name,
    source: 'server_verified_reverification',
    run_id: runId,
    idempotency_key: stableIdempotencyKey(project.slug || project.canonical_name, runId),
    evidence,
    metadata: {
      project_id: project.project_id,
      slug: project.slug,
      verified_at: project.verified_at,
      freshness_status: project.freshness_status,
      reverify_reasons: reasons,
    },
  };
}

function buildReport({ runId, runDir, total, candidates, phaseMaxAgeHours, opportunityMaxAgeHours }) {
  const lines = [
    `# 已验证项目定期复核导出 ${runId}`,
    '',
    `- 运行目录：${runDir}`,
    `- 已验证项目总数：${total}`,
    `- 本轮需复核数量：${candidates.length}`,
    `- 项目阶段复核阈值：${phaseMaxAgeHours} 小时`,
    `- 机会事实复核阈值：${opportunityMaxAgeHours} 小时`,
    '- 规则：本文件只表示项目需重新核验，不代表项目已失效；必须经 AI/智能体和服务器证据回读后才能刷新状态。',
    '',
    '## 需复核项目',
    '',
    ...(candidates.length
      ? candidates.map((candidate) => `- ${candidate.name}：${(candidate.metadata?.reverify_reasons || []).join('、')}`)
      : ['- 无。']),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

function stableIdempotencyKey(value, runId) {
  return createHash('sha256').update(`reverify:${value}:${runId}`).digest('hex');
}

function parseDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function ageHours(now, date) {
  return Math.floor((now.getTime() - date.getTime()) / 3600000);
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
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--limit') options.limit = Number.parseInt(argv[++index], 10);
    if (arg === '--phase-max-age-hours') options.phaseMaxAgeHours = Number.parseInt(argv[++index], 10);
    if (arg === '--opportunity-max-age-hours') options.opportunityMaxAgeHours = Number.parseInt(argv[++index], 10);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  exportVerifiedReverificationQueue(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
