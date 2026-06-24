#!/usr/bin/env node
import crypto from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PROFILE_RULES = {
  megaeth: {
    matchNames: ['megaeth', 'mega eth'],
    candidate: {
      name: 'MegaETH',
      source: 'local_profile_enrichment',
      verification_method: 'local_agent_cross_source_review',
    },
  },
};

const VERIFIED_SOURCE_TYPES = new Set([
  'official_docs',
  'official_website',
  'official_blog',
  'official_github',
  'github_repository',
  'defillama',
  'rootdata',
  'coingecko',
  'coinmarketcap',
  'l2beat',
  'block_explorer',
  'chain_registry',
]);

const ACTIONABLE_OPPORTUNITY_FACT_TYPES = new Set([
  'airdrop_claim',
  'airdrop_program',
  'testnet_task',
  'incentive_program',
  'points_program',
  'mining_reward',
  'mining_program',
  'campaign_window',
]);

const LIFECYCLE_FACT_TYPES = new Set([
  'mainnet_status',
  'testnet_status',
  'prelaunch_status',
]);

const SOCIAL_LINK_HOSTS = [
  'x.com',
  'twitter.com',
  'discord.com',
  'discord.gg',
  't.me',
  'telegram.me',
  'github.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'medium.com',
];

export async function runLocalProfileEnrichment(options = {}) {
  const projectRoot = resolve(options.projectRoot || PROJECT_ROOT);
  const runId = options.runId || utcRunId();
  const rawCandidatesPath = options.rawCandidatesPath
    ? resolve(options.rawCandidatesPath)
    : resolve(projectRoot, 'runs/local-discovery', runId, 'raw-candidates.json');
  const runDir = resolve(options.runDir || (options.rawCandidatesPath ? dirname(rawCandidatesPath) : resolve(projectRoot, 'runs/local-discovery', runId)));
  const fetchImpl = options.fetchImpl || fetch;
  const capturedAt = backendUtcIso(options.now || new Date());
  const reviewPath = options.reviewPath || resolve(runDir, 'ai-review.json');
  const serverPreflightUrl = options.serverPreflightUrl || process.env.DISCOVERY_EVIDENCE_PREFLIGHT_URL || null;
  const serverPreflightToken = options.serverPreflightToken || process.env.DISCOVERY_INGEST_TOKEN || null;
  const serverPreflightTimeoutMs = Number.parseInt(
    String(options.serverPreflightTimeoutMs || process.env.DISCOVERY_EVIDENCE_PREFLIGHT_TIMEOUT_MS || 30000),
    10,
  );

  await mkdir(runDir, { recursive: true });
  const rawPayload = await readJson(rawCandidatesPath, { candidates: [] });
  const rawCandidates = Array.isArray(rawPayload.candidates) ? rawPayload.candidates : [];
  const reviewPayload = await readJson(reviewPath, { reviews: [] });
  const reviews = Array.isArray(reviewPayload.reviews) ? reviewPayload.reviews : [];
  const { selectedRules, unmatchedCandidates } = selectRules(rawCandidates, options.project, reviews, runId);
  const verified = [];
  const aiReviewQueue = [];
  const rejected = unmatchedCandidates.map((candidate) => {
    aiReviewQueue.push(buildAiReviewQueueItem({
      runId,
      candidate,
      reason: 'profile_rule_missing',
      detail: '未匹配到可执行的项目画像核验规则，必须先由 AI/智能体核验官方来源和机会有效性。',
    }));
    return {
      name: candidate.name,
      source: candidate.source,
      rejection_rule_id: 'profile_rule_missing',
      reason: '未匹配到可执行的项目画像核验规则，不能生成 verified-input。',
    };
  });

  for (const rule of selectedRules) {
    const review = findReviewForRule(reviews, rule, runId);
    if (!review) {
      aiReviewQueue.push(buildAiReviewQueueItem({
        runId,
        candidate: findRawCandidateForRule(rawCandidates, rule) || rule.candidate,
        reason: 'ai_review_missing',
        detail: '候选已进入画像核验队列，但缺少本次运行的独立 AI/智能体审核文件。',
      }));
      rejected.push({
        name: rule.candidate.name,
        source: rule.candidate.source,
        rejection_rule_id: 'ai_review_missing',
        reason: '缺少独立 AI/智能体审核文件，脚本不能自行生成 verification_audit。',
      });
      continue;
    }
    const reviewedRejection = validateExplicitRejectedReview(review, runId);
    if (reviewedRejection) {
      if (!reviewedRejection.ok) {
        aiReviewQueue.push(buildAiReviewQueueItem({
          runId,
          candidate: findRawCandidateForRule(rawCandidates, rule) || rule.candidate,
          reason: 'invalid_ai_rejection',
          detail: reviewedRejection.reason,
        }));
        rejected.push({
          name: rule.candidate.name,
          source: rule.candidate.source,
          rejection_rule_id: 'invalid_ai_rejection',
          reason: reviewedRejection.reason,
        });
        continue;
      }
      rejected.push({
        name: reviewedRejection.projectName || rule.candidate.name,
        source: rule.candidate.source,
        rejection_rule_id: reviewedRejection.rejectionRuleId,
        reason: reviewedRejection.reason,
        reviewed_by: `${review.provider}/${review.model}`,
      });
      continue;
    }
    const reviewCheck = validateReview(review, runId);
    if (!reviewCheck.ok) {
      aiReviewQueue.push(buildAiReviewQueueItem({
        runId,
        candidate: findRawCandidateForRule(rawCandidates, rule) || rule.candidate,
        reason: 'invalid_ai_review',
        detail: reviewCheck.reason,
      }));
      rejected.push({
        name: rule.candidate.name,
        source: rule.candidate.source,
        rejection_rule_id: 'invalid_ai_review',
        reason: reviewCheck.reason,
      });
      continue;
    }
    if (!Array.isArray(review.evidence) || !review.evidence.length) {
      aiReviewQueue.push(buildAiReviewQueueItem({
        runId,
        candidate: findRawCandidateForRule(rawCandidates, rule) || rule.candidate,
        reason: 'invalid_ai_review',
        detail: 'AI/智能体审核缺少可回读证据数组 evidence。',
      }));
      rejected.push({
        name: rule.candidate.name,
        source: rule.candidate.source,
        rejection_rule_id: 'invalid_ai_review',
        reason: 'AI/智能体审核缺少可回读证据数组 evidence。',
      });
      continue;
    }
    const profile = buildProfileCandidate({ rule, runId, capturedAt, review });
    await enrichProfileSocialLinks(profile, fetchImpl);
    profile.verification_audit.input_hash = candidateReviewInputHash(profile);
    const quoteCheck = await verifyEvidenceQuotes(profile.evidence, fetchImpl);
    if (!quoteCheck.ok) {
      aiReviewQueue.push(buildAiReviewQueueItem({
        runId,
        candidate: findRawCandidateForRule(rawCandidates, rule) || rule.candidate,
        reason: 'official_quote_not_found',
        detail: quoteCheck.reason,
      }));
      rejected.push({
        name: profile.name,
        source: profile.source,
        rejection_rule_id: 'official_quote_not_found',
        reason: quoteCheck.reason,
        failed_source_url: quoteCheck.source_url,
      });
      continue;
    }
    const serverPreflightCheck = await verifyEvidenceWithServer(profile.evidence, {
      fetchImpl,
      url: serverPreflightUrl,
      token: serverPreflightToken,
      timeoutMs: serverPreflightTimeoutMs,
    });
    if (!serverPreflightCheck.ok) {
      aiReviewQueue.push(buildAiReviewQueueItem({
        runId,
        candidate: findRawCandidateForRule(rawCandidates, rule) || rule.candidate,
        reason: 'server_source_preflight_failed',
        detail: serverPreflightCheck.reason,
      }));
      rejected.push({
        name: profile.name,
        source: profile.source,
        rejection_rule_id: 'server_source_preflight_failed',
        reason: serverPreflightCheck.reason,
        failed_source_url: serverPreflightCheck.source_url,
      });
      continue;
    }
    verified.push(profile);
  }

  const verifiedPayload = { candidates: verified };
  await writeJson(resolve(runDir, 'verified-input.json'), verifiedPayload);
  await writeJson(resolve(runDir, 'profile-rejected-candidates.json'), { candidates: rejected });
  await writeJson(resolve(runDir, 'ai-review-queue.json'), { run_id: runId, candidates: dedupeAiReviewQueue(aiReviewQueue) });
  await writeFile(resolve(runDir, 'ai-review-queue.md'), buildAiReviewQueueMarkdown({ runId, queue: dedupeAiReviewQueue(aiReviewQueue) }), 'utf8');
  await writeFile(resolve(runDir, 'profile-enrichment-report.md'), buildReport({ runId, verified, rejected }), 'utf8');

  return {
    runId,
    runDir,
    verifiedCount: verified.length,
    rejectedCount: rejected.length,
    aiReviewQueueCount: dedupeAiReviewQueue(aiReviewQueue).length,
  };
}

export function candidateReviewInputHash(candidate) {
  const payload = {
    name: candidate.name,
    source: candidate.source,
    run_id: candidate.run_id,
    idempotency_key: candidate.idempotency_key,
    verification_method: candidate.verification_method,
    evidence: candidate.evidence.map((item) => omitNullish(item)),
  };
  return crypto.createHash('sha256').update(stableJson(payload)).digest('hex');
}

function buildProfileCandidate({ rule, runId, capturedAt, review }) {
  const normalizedDecision = normalizeLifecycleDecision(review.decision_json, review.evidence);
  const candidate = {
    name: rule.candidate.name,
    source: rule.candidate.source,
    run_id: runId,
    idempotency_key: `${slugify(rule.candidate.name)}-${runId}`,
    verification_method: rule.candidate.verification_method,
    evidence: review.evidence.map((item) => ({ ...item, captured_at: capturedAt })),
  };
  candidate.verification_audit = {
    provider: review.provider,
    model: review.model,
    started_at: review.started_at,
    completed_at: review.completed_at,
    input_hash: candidateReviewInputHash(candidate),
    decision_json: normalizedDecision,
    degradation_status: review.degradation_status,
    run_id: runId,
  };
  return candidate;
}

async function enrichProfileSocialLinks(candidate, fetchImpl) {
  const sourcePages = [...new Set(candidate.evidence
    .filter((item) => item.source_url && String(item.source_type || '').toLowerCase() === 'official_website')
    .map((item) => item.source_url))];
  if (!sourcePages.length) return;

  const existing = new Set(candidate.evidence.map((item) => `${item.source_url}|${item.quote_text}`));
  const capturedAt = candidate.evidence[0]?.captured_at || backendUtcIso(new Date());
  for (const sourceUrl of sourcePages) {
    let response;
    try {
      response = await fetchImpl(sourceUrl);
    } catch {
      continue;
    }
    if (!response?.ok) continue;
    const html = await response.text();
    for (const socialUrl of extractOfficialSocialLinks(html, sourceUrl)) {
      const key = `${sourceUrl}|${socialUrl}`;
      if (existing.has(key)) continue;
      existing.add(key);
      candidate.evidence.push({
        source_url: sourceUrl,
        quote_text: socialUrl,
        source_type: 'official_website',
        supports_fact: 'social_links',
        access_status: 'accessible',
        claim: `官网公开社交链接：${socialUrl}`,
        captured_at: capturedAt,
      });
    }
  }
}

function extractOfficialSocialLinks(html, baseUrl) {
  const links = [];
  for (const match of String(html || '').matchAll(/\bhref=["']([^"']+)["']/gi)) {
    const normalized = normalizeSocialUrl(match[1], baseUrl);
    if (normalized) links.push(normalized);
  }
  return [...new Set(links)].slice(0, 12);
}

function normalizeSocialUrl(value, baseUrl) {
  let parsed;
  try {
    parsed = new URL(htmlDecode(value), baseUrl);
  } catch {
    return null;
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) return null;
  parsed.hash = '';
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!SOCIAL_LINK_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) return null;
  return parsed.toString();
}

function normalizeLifecycleDecision(decision, evidence) {
  const current = String(decision?.lifecycle_stage || '').trim().toLowerCase();
  if (current === 'mainnet') return { ...decision };
  const items = Array.isArray(evidence) ? evidence : [];
  if (!items.some((item) => item.supports_fact === 'mainnet_status')) return { ...decision };
  if (!items.some((item) => isAlreadyLiveMainnetEvidence(item.quote_text))) return { ...decision };

  const riskFlags = Array.isArray(decision?.risk_flags) ? decision.risk_flags : [];
  return {
    ...decision,
    lifecycle_stage: 'mainnet',
    risk_flags: [...new Set([...riskFlags, 'lifecycle_corrected_from_evidence'])],
    reason: `${decision?.reason || 'AI/智能体已完成核验。'} 本地门禁根据可回读证据纠正生命周期：证据显示项目已上线或代币/空投已发生，不能按启动前展示。`,
  };
}

function isAlreadyLiveMainnetEvidence(value) {
  const quote = String(value || '');
  if (!quote.trim()) return false;
  if (/\b(will|scheduled|upcoming|planned|计划|预计|将于|排期)\b/i.test(quote)) return false;
  return (
    /\b(first\s+)?airdrop\s+(?:of\s+\w+\s+tokens?\s+)?occurred\b/i.test(quote) ||
    /\btoken\s+(?:launch|distribution|claim|airdrop)\s+(?:occurred|took\s+place|went\s+live|is\s+live|launched)\b/i.test(quote) ||
    /\b(can\s+be|is|are)\s+traded\b/i.test(quote) ||
    /\bnow\s+live\b/i.test(quote) ||
    /\blive\s+(?:app|network|mainnet|trading|claim)\b/i.test(quote) ||
    /已(上线|发生|启动|开放|交易|领取|空投)/.test(quote)
  );
}

function backendUtcIso(value) {
  const raw = value instanceof Date ? value.toISOString() : String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(raw)) {
    return raw;
  }
  return raw.replace(/\.(\d{3})Z$/, (_, milliseconds) => `.${milliseconds}000Z`);
}

async function verifyEvidenceQuotes(evidence, fetchImpl) {
  const bodyCache = new Map();
  for (const item of evidence) {
    if (!bodyCache.has(item.source_url)) {
      const sourceCheck = await verifyPublicSourceUrl(item.source_url);
      if (!sourceCheck.ok) {
        return {
          ok: false,
          source_url: item.source_url,
          reason: sourceCheck.reason,
        };
      }
      let response;
      try {
        response = await fetchImpl(item.source_url);
      } catch (error) {
        return {
          ok: false,
          source_url: item.source_url,
          reason: `官方来源无法访问：${error.message || error.constructor.name}`,
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          source_url: item.source_url,
          reason: `官方来源无法访问：HTTP ${response.status}`,
        };
      }
      bodyCache.set(item.source_url, await response.text());
    }
    const semanticCheck = validateEvidenceSemanticStrength(item);
    if (!semanticCheck.ok) {
      return {
        ok: false,
        source_url: item.source_url,
        reason: semanticCheck.reason,
      };
    }
    if (!containsQuote(bodyCache.get(item.source_url), item.quote_text)) {
      return {
        ok: false,
        source_url: item.source_url,
        reason: `官方来源未回读到证据摘录：${item.supports_fact}`,
      };
    }
  }
  return { ok: true };
}

async function verifyEvidenceWithServer(evidence, { fetchImpl, url, token, timeoutMs }) {
  if (!url) return { ok: true };
  if (!token) {
    return { ok: false, reason: '服务器证据预检缺少 DISCOVERY_INGEST_TOKEN。' };
  }
  let response;
  try {
    response = await fetchWithTimeout(fetchImpl, url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Discovery-Ingest-Token': token,
      },
      body: JSON.stringify({ evidence }),
    }, timeoutMs);
  } catch (error) {
    if (error?.name === 'AbortError') {
      return { ok: false, reason: `服务器证据预检请求超时：${timeoutMs}ms` };
    }
    return { ok: false, reason: `服务器证据预检请求失败：${error.message || error.constructor.name}` };
  }
  const bodyText = await response.text();
  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    payload = null;
  }
  if (!response.ok) {
    return { ok: false, reason: `服务器证据预检 HTTP ${response.status}` };
  }
  if (!payload || payload.ok !== true) {
    const failed = Array.isArray(payload?.checks)
      ? payload.checks.find((item) => item.status !== 'verified')
      : null;
    const fact = failed?.supports_fact ? `；事实=${failed.supports_fact}` : '';
    const source = failed?.source_url ? `；来源=${failed.source_url}` : '';
    const reason = failed?.reason || '服务器未通过证据预检。';
    return {
      ok: false,
      source_url: failed?.source_url,
      reason: `服务器证据预检失败${fact}${source}；${reason}`,
    };
  }
  return { ok: true };
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const parsedTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), parsedTimeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function validateEvidenceSemanticStrength(evidence) {
  const quote = evidence.quote_text || '';
  if (
    evidence.supports_fact === 'mainnet_status' &&
    (!isStrongMainnetStatusQuote(quote) || quote.trim() === '{% tab title="Mainnet" %}')
  ) {
    return { ok: false, reason: '主网状态证据摘录必须包含 Mainnet，或明确的已上线链/部署/合约上下文，不能只有页面标签。' };
  }
  if (evidence.supports_fact === 'network_params' && !/(Chain\s*ID|ChainID|RPC\s*(URL|Endpoint|Public Endpoint)|Block\s*Explorer|Explorer)/i.test(quote)) {
    return { ok: false, reason: '网络参数证据摘录必须包含 Chain ID/ChainID、RPC URL/Endpoint 或 Explorer。' };
  }
  return { ok: true };
}

function isStrongMainnetStatusQuote(quote) {
  const hasExplicitMainnet = /Mainnet/i.test(quote) &&
    /(Network Name|RPC URL|Block Explorer|deployment|deployed|contract|contracts|address|0x[a-f0-9]{8,})/i.test(quote);
  const hasLiveChainContext =
    /(currently available|available natively|built natively on|fully on-chain|deployed|contracts? are deployed|key smart contract|liquidity pool addresses|launch(?:ed)?\s+(?:took\s+place\s+)?on|token launch|go(?:es|ing|ne)?\s+live|live(?:\s+for\s+everyone)?\s+on)/i.test(quote) &&
    /(Ethereum|Solana|Hyperliquid|Arbitrum|Base|Optimism|Polygon|Mantle|TON|Ink|BNB|Avalanche|EVM|chain|network|contract|liquidity pool)/i.test(quote);
  const hasProductionFundsContext =
    /mainnet/i.test(quote) &&
    /(production environment|real funds|live trading UI)/i.test(quote);
  const hasPrimaryChainContext =
    /mainnet/i.test(quote) &&
    /(primary chain|canonical token|canonical chain|primary network)/i.test(quote);
  const hasOnchainSettlementContext =
    /(settled\s+on-chain|settled\s+onchain|on-chain\s+settlement|onchain\s+settlement|paid\s+in\s+usdc)/i.test(quote) &&
    /(Base|Ethereum|Solana|Arbitrum|Optimism|Polygon|Mantle|BNB|Avalanche|USDC|wallet)/i.test(quote);
  const hasTokenDistributionContext =
    /\b(first\s+)?airdrop\s+(?:of\s+\w+\s+tokens?\s+)?occurred\b/i.test(quote) ||
    /\btoken\s+(?:launch|distribution|claim|airdrop)\s+(?:occurred|took\s+place|went\s+live|is\s+live|launched)\b/i.test(quote) ||
    /\b(can\s+be|is|are)\s+traded\b/i.test(quote);
  const hasScheduledMainnetLaunch =
    /mainnet\s+launch/i.test(quote) &&
    /(\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{4}-\d{2}-\d{2}|UTC)/i.test(quote);
  const hasOfficialNetworkDetailsContext =
    /Network\s*Name/i.test(quote) &&
    /RPC\s*(URL|Endpoint|Public Endpoint)/i.test(quote) &&
    /Chain\s*ID|ChainID/i.test(quote) &&
    /Block\s*Explorer|Explorer/i.test(quote);
  return hasExplicitMainnet ||
    hasLiveChainContext ||
    hasProductionFundsContext ||
    hasPrimaryChainContext ||
    hasOnchainSettlementContext ||
    hasTokenDistributionContext ||
    hasScheduledMainnetLaunch ||
    hasOfficialNetworkDetailsContext;
}

function containsQuote(body, quote) {
  const normalizedQuote = normalizeWhitespace(quote);
  return normalizeWhitespace(body).includes(normalizedQuote) || htmlDecode(String(body || '')).includes(String(quote || ''));
}

function normalizeWhitespace(value) {
  return stripHtml(String(value || ''))
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+([.,;:!?])/g, '$1');
}

function stripHtml(value) {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(Number.parseInt(value, 16)))
    .replace(/&#([0-9]+);/g, (_, value) => String.fromCodePoint(Number.parseInt(value, 10)));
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

function selectRules(rawCandidates, requestedProject, reviews, runId) {
  if (requestedProject) {
    const key = normalizeName(requestedProject);
    const staticRules = Object.values(PROFILE_RULES).filter((rule) => rule.matchNames.includes(key));
    const dynamicReview = reviews.find((review) => review.run_id === runId && normalizeName(review.name || '') === key);
    const selectedRules = staticRules.length
      ? [...staticRules]
      : (dynamicReview ? [dynamicRuleFromReview(dynamicReview)] : [dynamicRuleFromCandidate({ name: requestedProject, source: 'requested_project' })]);
    for (const candidate of rawCandidates) {
      const name = normalizeName(candidate.name || '');
      if (!name || selectedRules.some((rule) => rule.matchNames.includes(name))) continue;
      const review = reviews.find((item) => item.run_id === runId && normalizeName(item.name || '') === name);
      selectedRules.push(review ? dynamicRuleFromReview(review) : dynamicRuleFromCandidate(candidate));
    }
    return {
      selectedRules,
      unmatchedCandidates: [],
    };
  }
  const selectedRules = [];
  for (const candidate of rawCandidates) {
    const name = normalizeName(candidate.name || '');
    const matched = Object.values(PROFILE_RULES).find((rule) => rule.matchNames.includes(name));
    if (matched) {
      if (!selectedRules.includes(matched)) selectedRules.push(matched);
      continue;
    }
    const dynamicReview = reviews.find((review) => review.run_id === runId && normalizeName(review.name || '') === name);
    if (dynamicReview) {
      selectedRules.push(dynamicRuleFromReview(dynamicReview));
    } else if (candidate.name) {
      selectedRules.push(dynamicRuleFromCandidate(candidate));
    }
  }
  return { selectedRules, unmatchedCandidates: [] };
}

function dynamicRuleFromReview(review) {
  const reviewName = String(review.name || '').trim();
  const canonicalProjectName = String(review.decision_json?.project_name || review.decision_json?.canonical_project_name || review.decision_json?.canonical_name || reviewName).trim();
  return {
    matchNames: [...new Set([normalizeName(reviewName), normalizeName(canonicalProjectName)].filter(Boolean))],
    candidate: {
      name: canonicalProjectName,
      source: review.source || 'local_ai_review',
      verification_method: 'local_agent_cross_source_review',
    },
  };
}

function dynamicRuleFromCandidate(candidate) {
  const candidateName = String(candidate.name || '').trim();
  return {
    matchNames: [normalizeName(candidateName)].filter(Boolean),
    candidate: {
      name: candidateName,
      source: candidate.source || 'local_candidate',
      verification_method: 'local_agent_cross_source_review',
    },
  };
}

function findReviewForRule(reviews, rule, runId) {
  return reviews.find((review) => review.run_id === runId && rule.matchNames.includes(normalizeName(review.name || '')));
}

function validateExplicitRejectedReview(review, runId) {
  const decision = review.decision_json || {};
  if (decision.decision !== 'rejected') return null;
  for (const key of ['name', 'provider', 'model', 'started_at', 'completed_at', 'degradation_status', 'run_id', 'decision_json']) {
    if (!Object.hasOwn(review, key)) return { ok: false, reason: `AI/智能体拒绝审核缺少字段：${key}` };
  }
  if (review.provider === 'disabled' || ['rules_only', 'failed'].includes(review.degradation_status)) {
    return { ok: false, reason: 'AI/智能体拒绝审核显示为禁用或失败降级。' };
  }
  if (review.run_id !== runId) return { ok: false, reason: 'AI/智能体拒绝审核 run_id 与当前运行不一致。' };
  const reason = String(decision.reason || '').trim();
  if (!reason) return { ok: false, reason: 'AI/智能体拒绝审核缺少 decision_json.reason。' };
  const rejectionRuleId = String(decision.rejection_rule_id || '').trim();
  if (!rejectionRuleId) return { ok: false, reason: 'AI/智能体拒绝审核缺少 decision_json.rejection_rule_id。' };
  const trackingDecision = String(decision.tracking_decision || '').trim();
  if (!['skip', 'stop', 'stop_tracking', 'archive'].includes(trackingDecision)) {
    return { ok: false, reason: 'AI/智能体拒绝审核 tracking_decision 必须是 skip、stop、stop_tracking 或 archive。' };
  }
  const evidence = Array.isArray(review.evidence) ? review.evidence : [];
  const hasIndependentEvidence = evidence.some((item) => {
    const sourceType = String(item.source_type || '').toLowerCase();
    return item.access_status === 'accessible' && VERIFIED_SOURCE_TYPES.has(sourceType);
  });
  if (!hasIndependentEvidence) {
    return {
      ok: false,
      reason: 'AI/智能体拒绝审核缺少可回读的非 X/非聚合站独立证据；不能把仅来自 X 或聚合站的候选批量包装成已审核拒绝。',
    };
  }
  return {
    ok: true,
    projectName: String(decision.project_name || decision.canonical_project_name || decision.canonical_name || review.name || '').trim(),
    rejectionRuleId,
    reason,
  };
}

function findRawCandidateForRule(rawCandidates, rule) {
  return rawCandidates.find((candidate) => rule.matchNames.includes(normalizeName(candidate.name || '')));
}

function buildAiReviewQueueItem({ runId, candidate, reason, detail }) {
  const evidence = Array.isArray(candidate.evidence) ? candidate.evidence : [];
  return {
    run_id: runId,
    name: candidate.name,
    source: candidate.source || 'unknown',
    status: 'needs_ai_review',
    reason,
    detail,
    discovery_evidence_urls: [...new Set(evidence.map((item) => item.source_url).filter(Boolean))],
    discovery_evidence: evidence.map((item) => ({
      source_url: item.source_url || null,
      quote_text: item.quote_text || null,
      source_type: item.source_type || null,
      supports_fact: item.supports_fact || null,
      access_status: item.access_status || null,
    })),
    required_checks: [
      '确认项目主体真实存在，优先使用官网、官方文档、官方博客、官方 GitHub 或可信项目数据库。',
      '确认当前生命周期是 testnet、mainnet、claim、ended 还是 stale，不能把已主网项目写成测试网。',
      '确认是否仍存在可执行机会：空投、测试网任务、积分、挖矿、激励、claim 窗口；过期或反撸风险高则拒绝。',
      '回读每条官方/可信证据的原文 quote_text，证据无法访问或摘录不存在则不得入库。',
      '输出 risk_level、current_score、tracking_decision、risk_flags，并说明继续跟踪或拒绝的理由。',
    ],
    required_output_contract: '在本运行目录 ai-review.json 的 reviews[] 写入审核结果；verified 必须包含 decision_json、evidence[]、provider/model/run_id，且 evidence 必须是 accessible 的白名单来源。',
  };
}

function dedupeAiReviewQueue(queue) {
  const seen = new Set();
  const result = [];
  for (const item of queue) {
    const key = normalizeName(item.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function validateReview(review, runId) {
  if (review.provider === 'disabled' || ['rules_only', 'failed'].includes(review.degradation_status)) {
    return { ok: false, reason: 'AI/智能体审核显示为禁用或失败降级。' };
  }
  for (const key of ['name', 'provider', 'model', 'started_at', 'completed_at', 'degradation_status', 'run_id', 'decision_json']) {
    if (!Object.hasOwn(review, key)) return { ok: false, reason: `AI/智能体审核缺少字段：${key}` };
  }
  if (review.run_id !== runId) return { ok: false, reason: 'AI/智能体审核 run_id 与当前运行不一致。' };
  const decision = review.decision_json || {};
  if (decision.decision !== 'verified') return { ok: false, reason: 'AI/智能体审核未给出 verified 决策。' };
  const canonicalProjectName = String(decision.project_name || decision.canonical_project_name || decision.canonical_name || '').trim();
  if (!canonicalProjectName && looksLikeCampaignTitle(review.name)) {
    return { ok: false, reason: 'AI/智能体审核候选名像活动标题，必须在 decision_json.project_name 写入项目本名，不能把活动标题当项目名。' };
  }
  if (canonicalProjectName && looksLikeCampaignTitle(canonicalProjectName)) {
    return { ok: false, reason: 'AI/智能体审核 project_name 仍像活动标题，必须写入加密项目本身的名称。' };
  }
  for (const key of ['lifecycle_stage', 'primary_chain', 'risk_level', 'current_score', 'score_status', 'tracking_decision', 'risk_flags', 'reason']) {
    if (decision[key] === undefined || decision[key] === null || decision[key] === '') {
      return { ok: false, reason: `AI/智能体审核 decision_json 缺少字段：${key}` };
    }
  }
  const evidence = Array.isArray(review.evidence) ? review.evidence : [];
  const facts = new Set(evidence.map((item) => item.supports_fact).filter(Boolean));
  const allowedLifecycleStages = new Set(['mainnet', 'testnet', 'prelaunch', 'unknown', 'archived']);
  const lifecycleStage = String(decision.lifecycle_stage || '').trim().toLowerCase();
  if (!allowedLifecycleStages.has(lifecycleStage)) {
    return { ok: false, reason: `AI/智能体审核 lifecycle_stage 非法：${decision.lifecycle_stage}。` };
  }
  if (!facts.has('project_exists')) return { ok: false, reason: 'AI/智能体审核 evidence 缺少 project_exists。' };
  if (![...LIFECYCLE_FACT_TYPES].some((fact) => facts.has(fact))) return { ok: false, reason: 'AI/智能体审核 evidence 缺少 mainnet_status、testnet_status 或 prelaunch_status。' };
  if (lifecycleStage !== 'prelaunch' && !facts.has('network_params') && !facts.has('chain_status')) return { ok: false, reason: 'AI/智能体审核 evidence 缺少 network_params 或 chain_status。' };
  if (!facts.has('risk_assessment')) return { ok: false, reason: 'AI/智能体审核 evidence 缺少 risk_assessment。' };
  if (![...ACTIONABLE_OPPORTUNITY_FACT_TYPES].some((fact) => facts.has(fact))) {
    return { ok: false, reason: 'AI/智能体审核 evidence 缺少空投、测试网任务、挖矿或激励证据。普通主网观察项目不能进入机会监控主列表。' };
  }
  if (lifecycleStage.includes('mainnet') && !facts.has('mainnet_status')) {
    return { ok: false, reason: 'AI/智能体审核 lifecycle_stage=mainnet 但 evidence 缺少 mainnet_status。' };
  }
  if (lifecycleStage.includes('testnet') && !facts.has('testnet_status')) {
    return { ok: false, reason: 'AI/智能体审核 lifecycle_stage=testnet 但 evidence 缺少 testnet_status。' };
  }
  for (const item of evidence) {
    for (const key of ['source_url', 'quote_text', 'source_type', 'supports_fact', 'access_status', 'claim']) {
      if (!item[key]) return { ok: false, reason: `AI/智能体审核 evidence 缺少字段：${key}` };
    }
    if (item.access_status !== 'accessible') {
      return { ok: false, reason: `AI/智能体审核 evidence access_status 不允许：${item.access_status}` };
    }
    if (!VERIFIED_SOURCE_TYPES.has(String(item.source_type).toLowerCase())) {
      return { ok: false, reason: `AI/智能体审核 evidence source_type 不允许：${item.source_type}` };
    }
    const urlCheck = validateEvidenceSourceUrl(item.source_url);
    if (!urlCheck.ok) return urlCheck;
  }
  return { ok: true };
}

function looksLikeCampaignTitle(value) {
  return /\b(testnet rewards program|rewards program|airdrop campaign|points campaign|incentive campaign|potential airdrop|point farming)\b/i.test(String(value || ''));
}

function validateEvidenceSourceUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: 'AI/智能体审核 evidence source_url 不是有效 URL。' };
  }
  if (!['https:', 'http:'].includes(url.protocol)) {
    return { ok: false, reason: `AI/智能体审核 evidence source_url 协议不允许：${url.protocol}` };
  }
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    isPrivateOrLocalIp(host)
  ) {
    return { ok: false, reason: `AI/智能体审核 evidence source_url 指向本机或内网：${host}` };
  }
  return { ok: true };
}

async function verifyPublicSourceUrl(value) {
  const syntaxCheck = validateEvidenceSourceUrl(value);
  if (!syntaxCheck.ok) return syntaxCheck;
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (isIP(host)) return { ok: true };
  let addresses;
  try {
    addresses = await lookup(host, { all: true });
  } catch (error) {
    return { ok: false, reason: `AI/智能体审核 evidence source_url DNS 解析失败：${error.message || error.constructor.name}` };
  }
  const blocked = addresses.find((item) => isPrivateOrLocalIp(item.address));
  if (blocked) {
    return { ok: false, reason: `AI/智能体审核 evidence source_url DNS 指向本机或内网：${blocked.address}` };
  }
  return { ok: true };
}

function isPrivateOrLocalIp(value) {
  const host = String(value || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) === 4) {
    return (
      host === '0.0.0.0' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    );
  }
  if (isIP(host) === 6) {
    return (
      host === '::' ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:')
    );
  }
  return false;
}

function buildReport({ runId, verified, rejected }) {
  const lines = [
    `# 本地项目画像核验报告 ${runId}`,
    '',
    `- 已生成 verified-input 数量：${verified.length}`,
    `- 已拒绝数量：${rejected.length}`,
    '',
    '## 已通过',
    '',
    ...(verified.length
      ? verified.map((candidate) => `- ${candidate.name}：${candidate.verification_audit.decision_json.reason}`)
      : ['- 无。']),
    '',
    '## 未通过',
    '',
    ...(rejected.length
      ? rejected.map((candidate) => `- ${candidate.name}：${candidate.rejection_rule_id}；${candidate.reason}`)
      : ['- 无。']),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

function buildAiReviewQueueMarkdown({ runId, queue }) {
  const lines = [
    `# AI 项目核验队列 ${runId}`,
    '',
    `- 待核验数量：${queue.length}`,
    '- 规则：本文件只说明待核验任务，不代表项目真实或值得入库。',
    '- 入库前必须回填同目录 `ai-review.json`，并通过官方/可信来源回读验证。',
    '',
  ];
  if (!queue.length) {
    lines.push('## 待核验', '', '- 无。', '');
    return `${lines.join('\n')}\n`;
  }
  for (const item of queue) {
    lines.push(
      `## ${item.name}`,
      '',
      `- 来源：${item.source}`,
      `- 状态：${item.status}`,
      `- 原因：${item.reason}`,
      `- 说明：${item.detail}`,
      `- 发现证据：${item.discovery_evidence_urls.length ? item.discovery_evidence_urls.join('，') : '无 URL，仅有候选名称。'}`,
      `- 输出契约：${item.required_output_contract}`,
      '',
      '### 必查项',
      '',
      ...item.required_checks.map((check) => `- ${check}`),
      '',
    );
  }
  return `${lines.join('\n')}\n`;
}

function omitNullish(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined));
}

function stableJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(', ')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}: ${stableJson(value[key])}`)
      .join(', ')}}`;
  }
  return JSON.stringify(value);
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase();
}

function slugify(value) {
  return normalizeName(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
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

function utcRunId() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--raw-candidates') options.rawCandidatesPath = argv[++index];
    if (arg === '--review-file') options.reviewPath = argv[++index];
    if (arg === '--project') options.project = argv[++index];
    if (arg === '--server-preflight-url') options.serverPreflightUrl = argv[++index];
    if (arg === '--server-preflight-token-env') options.serverPreflightToken = process.env[argv[++index]];
  }
  return options;
}

if (process.argv[1] && process.argv[1].endsWith('local-profile-enrichment.mjs')) {
  runLocalProfileEnrichment(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
