import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/production-acceptance-check.mjs')).href;
const {
  ACTIONABLE_OPPORTUNITY_FACT_TYPES,
  FORBIDDEN_PAGE_TEXT,
  REQUIRED_PROFILE_FACT_TYPES,
  computeDeploymentFingerprint,
  evaluateProjectProfile,
  evaluatePageText,
  runProductionAcceptanceCheck,
} = await import(moduleUrl);

test('rejects verified public project with only project existence evidence', () => {
  const result = evaluateProjectProfile({
    project: {
      slug: 'megaeth',
      canonical_name: 'MegaETH',
      verification_status: 'verified',
      freshness_status: 'fresh',
      primary_chain: null,
      category: 'unknown',
      current_score: null,
      risk_level: null,
      verified_at: '2026-06-22T10:00:00Z',
    },
    evidence: [
      { supports_fact: 'project_exists', claim_type: 'project_exists', source_url: 'https://www.megaeth.com/' },
    ],
    scores: [],
    analysisScores: [],
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.failures,
    [
      'primary_chain_missing',
      'category_unknown',
      'risk_level_missing',
      'score_missing',
      'missing_lifecycle_evidence',
      'missing_network_evidence',
      'missing_risk_evidence',
      'missing_actionable_opportunity_evidence',
      'score_components_missing',
      'analysis_components_missing',
    ],
  );
});

test('rejects public project whose canonical name looks like an opportunity campaign title', () => {
  const result = evaluateProjectProfile({
    project: {
      slug: 'casper-network-testnet-rewards-program',
      canonical_name: 'Casper Network Testnet Rewards Program',
      verification_status: 'verified',
      freshness_status: 'fresh',
      primary_chain: 'Casper Testnet',
      category: 'testnet',
      current_score: 76,
      risk_level: 'medium',
      verified_at: '2026-06-22T10:00:00Z',
    },
    evidence: [
      { supports_fact: 'project_exists', claim_type: 'project_exists' },
      { supports_fact: 'testnet_status', claim_type: 'testnet_status' },
      { supports_fact: 'chain_status', claim_type: 'chain_status' },
      { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
      { supports_fact: 'incentive_program', claim_type: 'incentive_program' },
    ],
    scores: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }],
    analysisScores: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }],
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('project_name_looks_like_campaign_title'));
});

test('accepts verified project with complete profile evidence and score components', () => {
  const result = evaluateProjectProfile({
    project: {
      slug: 'megaeth',
      canonical_name: 'MegaETH',
      verification_status: 'verified',
      freshness_status: 'fresh',
      primary_chain: 'Ethereum L2',
      category: 'mainnet',
      current_score: 72,
      risk_level: 'medium',
      verified_at: '2026-06-22T10:00:00Z',
    },
    evidence: [
      { supports_fact: 'project_exists', source_url: 'https://www.megaeth.com/' },
      { supports_fact: 'mainnet_status', source_url: 'https://docs.megaeth.com/user-guide/connect' },
      { supports_fact: 'network_params', source_url: 'https://docs.megaeth.com/user-guide/connect' },
      { supports_fact: 'risk_assessment', source_url: 'https://docs.megaeth.com/user-guide/connect' },
      { supports_fact: 'mining_reward', source_url: 'https://docs.megaeth.com/user-guide/rewards' },
    ],
    scores: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: '官方来源完整。' }],
    analysisScores: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: '官方来源完整。' }],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test('accepts prelaunch project with official status and incentive evidence before chain parameters exist', () => {
  const result = evaluateProjectProfile({
    project: {
      slug: 'offline-network',
      canonical_name: 'Offline Network',
      verification_status: 'verified',
      freshness_status: 'fresh',
      primary_chain: '未公布官方主链',
      category: 'prelaunch',
      current_score: 66,
      risk_level: 'high',
      verified_at: '2026-06-22T10:00:00Z',
    },
    evidence: [
      { supports_fact: 'project_exists', claim_type: 'project_exists', source_url: 'https://docs.example/' },
      { supports_fact: 'prelaunch_status', claim_type: 'prelaunch_status', source_url: 'https://docs.example/faq' },
      { supports_fact: 'incentive_program', claim_type: 'incentive_program', source_url: 'https://docs.example/faq' },
      { supports_fact: 'risk_assessment', claim_type: 'risk_assessment', source_url: 'https://docs.example/faq' },
    ],
    scores: [{ dimension: 'trust', score: 70, weight: 0.12, rationale: '官方来源完整。' }],
    analysisScores: [{ dimension: 'trust', score: 70, weight: 0.12, rationale: '官方来源完整。' }],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test('page text evaluator blocks production-hostile placeholders', () => {
  const result = evaluatePageText('/projects', `项目库 ${FORBIDDEN_PAGE_TEXT[0]} 未标注`);

  assert.equal(result.ok, false);
  assert.deepEqual(result.failures, [
    `forbidden_text:${FORBIDDEN_PAGE_TEXT[0]}`,
    'forbidden_text:未标注',
  ]);
});

test('production acceptance runner checks API, pages, evidence and scores', async () => {
  const calls = [];
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 10,
            candidate_id: 20,
            analysis_id: 30,
            slug: 'complete',
            canonical_name: 'Complete',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Ethereum L2',
            category: 'mainnet',
            current_score: 70,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: '20260622T120000Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'complete',
            project_name: 'Complete',
            opportunity_type: 'airdrop_claim',
            title: 'Complete verified opportunity',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'complete',
            project_name: 'Complete',
            opportunity_type: 'mining_reward',
            title: 'Complete mining reward',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'complete',
            project_name: 'Complete',
            opportunity_type: 'mining_reward',
            title: 'Complete mining reward',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
          }],
        });
      }
      if (String(url).endsWith('/api/projects/complete/evidence')) {
        return jsonResponse({
          items: [
            ...REQUIRED_PROFILE_FACT_TYPES.map((supports_fact) => ({ supports_fact, claim_type: supports_fact, source_url: `https://example.com/${supports_fact}` })),
            ...ACTIONABLE_OPPORTUNITY_FACT_TYPES.slice(0, 1).map((supports_fact) => ({ supports_fact, claim_type: supports_fact, source_url: `https://example.com/${supports_fact}` })),
          ],
        });
      }
      if (String(url).endsWith('/api/projects/complete/scores')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      if (String(url).endsWith('/api/projects/complete/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>项目库 Complete 空投领取 已验证通过</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.failures.length, 0);
  assert.ok(calls.includes('http://api.example/health'));
  assert.ok(calls.includes('http://api.example/api/projects/complete/evidence'));
  assert.ok(calls.includes('http://api.example/api/projects/complete/scores'));
  assert.ok(calls.includes('http://api.example/api/projects/complete/analysis'));
  assert.ok(calls.includes('http://web.example/radar'));
});

test('production acceptance runner fails when radar page misses a verified project shown by API', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 10,
            candidate_id: 20,
            analysis_id: 30,
            slug: 'casper-network',
            canonical_name: 'Casper Network',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Casper Testnet',
            category: 'testnet',
            current_score: 76,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: '20260622T120000Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'complete',
            project_name: 'Complete',
            opportunity_type: 'mining_reward',
            title: 'Complete mining reward',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
          }],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'testnet_status', claim_type: 'testnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: 'incentive_program', claim_type: 'incentive_program' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/scores') || String(url).endsWith('/api/projects/casper-network/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      if (String(url).endsWith('/radar')) return textResponse('<html>雷达首页 暂无已验证发现项目</html>');
      return textResponse('<html>项目库 Casper Network 已验证通过</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('page:/radar:project_missing:Casper Network'));
});

test('production acceptance runner fails when projects page misses opportunity source fields', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 10,
            candidate_id: 20,
            analysis_id: 30,
            slug: 'casper-network',
            canonical_name: 'Casper Network',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Casper Testnet',
            category: 'testnet',
            current_score: 76,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: '20260622T120000Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'casper-network',
            project_name: 'Casper Network',
            opportunity_type: 'mining_reward',
            title: 'Casper Network 测试网验证者奖励',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'testnet',
          }],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'testnet_status', claim_type: 'testnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: 'mining_reward', claim_type: 'mining_reward' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/scores') || String(url).endsWith('/api/projects/casper-network/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      if (String(url).endsWith('/projects')) {
        return textResponse('<html>机会项目库 Casper Network track</html>');
      }
      return textResponse('<html>Casper Network 挖矿奖励</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('page:/projects:opportunity_type_missing:挖矿奖励'));
});

test('production acceptance runner fails when opportunity API and project API are inconsistent', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 10,
            candidate_id: 20,
            analysis_id: 30,
            slug: 'casper-network',
            canonical_name: 'Casper Network',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Casper Testnet',
            category: 'testnet',
            current_score: 76,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: '20260622T120000Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'myriad',
            project_name: 'Myriad',
            opportunity_type: 'points_program',
            title: 'MYR Points',
            priority: 80,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
          }],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'testnet_status', claim_type: 'testnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: 'incentive_program', claim_type: 'incentive_program' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/scores') || String(url).endsWith('/api/projects/casper-network/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>Casper Network Myriad 已验证通过</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('opportunity_project_missing_in_projects:myriad'));
});

test('production acceptance runner fails when verified project has no opportunity card', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 10,
            candidate_id: 20,
            analysis_id: 30,
            slug: 'casper-network',
            canonical_name: 'Casper Network',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Casper Testnet',
            category: 'testnet',
            current_score: 76,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: '20260622T120000Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) return jsonResponse({ items: [] });
      if (String(url).endsWith('/api/projects/casper-network/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'testnet_status', claim_type: 'testnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: 'incentive_program', claim_type: 'incentive_program' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/casper-network/scores') || String(url).endsWith('/api/projects/casper-network/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>Casper Network 已验证通过</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('project_missing_in_opportunities:casper-network'));
});

test('production acceptance runner compares projects and opportunities across paginated API results', async () => {
  const projectRows = [
    {
      project_id: 10,
      candidate_id: 20,
      analysis_id: 30,
      slug: 'neura',
      canonical_name: 'Neura',
      verification_status: 'verified',
      freshness_status: 'fresh',
      primary_chain: 'Ankr Neura',
      category: 'mainnet',
      current_score: 72,
      risk_level: 'medium',
      verified_at: '2026-06-22T10:00:00Z',
      verification_run_id: '20260622T120000Z',
    },
    {
      project_id: 11,
      candidate_id: 21,
      analysis_id: 31,
      slug: 'fusionlayer',
      canonical_name: 'FusionLayer',
      verification_status: 'verified',
      freshness_status: 'fresh',
      primary_chain: 'FusionLayer EVM Layer-1',
      category: 'prelaunch',
      current_score: 68,
      risk_level: 'high',
      verified_at: '2026-06-22T11:00:00Z',
      verification_run_id: '20260622T120000Z',
    },
  ];
  const opportunityRows = [
    {
      project_slug: 'fusionlayer',
      project_name: 'FusionLayer',
      opportunity_type: 'mining_program',
      title: 'FusionLayer GPU mining',
      priority: 80,
      risk_level: 'high',
      confidence: 0.8,
      status: 'discovered',
      tracking_decision: 'watch',
      lifecycle_stage: 'prelaunch',
    },
    {
      project_slug: 'neura',
      project_name: 'Neura',
      opportunity_type: 'points_program',
      title: 'Neura points',
      priority: 75,
      risk_level: 'medium',
      confidence: 0.8,
      status: 'discovered',
      tracking_decision: 'track',
      lifecycle_stage: 'mainnet',
    },
  ];

  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      const value = String(url);
      if (value.endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (value === 'http://api.example/api/projects') return jsonResponse({ total: 2, items: [projectRows[0]] });
      if (value === 'http://api.example/api/projects?page=2&page_size=100') return jsonResponse({ total: 2, items: [projectRows[1]] });
      if (value === 'http://api.example/api/opportunities') return jsonResponse({ total: 2, items: [opportunityRows[0]] });
      if (value === 'http://api.example/api/opportunities?page=2&page_size=100') return jsonResponse({ total: 2, items: [opportunityRows[1]] });
      const project = projectRows.find((item) => value.includes(`/api/projects/${item.slug}/`));
      if (project && value.endsWith('/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: project.slug === 'fusionlayer' ? 'mainnet_status' : 'mainnet_status', claim_type: 'mainnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: project.slug === 'fusionlayer' ? 'mining_program' : 'points_program', claim_type: project.slug === 'fusionlayer' ? 'mining_program' : 'points_program' },
          ],
        });
      }
      if (project && (value.endsWith('/scores') || value.endsWith('/analysis'))) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>Neura FusionLayer 积分计划 挖矿计划 已验证通过</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.ok(!result.failures.includes('opportunity_project_missing_in_projects:neura'));
  assert.ok(!result.failures.includes('project_missing_in_opportunities:fusionlayer'));
});

test('production acceptance runner follows API page_size when loading later pages', async () => {
  const projectRows = Array.from({ length: 22 }, (_, index) => ({
    project_id: 100 + index,
    candidate_id: 200 + index,
    analysis_id: 300 + index,
    slug: index === 21 ? 'late-project' : `project-${index + 1}`,
    canonical_name: index === 21 ? 'Late Project' : `Project ${index + 1}`,
    verification_status: 'verified',
    freshness_status: 'fresh',
    primary_chain: 'Ethereum Mainnet',
    category: 'mainnet',
    current_score: 70,
    risk_level: 'medium',
    verified_at: '2026-06-22T10:00:00Z',
    verification_run_id: '20260622T120000Z',
  }));
  const opportunityRows = projectRows.map((project) => ({
    project_slug: project.slug,
    project_name: project.canonical_name,
    opportunity_type: project.slug === 'late-project' ? 'mining_program' : 'points_program',
    title: `${project.canonical_name} opportunity`,
    priority: 75,
    risk_level: project.risk_level,
    confidence: 0.8,
    status: 'discovered',
    tracking_decision: 'track',
    lifecycle_stage: 'mainnet',
  }));
  const calls = [];

  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      const value = String(url);
      calls.push(value);
      if (value.endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (value === 'http://api.example/api/projects') return jsonResponse({ page: 1, page_size: 20, total: 22, items: projectRows.slice(0, 20) });
      if (value === 'http://api.example/api/projects?page=2&page_size=20') return jsonResponse({ page: 2, page_size: 20, total: 22, items: projectRows.slice(20) });
      if (value === 'http://api.example/api/opportunities') return jsonResponse({ page: 1, page_size: 20, total: 22, items: opportunityRows.slice(0, 20) });
      if (value === 'http://api.example/api/opportunities?page=2&page_size=20') return jsonResponse({ page: 2, page_size: 20, total: 22, items: opportunityRows.slice(20) });
      const project = projectRows.find((item) => value.includes(`/api/projects/${item.slug}/`));
      if (project && value.endsWith('/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'mainnet_status', claim_type: 'mainnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: project.slug === 'late-project' ? 'mining_program' : 'points_program', claim_type: project.slug === 'late-project' ? 'mining_program' : 'points_program' },
          ],
        });
      }
      if (project && (value.endsWith('/scores') || value.endsWith('/analysis'))) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse(`<html>${projectRows.map((project) => project.canonical_name).join(' ')} 积分计划 挖矿计划 已验证通过</html>`);
    },
  });

  assert.equal(result.ok, true);
  assert.ok(calls.includes('http://api.example/api/projects?page=2&page_size=20'));
  assert.ok(calls.includes('http://api.example/api/opportunities?page=2&page_size=20'));
});

test('production acceptance runner fails when opportunities API fails even if radar page contains projects', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) return jsonResponse({ items: [] });
      if (String(url).endsWith('/api/opportunities')) return { ok: false, status: 500, text: async () => 'error' };
      return textResponse('<html>雷达首页 Casper Network</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('opportunities_api_failed:500'));
});

test('production acceptance runner fails when public pages show unverified local candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-acceptance-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'raw-candidates.json'), JSON.stringify({
    candidates: [
      { name: 'Polymarket', source: 'public_dropstab_activities' },
      { name: 'MegaETH', source: 'public_dropstab_activities' },
    ],
  }), 'utf8');
  await writeFile(join(runDir, 'ai-review-queue.json'), JSON.stringify({
    run_id: runId,
    candidates: [
      { name: 'Polymarket', status: 'needs_ai_review' },
      { name: 'MegaETH', status: 'needs_ai_review' },
    ],
  }), 'utf8');

  const result = await runProductionAcceptanceCheck({
    projectRoot: root,
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    latestRunDir: runDir,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) return jsonResponse({ items: [] });
      if (String(url).endsWith('/opportunities')) return textResponse('<html>机会分析 MegaETH</html>');
      if (String(url).endsWith('/projects')) return textResponse('<html>项目库 Polymarket</html>');
      return textResponse('<html>雷达首页</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('page:/projects:unverified_candidate_visible:Polymarket'));
  assert.ok(result.failures.includes('page:/opportunities:unverified_candidate_visible:MegaETH'));
});

test('production acceptance allows pending candidates only inside the project candidate queue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-acceptance-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'raw-candidates.json'), JSON.stringify({
    candidates: [{ name: 'Polymarket', source: 'public_dropstab_activities' }],
  }), 'utf8');
  await writeFile(join(runDir, 'ai-review-queue.json'), JSON.stringify({
    run_id: runId,
    candidates: [{ name: 'Polymarket', status: 'needs_ai_review' }],
  }), 'utf8');

  const result = await runProductionAcceptanceCheck({
    projectRoot: root,
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    latestRunDir: runDir,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) return jsonResponse({ items: [] });
      if (String(url).endsWith('/api/opportunities')) return jsonResponse({ items: [] });
      if (String(url).endsWith('/projects')) {
        return textResponse('<html><h2>发现候选队列</h2><table><tr><td>Polymarket</td><td>待 AI 核验</td><td>查看线索</td></tr></table></html>');
      }
      return textResponse('<html>雷达首页</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.ok(!result.failures.some((failure) => failure.includes('unverified_candidate_visible:Polymarket')));
});

test('production acceptance treats verified project source hosts as verified metadata aliases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-acceptance-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'raw-candidates.json'), JSON.stringify({
    candidates: [{ name: 'worm.wtf', source: 'public_dropstab_activities' }],
  }), 'utf8');
  await writeFile(join(runDir, 'ai-review-queue.json'), JSON.stringify({
    run_id: runId,
    candidates: [{ name: 'worm.wtf', status: 'needs_ai_review' }],
  }), 'utf8');

  const result = await runProductionAcceptanceCheck({
    projectRoot: root,
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    latestRunDir: runDir,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            slug: 'worm',
            canonical_name: 'Worm',
            verification_status: 'verified',
            tracking_decision: 'track',
            primary_chain: 'Solana',
            category: 'mainnet',
            evidence_count: 5,
            current_score: 66,
            risk_level: 'high',
            verified_at: '2026-06-22T10:00:00Z',
            source_url: 'https://docs.worm.wtf/',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{ project_slug: 'worm', project_name: 'Worm', opportunity_type: 'incentive_program' }],
        });
      }
      if (String(url).endsWith('/api/projects/worm/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'mainnet_status', claim_type: 'mainnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: 'incentive_program', claim_type: 'incentive_program' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/worm/scores') || String(url).endsWith('/api/projects/worm/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 66, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>机会项目库 Worm 激励计划 {"source_url":"https://docs.worm.wtf/"}</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.ok(!result.failures.some((failure) => failure.includes('unverified_candidate_visible:worm.wtf')));
});

test('production acceptance does not flag short chain names as unverified projects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-acceptance-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'raw-candidates.json'), JSON.stringify({
    candidates: [{ name: 'Base', source: 'public_dropstab_activities' }],
  }), 'utf8');
  await writeFile(join(runDir, 'ai-review-queue.json'), JSON.stringify({
    run_id: runId,
    candidates: [{ name: 'Base', status: 'needs_ai_review' }],
  }), 'utf8');

  const result = await runProductionAcceptanceCheck({
    projectRoot: root,
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    latestRunDir: runDir,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) return jsonResponse({ items: [] });
      if (String(url).endsWith('/api/opportunities')) return jsonResponse({ items: [] });
      return textResponse('<html>Mass Arbitrum/Base/Optimism/Polygon PoS</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.ok(!result.failures.some((failure) => failure.includes('unverified_candidate_visible:Base')));
});

test('production acceptance does not flag verified chain metadata as unverified project display', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-acceptance-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'raw-candidates.json'), JSON.stringify({
    candidates: [{ name: 'Solana', source: 'public_coingecko_trending' }],
  }), 'utf8');
  await writeFile(join(runDir, 'ai-review-queue.json'), JSON.stringify({
    run_id: runId,
    candidates: [{ name: 'Solana', status: 'needs_ai_review' }],
  }), 'utf8');

  const result = await runProductionAcceptanceCheck({
    projectRoot: root,
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    latestRunDir: runDir,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            slug: 'worm',
            canonical_name: 'Worm',
            verification_status: 'verified',
            tracking_decision: 'track',
            primary_chain: 'Solana',
            category: 'mainnet',
            evidence_count: 5,
            current_score: 66,
            risk_level: 'high',
            verified_at: '2026-06-22T10:00:00Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{ project_slug: 'worm', project_name: 'Worm', opportunity_type: 'incentive_program' }],
        });
      }
      if (String(url).endsWith('/api/projects/worm/evidence')) {
        return jsonResponse({
          items: [
            { supports_fact: 'project_exists', claim_type: 'project_exists' },
            { supports_fact: 'mainnet_status', claim_type: 'mainnet_status' },
            { supports_fact: 'chain_status', claim_type: 'chain_status' },
            { supports_fact: 'risk_assessment', claim_type: 'risk_assessment' },
            { supports_fact: 'incentive_program', claim_type: 'incentive_program' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/worm/scores') || String(url).endsWith('/api/projects/worm/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 66, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>机会项目库 Worm Solana 激励计划</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.ok(!result.failures.some((failure) => failure.includes('unverified_candidate_visible:Solana')));
});

test('production acceptance CLI can validate expected submissions from latest run server responses', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-acceptance-cli-'));
  const runId = '20260622T120000Z';
  const runDir = join(root, 'runs/local-discovery', runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'server-responses.json'), JSON.stringify({
    serverResponses: [{
      response: {
        decisions: [{
          project_name: 'Myriad',
          verification_status: 'verified',
          project_id: 10,
          candidate_id: 20,
          analysis_id: 30,
          run_id: runId,
        }],
      },
    }],
  }), 'utf8');
  const server = await startAcceptanceServer(async (req, res) => {
    if (req.url === '/health') return sendJson(res, { status: 'ok' });
    if (req.url === '/api/projects') return sendJson(res, { items: [] });
    if (req.url === '/api/opportunities') return sendJson(res, { items: [] });
    return sendText(res, '<html>空页面</html>');
  });

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const child = await runNode(
      process.execPath,
      [
        'scripts/production-acceptance-check.mjs',
        '--api-base-url',
        baseUrl,
        '--web-base-url',
        baseUrl,
        '--latest-run-dir',
        runDir,
        '--skip-deployment-fingerprint',
      ],
      { cwd: process.cwd() },
    );

    assert.notEqual(child.status, 0);
    assert.match(child.stdout, /expected_submission_record_missing:Myriad/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('production acceptance runner accepts expected submitted record by ids and run id', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    expectedSubmission: {
      serverResponses: [
        {
          response: {
            decisions: [
              {
                project_name: 'Complete',
                verification_status: 'verified',
                project_id: 10,
                candidate_id: 20,
                analysis_id: 30,
                run_id: '20260622T120000Z',
              },
            ],
          },
        },
      ],
    },
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 10,
            candidate_id: 20,
            analysis_id: 30,
            slug: 'complete',
            canonical_name: 'Complete',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Ethereum L2',
            category: 'mainnet',
            current_score: 70,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: '20260622T120000Z',
          }],
        });
      }
      if (String(url).endsWith('/api/opportunities')) {
        return jsonResponse({
          items: [{
            project_slug: 'complete',
            project_name: 'Complete',
            opportunity_type: 'mining_reward',
            title: 'Complete mining reward',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
          }],
        });
      }
      if (String(url).endsWith('/api/projects/complete/evidence')) {
        return jsonResponse({
          items: [
            ...REQUIRED_PROFILE_FACT_TYPES.map((supports_fact) => ({ supports_fact, claim_type: supports_fact, source_url: `https://example.com/${supports_fact}` })),
            { supports_fact: 'mining_reward', claim_type: 'mining_reward', source_url: 'https://example.com/mining_reward' },
          ],
        });
      }
      if (String(url).endsWith('/api/projects/complete/scores') || String(url).endsWith('/api/projects/complete/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>Complete 挖矿奖励 已验证通过</html>');
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test('production acceptance runner fails when expected submitted record is not visible by ids', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    expectedSubmission: {
      serverResponses: [
        {
          response: {
            accepted_count: 1,
            rejected_count: 0,
            decisions: [
              {
                project_name: 'New Project',
                verification_status: 'verified',
                project_id: 10,
                candidate_id: 20,
                analysis_id: 30,
                run_id: '20260622T120000Z',
              },
            ],
          },
        },
      ],
    },
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) {
        return jsonResponse({
          items: [{
            project_id: 99,
            candidate_id: 88,
            analysis_id: 77,
            slug: 'old-project',
            canonical_name: 'New Project',
            verification_status: 'verified',
            freshness_status: 'fresh',
            primary_chain: 'Ethereum L2',
            category: 'mainnet',
            current_score: 70,
            risk_level: 'medium',
            verified_at: '2026-06-22T10:00:00Z',
            verification_run_id: 'old-run',
          }],
        });
      }
      if (String(url).includes('/api/projects/old-project/evidence')) {
        return jsonResponse({
          items: [
            ...REQUIRED_PROFILE_FACT_TYPES.map((supports_fact) => ({ supports_fact })),
            { supports_fact: 'mining_reward' },
          ],
        });
      }
      if (String(url).includes('/api/projects/old-project/scores') || String(url).includes('/api/projects/old-project/analysis')) {
        return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
      }
      return textResponse('<html>Old Project 已验证通过</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('expected_submission_record_missing:New Project'));
});

test('production acceptance runner fails when expected submitted decision lacks persisted ids or run id', async () => {
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    expectedSubmission: {
      serverResponses: [
        {
          response: {
            accepted_count: 1,
            rejected_count: 0,
            decisions: [
              {
                project_name: 'New Project',
                verification_status: 'verified',
                project_id: 10,
                candidate_id: 20,
                analysis_id: null,
              },
            ],
          },
        },
      ],
    },
    fetchImpl: async (url) => {
      if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (String(url).endsWith('/api/projects')) return jsonResponse({ items: [] });
      return textResponse('<html>项目库</html>');
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('expected_submission_missing_record_ids_or_run_id:New Project'));
});

test('production acceptance runner fails when deployment fingerprint is missing', async () => {
  const root = await writeMinimalFingerprintProject();
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    projectRoot: root,
    requireDeploymentFingerprint: true,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/deployment.json')) return { ok: false, status: 404, text: async () => 'not found' };
      return completeProjectResponse(url);
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes('deployment_fingerprint_missing:404'));
});

test('production acceptance runner passes when deployed fingerprint matches local source fingerprint', async () => {
  const root = await writeMinimalFingerprintProject();
  const fingerprint = await computeDeploymentFingerprint(root);
  const result = await runProductionAcceptanceCheck({
    apiBaseUrl: 'http://api.example',
    webBaseUrl: 'http://web.example',
    projectRoot: root,
    requireDeploymentFingerprint: true,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/deployment.json')) {
        return jsonResponse({ fingerprint: fingerprint.fingerprint, file_count: fingerprint.files.length });
      }
      return completeProjectResponse(url);
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

async function writeMinimalFingerprintProject() {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-fingerprint-'));
  await mkdir(join(root, 'apps/web/src/app'), { recursive: true });
  await mkdir(join(root, 'services/api/app'), { recursive: true });
  await mkdir(join(root, 'scripts'), { recursive: true });
  await mkdir(join(root, 'infra/deploy'), { recursive: true });
  await writeFile(join(root, 'package.json'), '{"name":"test"}\n', 'utf8');
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 1\n', 'utf8');
  await writeFile(join(root, 'apps/web/src/app/page.tsx'), 'export default function Page() { return null; }\n', 'utf8');
  await writeFile(join(root, 'services/api/app/main.py'), 'app = None\n', 'utf8');
  await writeFile(join(root, 'scripts/example.mjs'), 'export const ok = true;\n', 'utf8');
  await writeFile(join(root, 'infra/deploy/deploy-local.sh'), '#!/usr/bin/env bash\n', 'utf8');
  return root;
}

async function completeProjectResponse(url) {
  if (String(url).endsWith('/health')) return jsonResponse({ status: 'ok' });
  if (String(url).endsWith('/api/projects')) {
    return jsonResponse({
      items: [{
        project_id: 10,
        candidate_id: 20,
        analysis_id: 30,
        slug: 'complete',
        canonical_name: 'Complete',
        verification_status: 'verified',
        freshness_status: 'fresh',
        primary_chain: 'Ethereum L2',
        category: 'mainnet',
        current_score: 70,
        risk_level: 'medium',
        verified_at: '2026-06-22T10:00:00Z',
        verification_run_id: '20260622T120000Z',
      }],
    });
  }
  if (String(url).endsWith('/api/opportunities')) {
    return jsonResponse({
      items: [{
        project_slug: 'complete',
        project_name: 'Complete',
        opportunity_type: 'mining_reward',
        title: 'Complete mining reward',
        priority: 90,
        risk_level: 'medium',
        confidence: 0.8,
        status: 'discovered',
        tracking_decision: 'track',
        lifecycle_stage: 'mainnet',
      }],
    });
  }
  if (String(url).endsWith('/api/projects/complete/evidence')) {
    return jsonResponse({
      items: [
        ...REQUIRED_PROFILE_FACT_TYPES.map((supports_fact) => ({ supports_fact, claim_type: supports_fact, source_url: `https://example.com/${supports_fact}` })),
        { supports_fact: 'mining_reward', claim_type: 'mining_reward', source_url: 'https://example.com/mining_reward' },
      ],
    });
  }
  if (String(url).endsWith('/api/projects/complete/scores') || String(url).endsWith('/api/projects/complete/analysis')) {
    return jsonResponse({ items: [{ dimension: 'trust', score: 80, weight: 0.12, rationale: 'ok' }] });
  }
  return textResponse('<html>Complete 挖矿奖励 已验证通过</html>');
}

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  };
}

function textResponse(payload) {
  return {
    ok: true,
    status: 200,
    text: async () => payload,
  };
}

async function startAcceptanceServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function runNode(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function sendJson(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function sendText(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(payload);
}
