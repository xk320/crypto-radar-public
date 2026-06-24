#!/usr/bin/env node
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';

const DEFAULT_SOURCES = ['airdrops_io', 'airdropalert', 'cryptorank_drophunting', 'dropstab', 'antpool_pow', 'bitcointalk_altcoins'];
export const DEFAULT_PUBLIC_DISCOVERY_MAX_CANDIDATES = 120;
const DEFAULT_AIRDROPS_IO_PAGE_DEPTH = 6;
const AIRDROPS_IO_CATEGORY_PATHS = ['latest', 'speculative', 'confirmed', 'hot'];
const AIRDROPS_IO_URLS = buildAirdropsIoUrls(DEFAULT_AIRDROPS_IO_PAGE_DEPTH);
const AIRDROPALERT_URLS = [
  'https://airdropalert.com/airdrops/',
  ...Array.from({ length: 9 }, (_, index) => `https://airdropalert.com/airdrops/page/${index + 2}/`),
];
const CRYPTORANK_DROPHUNTING_URL = 'https://cryptorank.io/drophunting';
const DROPSTAB_ACTIVITIES_URL = 'https://dropstab.com/activities';
const ANTPOOL_POW_POSTS_URL = 'https://www.antpool.com/wp-json/wp/v2/posts';
const BITCOINTALK_ALTCOINS_BOARD_URLS = [
  'https://bitcointalk.org/index.php?board=159.0',
  'https://bitcointalk.org/index.php?board=159.40',
  'https://bitcointalk.org/index.php?board=159.80',
  'https://bitcointalk.org/index.php?board=159.120',
  'https://bitcointalk.org/index.php?board=159.160',
];
const BITCOINTALK_MONTHS = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};
const DEFAULT_BITMAIN_SECTION_IDS = [
  '360002496253',
  '360003281734',
  '4563006740889',
];
const OPPORTUNITY_KEYWORDS = [
  'airdrop',
  'potential airdrop',
  'testnet',
  'point farming',
  'points',
  'reward',
  'rewards',
  'incentive',
  'mining',
  'proof of work',
  'pow',
  'cpu mining',
  'gpu mining',
  'cpupow',
  'gpupow',
  'hashrate',
  'algorithm',
  'retrodrop',
  'campaign',
];
export const DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES = [
  '"airdrop" "testnet" crypto created:>2026-01-01',
  '"points" "testnet" web3 created:>2026-01-01',
  '"incentive" "testnet" blockchain created:>2026-01-01',
  '"faucet" "testnet" evm created:>2026-01-01',
  '"points program" crypto created:>2026-01-01',
  '"liquidity mining" defi created:>2026-01-01',
  '"proof of work" "mining" crypto created:>2026-01-01',
  '"cpu mining" crypto created:>2026-01-01',
  '"gpu mining" crypto created:>2026-01-01',
  '"pow" "new coin" mining created:>2026-01-01',
  'crypto airdrop created:>2026-01-01',
  'web3 testnet created:>2026-01-01',
];

export function parseCsv(raw, fallback) {
  return (raw || fallback.join(','))
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function buildAirdropsIoUrls(pageDepth = DEFAULT_AIRDROPS_IO_PAGE_DEPTH) {
  const depth = Math.max(1, Number.parseInt(String(pageDepth || DEFAULT_AIRDROPS_IO_PAGE_DEPTH), 10) || DEFAULT_AIRDROPS_IO_PAGE_DEPTH);
  const urls = [];
  for (const path of AIRDROPS_IO_CATEGORY_PATHS) {
    urls.push(`https://airdrops.io/${path}/`);
    for (let page = 2; page <= depth; page += 1) {
      urls.push(`https://airdrops.io/${path}/page/${page}/`);
    }
  }
  return urls;
}

export async function runPublicSourceDiscovery(env = process.env, options = {}) {
  const projectRoot = resolve(options.projectRoot || new URL('..', import.meta.url).pathname);
  const fetchImpl = options.fetchImpl || fetch;
  const logPath = resolve(projectRoot, env.PUBLIC_DISCOVERY_LOG_PATH || 'logs/local-public-source-discovery.log');
  const lockPath = resolve(projectRoot, env.PUBLIC_DISCOVERY_LOCK_PATH || 'storage/local-public-source-discovery.lock');
  const maxCandidates = parsePositiveInteger(env.PUBLIC_DISCOVERY_MAX_CANDIDATES, DEFAULT_PUBLIC_DISCOVERY_MAX_CANDIDATES);
  const sourceLimit = parsePositiveInteger(env.PUBLIC_DISCOVERY_SOURCE_LIMIT, Math.max(maxCandidates, 30));
  const timeoutMs = Number.parseInt(env.PUBLIC_DISCOVERY_TIMEOUT_MS || '15000', 10);
  const sources = parseCsv(env.PUBLIC_DISCOVERY_SOURCES, DEFAULT_SOURCES).map((item) => item.toLowerCase());
  const runId = env.PUBLIC_DISCOVERY_RUN_ID || null;
  const airdropsIoPageDepth = parsePositiveInteger(env.PUBLIC_AIRDROPS_IO_PAGE_DEPTH, DEFAULT_AIRDROPS_IO_PAGE_DEPTH);

  await mkdir(dirname(logPath), { recursive: true });
  await mkdir(dirname(lockPath), { recursive: true });

  const lock = await acquireLock(lockPath, Number.parseInt(env.PUBLIC_DISCOVERY_LOCK_TTL_MS || '1800000', 10));
  if (!lock.acquired) {
    const result = { run_id: runId, status: 'public_discovery_lock_busy', submitted: 0 };
    await appendLog(logPath, result);
    return result;
  }

  try {
    const sourceResults = [];
    if (sources.includes('airdrops_io')) {
      sourceResults.push(await collectAirdropsIo({
        fetchImpl,
        maxCandidates: sourceLimit,
        timeoutMs,
        urls: buildAirdropsIoUrls(airdropsIoPageDepth),
        rotationOffset: sourceRotationOffset('airdrops_io', runId, sourceLimit),
      }));
    }
    if (sources.includes('airdropalert')) {
      sourceResults.push(await collectAirdropAlert({
        fetchImpl,
        maxCandidates: sourceLimit,
        timeoutMs,
        rotationOffset: sourceRotationOffset('airdropalert', runId, sourceLimit),
      }));
    }
    if (sources.includes('cryptorank_drophunting') || sources.includes('cryptorank')) {
      sourceResults.push(await collectCryptoRankDropHunting({
        fetchImpl,
        maxCandidates: sourceLimit,
        timeoutMs,
        rotationOffset: sourceRotationOffset('cryptorank_drophunting', runId, sourceLimit),
      }));
    }
    if (sources.includes('dropstab')) {
      sourceResults.push(await collectDropsTabActivities({
        fetchImpl,
        maxCandidates: sourceLimit,
        timeoutMs,
        rotationOffset: sourceRotationOffset('dropstab', runId, sourceLimit),
      }));
    }
    if (sources.includes('defillama')) {
      sourceResults.push(await collectDefiLlama({ fetchImpl, maxCandidates: sourceLimit, timeoutMs }));
    }
    if (sources.includes('coingecko')) {
      sourceResults.push(await collectCoinGeckoTrending({ fetchImpl, maxCandidates: sourceLimit, timeoutMs }));
    }
    if (sources.includes('github')) {
      sourceResults.push(await collectGitHubSearch({ fetchImpl, maxCandidates: sourceLimit, env, timeoutMs }));
    }
    if (sources.includes('bitmain')) {
      sourceResults.push(await collectBitmainSupport({ fetchImpl, maxCandidates: sourceLimit, env, timeoutMs }));
    }
    if (sources.includes('antpool_pow')) {
      sourceResults.push(await collectAntpoolPowCommunity({ fetchImpl, maxCandidates: sourceLimit, env, timeoutMs }));
    }
    if (sources.includes('bitcointalk_altcoins') || sources.includes('bitcointalk')) {
      sourceResults.push(await collectBitcointalkAltcoinAnnouncements({ fetchImpl, maxCandidates: sourceLimit, env, timeoutMs }));
    }

    const candidates = diversifyCandidatesBySource(sourceResults, maxCandidates);
    const allSourcesFailed = sourceResults.length > 0 && sourceResults.every((result) => result.status === 'failed');
    const result = {
      run_id: runId,
      status: allSourcesFailed ? 'public_discovery_failed' : (candidates.length ? 'dry_run' : 'no_public_candidates'),
      sources,
      limits: { max_candidates: maxCandidates, source_limit: sourceLimit },
      submitted: candidates.length,
      payload: { candidates },
      source_statuses: sourceResults.map(({ source, status, reason, count }) => ({ source, status, reason, count })),
    };
    await appendLog(logPath, result);
    return result;
  } finally {
    await lock.release();
  }
}

export async function collectAirdropAlert({ fetchImpl = fetch, maxCandidates = 30, timeoutMs = 15000, urls = AIRDROPALERT_URLS, rotationOffset = 0 } = {}) {
  const candidates = [];
  const failures = [];
  for (const url of urls) {
    try {
      const html = await fetchText(fetchImpl, url, {}, timeoutMs);
      candidates.push(...parseAirdropAlertListings(html, url));
    } catch (error) {
      failures.push(`${url}: ${error.message}`);
    }
  }
  const deduped = rotateCandidates(dedupeCandidates(candidates), rotationOffset).slice(0, maxCandidates);
  return {
    source: 'airdropalert',
    status: failures.length && !deduped.length ? 'failed' : 'ok',
    reason: failures.join('; ') || undefined,
    count: deduped.length,
    candidates: deduped,
  };
}

export async function collectCryptoRankDropHunting({ fetchImpl = fetch, maxCandidates = 30, timeoutMs = 15000, url = CRYPTORANK_DROPHUNTING_URL, rotationOffset = 0 } = {}) {
  try {
    const html = await fetchText(fetchImpl, url, {}, timeoutMs);
    const candidates = rotateCandidates(dedupeCandidates(parseCryptoRankDropHunting(html)), rotationOffset).slice(0, maxCandidates);
    return { source: 'cryptorank_drophunting', status: 'ok', count: candidates.length, candidates };
  } catch (error) {
    return { source: 'cryptorank_drophunting', status: 'failed', reason: error.message, count: 0, candidates: [] };
  }
}

export async function collectAirdropsIo({ fetchImpl = fetch, maxCandidates = 30, timeoutMs = 15000, urls = AIRDROPS_IO_URLS, rotationOffset = 0 } = {}) {
  const candidates = [];
  const failures = [];
  for (const url of urls) {
    try {
      const html = await fetchText(fetchImpl, url, {}, timeoutMs);
      candidates.push(...parseAirdropsIoCards(html, url));
    } catch (error) {
      failures.push(`${url}: ${error.message}`);
    }
  }
  const deduped = rotateCandidates(dedupeCandidates(candidates), rotationOffset).slice(0, maxCandidates);
  return {
    source: 'airdrops_io',
    status: failures.length && !deduped.length ? 'failed' : 'ok',
    reason: failures.join('; ') || undefined,
    count: deduped.length,
    candidates: deduped,
  };
}

export async function collectDropsTabActivities({ fetchImpl = fetch, maxCandidates = 15, timeoutMs = 15000, rotationOffset = 0 } = {}) {
  try {
    const html = await fetchText(fetchImpl, DROPSTAB_ACTIVITIES_URL, {}, timeoutMs);
    const candidates = rotateCandidates(dedupeCandidates(parseDropsTabActivities(html)), rotationOffset)
      .slice(0, maxCandidates)
      .map((activity) => ({
        name: activity.projectName,
        source: 'public_dropstab_activities',
        evidence: [
          {
            source_url: activity.url,
            quote_text: activity.quoteText.slice(0, 500),
            source_type: 'dropstab_activity',
            supports_fact: inferOpportunityFact(activity),
            access_status: 'candidate_only',
            claim: `DropsTab activities 发现候选机会 ${activity.projectName}（${activity.activityType || 'activity'}），仍需 AI 和官方来源核验。`,
            captured_at: new Date().toISOString(),
          },
        ],
        metadata: {
          activity_title: activity.activityTitle,
          activity_type: activity.activityType || null,
          activity_date: activity.activityDate || null,
        },
      }));
    return { source: 'dropstab', status: 'ok', count: candidates.length, candidates };
  } catch (error) {
    return { source: 'dropstab', status: 'failed', reason: error.message, count: 0, candidates: [] };
  }
}

export async function collectDefiLlama({ fetchImpl = fetch, maxCandidates = 15, timeoutMs = 15000 } = {}) {
  try {
    const response = await fetchJson(fetchImpl, 'https://api.llama.fi/protocols', {}, timeoutMs);
    const candidates = response
      .filter((item) => item?.name && item?.url && item?.description)
      .filter((item) => String(item.category || '').toLowerCase() !== 'cex')
      .sort((a, b) => Number(b.listedAt || 0) - Number(a.listedAt || 0))
      .slice(0, maxCandidates)
      .map((item) => ({
        name: item.name,
        source: 'public_defillama',
        evidence: [
          {
            source_url: item.slug ? `https://defillama.com/protocol/${item.slug}` : item.url,
            quote_text: String(item.description).replace(/\s+/g, ' ').trim().slice(0, 500),
            source_type: 'defillama',
            supports_fact: 'project_exists',
            access_status: 'candidate_only',
            claim: `DefiLlama 发现候选项目 ${item.name}，仍需 AI 和服务器回读核验。`,
            captured_at: new Date().toISOString(),
          },
        ],
        metadata: {
          category: item.category || null,
          chains: Array.isArray(item.chains) ? item.chains.slice(0, 8) : [],
          listed_at: item.listedAt || null,
        },
      }));
    return { source: 'defillama', status: 'ok', count: candidates.length, candidates };
  } catch (error) {
    return { source: 'defillama', status: 'failed', reason: error.message, count: 0, candidates: [] };
  }
}

export async function collectCoinGeckoTrending({ fetchImpl = fetch, maxCandidates = 15, timeoutMs = 15000 } = {}) {
  try {
    const response = await fetchJson(fetchImpl, 'https://api.coingecko.com/api/v3/search/trending', {}, timeoutMs);
    const candidates = (response.coins || [])
      .map((entry) => entry.item)
      .filter((item) => item?.name && item?.id)
      .slice(0, maxCandidates)
      .map((item) => ({
        name: item.name,
        source: 'public_coingecko_trending',
        evidence: [
          {
            source_url: `https://www.coingecko.com/en/coins/${item.id}`,
            quote_text: `${item.name} (${String(item.symbol || '').toUpperCase()}) is listed in CoinGecko trending search results.`,
            source_type: 'coingecko_trending',
            supports_fact: 'project_exists',
            access_status: 'candidate_only',
            claim: `CoinGecko trending 发现候选项目 ${item.name}，仍需 AI 和服务器回读核验。`,
            captured_at: new Date().toISOString(),
          },
        ],
        metadata: {
          symbol: item.symbol || null,
          market_cap_rank: item.market_cap_rank || null,
          coin_id: item.coin_id || null,
        },
      }));
    return { source: 'coingecko', status: 'ok', count: candidates.length, candidates };
  } catch (error) {
    return { source: 'coingecko', status: 'failed', reason: error.message, count: 0, candidates: [] };
  }
}

export async function collectGitHubSearch({ fetchImpl = fetch, maxCandidates = 15, env = process.env, timeoutMs = 15000 } = {}) {
  const queries = parseCsv(env.PUBLIC_DISCOVERY_GITHUB_QUERIES, DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES);
  const candidates = [];
  const failures = [];
  for (const query of queries) {
    try {
      const url = new URL('https://api.github.com/search/repositories');
      url.searchParams.set('q', query);
      url.searchParams.set('sort', 'updated');
      url.searchParams.set('order', 'desc');
      url.searchParams.set('per_page', String(Math.min(maxCandidates, 10)));
      const response = await fetchJson(fetchImpl, url.toString(), {
        headers: { accept: 'application/vnd.github+json' },
      }, timeoutMs);
      for (const repo of response.items || []) {
        if (!repo?.full_name || !repo?.html_url) continue;
        const description = String(repo.description || repo.full_name).replace(/\s+/g, ' ').trim();
        candidates.push({
          name: repo.name,
          source: 'public_github_search',
          evidence: [
            {
              source_url: repo.html_url,
              quote_text: description.slice(0, 500),
              source_type: 'github_repository',
              supports_fact: 'project_exists',
              access_status: 'candidate_only',
              claim: `GitHub 搜索发现候选仓库 ${repo.full_name}，仍需 AI 判断是否为真实加密项目。`,
              captured_at: new Date().toISOString(),
            },
          ],
          metadata: {
            full_name: repo.full_name,
            query,
            stars: repo.stargazers_count || 0,
            updated_at: repo.updated_at || null,
          },
        });
      }
    } catch (error) {
      failures.push(`${query}: ${error.message}`);
    }
  }
  const deduped = dedupeCandidates(candidates).slice(0, maxCandidates);
  return {
    source: 'github',
    status: failures.length && !deduped.length ? 'failed' : 'ok',
    reason: failures.join('; ') || undefined,
    count: deduped.length,
    candidates: deduped,
  };
}

export async function collectBitmainSupport({ fetchImpl = fetch, maxCandidates = 15, env = process.env, timeoutMs = 15000 } = {}) {
  const sectionIds = parseCsv(env.PUBLIC_DISCOVERY_BITMAIN_SECTION_IDS, DEFAULT_BITMAIN_SECTION_IDS);
  const candidates = [];
  const failures = [];
  const articles = [];
  for (const sectionId of sectionIds) {
    try {
      const url = `https://support.bitmain.com/api/v2/help_center/en-us/sections/${encodeURIComponent(sectionId)}/articles.json?per_page=30`;
      const response = await fetchJson(fetchImpl, url, {}, timeoutMs);
      articles.push(...(response.articles || []));
    } catch (error) {
      failures.push(`${sectionId}: ${error.message}`);
    }
  }
  articles
    .sort((a, b) => Date.parse(b.updated_at || b.edited_at || b.created_at || 0) - Date.parse(a.updated_at || a.edited_at || a.created_at || 0))
    .forEach((article) => candidates.push(...bitmainCandidatesFromArticle(article)));
  const deduped = dedupeCandidates(candidates).slice(0, maxCandidates);
  return {
    source: 'bitmain',
    status: failures.length && !deduped.length ? 'failed' : 'ok',
    reason: failures.join('; ') || undefined,
    count: deduped.length,
    candidates: deduped,
  };
}

export async function collectAntpoolPowCommunity({ fetchImpl = fetch, maxCandidates = 15, env = process.env, timeoutMs = 8000 } = {}) {
  try {
    const url = new URL(env.PUBLIC_DISCOVERY_ANTPOOL_POW_URL || ANTPOOL_POW_POSTS_URL);
    url.searchParams.set('per_page', String(Math.min(Math.max(maxCandidates, 10), 100)));
    url.searchParams.set('page', '1');
    url.searchParams.set('orderby', 'date');
    url.searchParams.set('order', 'desc');
    const maxRetries = parseNonNegativeInteger(env.ANTPOOL_POW_MAX_RETRIES || env.PUBLIC_DISCOVERY_MAX_RETRIES, 1);
    const retryDelayMs = parseNonNegativeInteger(env.ANTPOOL_POW_RETRY_DELAY_MS || '', null);
    const maxRetryDelayMs = parsePositiveInteger(env.ANTPOOL_POW_MAX_RETRY_DELAY_MS || '', 120000);
    const posts = await fetchJsonWithRetry(fetchImpl, url.toString(), {
      headers: {
        accept: 'application/json, text/plain, */*',
        referer: 'https://www.antpool.com/powCommunity?lang=zh',
      },
    }, timeoutMs, { maxRetries, retryDelayMs, maxRetryDelayMs });
    const candidates = (Array.isArray(posts) ? posts : [])
      .map(antpoolPowCandidateFromPost)
      .filter(Boolean)
      .slice(0, maxCandidates);
    return {
      source: 'antpool_pow',
      status: 'ok',
      count: candidates.length,
      candidates: dedupeCandidates(candidates),
    };
  } catch (error) {
    return { source: 'antpool_pow', status: 'failed', reason: error.message, count: 0, candidates: [] };
  }
}

export async function collectBitcointalkAltcoinAnnouncements({ fetchImpl = fetch, maxCandidates = 30, env = process.env, timeoutMs = 15000, urls, now = new Date() } = {}) {
  const boardUrls = urls || parseCsv(env.PUBLIC_DISCOVERY_BITCOINTALK_ALTCOINS_URLS, BITCOINTALK_ALTCOINS_BOARD_URLS);
  const maxTopicAgeDays = parsePositiveInteger(env.PUBLIC_DISCOVERY_BITCOINTALK_MAX_TOPIC_AGE_DAYS, 3);
  const candidates = [];
  const failures = [];
  for (const url of boardUrls) {
    try {
      const html = await fetchText(fetchImpl, url, {
        headers: {
          'user-agent': 'Mozilla/5.0 CryptoRadarBot/1.0 (+local candidate discovery)',
        },
      }, timeoutMs);
      const boardCandidates = parseBitcointalkAltcoinAnnouncements(html, url);
      for (const candidate of boardCandidates) {
        const topicUrl = candidate.evidence?.[0]?.source_url;
        const topicDetail = await fetchBitcointalkTopicDetail(fetchImpl, topicUrl, timeoutMs, now);
        if (!topicDetail?.createdAtDate || !isRecentBitcointalkTopic(topicDetail.createdAtDate, now, maxTopicAgeDays)) continue;
        candidates.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            topic_created_at: topicDetail.createdAtText,
            topic_created_at_iso: topicDetail.createdAtDate.toISOString(),
            topic_age_days_limit: maxTopicAgeDays,
          },
        });
        if (candidates.length >= maxCandidates) break;
      }
    } catch (error) {
      failures.push(`${url}: ${error.message}`);
    }
    if (candidates.length >= maxCandidates) break;
  }
  const deduped = dedupeCandidates(candidates).slice(0, maxCandidates);
  return {
    source: 'bitcointalk_altcoins',
    status: failures.length && !deduped.length ? 'failed' : 'ok',
    reason: failures.join('; ') || undefined,
    count: deduped.length,
    candidates: deduped,
  };
}

async function fetchBitcointalkTopicDetail(fetchImpl, topicUrl, timeoutMs, now) {
  if (!topicUrl) return null;
  try {
    const html = await fetchText(fetchImpl, topicUrl, {
      headers: {
        'user-agent': 'Mozilla/5.0 CryptoRadarBot/1.0 (+local topic verification)',
      },
    }, timeoutMs);
    return parseBitcointalkTopicDetail(html, now);
  } catch {
    return null;
  }
}

function parseBitcointalkTopicDetail(html, now) {
  const normalized = decodeHtml(String(html || ''));
  const firstPostMatch = normalized.match(/<div\b[^>]*class=["'][^"']*\bsubject\b[^"']*["'][^>]*>[\s\S]*?<\/div>\s*<div\b[^>]*class=["'][^"']*\bsmalltext\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const createdAtText = extractBitcointalkDateText(firstPostMatch?.[1] || '');
  const createdAtDate = parseBitcointalkDate(createdAtText, now);
  if (!createdAtText || !createdAtDate) return null;
  return { createdAtText, createdAtDate };
}

function extractBitcointalkDateText(fragment) {
  return compactWhitespace(htmlToText(fragment || ''))
    .replace(/\s*Last edit:.+$/i, '')
    .trim();
}

function parseBitcointalkDate(value, now = new Date()) {
  const text = compactWhitespace(value);
  const relativeMatch = text.match(/^(Today|Yesterday)\s+at\s+(\d{1,2}):(\d{2}):(\d{2})\s+(AM|PM)$/i);
  if (relativeMatch) {
    const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (/yesterday/i.test(relativeMatch[1])) base.setUTCDate(base.getUTCDate() - 1);
    return new Date(Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth(),
      base.getUTCDate(),
      toTwentyFourHour(relativeMatch[2], relativeMatch[5]),
      Number.parseInt(relativeMatch[3], 10),
      Number.parseInt(relativeMatch[4], 10),
    ));
  }
  const absoluteMatch = text.match(/^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4}),\s+(\d{1,2}):(\d{2}):(\d{2})\s+(AM|PM)$/);
  if (!absoluteMatch) return null;
  const month = BITCOINTALK_MONTHS[absoluteMatch[1].toLowerCase()];
  if (!Number.isInteger(month)) return null;
  return new Date(Date.UTC(
    Number.parseInt(absoluteMatch[3], 10),
    month,
    Number.parseInt(absoluteMatch[2], 10),
    toTwentyFourHour(absoluteMatch[4], absoluteMatch[7]),
    Number.parseInt(absoluteMatch[5], 10),
    Number.parseInt(absoluteMatch[6], 10),
  ));
}

function toTwentyFourHour(hourValue, meridiem) {
  const hour = Number.parseInt(hourValue, 10);
  if (/am/i.test(meridiem)) return hour === 12 ? 0 : hour;
  return hour === 12 ? 12 : hour + 12;
}

function isRecentBitcointalkTopic(createdAt, now = new Date(), maxAgeDays = 3) {
  const createdTime = createdAt instanceof Date ? createdAt.getTime() : Number.NaN;
  const nowTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(createdTime) || !Number.isFinite(nowTime)) return false;
  const ageMs = nowTime - createdTime;
  return ageMs >= -5 * 60 * 1000 && ageMs <= maxAgeDays * 24 * 60 * 60 * 1000;
}

function parseBitcointalkAltcoinAnnouncements(html, boardUrl) {
  const text = decodeHtml(String(html || ''));
  const rows = extractBitcointalkTopicRows(text);
  const candidates = [];
  for (const row of rows) {
    const topic = extractBitcointalkTopic(row, boardUrl);
    if (!topic || !hasBitcointalkMiningSignal(topic.title)) continue;
    const projectName = deriveBitcointalkProjectName(topic.title);
    if (!projectName || isBitcointalkStickyOrRule(projectName, topic.title)) continue;
    candidates.push({
      name: projectName,
      source: 'public_bitcointalk_altcoins',
      evidence: [
        {
          source_url: topic.url,
          quote_text: topic.quoteText.slice(0, 500),
          source_type: 'bitcointalk_altcoin_announcement',
          supports_fact: inferBitcointalkMiningFact(topic.title),
          access_status: 'candidate_only',
          claim: `Bitcointalk Announcements (Altcoins) 发现挖矿候选 ${projectName}，仅作为论坛线索，仍需 AI 核验官网、代码、链参数、矿池和收益风险。`,
          captured_at: new Date().toISOString(),
        },
      ],
      metadata: {
        board_url: boardUrl,
        topic_url: topic.url,
        topic_id: topic.topicId,
        topic_title: topic.title,
        started_by: topic.startedBy || null,
        replies: topic.replies,
        views: topic.views,
        last_post_at: topic.lastPostAt || null,
        last_post_by: topic.lastPostBy || null,
        mining_signal: inferBitcointalkMiningFact(topic.title),
      },
    });
  }
  return candidates;
}

function extractBitcointalkTopicRows(html) {
  const rows = [];
  const pattern = /<tr\b[^>]*>[\s\S]*?<span\s+id=["']msg_\d+["'][\s\S]*?<\/tr>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    rows.push(match[0]);
  }
  return rows;
}

function extractBitcointalkTopic(row, boardUrl) {
  const titleMatch = row.match(/<span\s+id=["']msg_(\d+)["'][^>]*>\s*<a\s+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/span>/i);
  if (!titleMatch) return null;
  const title = compactWhitespace(htmlToText(titleMatch[3]));
  const url = normalizeForumUrl(titleMatch[2], boardUrl);
  const topicId = extractBitcointalkTopicId(url);
  const afterTitle = row.slice(titleMatch.index + titleMatch[0].length);
  const cells = extractBitcointalkCells(afterTitle);
  const authorCell = cells.find((cell) => /width=["']14%["']/i.test(cell.attrs))
    || cells.find((cell) => /action=profile/i.test(cell.html))
    || cells.find((cell) => !/lastpostcol/i.test(cell.attrs) && !/^\d+$/.test(cell.text));
  const startedBy = authorCell?.text || null;
  const numberCells = cells
    .filter((cell) => /width=["']4%["']/i.test(cell.attrs))
    .map((cell) => cell.text.replace(/[^\d]/g, ''));
  const fallbackNumberCells = numberCells.length >= 2
    ? numberCells
    : cells
      .filter((cell) => !/lastpostcol/i.test(cell.attrs))
      .map((cell) => cell.text.replace(/[^\d]/g, ''))
      .filter(Boolean);
  const metricCells = numberCells.length >= 2 ? numberCells : fallbackNumberCells;
  const replies = parseNonNegativeInteger(metricCells[0], 0);
  const views = parseNonNegativeInteger(metricCells[1], 0);
  const lastPostMatch = afterTitle.match(/<td\b[^>]*lastpostcol[^>]*>([\s\S]*?)<\/td>/i);
  const lastPostText = compactWhitespace(htmlToText(lastPostMatch?.[1] || ''));
  const lastPostBy = (lastPostText.match(/\bby\s+(.+)$/i)?.[1] || '').trim() || null;
  const lastPostAt = lastPostBy ? lastPostText.replace(/\s*by\s+.+$/i, '').trim() : lastPostText || null;
  return {
    title,
    url,
    topicId,
    startedBy,
    replies,
    views,
    lastPostAt,
    lastPostBy,
    quoteText: `${title}. Started by ${startedBy || 'unknown'}; replies ${replies}; views ${views}; last post ${lastPostAt || 'unknown'}${lastPostBy ? ` by ${lastPostBy}` : ''}.`,
  };
}

function extractBitcointalkCells(fragment) {
  return [...String(fragment || '').matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)]
    .map((cell) => ({
      attrs: cell[1] || '',
      html: cell[2] || '',
      text: compactWhitespace(htmlToText(cell[2] || '')),
    }));
}

function hasBitcointalkMiningSignal(title) {
  const text = String(title || '');
  const hasAnnouncementSignal = /(?:^|\s|\[)(?:pre-?ann|re-?ann|ann)(?:\]|\s|[-:|])/i.test(text);
  const hasMiningSignal = /\b(cpu|gpu|pow|proof[-\s]?of[-\s]?work|mineable|mining|mined|miner|mining pool|hashrate|hash rate|algorithm|yespower|randomx|sha256|sha-256|scrypt|kawpow|xelis|ghostrider)\b/i.test(text);
  const hasLaunchSignal = /\b(launch|fair launch|mainnet|new coin|coin)\b/i.test(text);
  return hasAnnouncementSignal || (hasLaunchSignal && hasMiningSignal);
}

function inferBitcointalkMiningFact(title) {
  if (/\b(reward|rewards|block reward|bonus|airdrop)\b/i.test(title)) return 'mining_reward';
  if (/\b(cpu|gpu|pow|proof[-\s]?of[-\s]?work|mineable|mining|mined|miner|mining pool|hashrate|hash rate|algorithm|yespower|randomx|sha256|sha-256|scrypt|kawpow|xelis)\b/i.test(title)) return 'mining_program';
  if (/\b(launch|fair launch|mainnet)\b/i.test(title)) return 'campaign_window';
  return 'campaign_window';
}

function deriveBitcointalkProjectName(title) {
  const cleaned = compactWhitespace(title)
    .replace(/[–—�]/g, '-')
    .replace(/^(\[[^\]]+\]\s*)+/i, '')
    .replace(/^(?:re-)?ann\s*[-:|]\s*/i, '')
    .replace(/^\((?:unofficial|official)\)\s*/i, '')
    .replace(/^new\s+coin\s+/i, '')
    .replace(/^\[[^\]\s]{1,10}\s+/i, '')
    .replace(/^[^\w([]+/, '')
    .trim();
  const patterns = [
    cleaned.match(/^([A-Za-z0-9][A-Za-z0-9 ._'/-]{1,60}?)\s+[-|:]/),
    cleaned.match(/^([A-Za-z0-9][A-Za-z0-9 ._'/-]{1,60}?)\s+\(/),
    cleaned.match(/^([A-Za-z0-9][A-Za-z0-9 ._'/-]{1,60}?)(?:\s+new\s+|\s+fair\s+|\s+cpu\s+|\s+gpu\s+|\s+pow\s+|\s+mining\s+)/i),
  ].filter(Boolean);
  const raw = patterns.length ? patterns[0][1] : cleaned.split(/\s{2,}/)[0];
  return cleanupBitcointalkProjectName(raw || cleaned);
}

function cleanupBitcointalkProjectName(value) {
  return compactWhitespace(value)
    .replace(/\b(new|coin|launch|fair launch|cpu|gpu|pow|proof of work|mineable|mining|mined|miner|algorithm|mainnet)\b.*$/i, '')
    .replace(/\s*\[[^\]]+\]\s*/g, ' ')
    .replace(/\s*\((?:cpu|gpu|pow|ann|coin|mining|algorithm)[^)]*\)\s*/gi, ' ')
    .replace(/^[\W_]+|[\W_]+$/g, '')
    .trim();
}

function isBitcointalkStickyOrRule(projectName, title) {
  return /advertising spam|posting|banned|rules|guidelines|malware|giveaway/i.test(`${projectName} ${title}`);
}

function normalizeForumUrl(value, baseUrl) {
  return new URL(decodeHtml(value), baseUrl || 'https://bitcointalk.org').toString();
}

function extractBitcointalkTopicId(url) {
  try {
    return new URL(url).searchParams.get('topic')?.split('.')[0] || null;
  } catch {
    return null;
  }
}

function antpoolPowCandidateFromPost(post) {
  const title = htmlToText(post?.title?.rendered || post?.title || '');
  const body = String(post?.content?.rendered || post?.content || '');
  const excerpt = String(post?.excerpt?.rendered || post?.excerpt || '');
  const text = compactWhitespace(htmlToText(`${title}\n${excerpt}\n${body}`));
  if (!title || !hasAntpoolPowSignal(text)) return null;
  const project = deriveAntpoolPowProject(title, text);
  if (!project.name) return null;
  const sourceUrl = normalizeAntpoolPostUrl(post?.link, post?.id);
  const officialLinks = extractLinks(body)
    .filter((link) => !isAntpoolOrBitmainUrl(link))
    .slice(0, 8);
  const supportsFact = inferAntpoolPowFact(text);
  return {
    name: project.name,
    source: 'public_antpool_pow_community',
    evidence: [
      {
        source_url: sourceUrl,
        quote_text: text.slice(0, 500),
        source_type: 'antpool_pow_community',
        supports_fact: supportsFact,
        access_status: 'candidate_only',
        claim: `ANTPOOL PoW 社区发现挖矿候选 ${project.name}${project.symbol ? `（${project.symbol}）` : ''}，原帖内容和官方链接已保存，仍需 AI 交叉核验项目真实性与收益风险。`,
        captured_at: new Date().toISOString(),
      },
    ],
    metadata: {
      post_id: post?.id || null,
      post_title: title,
      post_link: sourceUrl,
      post_published_at: post?.date_gmt || post?.date || null,
      post_modified_at: post?.modified_gmt || post?.modified || null,
      coin_symbol: project.symbol || null,
      official_links: officialLinks,
      antpool_source_detail: 'pow_community_post',
      post_snapshot_text: text.slice(0, 2000),
    },
  };
}

function hasAntpoolPowSignal(text) {
  const normalized = String(text || '').toLowerCase();
  return [
    'mine',
    'mining',
    'miner',
    'reward',
    'rewards',
    'campaign',
    'pool',
    'pow',
    'hashrate',
    'official website',
    'mainnet',
    'launch',
    '挖矿',
    '奖励',
    '收益',
    '矿池',
    '上线',
    '官网',
  ].some((keyword) => normalized.includes(keyword));
}

function deriveAntpoolPowProject(title, text) {
  const candidates = [
    title.match(/\bANTPOOL\s+([A-Z][A-Za-z0-9 .'-]{2,80}?)\s*\(([A-Z0-9]{2,12})\)/i),
    title.match(/\bHow to Mine\s+([A-Z][A-Za-z0-9 .'-]{2,80}?)\s*\(([A-Z0-9]{2,12})\)/i),
    text.match(/\bProject\s*:\s*([A-Z][A-Za-z0-9 .'-]{2,80}?)\s*\(([A-Z0-9]{2,12})\)/i),
    text.match(/\b(?:Coin|Token)\s*:\s*([A-Z][A-Za-z0-9 .'-]{2,80}?)\s*\(([A-Z0-9]{2,12})\)/i),
  ].filter(Boolean);
  if (candidates.length) {
    return {
      name: cleanupAntpoolProjectName(candidates[0][1]),
      symbol: String(candidates[0][2] || '').toUpperCase(),
    };
  }
  const fallback = cleanupAntpoolProjectName(title);
  return { name: fallback, symbol: '' };
}

function cleanupAntpoolProjectName(value) {
  return compactWhitespace(value)
    .replace(/^ANTPOOL\s+/i, '')
    .replace(/\s*\(([A-Z0-9]{2,12})\).*/i, '')
    .replace(/\s+(mining tutorial|mining campaign|mining|campaign|launch|pool|pow community|official).*$/i, '')
    .replace(/^How to Mine\s+/i, '')
    .trim();
}

function inferAntpoolPowFact(text) {
  const normalized = String(text || '').toLowerCase();
  if (/reward|rewards|bonus|prize|奖励|赏金|收益/.test(normalized)) return 'mining_reward';
  if (/campaign|event|activity|活动/.test(normalized)) return 'campaign_window';
  return 'mining_program';
}

function normalizeAntpoolPostUrl(link, id) {
  if (link) return new URL(String(link), 'https://www.antpool.com').toString();
  return id ? `https://www.antpool.com/powCommunity/detail/${encodeURIComponent(id)}` : 'https://www.antpool.com/powCommunity';
}

function extractLinks(html) {
  const links = [];
  const seen = new Set();
  const pattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = pattern.exec(html || '')) !== null) {
    try {
      const url = new URL(decodeHtml(match[1]), 'https://www.antpool.com').toString();
      if (seen.has(url)) continue;
      seen.add(url);
      links.push(url);
    } catch {
      // Ignore malformed post links; the original text snapshot is still retained.
    }
  }
  return links;
}

function isAntpoolOrBitmainUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'antpool.com' || host.endsWith('.antpool.com') || host === 'bitmain.com' || host.endsWith('.bitmain.com');
  } catch {
    return false;
  }
}

function bitmainCandidatesFromArticle(article) {
  const title = String(article.title || article.name || '').trim();
  const body = String(article.body || '');
  const text = htmlToText(body);
  const rows = extractBitmainAlgorithmRows(body);
  const mappedTitle = bitmainSpecCandidateFromTitle(article, text);
  return [
    ...(mappedTitle ? [mappedTitle] : []),
    ...rows.map((row) => bitmainCandidateFromMiningRow({ row, article, title, text, sourceDetail: 'algorithm_table' })),
  ];
}

function bitmainCandidateFromMiningRow({ row, article, title, text, sourceDetail }) {
  return {
    name: row.fullName,
    source: 'public_bitmain_support',
    evidence: [
      {
        source_url: article.html_url,
        quote_text: `${row.symbol} ${row.fullName} ${row.algorithm} ${row.antminer}`.slice(0, 500),
        source_type: 'bitmain_support',
        supports_fact: 'mining_program',
        access_status: 'candidate_only',
        claim: `BITMAIN 支持文章发现可挖矿项目 ${row.fullName}（${row.symbol}），矿机/算法信息仍需 AI 和官方项目来源交叉核验。`,
        captured_at: new Date().toISOString(),
      },
    ],
    metadata: {
      coin_symbol: row.symbol,
      algorithm: row.algorithm,
      antminer: row.antminer,
      bitmain_article_title: title,
      bitmain_article_updated_at: article.updated_at || null,
      bitmain_article_summary: text.slice(0, 240),
      bitmain_source_detail: sourceDetail,
    },
  };
}

function bitmainSpecCandidateFromTitle(article, text) {
  const title = String(article.title || article.name || '').trim();
  const row = inferMiningRowFromAntminerTitle(title);
  if (!row) return null;
  return bitmainCandidateFromMiningRow({
    row,
    article,
    title,
    text,
    sourceDetail: 'antminer_specification_title',
  });
}

function inferMiningRowFromAntminerTitle(title) {
  const normalized = String(title || '').replace(/\s+/g, ' ').trim();
  if (!/\b(specifications?|specification)\b/i.test(normalized)) return null;
  const model = extractAntminerModel(normalized);
  if (!model) return null;
  const upper = model.toUpperCase();
  if (/^KS\d/.test(upper)) return { symbol: 'KAS', fullName: 'Kaspa', algorithm: 'kHeavyHash', antminer: model };
  if (/^AL\d/.test(upper) || /\bALPH\b/i.test(normalized)) return { symbol: 'ALPH', fullName: 'Alephium', algorithm: 'Blake3', antminer: model };
  if (/^Z\d/.test(upper)) return { symbol: 'ZEC', fullName: 'Zcash', algorithm: 'Equihash', antminer: model };
  if (/^L\d/.test(upper)) return { symbol: 'LTC', fullName: 'Litecoin', algorithm: 'Scrypt', antminer: model };
  if (/^DR\d/.test(upper)) return { symbol: 'DCR', fullName: 'Decred', algorithm: 'Blake256R14', antminer: model };
  if (/^D\d/.test(upper)) return { symbol: 'DASH', fullName: 'Dash', algorithm: 'X11', antminer: model };
  if (/^K\d/.test(upper)) return { symbol: 'CKB', fullName: 'Nervos Network', algorithm: 'Eaglesong', antminer: model };
  if (/^KA\d/.test(upper)) return { symbol: 'KDA', fullName: 'Kadena', algorithm: 'Blake2S', antminer: model };
  if (/^E\d/.test(upper)) return { symbol: 'ETC', fullName: 'Ethereum Classic', algorithm: 'Etchash/Ethash', antminer: model };
  if (/^HS\d/.test(upper)) return { symbol: 'HNS', fullName: 'Handshake', algorithm: 'Blake2B+SHA3', antminer: model };
  if (/^X\d/.test(upper)) return { symbol: 'XMR', fullName: 'Monero', algorithm: 'RandomX', antminer: model };
  if (/^(S|T|V)\d/.test(upper) || /\bBitcoin Miner\b/i.test(normalized)) return { symbol: 'BTC', fullName: 'Bitcoin', algorithm: 'SHA256', antminer: model };
  return null;
}

function extractAntminerModel(title) {
  const explicit = title.match(/\b(?:ANTMINER|Miner)\s+([A-Z]{1,4}\d{1,3}(?:[a-z])?(?:\s*(?:XP|Pro|Hyd\.?|Imm\.?|SE|\+{1,2}))*)\b/i);
  if (explicit) return compactWhitespace(explicit[1]).replace(/\s+Hyd$/i, ' Hyd.');
  const generic = title.match(/\b([A-Z]{1,4}\d{1,3}(?:[a-z])?(?:\s*(?:XP|Pro|Hyd\.?|Imm\.?|SE|\+{1,2}))*)\s+Specifications?\b/i);
  return generic ? compactWhitespace(generic[1]).replace(/\s+Hyd$/i, ' Hyd.') : '';
}

function extractBitmainAlgorithmRows(html) {
  const rows = [];
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let match;
  while ((match = rowPattern.exec(html || '')) !== null) {
    const cells = [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map((cell) => cleanupBitmainCell(htmlToText(cell[1])));
    if (cells.length < 4) continue;
    const [symbol, fullName, algorithm, antminer] = cells;
    if (!symbol || !fullName || !algorithm || !antminer) continue;
    if (/cryptocur?rency|full name|algorithm|antminer/i.test(`${symbol} ${fullName}`)) continue;
    if (!looksLikeMineableProjectName(fullName)) continue;
    rows.push({ symbol, fullName, algorithm, antminer });
  }
  return rows;
}

function cleanupBitmainCell(value) {
  return compactWhitespace(value)
    .replace(/\s+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function looksLikeMineableProjectName(value) {
  const normalized = String(value || '').trim();
  return normalized.length >= 3 && /[a-z]/i.test(normalized) && !/^(full name|cryptocurrency|algorithm|antminer)$/i.test(normalized);
}

function dedupeCandidates(candidates) {
  const seen = new Set();
  const result = [];
  for (const candidate of candidates) {
    const key = `${candidate.name}`.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

function rotateCandidates(candidates, offset = 0) {
  if (!Array.isArray(candidates) || candidates.length <= 1) return candidates || [];
  const safeOffset = ((Number.parseInt(String(offset || 0), 10) % candidates.length) + candidates.length) % candidates.length;
  if (safeOffset === 0) return candidates;
  return [...candidates.slice(safeOffset), ...candidates.slice(0, safeOffset)];
}

export function sourceRotationOffset(source, runId, candidateCount) {
  const count = Number.parseInt(String(candidateCount || ''), 10);
  if (!Number.isFinite(count) || count <= 0 || !runId) return 0;
  const seed = `${source || 'source'}:${runId}`;
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash + seed.charCodeAt(index) * (index + 1)) % 2147483647;
  }
  return hash % count;
}

function diversifyCandidatesBySource(sourceResults, maxCandidates) {
  const queues = sourceResults.map((result) => dedupeCandidates(result.candidates || []));
  const seen = new Set();
  const result = [];
  let cursor = 0;
  while (result.length < maxCandidates && queues.some((queue) => queue.length > 0)) {
    const queue = queues[cursor % queues.length];
    cursor += 1;
    const candidate = queue.shift();
    if (!candidate) continue;
    const key = `${candidate.name}`.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

function parsePositiveInteger(raw, fallback) {
  const parsed = Number.parseInt(raw || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInteger(raw, fallback) {
  const parsed = Number.parseInt(raw || '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

async function fetchJsonWithRetry(fetchImpl, url, options = {}, timeoutMs = 15000, retryOptions = {}) {
  const maxRetries = parseNonNegativeInteger(retryOptions.maxRetries, 0);
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchJson(fetchImpl, url, options, timeoutMs);
    } catch (error) {
      if (attempt >= maxRetries || !isRetryableFetchError(error)) {
        throw error;
      }
      const delayMs = resolveRetryDelayMs(error, retryOptions);
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }
}

function isRetryableFetchError(error) {
  if (!error) return false;
  if (error.name === 'AbortError') return true;
  if (/aborted|timeout|timed out|gateway time-out|origin_gateway_timeout/i.test(String(error.message || ''))) return true;
  return [408, 425, 429, 500, 502, 503, 504].includes(Number(error.status));
}

function resolveRetryDelayMs(error, retryOptions = {}) {
  if (Number.isFinite(retryOptions.retryDelayMs)) {
    return Math.max(0, retryOptions.retryDelayMs);
  }
  const maxRetryDelayMs = parsePositiveInteger(retryOptions.maxRetryDelayMs, 120000);
  if (Number.isFinite(error?.retryAfterMs) && error.retryAfterMs > 0) {
    return Math.min(error.retryAfterMs, maxRetryDelayMs);
  }
  return Math.min(5000, maxRetryDelayMs);
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function fetchJson(fetchImpl, url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: options.signal || controller.signal,
      headers: {
        'user-agent': 'CryptoRadarPublicDiscovery/1.0',
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const body = await readResponseBody(response);
    const detail = parseHttpErrorDetail(body);
    const message = detail?.message ? `HTTP ${response.status} ${url}: ${detail.message}` : `HTTP ${response.status} ${url}`;
    const error = new Error(message);
    error.status = response.status;
    error.body = body;
    error.retryAfterMs = detail?.retryAfterMs;
    throw error;
  }
  return response.json();
}

async function readResponseBody(response) {
  if (typeof response.text !== 'function') return '';
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function parseHttpErrorDetail(body) {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body);
    const retryAfterSeconds = Number(parsed.retry_after);
    const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : undefined;
    const message = [
      parsed.error_name,
      parsed.title,
      parsed.detail,
    ].filter(Boolean).join(' - ');
    return { message, retryAfterMs };
  } catch {
    return { message: compactWhitespace(String(body)).slice(0, 240) };
  }
}

async function fetchText(fetchImpl, url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: options.signal || controller.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 CryptoRadarPublicDiscovery/1.0',
        accept: 'text/html,application/xhtml+xml',
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}`);
  }
  return response.text();
}

function parseAirdropAlertListings(html, pageUrl) {
  const articles = extractAirdropAlertArticles(html);
  const candidates = [];
  for (const article of articles) {
    const text = htmlToText(article.innerHtml);
    if (!hasAirdropAlertOpportunitySignal(text)) continue;
    const name = findAirdropAlertProjectName(article.innerHtml);
    const url = findAirdropAlertProjectUrl(article.innerHtml, pageUrl);
    if (!name || !url) continue;
    const category = findAirdropAlertCategory(article.attrs);
    const blockchain = findAirdropAlertBlockchain(article.attrs);
    const publishedAt = findAirdropAlertPublished(article.innerHtml);
    candidates.push({
      name,
      source: 'public_airdropalert',
      evidence: [
        {
          source_url: url,
          quote_text: compactWhitespace(text).slice(0, 500),
          source_type: 'airdropalert',
          supports_fact: inferAirdropAlertFact(text, category),
          access_status: 'candidate_only',
          claim: `AirdropAlert 发现候选机会 ${name}（${category || 'airdrop'}），仍需 AI 和官方来源交叉核验。`,
          captured_at: new Date().toISOString(),
        },
      ],
      metadata: {
        category: category || null,
        blockchain: blockchain || null,
        published_at_text: publishedAt || null,
        airdropalert_page: pageUrl,
      },
    });
  }
  return dedupeCandidates(candidates);
}

function extractAirdropAlertArticles(html) {
  const articles = [];
  const pattern = /<article\b([^>]*)>([\s\S]*?)<\/article>/gi;
  let match;
  while ((match = pattern.exec(html || '')) !== null) {
    const attrs = match[1] || '';
    if (!/\bairdrop_listing\b/i.test(attrs)) continue;
    articles.push({ attrs, innerHtml: match[2] || '' });
  }
  return articles;
}

function findAirdropAlertProjectName(innerHtml) {
  const title = innerHtml.match(/<h2\b[^>]*class=["'][^"']*\bentry-title\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i)
    || innerHtml.match(/<h[1-3]\b[^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
  return title ? cleanupProjectName(htmlToText(title[1])) : '';
}

function findAirdropAlertProjectUrl(innerHtml, pageUrl) {
  const titleLink = innerHtml.match(/<h2\b[^>]*class=["'][^"']*\bentry-title\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["']/i);
  const imageLink = innerHtml.match(/<a\b[^>]*class=["'][^"']*\bentry-featured-image-url\b[^"']*["'][^>]*href=["']([^"']+)["']/i);
  const href = titleLink?.[1] || imageLink?.[1] || '';
  if (!href) return '';
  try {
    const url = new URL(href, pageUrl || 'https://airdropalert.com/airdrops/');
    if (url.hostname !== 'airdropalert.com' && !url.hostname.endsWith('.airdropalert.com')) return '';
    if (!/\/airdrops\//i.test(url.pathname)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function findAirdropAlertCategory(attrs) {
  const matches = [...String(attrs || '').matchAll(/\bairdrop_category-([a-z0-9-]+)/gi)].map((match) => match[1]);
  const priority = ['potential-airdrops', 'verified', 'featured', 'new', 'earn-crypto'];
  return priority.find((item) => matches.includes(item)) || matches.find((item) => item !== 'earn-crypto') || matches[0] || '';
}

function findAirdropAlertBlockchain(attrs) {
  const match = String(attrs || '').match(/\bairdrop_blockchain-([a-z0-9-]+)/i);
  return match ? match[1] : '';
}

function findAirdropAlertPublished(innerHtml) {
  const match = String(innerHtml || '').match(/<span\b[^>]*class=["'][^"']*\bpublished\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
  return match ? compactWhitespace(htmlToText(match[1])) : '';
}

function hasAirdropAlertOpportunitySignal(text) {
  const normalized = String(text || '').toLowerCase();
  return /active|airdrop|earn|reward|rewards|points?|stake|staking|testnet|quest|trade|giveaway|farm/.test(normalized);
}

function inferAirdropAlertFact(text, category) {
  const normalized = `${category || ''} ${text || ''}`.toLowerCase();
  if (/testnet/.test(normalized)) return 'testnet_task';
  if (/points?|xp/.test(normalized)) return 'points_program';
  if (/stake|staking|farm/.test(normalized)) return 'points_program';
  return 'airdrop_program';
}

function parseCryptoRankDropHunting(html) {
  const nextData = parseNextData(html);
  const rows = nextData?.props?.pageProps?.fallbackTableData?.data || [];
  const candidates = [];
  for (const row of rows) {
    const name = row?.coin?.name || row?.name;
    const key = row?.key || row?.activityKey;
    if (!name || !key) continue;
    if (!isActiveCryptoRankDropStatus(row.status)) continue;
    const activityTypes = Array.isArray(row.activityTypes) ? row.activityTypes.filter(Boolean) : [];
    const rewardType = row.rewardType || row.reward || '';
    const quote = compactWhitespace([
      name,
      rewardType,
      activityTypes.join(', '),
      row.status,
      row.statusUpdatedAt ? `updated ${row.statusUpdatedAt}` : '',
    ].filter(Boolean).join('. '));
    if (!hasCryptoRankOpportunitySignal(`${rewardType} ${activityTypes.join(' ')} ${row.status}`)) continue;
    candidates.push({
      name: cleanupProjectName(name),
      source: 'public_cryptorank_drophunting',
      evidence: [
        {
          source_url: `https://cryptorank.io/drophunting/${encodeURIComponent(key)}`,
          quote_text: quote.slice(0, 500),
          source_type: 'cryptorank_drophunting',
          supports_fact: inferCryptoRankFact(activityTypes, rewardType),
          access_status: 'candidate_only',
          claim: `CryptoRank Drop Hunting 发现候选机会 ${name}（${row.status || rewardType || 'activity'}），仍需 AI 和官方来源交叉核验。`,
          captured_at: new Date().toISOString(),
        },
      ],
      metadata: {
        cryptorank_key: key,
        coin_key: row.coin?.key || null,
        symbol: row.coin?.symbol || null,
        status: row.status || null,
        status_updated_at: row.statusUpdatedAt || null,
        created_at: row.createdAt || null,
        reward_type: rewardType || null,
        activity_types: activityTypes,
        rating: row.rating ?? null,
        no_active_task: Boolean(row.noActiveTask),
      },
    });
  }
  return dedupeCandidates(candidates);
}

function parseNextData(html) {
  const match = String(html || '').match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try {
    return JSON.parse(decodeHtml(match[1]));
  } catch {
    try {
      return JSON.parse(match[1]);
    } catch {
      return null;
    }
  }
}

function isActiveCryptoRankDropStatus(status) {
  const normalized = String(status || '').toUpperCase();
  if (!normalized) return true;
  return ['POTENTIAL', 'CONFIRMED', 'VERIFICATION', 'REWARD_AVAILABLE'].includes(normalized);
}

function hasCryptoRankOpportunitySignal(text) {
  const normalized = String(text || '').toLowerCase();
  return /airdrop|testnet|point|staking|mint|role|social|quest|trading|node|ambassador|bounty|reward/.test(normalized);
}

function inferCryptoRankFact(activityTypes = [], rewardType = '') {
  const normalized = `${rewardType} ${activityTypes.join(' ')}`.toLowerCase();
  if (/point/.test(normalized)) return 'points_program';
  if (/testnet/.test(normalized)) return 'testnet_task';
  if (/node|mining/.test(normalized)) return 'mining_reward';
  return 'airdrop_program';
}

function parseDropsTabActivities(html) {
  const anchors = extractActivityAnchors(html);
  const activities = [];
  for (const anchor of anchors) {
    const text = htmlToText(anchor.innerHtml);
    if (!hasOpportunitySignal(text)) continue;
    const projectName = deriveProjectName(anchor.innerHtml, text);
    if (!projectName) continue;
    const activityType = findOpportunityType(text);
    const activityDate = findActivityDate(text);
    const activityTitle = activityType ? `${projectName} - ${activityType}` : projectName;
    activities.push({
      projectName,
      activityTitle,
      activityType,
      activityDate,
      url: absoluteDropstabUrl(anchor.href),
      quoteText: compactWhitespace(`${activityTitle}. ${text}`),
    });
  }
  return dedupeCandidates(activities.map((activity) => ({ name: activity.projectName, ...activity })));
}

function parseAirdropsIoCards(html, pageUrl) {
  const cards = extractAirdropsIoArticles(html);
  const candidates = [];
  for (const card of cards) {
    const text = htmlToText(card.innerHtml);
    const status = findAirdropsIoStatus(card.outerHtml, text);
    if (status === 'ended') continue;
    if (!hasAirdropsIoOpportunitySignal(text)) continue;
    const name = findAirdropsIoProjectName(card.innerHtml);
    const url = findAirdropsIoProjectUrl(card.innerHtml, pageUrl);
    if (!name || !url) continue;
    const supportsFact = inferAirdropsIoFact(text);
    const category = findAirdropsIoCategory(card.outerHtml);
    candidates.push({
      name,
      source: 'public_airdrops_io',
      evidence: [
        {
          source_url: url,
          quote_text: compactWhitespace(text).slice(0, 500),
          source_type: 'airdrops_io',
          supports_fact: supportsFact,
          access_status: 'candidate_only',
          claim: `Airdrops.io 发现候选机会 ${name}（${status || 'active'}），仍需 AI 和官方来源交叉核验。`,
          captured_at: new Date().toISOString(),
        },
      ],
      metadata: {
        airdrops_io_status: status || null,
        airdrops_io_category: category || null,
        airdrops_io_page: pageUrl,
        airdrops_io_temperature: findAirdropsIoTemperature(card.outerHtml) || null,
        published_at_compact: findAirdropsIoPublished(card.outerHtml) || null,
      },
    });
  }
  return candidates;
}

function extractAirdropsIoArticles(html) {
  const articles = [];
  const pattern = /<article\b([^>]*)>([\s\S]*?)<\/article>/gi;
  let match;
  while ((match = pattern.exec(html || '')) !== null) {
    const attrs = match[1] || '';
    const innerHtml = match[2] || '';
    if (!/\bproject\b/i.test(attrs) && !/\bairdrop-click\b/i.test(attrs)) continue;
    articles.push({ outerHtml: match[0], attrs, innerHtml });
  }
  return articles;
}

function findAirdropsIoProjectName(innerHtml) {
  const heading = innerHtml.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)
    || innerHtml.match(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i);
  return heading ? cleanupProjectName(htmlToText(heading[1])) : '';
}

function findAirdropsIoProjectUrl(innerHtml, pageUrl) {
  const headingLink = innerHtml.match(/<a\b[^>]*href=(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>\s*<h3\b/i);
  const anyLink = headingLink || innerHtml.match(/<a\b[^>]*href=(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const href = anyLink ? (anyLink[1] || anyLink[2] || anyLink[3] || '') : '';
  if (!href || /^\/visit\//i.test(href)) return '';
  try {
    const url = new URL(href, pageUrl || 'https://airdrops.io/');
    if (!/airdrops\.io$/i.test(url.hostname)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function findAirdropsIoStatus(outerHtml, text) {
  const normalized = `${outerHtml || ''} ${text || ''}`.toLowerCase();
  if (/\bended\b|\bexpired\b|\bclosed\b/.test(normalized)) return 'ended';
  if (/\bongoing\b|\bactive\b/.test(normalized)) return 'ongoing';
  if (/\bupcoming\b/.test(normalized)) return 'upcoming';
  return '';
}

function findAirdropsIoCategory(outerHtml) {
  const match = String(outerHtml || '').match(/\bcategories-([a-z0-9-]+)/i);
  return match ? match[1] : '';
}

function findAirdropsIoTemperature(outerHtml) {
  const match = String(outerHtml || '').match(/\bdata-temperature=["']?(\d+)/i);
  return match ? Number.parseInt(match[1], 10) : null;
}

function findAirdropsIoPublished(outerHtml) {
  const match = String(outerHtml || '').match(/\bdata-published=["']?(\d{8,14})/i);
  return match ? match[1] : '';
}

function hasAirdropsIoOpportunitySignal(text) {
  const normalized = String(text || '').toLowerCase();
  return /airdrop|claim|testnet|quest|earn|reward|rewards|points?|trade|refer|waitlist|role|token|giveaway|eligibility|confirmed|ongoing/.test(normalized);
}

function inferAirdropsIoFact(text) {
  const normalized = String(text || '').toLowerCase();
  if (/testnet|testnet tokens?/.test(normalized)) return 'testnet_task';
  if (/points?|xp/.test(normalized)) return 'points_program';
  if (/reward|rewards|giveaway|value:/.test(normalized)) return 'airdrop_program';
  if (/quest|trade|refer|waitlist|claim|earn/.test(normalized)) return 'airdrop_program';
  return 'airdrop_program';
}

function extractActivityAnchors(html) {
  const anchors = [];
  const pattern = /<a\b[^>]*href=["']([^"']*\/coins\/[^"']+\/activities[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    anchors.push({ href: match[1], innerHtml: match[2] });
  }
  return anchors;
}

function deriveProjectName(innerHtml, text) {
  const secondaryName = extractFirstClassText(innerHtml, /(?=.*\bflex-1\b)(?=.*\btext-xs\b)(?=.*\bfont-medium\b)/i);
  if (secondaryName) return secondaryName;

  const classMatch = innerHtml.match(/<[^>]+class=["'][^"']*font-semibold[^"']*text-sm[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
  const className = classMatch ? cleanupProjectName(htmlToText(classMatch[1])) : '';
  if (className && !looksLikeTicker(className)) return className;

  const headingMatch = innerHtml.match(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i);
  const headingName = headingMatch ? cleanupProjectName(htmlToText(headingMatch[1])) : '';
  if (headingName) return headingName;

  const lines = text.split('\n').map(cleanupProjectName).filter(Boolean);
  return lines.find((line) => !isNonProjectLine(line) && !looksLikeTicker(line)) || '';
}

function extractFirstClassText(html, classPattern) {
  const pattern = /<[^>]+class=["']([^"']*)["'][^>]*>([\s\S]*?)<\/[^>]+>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    if (!classPattern.test(match[1])) continue;
    const value = cleanupProjectName(htmlToText(match[2]));
    if (value) return value;
  }
  return '';
}

function cleanupProjectName(value) {
  return compactWhitespace(value)
    .replace(/\s+-\s+(testnet|airdrop|potential airdrop|point farming|points?|rewards?|incentive|mining|proof of work|pow|cpu pow|gpu pow|cpu mining|gpu mining|campaign|launch).*$/i, '')
    .replace(/\s+(testnet odyssey|season\s+\d+\s+rewards|season\s+\d+\s+campaign|odyssey|quest|quests)$/i, '')
    .replace(/\s+(testnet rewards program|rewards program|airdrop campaign|points campaign|incentive campaign|point farming|potential airdrop|testnet|airdrop|rewards?|points?|incentive|mining|proof of work|pow|cpu pow|gpu pow|cpu mining|gpu mining|campaign|launch)$/i, '')
    .replace(/^(earn|join)\s+/i, '')
    .trim();
}

function looksLikeTicker(value) {
  return /^[A-Z0-9]{2,6}$/.test(String(value || '').trim());
}

function isNonProjectLine(line) {
  return /^(active|tba|from\s+\d|\d{4}|airdrop|potential airdrop|point farming|testnet|rewards?|points?|incentive|mining)$/i.test(line)
    || /^🤑\s*active$/i.test(line);
}

function hasOpportunitySignal(text) {
  const normalized = text.toLowerCase();
  return OPPORTUNITY_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function findOpportunityType(text) {
  const normalized = text.toLowerCase();
  if (normalized.includes('point farming')) return 'Point Farming';
  if (normalized.includes('potential airdrop')) return 'Potential Airdrop';
  if (normalized.includes('airdrop')) return 'AirDrop';
  if (normalized.includes('testnet')) return 'Testnet';
  if (normalized.includes('mining') || normalized.includes('pow') || normalized.includes('proof of work')) return 'Mining';
  if (normalized.includes('incentive')) return 'Incentive';
  if (normalized.includes('reward')) return 'Rewards';
  if (normalized.includes('campaign')) return 'Campaign';
  return '';
}

function findActivityDate(text) {
  const match = text.match(/\b(?:from\s+)?\d{1,2}\s+[A-Z][a-z]{2},\s+\d{4}\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b|\bTBA\b/i);
  return match ? compactWhitespace(match[0]) : '';
}

function inferOpportunityFact(activity) {
  const text = `${activity.activityType || ''} ${activity.quoteText || ''}`.toLowerCase();
  if (text.includes('testnet')) return 'testnet_task';
  if (text.includes('point')) return 'points_program';
  if (text.includes('mining')) return 'mining_reward';
  if (text.includes('airdrop')) return 'airdrop_program';
  if (text.includes('campaign')) return 'campaign_window';
  return 'incentive_program';
}

function absoluteDropstabUrl(href) {
  return new URL(href, 'https://dropstab.com').toString();
}

function htmlToText(html) {
  return decodeHtml(String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|span|h[1-4]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n')
    .map((line) => compactWhitespace(line))
    .filter(Boolean)
    .join('\n');
}

function decodeHtml(value) {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function compactWhitespace(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

async function appendLog(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ at: new Date().toISOString(), ...value })}\n`, { flag: 'a' });
}

async function acquireLock(path, ttlMs = 1_800_000) {
  try {
    const handle = await open(path, 'wx');
    await handle.writeFile(`${process.pid}\n`);
    return {
      acquired: true,
      release: async () => {
        await handle.close().catch(() => {});
        await rm(path, { force: true }).catch(() => {});
      },
    };
  } catch (error) {
    if (error.code === 'EEXIST') {
      const fileStat = await stat(path).catch(() => null);
      if (fileStat && Date.now() - fileStat.mtimeMs > ttlMs) {
        await rm(path, { force: true }).catch(() => {});
        return acquireLock(path, ttlMs);
      }
      return { acquired: false, release: async () => {} };
    }
    throw error;
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  runPublicSourceDiscovery()
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
