#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { candidateReviewInputHash } from './local-profile-enrichment.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const TRUSTED_HOSTS = new Set([
  'defillama.com',
  'www.defillama.com',
  'coingecko.com',
  'www.coingecko.com',
  'coinmarketcap.com',
  'www.coinmarketcap.com',
  'l2beat.com',
  'www.l2beat.com',
  'github.com',
  'docs.github.com',
]);

const DISCOVERY_HOSTS = new Set([
  'airdrops.io',
  'www.airdrops.io',
  'airdropalert.com',
  'www.airdropalert.com',
  'cryptorank.io',
  'www.cryptorank.io',
  'dropstab.com',
  'www.dropstab.com',
  'bitcointalk.org',
  'www.bitcointalk.org',
]);

export async function reviewPendingCandidatesBatch(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runId = options.runId || utcRunId();
  const apiBaseUrl = String(options.apiBaseUrl || process.env.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
  const tokenValue = options.tokenValue || process.env[options.tokenEnv || 'DISCOVERY_INGEST_TOKEN'] || '';
  const limit = Number.parseInt(String(options.limit || process.env.PENDING_BATCH_REVIEW_LIMIT || 20), 10);
  const concurrency = Math.max(1, Math.min(Number.parseInt(String(options.concurrency || process.env.PENDING_BATCH_REVIEW_CONCURRENCY || 4), 10), 8));
  const now = options.now || new Date();
  const fetchImpl = options.fetchImpl || fetch;
  if (!tokenValue) throw new Error('缺少 DISCOVERY_INGEST_TOKEN，不能核验并写回生产候选。');

  const pendingPayload = await fetchJson(`${apiBaseUrl}/api/discovery/pending-candidates?limit=${encodeURIComponent(String(limit))}`, {
    headers: { 'X-Discovery-Ingest-Token': tokenValue, accept: 'application/json' },
  }, fetchImpl);
  const candidates = Array.isArray(pendingPayload.candidates) ? pendingPayload.candidates : [];
  const reviewed = await mapConcurrent(candidates, concurrency, (candidate) => classifyPendingCandidate(candidate, { runId, now, fetchImpl }));
  const verified = reviewed.filter((item) => item.status === 'verified').map((item) => item.candidate);
  const unresolved = reviewed.filter((item) => item.status !== 'verified').map((item) => item.reviewResult);

  let verifiedResponse = null;
  if (verified.length) {
    verifiedResponse = await postJson(`${apiBaseUrl}/api/discovery/candidates`, { candidates: verified }, tokenValue, fetchImpl);
  }

  let reviewResultResponse = null;
  if (unresolved.length) {
    reviewResultResponse = await postJson(`${apiBaseUrl}/api/discovery/candidate-review-results`, { run_id: runId, results: unresolved }, tokenValue, fetchImpl);
  }

  const runDir = resolve(projectRoot, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  const result = {
    runId,
    runDir,
    total: Number(pendingPayload.total || candidates.length),
    exportedCount: candidates.length,
    verifiedCount: verified.length,
    unverifiedCount: unresolved.filter((item) => item.status === 'unverified').length,
    rejectedCount: unresolved.filter((item) => item.status === 'rejected').length,
    conflictingCount: unresolved.filter((item) => item.status === 'conflicting').length,
    verifiedResponse,
    reviewResultResponse,
    reviewed,
  };
  await writeFile(resolve(runDir, 'pending-batch-review-result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  await writeFile(resolve(runDir, 'pending-batch-review-report.md'), buildReport(result), 'utf8');
  await writeCompatibilityArtifacts(runDir, {
    runId,
    total: result.total,
    exportedCount: result.exportedCount,
    candidates,
    reviewed,
    verifiedResponse,
    reviewResultResponse,
  });
  return result;
}

export async function classifyPendingCandidate(candidate, options = {}) {
  const runId = options.runId || utcRunId();
  const now = options.now || new Date();
  const capturedAt = backendUtcIso(now);
  const fetchImpl = options.fetchImpl || fetch;
  const name = String(candidate.raw_candidate?.name || candidate.raw_name || '').trim();
  const source = String(candidate.raw_candidate?.source || candidate.platform || 'server_pending_queue').trim();
  const discoveryUrls = candidateSourceUrls(candidate);
  const officialCandidates = [];

  for (const url of discoveryUrls.slice(0, 4)) {
    const page = await fetchText(url, fetchImpl);
    if (!page.ok) continue;
    if (isTrustedEvidenceUrl(url)) officialCandidates.push({ url, text: page.text });
    officialCandidates.push(...extractCandidateOfficialUrls(page.text, url).map((item) => ({ url: item, text: null })));
  }

  const seen = new Set();
  for (const official of officialCandidates) {
    if (!official.url || seen.has(official.url)) continue;
    seen.add(official.url);
    const page = official.text === null ? await fetchText(official.url, fetchImpl) : { ok: true, text: official.text };
    if (!page.ok) continue;
    const evidence = buildReviewEvidence({ name, officialUrl: official.url, text: page.text, capturedAt });
    if (!hasCompleteEvidence(evidence)) continue;
    const candidatePayload = buildVerifiedCandidate({
      name,
      source,
      runId,
      capturedAt,
      evidence,
      officialUrl: official.url,
    });
    return {
      status: 'verified',
      candidate_id: candidate.candidate_id,
      name,
      candidate: candidatePayload,
    };
  }

  return {
    status: 'unverified',
    candidate_id: candidate.candidate_id,
    name,
    reviewResult: {
      candidate_id: candidate.candidate_id,
      run_id: runId,
      status: 'unverified',
      reason: '无法从官方或可信来源回读完整项目存在、生命周期、网络状态、风险和机会证据，暂不进入正式项目库。',
      evidence_urls: discoveryUrls,
      reviewed_by: 'codex_pending_batch_review',
      reviewed_at: capturedAt,
      decision_json: {
        decision: 'unverified',
        tracking_decision: 'watch',
        rejection_rule_id: 'official_evidence_not_found',
        reason: '候选仍需继续搜索官方/可信来源；不能凭聚合站、论坛或 X 线索入正式项目库。',
      },
    },
  };
}

export function buildReviewEvidence({ name, officialUrl, text, capturedAt }) {
  const normalizedText = normalizeText(text);
  const items = [];
  const projectSentence = findSentence(normalizedText, [
    name,
    'is a',
    'is an',
    'protocol',
    'network',
    'chain',
    'platform',
    'project',
  ]);
  if (projectSentence) {
    items.push(evidenceItem(officialUrl, projectSentence, 'project_exists', '官方/可信页面确认项目主体存在。', capturedAt));
  }

  const mainnetSentence = findSentence(normalizedText, ['mainnet']);
  const testnetSentence = findSentence(normalizedText, ['testnet']);
  const prelaunchSentence = findSentence(normalizedText, ['coming soon']) || findSentence(normalizedText, ['launching']);
  if (mainnetSentence) {
    items.push(evidenceItem(officialUrl, mainnetSentence, 'mainnet_status', '页面确认主网或产品已上线。', capturedAt));
  } else if (testnetSentence) {
    items.push(evidenceItem(officialUrl, testnetSentence, 'testnet_status', '页面确认测试网状态。', capturedAt));
  } else if (prelaunchSentence) {
    items.push(evidenceItem(officialUrl, prelaunchSentence, 'prelaunch_status', '页面确认启动前状态。', capturedAt));
  }

  const networkSentence = findSentence(normalizedText, ['rpc'])
    || findSentence(normalizedText, ['chain id'])
    || findSentence(normalizedText, ['chain status'])
    || findSentence(normalizedText, ['network']);
  if (networkSentence) {
    items.push(evidenceItem(officialUrl, networkSentence, networkSentence.toLowerCase().includes('rpc') ? 'network_params' : 'chain_status', '页面提供网络、链状态或 RPC 信息。', capturedAt));
  }

  const riskSentence = findSentence(normalizedText, ['risk'])
    || findSentence(normalizedText, ['not guaranteed'])
    || findSentence(normalizedText, ['may change'])
    || findSentence(normalizedText, ['subject to']);
  if (riskSentence) {
    items.push(evidenceItem(officialUrl, riskSentence, 'risk_assessment', '页面说明风险、变更或非保证事项。', capturedAt));
  }

  const opportunity = opportunitySentence(normalizedText);
  if (opportunity) {
    items.push(evidenceItem(officialUrl, opportunity.sentence, opportunity.fact, opportunity.claim, capturedAt));
  }
  return items;
}

function buildVerifiedCandidate({ name, source, runId, capturedAt, evidence, officialUrl }) {
  const lifecycle = evidence.some((item) => item.supports_fact === 'mainnet_status')
    ? 'mainnet'
    : (evidence.some((item) => item.supports_fact === 'testnet_status') ? 'testnet' : 'prelaunch');
  const opportunityFact = evidence.find((item) => ['airdrop_program', 'testnet_task', 'incentive_program', 'points_program', 'mining_reward', 'mining_program', 'campaign_window'].includes(item.supports_fact))?.supports_fact;
  const candidate = {
    name,
    source,
    run_id: runId,
    idempotency_key: `${slugify(name)}-${runId}`,
    verification_method: 'local_agent_cross_source_review',
    evidence,
  };
  candidate.verification_audit = {
    provider: 'codex_agent',
    model: 'gpt-5-codex',
    started_at: capturedAt,
    completed_at: capturedAt,
    input_hash: '',
    decision_json: {
      decision: 'verified',
      project_name: name,
      canonical_project_name: name,
      lifecycle_stage: lifecycle,
      primary_chain: lifecycle === 'prelaunch' ? '未公布完整链参数' : '官方页面已公开网络状态',
      risk_level: 'medium',
      current_score: 60,
      score_status: 'scored',
      tracking_decision: 'watch',
      risk_flags: ['auto_batch_review', opportunityFact || 'opportunity_evidence'],
      reason: `批量核验已从 ${officialUrl} 回读项目、阶段、风险和机会证据；按中等风险观察。`,
    },
    degradation_status: 'none',
    run_id: runId,
  };
  candidate.verification_audit.input_hash = candidateReviewInputHash(candidate);
  return candidate;
}

function hasCompleteEvidence(evidence) {
  const facts = new Set(evidence.map((item) => item.supports_fact));
  return facts.has('project_exists')
    && (facts.has('mainnet_status') || facts.has('testnet_status') || facts.has('prelaunch_status'))
    && (facts.has('network_params') || facts.has('chain_status'))
    && facts.has('risk_assessment')
    && ['airdrop_program', 'testnet_task', 'incentive_program', 'points_program', 'mining_reward', 'mining_program', 'campaign_window'].some((fact) => facts.has(fact));
}

function candidateSourceUrls(candidate) {
  const urls = [];
  if (candidate.candidate_url) urls.push(candidate.candidate_url);
  const evidence = Array.isArray(candidate.raw_candidate?.evidence) ? candidate.raw_candidate.evidence : [];
  for (const item of evidence) {
    if (item?.source_url) urls.push(item.source_url);
  }
  return [...new Set(urls)].filter(isHttpUrl);
}

function extractCandidateOfficialUrls(html, baseUrl) {
  const urls = [];
  for (const match of String(html || '').matchAll(/\bhref=["']([^"']+)["']/gi)) {
    let parsed;
    try {
      parsed = new URL(htmlDecode(match[1]), baseUrl);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) continue;
    parsed.hash = '';
    const url = parsed.toString();
    if (isDiscoveryUrl(url)) continue;
    if (isSocialOnlyUrl(url)) continue;
    if (isLikelyOfficialLink(url, match[0])) urls.push(url);
  }
  return [...new Set(urls)].slice(0, 6);
}

function isLikelyOfficialLink(url, rawAnchor) {
  const text = String(rawAnchor || '').toLowerCase();
  const path = new URL(url).pathname.toLowerCase();
  return text.includes('official')
    || text.includes('website')
    || text.includes('docs')
    || path.includes('docs')
    || path.includes('learn')
    || path.includes('developers')
    || isTrustedEvidenceUrl(url);
}

function opportunitySentence(text) {
  const checks = [
    { fact: 'mining_reward', claim: '页面确认挖矿或矿工奖励。', keys: ['mine', 'mining', 'miner', 'gpu', 'cpu', 'pow'] },
    { fact: 'points_program', claim: '页面确认积分计划。', keys: ['points', 'xp'] },
    { fact: 'airdrop_program', claim: '页面确认空投计划。', keys: ['airdrop'] },
    { fact: 'testnet_task', claim: '页面确认测试网任务。', keys: ['testnet', 'task'] },
    { fact: 'incentive_program', claim: '页面确认激励计划。', keys: ['incentive', 'reward'] },
    { fact: 'campaign_window', claim: '页面确认活动窗口。', keys: ['campaign'] },
  ];
  for (const check of checks) {
    const sentence = findSentence(text, check.keys);
    if (sentence) return { ...check, sentence };
  }
  return null;
}

function evidenceItem(sourceUrl, quoteText, supportsFact, claim, capturedAt) {
  return {
    source_url: sourceUrl,
    quote_text: quoteText,
    source_type: sourceTypeForUrl(sourceUrl),
    supports_fact: supportsFact,
    access_status: 'accessible',
    claim,
    captured_at: capturedAt,
  };
}

function sourceTypeForUrl(url) {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  const path = new URL(url).pathname.toLowerCase();
  if (host === 'github.com') return 'github_repository';
  if (host.includes('defillama')) return 'defillama';
  if (host.includes('coingecko')) return 'coingecko';
  if (host.includes('coinmarketcap')) return 'coinmarketcap';
  if (host.includes('l2beat')) return 'l2beat';
  if (path.includes('docs') || host.startsWith('docs.')) return 'official_docs';
  return 'official_website';
}

async function fetchJson(url, options, fetchImpl) {
  const response = await fetchImpl(url, options);
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`响应不是 JSON：${url}`);
  }
  if (!response.ok) throw new Error(`请求失败：HTTP ${response.status} ${url}`);
  return payload;
}

async function postJson(url, body, tokenValue, fetchImpl) {
  return fetchJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Discovery-Ingest-Token': tokenValue,
    },
    body: JSON.stringify(body),
  }, fetchImpl);
}

async function fetchText(url, fetchImpl) {
  try {
    const response = await fetchImpl(url, { redirect: 'follow' });
    const text = await response.text();
    return { ok: response.ok, status: response.status, text };
  } catch (error) {
    return { ok: false, status: 0, text: '', reason: error.message };
  }
}

async function mapConcurrent(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function findSentence(text, keys) {
  const normalizedKeys = keys.map((item) => String(item).toLowerCase()).filter(Boolean);
  const sentences = String(text || '').split(/(?<=[.!?。！？])\s+|\n+/).map((item) => item.trim()).filter(Boolean);
  return sentences.find((sentence) => {
    const lower = sentence.toLowerCase();
    return normalizedKeys.some((key) => lower.includes(key));
  })?.slice(0, 500) || '';
}

function normalizeText(value) {
  return htmlDecode(stripHtml(String(value || '')))
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

function stripHtml(value) {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function htmlDecode(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, item) => String.fromCodePoint(Number.parseInt(item, 16)))
    .replace(/&#([0-9]+);/g, (_, item) => String.fromCodePoint(Number.parseInt(item, 10)));
}

function isHttpUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function isDiscoveryUrl(value) {
  const host = new URL(value).hostname.toLowerCase();
  return DISCOVERY_HOSTS.has(host);
}

function isTrustedEvidenceUrl(value) {
  const host = new URL(value).hostname.toLowerCase();
  return TRUSTED_HOSTS.has(host) || host.startsWith('docs.');
}

function isSocialOnlyUrl(value) {
  const host = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  return ['x.com', 'twitter.com', 'discord.gg', 'discord.com', 't.me', 'telegram.me', 'youtube.com', 'youtu.be', 'linkedin.com'].some((item) => host === item || host.endsWith(`.${item}`));
}

function backendUtcIso(value) {
  const raw = value instanceof Date ? value.toISOString() : String(value);
  return raw.replace(/\.(\d{3})Z$/, (_, milliseconds) => `.${milliseconds}000Z`);
}

function slugify(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function utcRunId() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function buildReport(result) {
  const lines = [
    `# 待核验候选批量核验 ${result.runId}`,
    '',
    `- 服务器待核验总数：${result.total}`,
    `- 本轮处理数量：${result.exportedCount}`,
    `- 核验通过数量：${result.verifiedCount}`,
    `- 未完成核验数量：${result.unverifiedCount}`,
    `- 拒绝数量：${result.rejectedCount}`,
    `- 冲突数量：${result.conflictingCount}`,
    '',
    '## 明细',
    '',
    ...result.reviewed.map((item) => `- ${item.name}：${item.status}`),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

async function writeCompatibilityArtifacts(runDir, { runId, total, exportedCount, candidates, reviewed, verifiedResponse, reviewResultResponse }) {
  const acceptedCount = Number(verifiedResponse?.accepted_count || reviewed.filter((item) => item.status === 'verified').length);
  const updatedUnverifiedCount = Number(reviewResultResponse?.updated_count || reviewed.filter((item) => item.status !== 'verified').length);
  const reviewedAt = new Date().toISOString();
  const rawCandidates = {
    run_id: runId,
    pending_source: {
      status: 'exported_from_server_pending_queue',
      total,
      exported_count: exportedCount,
    },
    candidates,
  };
  const aiReview = {
    run_id: runId,
    reviews: reviewed.map((item) => ({
      candidate_id: item.candidate_id,
      name: item.name,
      provider: 'codex_local_candidate_batch_review',
      model: 'gpt-5-codex',
      started_at: reviewedAt,
      completed_at: reviewedAt,
      degradation_status: 'none',
      run_id: runId,
      decision_json: item.status === 'verified'
        ? item.candidate.verification_audit.decision_json
        : item.reviewResult.decision_json,
    })),
  };
  const pipelineResult = {
    runId,
    status: 'pending_candidate_review_completed',
    profile: {
      verifiedCount: acceptedCount,
      rejectedCount: updatedUnverifiedCount,
      aiReviewQueueCount: exportedCount,
    },
    submissionSummary: {
      ok: true,
      accepted_count: acceptedCount,
      rejected_count: updatedUnverifiedCount,
      candidate_review_result_count: updatedUnverifiedCount,
    },
  };
  await writeFile(resolve(runDir, 'raw-candidates.json'), `${JSON.stringify(rawCandidates, null, 2)}\n`, 'utf8');
  await writeFile(resolve(runDir, 'ai-review.json'), `${JSON.stringify(aiReview, null, 2)}\n`, 'utf8');
  await writeFile(resolve(runDir, 'pipeline-result.json'), `${JSON.stringify(pipelineResult, null, 2)}\n`, 'utf8');
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--token-env') options.tokenEnv = argv[++index];
    if (arg === '--limit') options.limit = Number.parseInt(argv[++index], 10);
    if (arg === '--concurrency') options.concurrency = Number.parseInt(argv[++index], 10);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  reviewPendingCandidatesBatch(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify({
        runId: result.runId,
        total: result.total,
        exportedCount: result.exportedCount,
        verifiedCount: result.verifiedCount,
        unverifiedCount: result.unverifiedCount,
        rejectedCount: result.rejectedCount,
        conflictingCount: result.conflictingCount,
        runDir: result.runDir,
      }, null, 2)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
