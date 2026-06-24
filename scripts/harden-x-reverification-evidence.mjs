#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';

const projectRoot = resolve(process.argv[2] || process.cwd());
const reviewDir = resolve(projectRoot, '.codex/x-candidate-reverification');
const summaryPath = resolve(reviewDir, 'reverification-summary.json');
const summary = JSON.parse(await readFile(summaryPath, 'utf8'));
const now = pythonIso(new Date());

const reviewItems = await mapLimit(summary.accepted_verified || [], 8, async (item) => {
  const result = await hardenItem(item);
  if (result.ok) {
    return {
      status: 'verified',
      item: {
      ...item,
      source_urls: result.sourceUrls,
      official_url: result.officialUrl,
      hardened_evidence: result.evidence,
      },
    };
  }
  const reason = `证据固化失败：${result.reason}`;
  return { status: 'unverified', item, reason };
});

const hardened = reviewItems.filter((item) => item.status === 'verified').map((item) => item.item);
const downgraded = [
  ...(summary.downgraded || []),
  ...reviewItems.filter((item) => item.status !== 'verified').map((item) => ({ ...item.item, downgraded_reason: item.reason })),
];
const reviewResults = [
  ...(summary.review_results || []),
  ...reviewItems.filter((item) => item.status !== 'verified').map((item) => reviewResult(item.item, item.reason)),
];

const output = {
  ...summary,
  hardened_at: now,
  accepted_verified_count: hardened.length,
  downgraded_count: downgraded.length,
  review_result_count: reviewResults.filter((item) => item.candidate_id).length,
  accepted_verified: hardened,
  downgraded,
  review_results: reviewResults.filter((item) => item.candidate_id),
};

await writeFile(summaryPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  hardened_at: now,
  accepted_verified_count: output.accepted_verified_count,
  downgraded_count: output.downgraded_count,
  review_result_count: output.review_result_count,
}, null, 2));

async function hardenItem(item) {
  const pages = (await Promise.all(
    nonXUrls([item.official_url, ...(item.source_urls || [])]).slice(0, 4).map((url) => fetchPage(url)),
  )).filter((page) => page.ok);
  if (!pages.length) return { ok: false, reason: '没有可回读的非 X 公开来源。' };

  const project = findFirstSnippet(pages, projectPatterns(item));
  if (!project) return { ok: false, reason: '非 X 来源正文未匹配到项目身份片段。' };

  const lifecycleFact = lifecycleFactFor(item.lifecycle_stage);
  const lifecycle = lifecycleFact ? findFirstSnippet(pages, lifecyclePatterns(item.lifecycle_stage)) : null;
  if (lifecycleFact && !lifecycle) return { ok: false, reason: `非 X 来源正文未匹配到 ${item.lifecycle_stage} 阶段片段。` };

  const opportunity = findFirstSnippet(pages, opportunityPatterns(item.opportunity_type));
  if (!opportunity) return { ok: false, reason: `非 X 来源正文未匹配到 ${item.opportunity_type} 机会片段。` };

  const evidence = [
    evidenceItem({
      source_url: project.url,
      quote_text: project.quote,
      source_type: sourceTypeForUrl(project.url),
      supports_fact: 'project_exists',
      claim: item.summary || `${item.canonical_name} 项目主体由公开来源确认。`,
    }),
    lifecycleFact
      ? evidenceItem({
          source_url: lifecycle.url,
          quote_text: lifecycle.quote,
          source_type: sourceTypeForUrl(lifecycle.url),
          supports_fact: lifecycleFact,
          claim: `${item.canonical_name} 当前阶段核验为 ${item.lifecycle_stage}。`,
        })
      : null,
    evidenceItem({
      source_url: opportunity.url,
      quote_text: opportunity.quote,
      source_type: sourceTypeForUrl(opportunity.url),
      supports_fact: item.opportunity_type,
      claim: `${item.canonical_name} 存在 ${item.opportunity_type} 机会信号。`,
    }),
  ].filter(Boolean);

  return {
    ok: true,
    officialUrl: project.url,
    sourceUrls: unique([project.url, lifecycle?.url, opportunity.url, ...pages.map((page) => page.url)].filter(Boolean)),
    evidence,
  };
}

async function fetchPage(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'CryptoRadarEvidenceHardener/1.0 (+source verification)',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.8,*/*;q=0.5',
      },
    });
    const finalUrl = response.url || url;
    if (!response.ok || isXUrl(finalUrl)) return { ok: false, url: finalUrl, reason: `HTTP ${response.status}` };
    const body = await response.text();
    const text = compactReadableText(body);
    if (text.length < 40) return { ok: false, url: finalUrl, reason: '正文过短。' };
    return { ok: true, url: finalUrl, text };
  } catch (error) {
    return { ok: false, url, reason: String(error?.message || error) };
  } finally {
    clearTimeout(timeout);
  }
}

function findFirstSnippet(pages, patterns) {
  for (const page of pages) {
    for (const pattern of patterns) {
      const match = pattern.exec(page.text);
      pattern.lastIndex = 0;
      if (!match) continue;
      return { url: page.url, quote: snippetAt(page.text, match.index, match[0].length) };
    }
  }
  return null;
}

function snippetAt(text, index, length) {
  const start = Math.max(0, index - 120);
  const end = Math.min(text.length, index + Math.max(length, 1) + 180);
  return text.slice(start, end).replace(/^\S{0,30}\s/, '').replace(/\s\S{0,30}$/, '').trim();
}

function projectPatterns(item) {
  const words = String(item.canonical_name || item.raw_name || '')
    .split(/[^a-z0-9]+/i)
    .filter((word) => word.length >= 3)
    .slice(0, 3);
  const escapedName = escapeRegExp(String(item.canonical_name || item.raw_name || '').replace(/\s+/g, ' ').trim());
  return [
    escapedName ? new RegExp(escapedName.replace(/\\ /g, '\\s+'), 'i') : null,
    ...words.map((word) => new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i')),
  ].filter(Boolean);
}

function lifecycleFactFor(stage) {
  if (stage === 'testnet') return 'testnet_status';
  if (stage === 'mainnet') return 'mainnet_status';
  return null;
}

function lifecyclePatterns(stage) {
  if (stage === 'testnet') return [/testnet/i, /测试网/i, /faucet/i, /devnet/i, /incentivized/i];
  if (stage === 'mainnet') return [/mainnet/i, /主网/i, /\blive\b/i, /launched/i, /protocol/i];
  return [];
}

function opportunityPatterns(type) {
  const patterns = {
    airdrop_claim: [/airdrop/i, /claim/i, /空投/i, /领取/i],
    airdrop_program: [/airdrop/i, /空投/i],
    testnet_task: [/testnet/i, /quest/i, /task/i, /faucet/i, /测试网/i, /任务/i],
    incentive_program: [/incentive/i, /reward/i, /rewards/i, /campaign/i, /激励/i, /奖励/i],
    points_program: [/points/i, /积分/i],
    mining_reward: [/mining/i, /miner/i, /block reward/i, /pow/i, /挖矿/i],
    mining_program: [/mining/i, /mineable/i, /miner/i, /pow/i, /挖矿/i],
    campaign_window: [/campaign/i, /event/i, /活动/i],
  };
  return patterns[type] || [/reward/i, /points/i, /testnet/i, /mining/i, /airdrop/i];
}

function evidenceItem({ source_url, quote_text, source_type, supports_fact, claim }) {
  return {
    source_url,
    quote_text,
    captured_at: now,
    source_type,
    supports_fact,
    access_status: 'accessible',
    claim,
  };
}

function reviewResult(item, reason) {
  return {
    candidate_id: item.candidate_id,
    raw_name: item.raw_name,
    candidate_url: item.candidate_url,
    status: 'unverified',
    reason,
    evidence_urls: [item.candidate_url, item.official_url, ...(item.source_urls || [])].filter(Boolean),
    reviewed_by: 'codex_parallel_x_reverification',
    reviewed_at: now,
    decision_json: {
      decision: 'unverified',
      tracking_decision: 'watch',
      reason,
    },
  };
}

function nonXUrls(values) {
  return unique(values.filter((url) => /^https?:\/\//i.test(String(url)) && !isXUrl(url)));
}

function isXUrl(url = '') {
  const host = safeHost(url);
  return host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com');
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

function compactReadableText(value) {
  return String(value || '')
    .replace(/<script\b[^>]*>.*?<\/script>/gis, ' ')
    .replace(/<style\b[^>]*>.*?<\/style>/gis, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unique(values) {
  return [...new Set(values)];
}

function pythonIso(date) {
  return date.toISOString().replace(/\.(\d{3})Z$/, '.$1000Z');
}

async function mapLimit(values, limit, worker) {
  const results = new Array(values.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(values[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}
