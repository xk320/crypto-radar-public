#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';

const projectRoot = resolve(process.argv[2] || process.cwd());
const reviewDir = resolve(projectRoot, '.codex/x-candidate-reverification');
const lifecycleMap = new Map([
  ['mainnet', 'mainnet'],
  ['mainnet_rewards', 'mainnet'],
  ['private_mainnet', 'mainnet'],
  ['prototype_mainnet', 'mainnet'],
  ['live_app', 'mainnet'],
  ['live_points', 'mainnet'],
  ['live_rewards', 'mainnet'],
  ['live_campaign', 'mainnet'],
  ['testnet', 'testnet'],
  ['testnet_campaign', 'testnet'],
  ['beta_test', 'testnet'],
  ['mainnet_or_testnet_quest', 'unknown'],
  ['prelaunch', 'prelaunch'],
  ['unknown', 'unknown'],
]);
const opportunityMap = new Map([
  ['airdrop_claim', 'airdrop_claim'],
  ['airdrop_program', 'airdrop_program'],
  ['testnet_task', 'testnet_task'],
  ['incentive_program', 'incentive_program'],
  ['points_program', 'points_program'],
  ['mining_reward', 'mining_reward'],
  ['mining_program', 'mining_program'],
  ['liquidity_mining', 'incentive_program'],
  ['campaign_window', 'campaign_window'],
]);

const existingProjects = await loadExistingProjects();
const all = [];
for (const batch of [1, 2, 3, 4]) {
  const path = resolve(reviewDir, `batch-${batch}-review.json`);
  try {
    const payload = JSON.parse(await readFile(path, 'utf8'));
    for (const status of ['verified', 'needs_manual_followup', 'unverified', 'rejected']) {
      for (const item of payload[status] || []) {
        all.push({ ...item, batch, status });
      }
    }
  } catch (error) {
    all.push({ batch, status: 'missing_batch_result', reason: String(error.message || error) });
  }
}

const seenCanonical = new Set();
const acceptedVerified = [];
const downgraded = [];
const reviewResults = [];

for (const item of all) {
  if (item.status !== 'verified') {
    reviewResults.push(reviewResult(item, item.status === 'rejected' ? 'rejected' : 'unverified'));
    continue;
  }
  const normalized = normalizeName(item.canonical_name || item.raw_name);
  const lifecycle = lifecycleMap.get(String(item.lifecycle_stage || '').toLowerCase());
  const opportunityType = opportunityMap.get(String(item.opportunity_type || '').toLowerCase());
  const duplicateProject = existingProjects.get(normalized);
  const hasSources = Array.isArray(item.source_urls) && item.source_urls.some((url) => /^https?:\/\//i.test(String(url)));
  const hasQuotes = Array.isArray(item.evidence_quotes) && item.evidence_quotes.length > 0;
  const duplicateInBatch = seenCanonical.has(normalized);

  if (!lifecycle || !opportunityType || !hasSources || !hasQuotes) {
    downgraded.push({ ...item, downgraded_reason: '字段不符合生产入库门禁或缺少来源/证据摘录。' });
    reviewResults.push(reviewResult(item, 'unverified', '字段不符合生产入库门禁或缺少来源/证据摘录，保留为未验证候选。'));
    continue;
  }
  if (duplicateProject) {
    downgraded.push({ ...item, matched_project_id: duplicateProject.id, matched_project_slug: duplicateProject.slug, downgraded_reason: '已存在已验证项目，候选只关联/备注，不重复创建项目。' });
    reviewResults.push(reviewResult(item, 'unverified', `已存在已验证项目 ${duplicateProject.canonical_name}，本候选不重复入库。`));
    continue;
  }
  if (duplicateInBatch) {
    downgraded.push({ ...item, downgraded_reason: '同轮复核内重复项目，保留第一条。' });
    reviewResults.push(reviewResult(item, 'unverified', '同轮复核内重复项目，保留第一条，当前候选不重复入库。'));
    continue;
  }

  seenCanonical.add(normalized);
  acceptedVerified.push({
    ...item,
    lifecycle_stage: lifecycle,
    opportunity_type: opportunityType,
  });
}

const result = {
  generated_at: new Date().toISOString(),
  total_review_items: all.filter((item) => item.candidate_id).length,
  accepted_verified_count: acceptedVerified.length,
  downgraded_count: downgraded.length,
  review_result_count: reviewResults.filter((item) => item.candidate_id).length,
  accepted_verified: acceptedVerified,
  downgraded,
  review_results: reviewResults.filter((item) => item.candidate_id),
  missing_batches: all.filter((item) => item.status === 'missing_batch_result'),
};

await writeFile(resolve(reviewDir, 'reverification-summary.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  total_review_items: result.total_review_items,
  accepted_verified_count: result.accepted_verified_count,
  downgraded_count: result.downgraded_count,
  review_result_count: result.review_result_count,
  missing_batches: result.missing_batches.map((item) => item.batch),
}, null, 2));

async function loadExistingProjects() {
  const path = '/tmp/existing-projects.tsv';
  const text = await readFile(path, 'utf8').catch(() => '');
  const lines = text.trim().split('\n').filter(Boolean);
  const headers = lines.shift()?.split('\t') || [];
  const map = new Map();
  for (const line of lines) {
    const values = line.split('\t');
    const row = Object.fromEntries(headers.map((key, index) => [key, values[index] || null]));
    if (row.canonical_name) map.set(normalizeName(row.canonical_name), row);
  }
  return map;
}

function reviewResult(item, status, reason) {
  return {
    candidate_id: item.candidate_id,
    raw_name: item.raw_name,
    candidate_url: item.candidate_url,
    status: status === 'rejected' ? 'rejected' : 'unverified',
    reason: reason || item.reason || 'X 线索经复核后未达到正式项目入库门禁。',
    evidence_urls: [item.candidate_url, ...(item.source_urls || [])].filter(Boolean),
    reviewed_by: 'codex_parallel_x_reverification',
    reviewed_at: new Date().toISOString(),
    decision_json: {
      decision: status === 'rejected' ? 'rejected' : 'unverified',
      tracking_decision: 'watch',
      reason: reason || item.reason || '未达到入库门禁。',
    },
  };
}

function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
