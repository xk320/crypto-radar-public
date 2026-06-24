import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

export const DEFAULT_QUERIES = [
  'crypto testnet airdrop',
  'early testnet airdrop',
  'early crypto points',
  'prelaunch airdrop testnet',
  'pre-launch testnet rewards',
  'new chain testnet points',
  'new network airdrop',
  'web3 testnet rewards',
  'testnet points rewards',
  'testnet incentive program',
  'crypto points program',
  'airdrop points campaign',
  'web3 quest campaign',
  'faucet testnet rewards',
  'node testnet rewards',
  'depin mining rewards',
  'liquidity mining campaign',
  'new coin mining rewards',
  'pow mining rewards',
  'proof of work mining launch',
  'fair launch pow mining',
  'cpu pow mining',
  'gpu pow mining',
  'cpu mining new coin',
  'gpu mining new coin',
  'cpupow new coin',
  'gpupow new coin',
  'retrodrop campaign',
  '加密 测试网 空投',
  'web3 积分 活动',
  '撸空投 测试网',
  '挖矿 新币 活动',
  'PoW 挖矿 新币',
  'CPU 挖矿 新币',
  'GPU 挖矿 新币',
];
export const DEFAULT_SCROLL_PAGES = 4;
export const DEFAULT_QUERY_BATCH_SIZE = 6;

const RISK_PATTERNS = [
  'captcha',
  'unusual activity',
  'verify you are human',
  'sign in to x',
  'log in to x',
  'phone, email, or username',
  '登录',
  '验证码',
  '异常活动',
  '账号存在风险',
  '看看正在发生什么',
  '请从下方选择一项',
  '电子邮箱或用户名',
  '使用 apple 继续',
];

const LOGIN_PATH_PATTERNS = [
  '/i/jf/onboarding',
  'redirect_after_login',
  '/login',
];

const INDEXED_X_SEARCH_PROVIDERS = [
  {
    name: 'bing',
    url(query) {
      return `https://www.bing.com/search?q=${encodeURIComponent(`site:x.com/ ${query}`)}`;
    },
  },
  {
    name: 'duckduckgo',
    url(query) {
      return `https://duckduckgo.com/html/?q=${encodeURIComponent(`site:x.com/ ${query}`)}`;
    },
  },
];

export function parseQueries(raw) {
  const values = (raw || DEFAULT_QUERIES.join(','))
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set(values)];
}

export function selectNextQuery(queries, state = {}) {
  if (!queries.length) {
    throw new Error('X_COLLECTOR_QUERIES must include at least one query');
  }
  const currentIndex = Number.isInteger(state.nextQueryIndex) ? state.nextQueryIndex : 0;
  const safeIndex = ((currentIndex % queries.length) + queries.length) % queries.length;
  return {
    query: queries[safeIndex],
    nextQueryIndex: (safeIndex + 1) % queries.length,
  };
}

export function selectNextQueries(queries, state = {}, batchSize = DEFAULT_QUERY_BATCH_SIZE) {
  if (!queries.length) {
    throw new Error('X_COLLECTOR_QUERIES must include at least one query');
  }
  const count = Math.min(
    queries.length,
    Math.max(1, Number.parseInt(String(batchSize || DEFAULT_QUERY_BATCH_SIZE), 10) || DEFAULT_QUERY_BATCH_SIZE),
  );
  const currentIndex = Number.isInteger(state.nextQueryIndex) ? state.nextQueryIndex : 0;
  const selected = [];
  for (let offset = 0; offset < count; offset += 1) {
    const index = ((currentIndex + offset) % queries.length + queries.length) % queries.length;
    selected.push(queries[index]);
  }
  const nextQueryIndex = ((currentIndex + count) % queries.length + queries.length) % queries.length;
  return { query: selected[0], queries: selected, nextQueryIndex };
}

export function parseScrollPages(raw) {
  const parsed = Number.parseInt(String(raw || ''), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_SCROLL_PAGES;
  return Math.min(5, Math.max(3, parsed));
}

export function buildSearchUrl(query) {
  const url = new URL('https://x.com/search');
  url.searchParams.set('q', query);
  url.searchParams.set('src', 'typed_query');
  url.searchParams.set('f', 'live');
  return url.toString();
}

export function candidateNameFromStatusUrl(statusUrl) {
  try {
    const url = new URL(statusUrl);
    if (!['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) {
      return null;
    }
    const handle = url.pathname.split('/').filter(Boolean)[0];
    if (!handle || ['i', 'search', 'home', 'explore'].includes(handle.toLowerCase())) {
      return null;
    }
    return `@${handle}`;
  } catch {
    return null;
  }
}

export function buildCandidatePayload(results) {
  const seen = new Set();
  const candidates = [];
  for (const result of results) {
    const url = normalizeStatusUrl(result.url);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);

    const author = normalizeHandle(result.author) || candidateNameFromStatusUrl(url);
    const subject = extractCandidateSubjectFromXText(result.text, author);
    const name = subject?.name;
    const quote = String(result.text || '').replace(/\s+/g, ' ').trim();
    if (!name || !quote) {
      continue;
    }

    candidates.push({
      name,
      source: 'x_local_collector',
      evidence: [
        {
          source_url: url,
          quote_text: quote.slice(0, 500),
          source_type: 'x',
          supports_fact: 'project_exists',
          access_status: 'accessible',
          claim: 'X/Twitter 帖子提到候选项目。',
          captured_at: new Date().toISOString(),
        },
      ],
      metadata: {
        x_author: author,
        x_subject_source: subject.source,
        x_subject_confidence: subject.confidence,
      },
    });
  }
  return { candidates };
}

export function mergeXCandidatePayloads(payloads) {
  const seen = new Set();
  const candidates = [];
  for (const payload of payloads) {
    for (const candidate of payload?.candidates || []) {
      const url = candidate?.evidence?.[0]?.source_url || candidate?.name;
      const key = String(url || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      candidates.push(candidate);
    }
  }
  return { candidates };
}

export function extractCandidateSubjectFromXText(text, author = '') {
  const body = String(text || '');
  const normalizedAuthor = normalizeHandle(author);
  const authorHandle = normalizedAuthor ? normalizedAuthor.slice(1).toLowerCase() : '';
  const candidates = [];

  const quotedDisplayPairPattern = /(?:引用|quote|quoted)\s*([A-Za-z][A-Za-z0-9 ._'/-]{1,48}?)@([A-Za-z0-9_]{2,20})/gi;
  for (const match of body.matchAll(quotedDisplayPairPattern)) {
    if (body.slice(Math.max(0, (match.index || 0) - 8), match.index || 0).includes('显示更多')) continue;
    const displayName = cleanDisplayName(match[1]);
    const handle = match[2];
    if (!isUsableProjectName(displayName) || isSameHandle(handle, authorHandle)) continue;
    candidates.push({
      name: displayName,
      source: 'quoted_display_handle_pair',
      confidence: 'medium',
      score: scoreCandidateContext(body, match.index || 0) + 6,
      index: match.index || 0,
    });
  }

  const displayPairPattern = /(?:^|[\n\r])\s*([^\n\r@]{2,60}?)@([A-Za-z0-9_]{2,20})/g;
  for (const match of body.matchAll(displayPairPattern)) {
    const displayName = cleanDisplayName(match[1]);
    const handle = match[2];
    if (!isUsableProjectName(displayName)) continue;
    if (isSameHandle(handle, authorHandle)) {
      if (!isOfficialLookingProjectName(displayName)) continue;
      candidates.push({
        name: displayName,
        source: 'official_author_display_name',
        confidence: 'medium',
        score: scoreCandidateContext(body, match.index || 0) + 3,
        index: match.index || 0,
      });
      continue;
    }
    candidates.push({
      name: displayName,
      source: 'display_handle_pair',
      confidence: 'medium',
      score: scoreCandidateContext(body, match.index || 0) + 4,
      index: match.index || 0,
    });
  }

  const mentionPattern = /@([A-Za-z0-9_]{2,20})/g;
  for (const match of body.matchAll(mentionPattern)) {
    const handle = match[1];
    if (isSameHandle(handle, authorHandle) || isIgnoredHandle(handle)) continue;
    if (isLikelyPersonalMentionContext(body, match.index || 0, match[0].length)) continue;
    const name = displayNameFromHandle(handle);
    if (!isUsableProjectName(name)) continue;
    candidates.push({
      name,
      source: 'mentioned_project_handle',
      confidence: 'medium',
      score: scoreCandidateContext(body, match.index || 0) + 2,
      index: match.index || 0,
    });
  }

  const tokenPattern = /\$([A-Za-z][A-Za-z0-9]{1,12})\b/g;
  for (const match of body.matchAll(tokenPattern)) {
    const symbol = String(match[1] || '').toUpperCase();
    if (isIgnoredToken(symbol)) continue;
    candidates.push({
      name: symbol,
      source: 'token_symbol',
      confidence: 'low',
      score: scoreCandidateContext(body, match.index || 0),
      index: match.index || 0,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.index - b.index || a.name.localeCompare(b.name));
  return dedupeSubjectCandidates(candidates)[0] || null;
}

export function parseIndexedXSearchResults(html, { query = '', maxResults = 10 } = {}) {
  const seen = new Set();
  const candidates = [];
  const sourceText = stripHtml(String(html || ''));
  const pattern = /https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{2,20}(?:\/status\/\d+)?/g;
  for (const match of String(html || '').matchAll(pattern)) {
    const url = normalizeXLeadUrl(match[0]);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const name = candidateNameFromXUrl(url);
    if (!name) continue;
    candidates.push({
      name,
      source: 'x_search_index_collector',
      evidence: [
        {
          source_url: url,
          quote_text: sourceText.slice(0, 500) || `Search index result for ${query}`,
          source_type: 'x_search_index',
          supports_fact: 'project_exists',
          access_status: 'candidate_only',
          claim: `搜索索引发现 X/Twitter 帖子线索：${name}；仍需 AI 和官方来源核验。`,
          captured_at: new Date().toISOString(),
        },
      ],
      metadata: {
        query,
        collector_mode: 'search_index_fallback',
      },
    });
    if (candidates.length >= maxResults) break;
  }
  return candidates;
}

function normalizeXLeadUrl(value) {
  try {
    const url = new URL(value, 'https://x.com');
    if (!['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) {
      return null;
    }
    const parts = url.pathname.split('/').filter(Boolean);
    const handle = parts[0];
    if (!handle || ['i', 'search', 'home', 'explore', 'intent', 'share'].includes(handle.toLowerCase())) {
      return null;
    }
    if (parts.length > 1 && parts[1] !== 'status') {
      return null;
    }
    url.search = '';
    url.hash = '';
    return url.toString().replace('https://twitter.com/', 'https://x.com/').replace('https://www.twitter.com/', 'https://x.com/').replace('https://www.x.com/', 'https://x.com/');
  } catch {
    return null;
  }
}

function candidateNameFromXUrl(value) {
  try {
    const url = new URL(value);
    const handle = url.pathname.split('/').filter(Boolean)[0];
    if (!handle || isIgnoredXUtilityHandle(handle)) return null;
    return `@${handle}`;
  } catch {
    return null;
  }
}

export function resolveCollectorOptions(env = process.env) {
  const dryRun = env.X_COLLECTOR_DRY_RUN !== 'false';
  if (!dryRun && !env.DISCOVERY_INGEST_TOKEN) {
    throw new Error('DISCOVERY_INGEST_TOKEN is required when X_COLLECTOR_DRY_RUN=false');
  }
  return { dryRun, discoveryIngestToken: env.DISCOVERY_INGEST_TOKEN || '' };
}

export function mergeNoProxyForLocalCdp(value = '') {
  const parts = String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.includes('*')) {
    return '*';
  }
  for (const entry of ['127.0.0.1', 'localhost', '::1']) {
    if (!parts.includes(entry)) {
      parts.push(entry);
    }
  }
  return parts.join(',');
}

function ensureLocalCdpBypassesProxy(env) {
  const merged = mergeNoProxyForLocalCdp(env.NO_PROXY || env.no_proxy || '');
  env.NO_PROXY = merged;
  env.no_proxy = merged;
}

export async function runCollector(env = process.env) {
  const projectRoot = resolve(new URL('..', import.meta.url).pathname);
  const statePath = resolve(projectRoot, env.X_COLLECTOR_STATE_PATH || 'storage/local-x-collector-state.json');
  const logPath = resolve(projectRoot, env.X_COLLECTOR_LOG_PATH || 'logs/local-x-collector.log');
  const lockPath = resolve(projectRoot, env.X_COLLECTOR_LOCK_PATH || 'storage/local-x-collector.lock');
  const apiBaseUrl = (env.CRYPTO_RADAR_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
  const cdpUrl = env.X_COLLECTOR_CDP_URL || 'http://127.0.0.1:9222';
  const maxResults = Number.parseInt(env.X_COLLECTOR_MAX_RESULTS || '10', 10);
  const scrollPages = parseScrollPages(env.X_COLLECTOR_SCROLL_PAGES);
  const scrollWaitMs = Number.parseInt(env.X_COLLECTOR_SCROLL_WAIT_MS || '1200', 10);
  const collectorOptions = resolveCollectorOptions(env);
  const dryRun = collectorOptions.dryRun;
  const queries = parseQueries(env.X_COLLECTOR_QUERIES);
  const queryBatchSize = Number.parseInt(env.X_COLLECTOR_QUERY_BATCH_SIZE || String(DEFAULT_QUERY_BATCH_SIZE), 10);
  const runId = env.X_COLLECTOR_RUN_ID || null;

  await mkdir(dirname(statePath), { recursive: true });
  await mkdir(dirname(logPath), { recursive: true });

  const lock = await acquireLock(lockPath, Number.parseInt(env.X_COLLECTOR_LOCK_TTL_MS || '1800000', 10));
  if (!lock.acquired) {
    const result = withRunId({ status: 'x_local_lock_busy', lock_path: lockPath }, runId);
    await appendLog(logPath, result);
    return result;
  }

  let page;
  try {
    const state = await readJson(statePath, {});
    const selected = selectNextQueries(queries, state, queryBatchSize);
    await writeJson(statePath, { ...state, nextQueryIndex: selected.nextQueryIndex, lastStartedAt: new Date().toISOString() });

    ensureLocalCdpBypassesProxy(process.env);
    const playwrightPackage = env.X_COLLECTOR_PLAYWRIGHT_PACKAGE || '@playwright/test';
    const requireFromWeb = createRequire(resolve(projectRoot, 'apps/web/package.json'));
    const { chromium } = requireFromWeb(playwrightPackage);
    let playwrightError = null;
    const browser = await chromium.connectOverCDP(cdpUrl).catch((error) => {
      playwrightError = error;
      return null;
    });
    if (!browser) {
      const fallback = await runRawCdpCollectionBatch({
        cdpUrl,
        selected,
        maxResults,
        scrollPages,
        scrollWaitMs,
        dryRun,
        apiBaseUrl,
        discoveryIngestToken: collectorOptions.discoveryIngestToken,
        runId,
      }).catch((error) => ({
        status: 'chrome_cdp_unavailable',
        query: selected.query,
        queries: selected.queries,
        cdp_url: cdpUrl,
        reason: `playwright=${playwrightError?.message || 'unknown'}; raw_cdp=${error.message || error.constructor.name}`,
      }));
      const result = withRunId(await fallbackIndexedXForSelectedQueries(fallback, {
        selected,
        maxResults,
        dryRun,
        apiBaseUrl,
        discoveryIngestToken: collectorOptions.discoveryIngestToken,
        env,
      }), runId);
      await appendLog(logPath, result);
      return result;
    }

    const context = browser.contexts()[0];
    if (!context) {
      const result = withRunId({ status: 'chrome_context_unavailable', cdp_url: cdpUrl }, runId);
      await appendLog(logPath, result);
      await browser.close().catch(() => {});
      return result;
    }

    page = await context.newPage();
    const queryResults = [];
    const payloads = [];
    for (const query of selected.queries) {
      const queryResult = await collectBrowserQuery({
        page,
        query,
        maxResults,
        scrollPages,
        scrollWaitMs,
        dryRun,
        apiBaseUrl,
        discoveryIngestToken: collectorOptions.discoveryIngestToken,
        env,
      });
      queryResults.push(summarizeQueryResult(queryResult));
      if (queryResult.payload?.candidates?.length) {
        payloads.push(queryResult.payload);
      }
    }
    const payload = mergeXCandidatePayloads(payloads);
    if (!payload.candidates.length) {
      const result = withRunId({ status: 'no_x_candidates', queries: selected.queries, submitted: 0, query_results: queryResults }, runId);
      await appendLog(logPath, result);
      return result;
    }

    if (dryRun) {
      const result = withRunId({ status: 'dry_run', queries: selected.queries, query: selected.query, submitted: payload.candidates.length, payload, query_results: queryResults }, runId);
      await appendLog(logPath, result);
      return result;
    }

    const response = await fetch(`${apiBaseUrl}/api/discovery/candidates`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Discovery-Ingest-Token': collectorOptions.discoveryIngestToken },
      body: JSON.stringify(payload),
    });
    const responseBody = await response.text();
    const result = withRunId({
      status: response.ok ? 'submitted' : 'submit_failed',
      query: selected.query,
      queries: selected.queries,
      submitted: payload.candidates.length,
      http_status: response.status,
      response: safeJson(responseBody),
      query_results: queryResults,
    }, runId);
    await appendLog(logPath, result);
    return result;
  } finally {
    if (page) {
      await page.close().catch(() => {});
    }
    await lock.release();
  }
}

async function collectBrowserQuery({
  page,
  query,
  maxResults,
  scrollPages,
  scrollWaitMs,
  dryRun,
  apiBaseUrl,
  discoveryIngestToken,
  env,
}) {
  const searchUrl = buildSearchUrl(query);
  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForTimeout(5_000);

  const bodyText = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');
  const stopStatus = detectXStopStatus({ url: page.url(), bodyText });
  if (stopStatus) {
    return await fallbackIndexedXIfNeeded({ status: stopStatus, query, submitted: 0, page_url: page.url() }, {
      selected: { query },
      maxResults,
      dryRun,
      apiBaseUrl,
      discoveryIngestToken,
      env,
    });
  }

  const browserResults = await collectBrowserResultsWithScrolling(page, maxResults, { scrollPages, scrollWaitMs });
  const payload = buildCandidatePayload(browserResults);
  if (!payload.candidates.length) {
    return { status: 'no_x_candidates', query, submitted: 0 };
  }
  return { status: 'dry_run', query, submitted: payload.candidates.length, payload };
}

async function fallbackIndexedXForSelectedQueries(result, options) {
  const queries = Array.isArray(options.selected?.queries) && options.selected.queries.length
    ? options.selected.queries
    : [options.selected?.query].filter(Boolean);
  if (queries.length <= 1) {
    return await fallbackIndexedXIfNeeded(result, options);
  }
  if (!['x_risk_or_login_required', 'chrome_cdp_unavailable'].includes(result.status)) {
    return result;
  }
  const queryResults = [];
  const payloads = [];
  for (const query of queries) {
    const fallback = await fallbackIndexedXIfNeeded({ ...result, query, submitted: 0 }, {
      ...options,
      selected: { query },
    });
    queryResults.push(summarizeQueryResult(fallback));
    if (fallback.payload?.candidates?.length) {
      payloads.push(fallback.payload);
    }
  }
  const payload = mergeXCandidatePayloads(payloads);
  if (!payload.candidates.length) {
    return {
      ...result,
      queries,
      query: queries[0],
      submitted: 0,
      indexed_x_status: 'indexed_x_no_candidates',
      query_results: queryResults,
    };
  }
  return {
    status: options.dryRun ? 'indexed_x_dry_run' : 'indexed_x_submitted',
    query: queries[0],
    queries,
    submitted: payload.candidates.length,
    payload,
    query_results: queryResults,
    direct_x_status: result.status,
    direct_x_page_url: result.page_url,
    direct_x_reason: result.reason,
  };
}

function summarizeQueryResult(result) {
  return {
    query: result.query,
    status: result.status,
    submitted: Number(result.submitted || 0),
    direct_x_status: result.direct_x_status,
    indexed_x_status: result.indexed_x_status,
  };
}

async function runRawCdpCollectionBatch(options) {
  const queries = Array.isArray(options.selected?.queries) && options.selected.queries.length
    ? options.selected.queries
    : [options.selected?.query].filter(Boolean);
  if (queries.length <= 1) {
    return await runRawCdpCollection(options);
  }
  const queryResults = [];
  const payloads = [];
  for (const query of queries) {
    const result = await runRawCdpCollection({
      ...options,
      selected: { query },
    });
    queryResults.push(summarizeQueryResult(result));
    if (result.payload?.candidates?.length) {
      payloads.push(result.payload);
    }
  }
  const payload = mergeXCandidatePayloads(payloads);
  if (!payload.candidates.length) {
    return { status: 'no_x_candidates', query: queries[0], queries, submitted: 0, query_results: queryResults, collector_mode: 'raw_cdp' };
  }
  return {
    status: options.dryRun ? 'dry_run' : 'submitted',
    query: queries[0],
    queries,
    submitted: payload.candidates.length,
    payload,
    query_results: queryResults,
    collector_mode: 'raw_cdp',
  };
}

async function runRawCdpCollection({ cdpUrl, selected, maxResults, scrollPages, scrollWaitMs, dryRun, apiBaseUrl, discoveryIngestToken, runId }) {
  const searchUrl = buildSearchUrl(selected.query);
  const target = await createRawCdpTarget(cdpUrl);
  const client = await connectRawCdp(target.webSocketDebuggerUrl);
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Page.navigate', { url: searchUrl });
    await waitForRawPageLoad(client, 30_000);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    const pageUrl = await rawEvaluate(client, 'location.href');
    const bodyText = await rawEvaluate(client, 'document.body ? document.body.innerText : ""');
    const stopStatus = detectXStopStatus({ url: pageUrl, bodyText });
    if (stopStatus) {
      return await fallbackIndexedXIfNeeded({ status: stopStatus, query: selected.query, submitted: 0, page_url: pageUrl, collector_mode: 'raw_cdp' }, {
        selected,
        maxResults,
        dryRun,
        apiBaseUrl,
        discoveryIngestToken,
      });
    }
    const browserResults = await collectRawCdpResultsWithScrolling(client, maxResults, { scrollPages, scrollWaitMs });
    const payload = buildCandidatePayload(browserResults);
    if (!payload.candidates.length) {
      return { status: 'no_x_candidates', query: selected.query, submitted: 0, collector_mode: 'raw_cdp' };
    }
    if (dryRun) {
      return { status: 'dry_run', query: selected.query, submitted: payload.candidates.length, payload, collector_mode: 'raw_cdp' };
    }
    const response = await fetch(`${apiBaseUrl}/api/discovery/candidates`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Discovery-Ingest-Token': discoveryIngestToken },
      body: JSON.stringify(payload),
    });
    const responseBody = await response.text();
    return {
      status: response.ok ? 'submitted' : 'submit_failed',
      query: selected.query,
      submitted: payload.candidates.length,
      http_status: response.status,
      response: safeJson(responseBody),
      collector_mode: 'raw_cdp',
    };
  } finally {
    await client.close();
    if (target.id) {
      await fetch(`${cdpUrl.replace(/\/$/, '')}/json/close/${target.id}`).catch(() => null);
    }
  }
}

export async function fallbackIndexedXIfNeeded(result, { selected, maxResults, dryRun, apiBaseUrl, discoveryIngestToken, env = process.env, fetchImpl = fetch }) {
  const enabled = env.X_COLLECTOR_INDEXED_FALLBACK !== 'false';
  if (!enabled || !['x_risk_or_login_required', 'chrome_cdp_unavailable'].includes(result.status)) {
    return result;
  }
  const fallback = await collectIndexedXSearchFallback({
    query: selected.query,
    maxResults,
    dryRun,
    apiBaseUrl,
    discoveryIngestToken,
    fetchImpl,
  }).catch((error) => ({
    status: result.status,
    query: selected.query,
    submitted: 0,
    page_url: result.page_url,
    cdp_url: result.cdp_url,
    reason: `${result.reason || result.status}; indexed_x_fallback=${error.message || error.constructor.name}`,
  }));
  if (fallback.status === 'indexed_x_no_candidates') {
    return {
      ...result,
      indexed_x_status: fallback.status,
      indexed_x_source_statuses: fallback.source_statuses,
      direct_x_status: result.status,
      direct_x_page_url: result.page_url,
      direct_x_reason: result.reason,
    };
  }
  return {
    ...fallback,
    direct_x_status: result.status,
    direct_x_page_url: result.page_url,
    direct_x_reason: result.reason,
  };
}

export async function collectIndexedXSearchFallback({
  query,
  maxResults = 10,
  dryRun = true,
  apiBaseUrl = 'http://YOUR_SERVER_IP:8010',
  discoveryIngestToken = '',
  fetchImpl = fetch,
  providers = INDEXED_X_SEARCH_PROVIDERS,
} = {}) {
  const sourceStatuses = [];
  const candidates = [];
  const seenUrls = new Set();
  for (const provider of providers) {
    try {
      const response = await fetchImpl(provider.url(query), {
        headers: { 'user-agent': 'Mozilla/5.0' },
      });
      const text = await response.text();
      const parsed = response.ok ? parseIndexedXSearchResults(text, { query, maxResults }) : [];
      for (const candidate of parsed) {
        const url = candidate.evidence?.[0]?.source_url;
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);
        candidates.push(candidate);
        if (candidates.length >= maxResults) break;
      }
      sourceStatuses.push({ source: provider.name, status: response.ok ? 'ok' : 'failed', http_status: response.status, count: parsed.length });
    } catch (error) {
      sourceStatuses.push({ source: provider.name, status: 'failed', reason: error.message || error.constructor.name, count: 0 });
    }
    if (candidates.length >= maxResults) break;
  }
  const payload = { candidates };
  if (!candidates.length) {
    return { status: 'indexed_x_no_candidates', query, submitted: 0, source_statuses: sourceStatuses };
  }
  if (dryRun) {
    return { status: 'indexed_x_dry_run', query, submitted: candidates.length, payload, source_statuses: sourceStatuses };
  }
  const response = await fetchImpl(`${apiBaseUrl}/api/discovery/candidates`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Discovery-Ingest-Token': discoveryIngestToken },
    body: JSON.stringify(payload),
  });
  const responseBody = await response.text();
  return {
    status: response.ok ? 'indexed_x_submitted' : 'indexed_x_submit_failed',
    query,
    submitted: candidates.length,
    http_status: response.status,
    response: safeJson(responseBody),
    source_statuses: sourceStatuses,
  };
}

const RAW_RESULTS_EXPRESSION = `(() => {
  const normalizeUrl = (href) => {
    try {
      const url = new URL(href, location.href);
      if (!['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) return null;
      if (!/\\/status\\/\\d+/.test(url.pathname)) return null;
      url.search = '';
      url.hash = '';
      return url.toString();
    } catch {
      return null;
    }
  };
  const rows = [];
  for (const article of Array.from(document.querySelectorAll('article'))) {
    const link = Array.from(article.querySelectorAll('a[href*="/status/"]')).map((item) => normalizeUrl(item.href)).find(Boolean);
    const text = article.innerText || '';
    const author = Array.from(article.querySelectorAll('a[href^="/"], a[href^="https://x.com/"], a[href^="https://twitter.com/"]'))
      .map((item) => item.textContent || '')
      .find((item) => /^@?[A-Za-z0-9_]{2,20}$/.test(item.trim()));
    if (link && text.trim()) rows.push({ url: link, text, author });
  }
  return rows;
})()`;

const RAW_SCROLL_EXPRESSION = 'window.scrollBy(0, Math.max(window.innerHeight || 900, 900));';

async function createRawCdpTarget(cdpUrl) {
  const response = await fetch(`${cdpUrl.replace(/\/$/, '')}/json/new?about:blank`, { method: 'PUT' });
  if (!response.ok) {
    throw new Error(`CDP target create failed: HTTP ${response.status}`);
  }
  const target = await response.json();
  if (!target.webSocketDebuggerUrl) {
    throw new Error('CDP target missing webSocketDebuggerUrl');
  }
  return target;
}

function connectRawCdp(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketUrl);
    let nextId = 1;
    const pending = new Map();
    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          socket.send(JSON.stringify({ id, method, params }));
          return new Promise((innerResolve, innerReject) => {
            pending.set(id, { resolve: innerResolve, reject: innerReject });
          });
        },
        close() {
          for (const item of pending.values()) item.reject(new Error('CDP socket closed'));
          pending.clear();
          socket.close();
        },
        socket,
      });
    });
    socket.addEventListener('message', (event) => {
      const message = safeJson(String(event.data));
      if (!message || !message.id || !pending.has(message.id)) return;
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message || 'CDP command failed'));
      else item.resolve(message.result);
    });
    socket.addEventListener('error', () => reject(new Error('CDP websocket error')));
  });
}

async function waitForRawPageLoad(client, timeoutMs) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const state = await rawEvaluate(client, 'document.readyState').catch(() => '');
    if (state === 'interactive' || state === 'complete') return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`raw CDP page load timeout after ${timeoutMs}ms`);
}

async function rawEvaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Runtime.evaluate failed');
  }
  return result.result?.value;
}

export async function collectResultsAcrossScrolls({
  maxResults,
  scrollPages = DEFAULT_SCROLL_PAGES,
  scrollWaitMs = 1200,
  collectVisibleResults,
  scrollOnePage,
}) {
  const seen = new Set();
  const merged = [];
  const addVisibleResults = async () => {
    const visibleResults = await collectVisibleResults();
    for (const result of Array.isArray(visibleResults) ? visibleResults : []) {
      if (!result?.url || seen.has(result.url)) continue;
      seen.add(result.url);
      merged.push(result);
    }
  };

  await addVisibleResults();
  for (let index = 0; index < scrollPages; index += 1) {
    await scrollOnePage();
    if (scrollWaitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, scrollWaitMs));
    }
    await addVisibleResults();
  }

  return merged.slice(0, maxResults);
}

async function collectBrowserResultsWithScrolling(page, maxResults, { scrollPages = DEFAULT_SCROLL_PAGES, scrollWaitMs = 1200 } = {}) {
  return collectResultsAcrossScrolls({
    maxResults,
    scrollPages,
    scrollWaitMs,
    collectVisibleResults: () => extractBrowserResults(page, maxResults * (scrollPages + 1)),
    scrollOnePage: () => page.evaluate(() => {
      window.scrollBy(0, Math.max(window.innerHeight || 900, 900));
    }),
  });
}

async function collectRawCdpResultsWithScrolling(client, maxResults, { scrollPages = DEFAULT_SCROLL_PAGES, scrollWaitMs = 1200 } = {}) {
  return collectResultsAcrossScrolls({
    maxResults,
    scrollPages,
    scrollWaitMs,
    collectVisibleResults: async () => {
      const rawResults = await rawEvaluate(client, RAW_RESULTS_EXPRESSION);
      return Array.isArray(rawResults) ? rawResults : [];
    },
    scrollOnePage: () => rawEvaluate(client, RAW_SCROLL_EXPRESSION),
  });
}

function withRunId(value, runId) {
  return runId ? { run_id: runId, ...value } : value;
}

export function detectXStopStatus({ url = '', bodyText = '' } = {}) {
  const normalizedUrl = String(url || '').toLowerCase();
  if (LOGIN_PATH_PATTERNS.some((pattern) => normalizedUrl.includes(pattern))) {
    return 'x_risk_or_login_required';
  }
  const lowerText = String(bodyText || '').toLowerCase();
  if (RISK_PATTERNS.some((pattern) => lowerText.includes(pattern.toLowerCase()))) {
    return 'x_risk_or_login_required';
  }
  return null;
}

async function extractBrowserResults(page, maxResults) {
  return page.evaluate((limit) => {
    const normalizeUrl = (href) => {
      try {
        const url = new URL(href, 'https://x.com');
        return url.href;
      } catch {
        return null;
      }
    };

    return Array.from(document.querySelectorAll('article'))
      .map((article) => {
        const link = Array.from(article.querySelectorAll('a[href*="/status/"]'))
          .map((anchor) => normalizeUrl(anchor.getAttribute('href')))
          .find(Boolean);
        const author = Array.from(article.querySelectorAll('a[href^="/"]'))
          .map((anchor) => anchor.getAttribute('href') || '')
          .map((href) => href.split('/').filter(Boolean)[0])
          .find((handle) => handle && !['i', 'search', 'home', 'explore'].includes(handle.toLowerCase()));
        return {
          text: article.textContent || '',
          url: link || '',
          author: author ? `@${author}` : null,
        };
      })
      .filter((item) => item.url && item.text)
      .slice(0, limit);
  }, maxResults);
}

function normalizeStatusUrl(value) {
  try {
    const url = new URL(value, 'https://x.com');
    if (!url.pathname.includes('/status/')) {
      return null;
    }
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeHandle(value) {
  const text = String(value || '').trim();
  if (!text) {
    return null;
  }
  const handle = text.startsWith('@') ? text.slice(1) : text;
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
    return null;
  }
  return `@${handle}`;
}

function cleanDisplayName(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^引用\s*/i, '')
    .replace(/显示更多引用.*$/i, '')
    .replace(/\s*是由\s*$/i, '')
    .replace(/^[·•\-\s]+/, '')
    .replace(/[·•\-\s]+$/, '')
    .trim();
}

function displayNameFromHandle(handle) {
  const raw = String(handle || '').trim();
  if (!raw) return '';
  return raw
    .split('_')
    .filter(Boolean)
    .map((part) => part.length <= 3 ? part.toUpperCase() : `${part[0].toUpperCase()}${part.slice(1)}`)
    .join('');
}

function isSameHandle(handle, authorHandle) {
  return Boolean(authorHandle) && String(handle || '').toLowerCase() === authorHandle;
}

function isIgnoredHandle(handle) {
  const normalized = String(handle || '').toLowerCase();
  return new Set([
    'x',
    'twitter',
    'youtube',
    'discord',
    'telegram',
    'medium',
    'github',
    'binance',
    'coinbase',
    'coinmarketcap',
    'coingecko',
    'signin',
  ]).has(normalized);
}

function isIgnoredXUtilityHandle(handle) {
  const normalized = String(handle || '').toLowerCase();
  return new Set([
    'i',
    'search',
    'home',
    'explore',
    'intent',
    'share',
    'signin',
    'login',
    'logout',
    'settings',
    'privacy',
    'tos',
  ]).has(normalized);
}

function isIgnoredToken(symbol) {
  return new Set([
    'BTC',
    'ETH',
    'USDT',
    'USDC',
    'USD',
    'BNB',
    'SOL',
  ]).has(String(symbol || '').toUpperCase());
}

function isUsableProjectName(value) {
  const text = String(value || '').trim();
  if (text.length < 2 || text.length > 48) return false;
  if (/^@/.test(text)) return false;
  if (/^(reply|repost|quote|follow|join|show|more|显示更多|翻译自)$/i.test(text)) return false;
  if (/^(a\s+)?crypto\s+user\s+named$/i.test(text)) return false;
  if (/[\u4e00-\u9fff]/.test(text) && !/[A-Za-z]/.test(text)) return false;
  if (/[，。！？、]/.test(text)) return false;
  if (/\b(?:比如|最近|朋友|大学生|帐号|账号|文章|本篇|重点|当然|感谢|一起|回复)\b/.test(text)) return false;
  if (/^(?:when\s+i\s+first\s+started|i\s+just\s+started|i\s+started|just\s+started|started\s+grinding|nuestro\s+amigo|our\s+friend)\b/i.test(text)) return false;
  if (/\b(what|like|about|follow|join|from|with|this|that|their|your|have|been|looking|biggest|officially|starts|today)\b/i.test(text)) return false;
  if (!/[A-Za-z0-9]/.test(text)) return false;
  return true;
}

function isOfficialLookingProjectName(value) {
  return /\b(exchange|protocol|network|chain|dao|labs?|finance|wallet|foundation|app|defi|ai|game|games|studio|ventures|capital)\b/i.test(String(value || ''));
}

function isLikelyPersonalMentionContext(text, index, length) {
  const body = String(text || '');
  const before = body.slice(Math.max(0, index - 60), index).toLowerCase();
  const after = body.slice(index + length, Math.min(body.length, index + length + 80)).toLowerCase();
  if (/\b(?:user\s+named|named|joined\s+by|interview(?:ed)?|guest|speaker|hosted\s+by)\s*$/.test(before)) {
    return true;
  }
  if (/(?:关注|帐号|账号|朋友|大学生|作者|博主|伙伴|感谢|回复)[^@]{0,30}$/.test(before)) {
    return true;
  }
  if (/\b(?:friend|amigo|amiga|author|writer|student|thanks?)\b[^@]{0,30}$/.test(before)) {
    return true;
  }
  if (/^\s*,?\s*(?:founder|co-?founder|host|ceo|cto|developer|creator|researcher)\b/.test(after)) {
    return true;
  }
  return false;
}

function scoreCandidateContext(text, index) {
  const body = String(text || '');
  const start = Math.max(0, index - 180);
  const end = Math.min(body.length, index + 180);
  const context = body.slice(start, end).toLowerCase();
  let score = 0;
  for (const keyword of [
    'airdrop',
    'reward',
    'rewards',
    'campaign',
    'quest',
    'testnet',
    'mainnet',
    'launch',
    'points',
    'incentive',
    'mining',
    'pow',
    'proof of work',
    'cpu mining',
    'gpu mining',
    'cpupow',
    'gpupow',
    'hashrate',
    'earn',
    '生态',
    '活动',
    '奖励',
    '空投',
    '测试网',
    '主网',
    '挖矿',
    '积分',
  ]) {
    if (context.includes(keyword)) score += 1;
  }
  return score;
}

function dedupeSubjectCandidates(candidates) {
  const seen = new Set();
  const result = [];
  for (const candidate of candidates) {
    const key = candidate.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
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

async function appendLog(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const line = JSON.stringify({ at: new Date().toISOString(), ...value });
  await writeFile(path, `${line}\n`, { encoding: 'utf8', flag: 'a' });
  console.log(line);
}

async function acquireLock(path, ttlMs = 1_800_000) {
  await mkdir(dirname(path), { recursive: true });
  let handle;
  try {
    handle = await open(path, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') {
      const fileStat = await stat(path).catch(() => null);
      if (fileStat && Date.now() - fileStat.mtimeMs > ttlMs) {
        await rm(path, { force: true }).catch(() => {});
        return acquireLock(path, ttlMs);
      }
    }
    return { acquired: false, release: async () => {} };
  }
  return {
    acquired: true,
    release: async () => {
      await handle.close().catch(() => {});
      await rm(path, { force: true }).catch(() => {});
    },
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 500);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCollector().then((result) => {
    process.exit(result.status === 'submit_failed' ? 1 : 0);
  }).catch((error) => {
    console.error(JSON.stringify({ at: new Date().toISOString(), status: 'collector_error', message: error.message }));
    process.exit(1);
  });
}
