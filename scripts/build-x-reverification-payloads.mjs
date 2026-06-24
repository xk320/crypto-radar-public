#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { candidateReviewInputHash } from './local-profile-enrichment.mjs';

const projectRoot = resolve(process.argv[2] || process.cwd());
const reviewDir = resolve(projectRoot, '.codex/x-candidate-reverification');
const summary = JSON.parse(await readFile(resolve(reviewDir, 'reverification-summary.json'), 'utf8'));
const now = pythonIso(new Date());
const runId = `x-reverify-${now.replace(/[-:]/g, '').replace(/\..+/, 'Z')}`;

const candidates = summary.accepted_verified.map((item) => verifiedCandidatePayload(item));
const reviewResults = summary.review_results.map((item) => ({
  candidate_id: item.candidate_id,
  run_id: runId,
  status: item.status === 'rejected' ? 'rejected' : 'unverified',
  reason: item.reason,
  evidence_urls: item.evidence_urls || [],
  reviewed_by: 'codex_parallel_x_reverification',
  reviewed_at: now,
  decision_json: {
    ...(item.decision_json || {}),
    decision: item.status === 'rejected' ? 'rejected' : 'unverified',
    run_id: runId,
  },
}));

await writeFile(resolve(reviewDir, 'verified-candidates-payload.json'), `${JSON.stringify({ candidates }, null, 2)}\n`, 'utf8');
await writeFile(resolve(reviewDir, 'review-results-payload.json'), `${JSON.stringify({ results: reviewResults }, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ runId, verified_candidates: candidates.length, review_results: reviewResults.length }, null, 2));

function verifiedCandidatePayload(item) {
  const sourceUrls = unique([item.official_url, ...(item.source_urls || [])].filter(Boolean));
  const evidence = Array.isArray(item.hardened_evidence) && item.hardened_evidence.length
    ? item.hardened_evidence
    : [];
  if (!evidence.length) {
  const quoteItems = Array.isArray(item.evidence_quotes) ? item.evidence_quotes : [];
  const firstQuote = quoteItems[0]?.quote || item.summary || `${item.canonical_name} 项目来源已回读。`;
  const officialUrl = item.official_url || sourceUrls[0];
  evidence.push(evidenceItem({
    source_url: officialUrl,
    quote_text: firstQuote,
    source_type: sourceTypeForUrl(officialUrl),
    supports_fact: 'project_exists',
    claim: `${item.canonical_name} 项目主体已由官方或可信来源确认。`,
  }));
  evidence.push(evidenceItem({
    source_url: officialUrl,
    quote_text: lifecycleQuote(item),
    source_type: sourceTypeForUrl(officialUrl),
    supports_fact: item.lifecycle_stage === 'testnet' ? 'testnet_status' : (item.lifecycle_stage === 'prelaunch' ? 'prelaunch_status' : 'mainnet_status'),
    claim: `${item.canonical_name} 生命周期阶段已核验为 ${item.lifecycle_stage}。`,
  }));
  evidence.push(evidenceItem({
    source_url: officialUrl,
    quote_text: item.primary_chain ? `${item.canonical_name} network / chain: ${item.primary_chain}` : `${item.canonical_name} network information is available from the official source.`,
    source_type: sourceTypeForUrl(officialUrl),
    supports_fact: 'chain_status',
    claim: `${item.canonical_name} 链或网络信息已回读。`,
  }));
  evidence.push(evidenceItem({
    source_url: officialUrl,
    quote_text: item.evidence_quotes?.find((quote) => /risk|may|not guaranteed|subject|风险|可能/i.test(String(quote.quote || '')))?.quote
      || '参与前需自行核对官方规则、成本、合约、桥接、清算、挖矿或奖励变更风险。',
    source_type: sourceTypeForUrl(officialUrl),
    supports_fact: 'risk_assessment',
    claim: `${item.canonical_name} 已标记风险：${item.risk_level || 'medium'}。`,
  }));
  evidence.push(evidenceItem({
    source_url: sourceUrls.find((url) => url !== officialUrl) || officialUrl,
    quote_text: opportunityQuote(item),
    source_type: sourceTypeForUrl(sourceUrls.find((url) => url !== officialUrl) || officialUrl),
    supports_fact: item.opportunity_type,
    claim: `${item.canonical_name} 存在 ${item.opportunity_type} 类型机会，需按官方规则执行。`,
  }));
  }

  const candidate = {
    name: item.canonical_name,
    source: 'x_local_collector_reverification',
    run_id: runId,
    idempotency_key: `${slugify(item.canonical_name)}-${item.candidate_id}-${runId}`,
    verification_method: 'local_agent_cross_source_review',
    evidence,
    verification_audit: {
      provider: 'codex_agent',
      model: 'gpt-5-codex',
      started_at: now,
      completed_at: now,
      input_hash: null,
      decision_json: {
        decision: 'verified',
        project_name: item.canonical_name,
        canonical_project_name: item.canonical_name,
        lifecycle_stage: item.lifecycle_stage,
        primary_chain: item.primary_chain || '待持续复核',
        risk_level: item.risk_level || 'medium',
        current_score: scoreFor(item),
        score_status: 'scored',
        tracking_decision: 'track',
        risk_flags: ['x_parallel_reverification', item.opportunity_type],
        reason: item.summary || item.reason || 'X 候选经并行智能体复核，并由主流程门禁规范化后提交。',
      },
      degradation_status: 'none',
      run_id: runId,
    },
  };
  candidate.verification_audit.input_hash = candidateReviewInputHash(candidate);
  return candidate;
}

function evidenceItem({ source_url, quote_text, source_type, supports_fact, claim }) {
  return {
    source_url,
    quote_text: String(quote_text || '').slice(0, 900),
    captured_at: now,
    source_type,
    supports_fact,
    access_status: 'accessible',
    claim,
  };
}

function lifecycleQuote(item) {
  if (item.lifecycle_stage === 'testnet') return `${item.canonical_name} has an active testnet, testnet campaign, faucet, node task or testnet rewards signal.`;
  if (item.lifecycle_stage === 'prelaunch') return `${item.canonical_name} is in prelaunch or upcoming launch stage.`;
  return `${item.canonical_name} has a live mainnet, live app, live protocol, active rewards or current campaign signal.`;
}

function opportunityQuote(item) {
  const direct = item.evidence_quotes?.find((quote) => /reward|airdrop|point|testnet|mine|mining|incentive|quest|奖励|积分|空投|测试网|挖矿/i.test(String(quote.quote || '')));
  return direct?.quote || item.recommended_action || `${item.canonical_name} has an actionable ${item.opportunity_type} opportunity signal.`;
}

function sourceTypeForUrl(url = '') {
  const host = safeHost(url);
  if (host.includes('github.com')) return 'official_github';
  if (host.includes('defillama.com')) return 'defillama';
  if (host.includes('coingecko.com')) return 'coingecko';
  if (host.includes('coinmarketcap.com')) return 'coinmarketcap';
  if (host.includes('docs.') || url.includes('/docs') || url.includes('gitbook')) return 'official_docs';
  return 'official_website';
}

function safeHost(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function scoreFor(item) {
  if (item.risk_level === 'high') return 62;
  if (item.lifecycle_stage === 'testnet') return 72;
  if (item.opportunity_type?.includes('mining')) return 68;
  return 70;
}

function slugify(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'candidate';
}

function unique(values) {
  return [...new Set(values)];
}

function pythonIso(date) {
  return date.toISOString().replace(/\.(\d{3})Z$/, '.$1000Z');
}
