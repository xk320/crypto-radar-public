#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeDeploymentFingerprint } from './deployment-fingerprint.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export { computeDeploymentFingerprint };

export const REQUIRED_PROFILE_FACT_TYPES = [
  'project_exists',
  'mainnet_status',
  'network_params',
  'risk_assessment',
];

export const ACTIONABLE_OPPORTUNITY_FACT_TYPES = [
  'airdrop_claim',
  'airdrop_program',
  'testnet_task',
  'incentive_program',
  'points_program',
  'mining_reward',
  'mining_program',
  'campaign_window',
];

export const LIFECYCLE_FACT_TYPES = [
  'mainnet_status',
  'testnet_status',
  'prelaunch_status',
];

export const FORBIDDEN_PAGE_TEXT = [
  '公开信息，无需登录',
  '保存需登录',
  '风险提示',
  '暂无已验证证据',
  '公开边界',
  '评分说明',
  '保存的视图',
  '不构成收益承诺',
  '未标注',
  '未评估',
  'unknown',
  'Example Project',
  'sample',
  'demo',
  'mock',
];

const PAGE_PATHS = ['/radar', '/projects', '/candidates', '/opportunities', '/insights', '/analyze'];

export function evaluateProjectProfile({ project, evidence = [], scores = [], analysisScores = [] }) {
  const failures = [];
  const factTypes = new Set(
    evidence.flatMap((item) => [item.supports_fact, item.claim_type, item.evidence_type]).filter(Boolean),
  );

  if (!project.primary_chain) failures.push('primary_chain_missing');
  if (!project.category || project.category === 'unknown') failures.push('category_unknown');
  if (!project.risk_level) failures.push('risk_level_missing');
  if (project.current_score === null || project.current_score === undefined) failures.push('score_missing');
  if (project.verification_status !== 'verified') failures.push('verification_status_not_verified');
  if (project.freshness_status && project.freshness_status !== 'fresh') failures.push(`freshness_status_${project.freshness_status}`);
  if (!project.verified_at) failures.push('verified_at_missing');
  if (looksLikeCampaignTitle(project.canonical_name)) failures.push('project_name_looks_like_campaign_title');

  if (!factTypes.has('project_exists')) failures.push('missing_project_exists_evidence');
  const category = String(project.category || '').toLowerCase();
  if (!LIFECYCLE_FACT_TYPES.some((fact) => factTypes.has(fact))) failures.push('missing_lifecycle_evidence');
  if (category !== 'prelaunch' && !factTypes.has('network_params') && !factTypes.has('chain_status')) failures.push('missing_network_evidence');
  if (!factTypes.has('risk_assessment')) failures.push('missing_risk_evidence');
  if (!ACTIONABLE_OPPORTUNITY_FACT_TYPES.some((fact) => factTypes.has(fact))) failures.push('missing_actionable_opportunity_evidence');
  if (!scores.length) failures.push('score_components_missing');
  if (!analysisScores.length) failures.push('analysis_components_missing');

  return {
    slug: project.slug,
    name: project.canonical_name,
    ok: failures.length === 0,
    failures,
  };
}

function looksLikeCampaignTitle(value) {
  return /\b(testnet rewards program|rewards program|airdrop campaign|points campaign|incentive campaign)\b/i.test(String(value || ''));
}

export function evaluatePageText(path, text) {
  const failures = [];
  for (const forbidden of FORBIDDEN_PAGE_TEXT) {
    if (text.includes(forbidden)) {
      failures.push(`forbidden_text:${forbidden}`);
    }
  }
  if (text.includes('>-<') || text.includes('>-</')) {
    failures.push('forbidden_text:bare_dash');
  }
  return { path, ok: failures.length === 0, failures };
}

export async function runProductionAcceptanceCheck(options = {}) {
  const apiBaseUrl = (options.apiBaseUrl || process.env.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
  const webBaseUrl = (options.webBaseUrl || process.env.CRYPTO_RADAR_WEB_BASE_URL || 'http://YOUR_SERVER_IP:3000').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl || fetch;
  const requireDeploymentFingerprint = options.requireDeploymentFingerprint ?? !options.fetchImpl;
  const failures = [];
  const expectedSubmission = options.expectedSubmission || await loadExpectedSubmission(options.latestRunDir);
  const details = {
    apiBaseUrl,
    webBaseUrl,
    health: null,
    deployment: null,
    projects: [],
    opportunities: [],
    pages: [],
  };

  const health = await fetchJson(fetchImpl, `${apiBaseUrl}/health`);
  details.health = health.body;
  if (!health.ok || health.body?.status !== 'ok') {
    failures.push(`health_failed:${health.status}`);
  }

  if (requireDeploymentFingerprint) {
    const localFingerprint = await computeDeploymentFingerprint(options.projectRoot || PROJECT_ROOT);
    const deployedFingerprint = await fetchJson(fetchImpl, `${webBaseUrl}/deployment.json`);
    details.deployment = {
      local: {
        fingerprint: localFingerprint.fingerprint,
        file_count: localFingerprint.files.length,
      },
      deployed: deployedFingerprint.body,
    };
    if (!deployedFingerprint.ok || !deployedFingerprint.body?.fingerprint) {
      failures.push(`deployment_fingerprint_missing:${deployedFingerprint.status}`);
    } else if (deployedFingerprint.body.fingerprint !== localFingerprint.fingerprint) {
      failures.push('deployment_fingerprint_mismatch');
    }
  }

  const projectsResponse = await fetchPaginatedJson(fetchImpl, `${apiBaseUrl}/api/projects`);
  if (!projectsResponse.ok) {
    failures.push(`projects_api_failed:${projectsResponse.status}`);
  }
  const projects = Array.isArray(projectsResponse.body?.items) ? projectsResponse.body.items : [];
  const projectSlugs = new Set(projects.map((project) => project.slug).filter(Boolean));
  const verifiedProjectNames = new Set(projects.map((project) => normalizeName(project.canonical_name || project.name || project.slug)).filter(Boolean));

  const opportunitiesResponse = await fetchPaginatedJson(fetchImpl, `${apiBaseUrl}/api/opportunities`);
  if (!opportunitiesResponse.ok) {
    failures.push(`opportunities_api_failed:${opportunitiesResponse.status}`);
  }
  const opportunities = Array.isArray(opportunitiesResponse.body?.items) ? opportunitiesResponse.body.items : [];
  const opportunityProjectSlugs = new Set(opportunities.map((opportunity) => opportunity.project_slug).filter(Boolean));
  details.opportunities = opportunities.map((opportunity) => ({
    project_slug: opportunity.project_slug,
    project_name: opportunity.project_name,
    title: opportunity.title,
  }));
  for (const opportunity of opportunities) {
    if (opportunity.project_slug && !projectSlugs.has(opportunity.project_slug)) {
      failures.push(`opportunity_project_missing_in_projects:${opportunity.project_slug}`);
    }
  }
  for (const project of projects) {
    if (project.slug && !opportunityProjectSlugs.has(project.slug)) {
      failures.push(`project_missing_in_opportunities:${project.slug}`);
    }
  }

  const unverifiedCandidateNames = (await collectUnverifiedCandidateNames(options.latestRunDir))
    .filter((name) => !verifiedProjectNames.has(normalizeName(name)));
  details.unverifiedCandidateNames = unverifiedCandidateNames;
  details.projects = [];
  const expectedSubmittedProjects = expectedProjectDecisions(expectedSubmission);
  for (const failure of expectedSubmittedProjects.failures) {
    failures.push(failure);
  }
  if (expectedSubmittedProjects.decisions.length) {
    details.expectedSubmittedProjects = expectedSubmittedProjects.decisions;
    for (const decision of expectedSubmittedProjects.decisions) {
      const matched = projects.find((project) =>
        Number(project.project_id) === Number(decision.project_id) &&
        Number(project.candidate_id) === Number(decision.candidate_id) &&
        Number(project.analysis_id) === Number(decision.analysis_id),
      );
      if (!matched) {
        failures.push(`expected_submission_record_missing:${decision.project_name}`);
        continue;
      }
      if (normalizeName(matched.canonical_name || matched.name || matched.slug) !== normalizeName(decision.project_name)) {
        failures.push(`expected_submission_project_name_mismatch:${decision.project_name}`);
      }
      if (decision.run_id && matched.verification_run_id !== decision.run_id) {
        failures.push(`expected_submission_run_id_mismatch:${decision.project_name}`);
      }
    }
  }

  for (const project of projects) {
    const evidenceResponse = await fetchJson(fetchImpl, `${apiBaseUrl}/api/projects/${project.slug}/evidence`);
    const scoreResponse = await fetchJson(fetchImpl, `${apiBaseUrl}/api/projects/${project.slug}/scores`);
    const analysisResponse = await fetchJson(fetchImpl, `${apiBaseUrl}/api/projects/${project.slug}/analysis`);
    const profile = evaluateProjectProfile({
      project,
      evidence: evidenceResponse.body?.items || [],
      scores: scoreResponse.body?.items || [],
      analysisScores: analysisResponse.body?.items || [],
    });
    details.projects.push(profile);
    for (const failure of profile.failures) {
      failures.push(`project:${project.slug}:${failure}`);
    }
  }

  for (const path of PAGE_PATHS) {
    const page = await fetchText(fetchImpl, `${webBaseUrl}${path}`);
    if (!page.ok) {
      failures.push(`page_failed:${path}:${page.status}`);
      continue;
    }
    const pageResult = evaluatePageText(path, page.text);
    details.pages.push(pageResult);
    for (const failure of pageResult.failures) {
      failures.push(`page:${path}:${failure}`);
    }
    if (['/radar', '/projects'].includes(path)) {
      for (const project of projects) {
        const name = project.canonical_name || project.name;
        if (name && !page.text.includes(name)) {
          failures.push(`page:${path}:project_missing:${name}`);
        }
      }
    }
    if (['/radar', '/projects', '/opportunities'].includes(path)) {
      for (const opportunity of opportunities) {
        const name = opportunity.project_name;
        if (name && !page.text.includes(name)) {
          failures.push(`page:${path}:opportunity_project_missing:${name}`);
        }
      }
    }
    if (path === '/projects') {
      for (const opportunity of opportunities) {
        const label = opportunityTypeLabel(opportunity.opportunity_type);
        if (label && !page.text.includes(label)) {
          failures.push(`page:${path}:opportunity_type_missing:${label}`);
        }
      }
    }
    for (const name of unverifiedCandidateNames) {
      if (
        shouldScanUnverifiedCandidateName(name, { projects, opportunities }) &&
        page.text.includes(name) &&
        !isAllowedPendingCandidateDisplay(path, name, page.text)
      ) {
        failures.push(`page:${path}:unverified_candidate_visible:${name}`);
      }
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    details,
  };
}

function shouldScanUnverifiedCandidateName(name, context = {}) {
  const normalized = String(name || '').trim();
  // Short names such as "Base" can legitimately appear as chain names in
  // verified project metadata. API consistency checks cover real project rows.
  if (normalized.length < 5) return false;
  return !isVerifiedMetadataName(normalized, context);
}

function isVerifiedMetadataName(name, { projects = [], opportunities = [] } = {}) {
  const normalized = normalizeName(name);
  if (!normalized) return false;
  for (const project of projects) {
    const projectNames = [
      project.canonical_name,
      project.name,
      project.slug,
    ].map(normalizeName).filter(Boolean);
    if (projectNames.includes(normalized)) return true;

    const chainValue = String(project.primary_chain || project.chain || '');
    const chainNames = [
      normalizeName(chainValue),
      ...chainValue.split(/[\/,|;]/).map(normalizeName),
    ].filter(Boolean);
    if (chainNames.includes(normalized)) return true;

    const sourceAliases = sourceUrlAliases(project.source_url || project.website_url || project.discovery_source_url);
    if (sourceAliases.includes(normalized)) return true;
  }
  for (const opportunity of opportunities) {
    const opportunityProjectNames = [
      opportunity.project_name,
      opportunity.project_slug,
    ].map(normalizeName).filter(Boolean);
    if (opportunityProjectNames.includes(normalized)) return true;
  }
  return false;
}

function isAllowedPendingCandidateDisplay(path, name, text) {
  if (!['/projects', '/candidates'].includes(path)) return false;
  if (!text.includes('发现候选队列') && !text.includes('候选核验')) return false;
  const index = text.indexOf(name);
  if (index < 0) return false;
  const window = text.slice(Math.max(0, index - 240), index + String(name).length + 240);
  return window.includes('待 AI 核验') || window.includes('待核验');
}

function sourceUrlAliases(value) {
  if (!value) return [];
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    const labels = hostname.split('.').filter(Boolean);
    const aliases = [normalizeName(hostname)];
    if (labels.length >= 2) {
      aliases.push(normalizeName(labels.slice(-2).join('.')));
    }
    if (labels.length >= 3 && ['docs', 'doc', 'app', 'www'].includes(labels[0])) {
      aliases.push(normalizeName(labels.slice(1).join('.')));
    }
    return [...new Set(aliases.filter(Boolean))];
  } catch {
    return [];
  }
}

async function collectUnverifiedCandidateNames(runDir) {
  if (!runDir) return [];
  const [rawCandidates, aiReviewQueue] = await Promise.all([
    readJsonFile(resolve(runDir, 'raw-candidates.json')),
    readJsonFile(resolve(runDir, 'ai-review-queue.json')),
  ]);
  const names = [
    ...(Array.isArray(rawCandidates?.candidates) ? rawCandidates.candidates.map((candidate) => candidate.name) : []),
    ...(Array.isArray(aiReviewQueue?.candidates) ? aiReviewQueue.candidates.map((candidate) => candidate.name) : []),
  ];
  return [...new Set(names.map((name) => String(name || '').trim()).filter(Boolean))];
}

export async function loadExpectedSubmission(runDir) {
  if (!runDir) return null;
  const payload = await readJsonFile(resolve(runDir, 'server-responses.json'));
  if (!payload) return null;
  if (Array.isArray(payload.serverResponses)) return payload;
  if (Array.isArray(payload)) return { serverResponses: payload };
  return null;
}

async function readJsonFile(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

function expectedProjectDecisions(submission) {
  const responses = Array.isArray(submission?.serverResponses) ? submission.serverResponses : [];
  const failures = [];
  const decisions = responses
    .flatMap((item) => (Array.isArray(item.response?.decisions) ? item.response.decisions : []))
    .filter((decision) => decision.verification_status === 'verified')
    .map((decision) => ({
      project_name: decision.project_name || decision.name,
      project_id: decision.project_id,
      candidate_id: decision.candidate_id,
      analysis_id: decision.analysis_id,
      run_id: decision.run_id,
    }));
  const valid = [];
  for (const decision of decisions) {
    const projectName = decision.project_name || '<unknown>';
    if (!decision.project_name || !decision.project_id || !decision.candidate_id || !decision.analysis_id || !decision.run_id) {
      failures.push(`expected_submission_missing_record_ids_or_run_id:${projectName}`);
      continue;
    }
    valid.push(decision);
  }
  return { decisions: valid, failures };
}

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function opportunityTypeLabel(value) {
  const labels = {
    airdrop_claim: '空投领取',
    airdrop_program: '空投计划',
    testnet_task: '测试网任务',
    points_program: '积分计划',
    mining_reward: '挖矿奖励',
    mining_program: '挖矿计划',
    incentive_program: '激励计划',
    campaign_window: '活动窗口',
  };
  return labels[value] || value || '';
}

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url);
  const text = await response.text();
  return {
    ok: response.ok,
    status: response.status,
    body: parseJson(text),
  };
}

async function fetchPaginatedJson(fetchImpl, url) {
  const first = await fetchJson(fetchImpl, url);
  if (!first.ok) return first;
  const firstItems = Array.isArray(first.body?.items) ? first.body.items : [];
  const total = Number(first.body?.total ?? firstItems.length);
  if (!Number.isFinite(total) || total <= firstItems.length) return first;

  const pageSize = Number(first.body?.page_size || 100);
  const items = [...firstItems];
  let page = 2;
  while (items.length < total) {
    const separator = url.includes('?') ? '&' : '?';
    const next = await fetchJson(fetchImpl, `${url}${separator}page=${page}&page_size=${pageSize}`);
    if (!next.ok) return next;
    const nextItems = Array.isArray(next.body?.items) ? next.body.items : [];
    if (!nextItems.length) break;
    items.push(...nextItems);
    page += 1;
  }
  return {
    ...first,
    body: {
      ...first.body,
      items,
    },
  };
}

async function fetchText(fetchImpl, url) {
  const response = await fetchImpl(url);
  return {
    ok: response.ok,
    status: response.status,
    text: await response.text(),
  };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--api-base-url') options.apiBaseUrl = argv[++index];
    if (arg === '--web-base-url') options.webBaseUrl = argv[++index];
    if (arg === '--latest-run-dir') options.latestRunDir = argv[++index];
    if (arg === '--skip-deployment-fingerprint') options.requireDeploymentFingerprint = false;
  }
  return options;
}

if (process.argv[1] && process.argv[1].endsWith('production-acceptance-check.mjs')) {
  runProductionAcceptanceCheck(parseArgs(process.argv.slice(2)))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.ok) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
