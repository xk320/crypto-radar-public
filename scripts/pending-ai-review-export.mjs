#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function exportPendingAiReviewQueue(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runId = options.runId || utcRunId();
  const apiBaseUrl = String(options.apiBaseUrl || process.env.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
  const tokenValue = options.tokenValue || process.env[options.tokenEnv || 'DISCOVERY_INGEST_TOKEN'] || '';
  const limit = Number.parseInt(String(options.limit || process.env.PENDING_AI_REVIEW_LIMIT || 50), 10);
  const fetchImpl = options.fetchImpl || fetch;
  if (!tokenValue) {
    throw new Error('缺少 DISCOVERY_INGEST_TOKEN，不能拉取生产待核验队列。');
  }

  const response = await fetchImpl(`${apiBaseUrl}/api/discovery/pending-candidates?limit=${encodeURIComponent(String(limit))}`, {
    headers: {
      'X-Discovery-Ingest-Token': tokenValue,
      accept: 'application/json',
    },
  });
  const bodyText = await response.text();
  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    payload = null;
  }
  if (!response.ok || !payload) {
    throw new Error(`拉取待核验队列失败：HTTP ${response.status}`);
  }

  const runDir = resolve(projectRoot, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  const candidates = (Array.isArray(payload.candidates) ? payload.candidates : []).map((item) => normalizePendingCandidate(item, runId));
  const rawPayload = {
    run_id: runId,
    pending_source: {
      status: 'exported_from_server_pending_queue',
      api_base_url: apiBaseUrl,
      total: Number(payload.total || 0),
      exported_count: candidates.length,
    },
    candidates,
  };
  await writeJson(resolve(runDir, 'raw-candidates.json'), rawPayload);
  await writeFile(resolve(runDir, 'pending-ai-review-report.md'), buildReport({ runId, runDir, payload, candidates }), 'utf8');
  return {
    runId,
    runDir,
    total: Number(payload.total || 0),
    exportedCount: candidates.length,
  };
}

function normalizePendingCandidate(item, runId) {
  const raw = item.raw_candidate || {};
  const metadata = { ...(raw.metadata || {}) };
  if (raw.run_id && raw.run_id !== runId) {
    metadata.original_run_id = metadata.original_run_id || raw.run_id;
  }
  metadata.server_candidate_id = item.candidate_id;
  metadata.server_decision_status = item.decision_status;
  metadata.server_updated_at = item.updated_at;
  return {
    ...raw,
    name: raw.name || item.raw_name,
    source: raw.source || item.platform || 'server_pending_queue',
    run_id: runId,
    metadata,
  };
}

function buildReport({ runId, runDir, payload, candidates }) {
  const lines = [
    `# 待 AI 核验队列导出 ${runId}`,
    '',
    `- 运行目录：${runDir}`,
    `- 服务器待核验总数：${Number(payload.total || 0)}`,
    `- 本轮导出数量：${candidates.length}`,
    '- 规则：本文件只表示候选待核验，不代表项目真实、可参与或已入公开项目库。',
    '',
    '## 候选',
    '',
    ...(candidates.length ? candidates.map((candidate) => `- ${candidate.name}：${candidate.source}；server_candidate_id=${candidate.metadata?.server_candidate_id ?? 'unknown'}`) : ['- 无。']),
    '',
  ];
  return `${lines.join('\n')}\n`;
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
    if (arg === '--token-env') options.tokenEnv = argv[++index];
    if (arg === '--limit') options.limit = Number.parseInt(argv[++index], 10);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  exportPendingAiReviewQueue(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
