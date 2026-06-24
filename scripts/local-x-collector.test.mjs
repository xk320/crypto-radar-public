import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/local-x-collector.mjs')).href;
const {
  buildCandidatePayload,
  collectResultsAcrossScrolls,
  collectIndexedXSearchFallback,
  DEFAULT_QUERIES,
  detectXStopStatus,
  fallbackIndexedXIfNeeded,
  mergeNoProxyForLocalCdp,
  mergeXCandidatePayloads,
  parseIndexedXSearchResults,
  parseScrollPages,
  selectNextQueries,
} = await import(moduleUrl);

test('adds localhost addresses to no proxy list for local cdp', () => {
  assert.equal(
    mergeNoProxyForLocalCdp('example.com'),
    'example.com,127.0.0.1,localhost,::1',
  );
});

test('default x queries focus on actionable airdrop testnet mining and incentive opportunities', () => {
  assert.ok(DEFAULT_QUERIES.length >= 12);
  assert.ok(DEFAULT_QUERIES.some((query) => /testnet/i.test(query) && /reward|airdrop/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /points/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /mining/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /\bpow\b/i.test(query) && /mining/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /\bcpu\b/i.test(query) && /mining|pow/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /\bgpu\b/i.test(query) && /mining|pow/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /cpupow/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /gpupow/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /early/i.test(query) && /testnet|airdrop|points/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /prelaunch|pre-launch/i.test(query) && /airdrop|testnet/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /new chain|new network/i.test(query) && /testnet|airdrop|points/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /testnet/i.test(query) && /points/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /fair launch/i.test(query) && /pow|mining/i.test(query)));
  assert.ok(DEFAULT_QUERIES.some((query) => /空投|测试网|挖矿/.test(query)));
  assert.equal(DEFAULT_QUERIES.includes('crypto mainnet launch'), false);
});

test('parses x collector scroll pages with production bounds', () => {
  assert.equal(parseScrollPages(undefined), 4);
  assert.equal(parseScrollPages('3'), 3);
  assert.equal(parseScrollPages('5'), 5);
  assert.equal(parseScrollPages('1'), 3);
  assert.equal(parseScrollPages('9'), 5);
});

test('selects a batch of x queries per run and advances the rotation cursor', () => {
  const queries = ['q1', 'q2', 'q3', 'q4', 'q5'];
  const selected = selectNextQueries(queries, { nextQueryIndex: 3 }, 3);

  assert.deepEqual(selected.queries, ['q4', 'q5', 'q1']);
  assert.equal(selected.nextQueryIndex, 1);
});

test('merges x candidate payloads from multiple queries by x evidence url', () => {
  const merged = mergeXCandidatePayloads([
    {
      candidates: [
        { name: 'Alpha', evidence: [{ source_url: 'https://x.com/alpha/status/1' }] },
        { name: 'Beta', evidence: [{ source_url: 'https://x.com/beta/status/2' }] },
      ],
    },
    {
      candidates: [
        { name: 'Alpha Duplicate', evidence: [{ source_url: 'https://x.com/alpha/status/1' }] },
        { name: 'Gamma', evidence: [{ source_url: 'https://x.com/gamma/status/3' }] },
      ],
    },
  ]);

  assert.deepEqual(merged.candidates.map((candidate) => candidate.name), ['Alpha', 'Beta', 'Gamma']);
});

test('collects x results across the first screen and configured scroll pages', async () => {
  let visibleCall = 0;
  let scrollCalls = 0;
  const results = await collectResultsAcrossScrolls({
    maxResults: 10,
    scrollPages: 4,
    scrollWaitMs: 0,
    collectVisibleResults: async () => {
      visibleCall += 1;
      return [
        {
          url: `https://x.com/project/status/${visibleCall}`,
          text: `Project ${visibleCall} announced mining rewards.`,
          author: `@project${visibleCall}`,
        },
      ];
    },
    scrollOnePage: async () => {
      scrollCalls += 1;
    },
  });

  assert.equal(visibleCall, 5);
  assert.equal(scrollCalls, 4);
  assert.deepEqual(results.map((result) => result.url), [
    'https://x.com/project/status/1',
    'https://x.com/project/status/2',
    'https://x.com/project/status/3',
    'https://x.com/project/status/4',
    'https://x.com/project/status/5',
  ]);
});

test('dedupes x results gathered from multiple scroll screens', async () => {
  let visibleCall = 0;
  const results = await collectResultsAcrossScrolls({
    maxResults: 10,
    scrollPages: 3,
    scrollWaitMs: 0,
    collectVisibleResults: async () => {
      visibleCall += 1;
      return [
        {
          url: 'https://x.com/project/status/duplicate',
          text: `Duplicate seen on screen ${visibleCall}`,
          author: '@project',
        },
        {
          url: `https://x.com/project/status/unique-${visibleCall}`,
          text: `Unique ${visibleCall}`,
          author: '@project',
        },
      ];
    },
    scrollOnePage: async () => {},
  });

  assert.deepEqual(results.map((result) => result.url), [
    'https://x.com/project/status/duplicate',
    'https://x.com/project/status/unique-1',
    'https://x.com/project/status/unique-2',
    'https://x.com/project/status/unique-3',
    'https://x.com/project/status/unique-4',
  ]);
});

test('does not duplicate localhost no proxy entries', () => {
  assert.equal(
    mergeNoProxyForLocalCdp('localhost,127.0.0.1'),
    'localhost,127.0.0.1,::1',
  );
});

test('keeps wildcard no proxy unchanged', () => {
  assert.equal(mergeNoProxyForLocalCdp('*'), '*');
});

test('detects x login onboarding page in Chinese instead of treating it as no candidates', () => {
  const result = detectXStopStatus({
    url: 'https://x.com/i/jf/onboarding/web?redirect_after_login=%2Fsearch%3Fq%3Dcrypto',
    bodyText: '看看正在发生什么\\n\\n请从下方选择一项\\n\\n使用手机继续\\n\\n电子邮箱或用户名\\n\\n继续',
  });

  assert.equal(result, 'x_risk_or_login_required');
});

test('does not stop on normal search pages without risk text', () => {
  const result = detectXStopStatus({
    url: 'https://x.com/search?q=crypto&src=typed_query&f=live',
    bodyText: 'Crypto airdrop news',
  });

  assert.equal(result, null);
});

test('parses indexed x status links as candidate-only discovery leads', () => {
  const html = `
    <html>
      <body>
        <a href="https://x.com/ExampleProject/status/1800000000000000000">ExampleProject on X</a>
        <p>ExampleProject announced a new testnet rewards campaign.</p>
        <a href="https://x.com/ExampleProject/status/1800000000000000000">duplicate</a>
        <a href="https://x.com/search?q=airdrop">search page</a>
      </body>
    </html>
  `;

  const candidates = parseIndexedXSearchResults(html, { query: 'crypto testnet airdrop', maxResults: 5 });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, '@ExampleProject');
  assert.equal(candidates[0].source, 'x_search_index_collector');
  assert.equal(candidates[0].evidence[0].source_url, 'https://x.com/ExampleProject/status/1800000000000000000');
  assert.equal(candidates[0].evidence[0].access_status, 'candidate_only');
});

test('parses indexed x profile links as candidate-only discovery leads', () => {
  const html = `
    <html>
      <body>
        <a href="https://x.com/ExampleProject">ExampleProject profile</a>
        <p>ExampleProject posts about a mainnet launch.</p>
      </body>
    </html>
  `;

  const candidates = parseIndexedXSearchResults(html, { query: 'crypto mainnet launch', maxResults: 5 });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, '@ExampleProject');
  assert.equal(candidates[0].evidence[0].source_url, 'https://x.com/ExampleProject');
});

test('collects indexed x candidates when direct x search is login gated', async () => {
  const result = await collectIndexedXSearchFallback({
    query: 'crypto testnet airdrop',
    maxResults: 5,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => '<a href="https://x.com/ExampleProject/status/1800000000000000000">ExampleProject testnet rewards</a>',
    }),
  });

  assert.equal(result.status, 'indexed_x_dry_run');
  assert.equal(result.submitted, 1);
  assert.equal(result.payload.candidates[0].source, 'x_search_index_collector');
});

test('keeps direct x login status when indexed fallback has no candidates', async () => {
  const result = await fallbackIndexedXIfNeeded(
    {
      status: 'x_risk_or_login_required',
      query: 'web3 ecosystem campaign',
      submitted: 0,
      page_url: 'https://x.com/i/jf/onboarding/web',
    },
    {
      selected: { query: 'web3 ecosystem campaign' },
      maxResults: 5,
      dryRun: true,
      apiBaseUrl: 'http://127.0.0.1:8010',
      discoveryIngestToken: '',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => '<html><body>no x links</body></html>',
      }),
    },
  );

  assert.equal(result.status, 'x_risk_or_login_required');
  assert.equal(result.indexed_x_status, 'indexed_x_no_candidates');
  assert.equal(result.direct_x_status, 'x_risk_or_login_required');
});

test('extracts project subject from x post text instead of using the author handle', () => {
  const payload = buildCandidatePayload([
    {
      author: '@AviiWeb3',
      url: 'https://x.com/AviiWeb3/status/2069157275743498581',
      text: `Avii@AviiWeb3·6小时
One of the biggest reward campaigns on Qwerti just went live.
What I like about @QwertiAI is that it removes a lot of the usual friction.
Bitget Wallet 及 另外 4 个人`,
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'QwertiAI');
  assert.equal(payload.candidates[0].metadata.x_author, '@AviiWeb3');
});

test('extracts quoted project account from x post text for launch quests', () => {
  const payload = buildCandidatePayload([
    {
      author: '@__Soniiiaa',
      url: 'https://x.com/__Soniiiaa/status/2069132519027401064',
      text: `Soniaa@__Soniiiaa·8小时
The WSOG launch Quest campaign is officially LIVE
$25,000 in $WSOG up for grabs
Follow @wsog_net
引用
WSOG.net@wsog_net·14小时 WSOG Launch Quest starts today.`,
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'WSOG.net');
  assert.equal(payload.candidates[0].metadata.x_author, '@__Soniiiaa');
});

test('extracts quoted project display name when x article text has no newline before quote', () => {
  const payload = buildCandidatePayload([
    {
      author: '@bud_crypto',
      url: 'https://x.com/bud_crypto/status/2069138396488884468',
      text: 'CryptoBud@bud_crypto·7小时 $WOD 入选空投联盟计划 引用World of Dypians@worldofdypians·17小时 World of Dypians x Binance: 2+ Years of Building What Others Only Promise',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'World of Dypians');
  assert.equal(payload.candidates[0].metadata.x_subject_source, 'quoted_display_handle_pair');
});

test('uses official-looking author display name instead of low-confidence handle fallback', () => {
  const payload = buildCandidatePayload([
    {
      author: '@eadxofficial',
      url: 'https://x.com/eadxofficial/status/2069237548317372866',
      text: 'EADX Crypto Exchange@eadxofficial·1小时 LESS THAN 24 HOURS REMAIN! Deposit 100 USDT or USDC and receive: 300 USDT BONUS Total Balance: 400 USDT during the campaign.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'EADX Crypto Exchange');
  assert.equal(payload.candidates[0].metadata.x_subject_source, 'official_author_display_name');
});

test('skips x posts when only the poster handle is available as a low-confidence subject', () => {
  const payload = buildCandidatePayload([
    {
      author: '@urdav3',
      url: 'https://x.com/urdav3/status/2069224835293819042',
      text: 'Dav3 (Ø,G)@urdav3·2小时 World Cup Fever Fuels UQUID Activity as TRON Transaction Volume Soars across the TRON ecosystem.',
    },
  ]);

  assert.equal(payload.candidates.length, 0);
});

test('prefers mined token subject over ignored market data platform handles', () => {
  const payload = buildCandidatePayload([
    {
      author: '@crazytown_1',
      url: 'https://x.com/crazytown_1/status/2055232268856070566',
      text: 'dero_kid@crazytown_1·5月15日回复 @CoinMarketCap$dero more than just a coin. #epoch mining rewards. CPU only, ASIC resistant.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'DERO');
  assert.equal(payload.candidates[0].metadata.x_subject_source, 'token_symbol');
});

test('skips personal x mentions instead of treating people as mining projects', () => {
  const payload = buildCandidatePayload([
    {
      author: '@briteresi',
      url: 'https://x.com/briteresi/status/2015881089299185931',
      text: 'Bri Teresi@briteresi·1月27日 In this episode I’m joined by @DouglasTuman, founder of MoneroTopia and host of Monero Talk Live, to explore why Monero is the ultimate privacy coin.',
    },
  ]);

  assert.equal(payload.candidates.length, 0);
});

test('skips generic user phrase display pairs and keeps the project account mention', () => {
  const payload = buildCandidatePayload([
    {
      author: '@greclone',
      url: 'https://x.com/greclone/status/2052795561254764963',
      text: 'JUST IN NOIR TRADE LISTS PRIVACY COIN NERVA. A crypto user named @R0BC0D3R just put the new listing to the test on @NoirTrade_jp. No email or KYC needed.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'NoirTradeJP');
});

test('skips Chinese prose fragments before personal mentions instead of treating them as projects', () => {
  const payload = buildCandidatePayload([
    {
      author: '@rtk17025',
      url: 'https://x.com/rtk17025/status/2069397381154734517',
      text: '一直都很喜欢去关注一些新的小的帐号 比如最近很努力在写文章得 07大学生 @lingxinglong4 超级棒的外国朋友 @Pooorad 当然还有本篇的重点 0噜 单号 9000u DC 社区的大学生 @xing0999 就像过去说过的 这个时代依然有跟社区一起赢的项目 @Arcium',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'Arcium');
});

test('skips indexed x account utility pages such as signin', () => {
  const html = `
    <html>
      <body>
        <a href="https://x.com/signin">Sign in to X</a>
        <a href="https://x.com/ExampleProject/status/1800000000000000000">ExampleProject testnet rewards</a>
      </body>
    </html>
  `;

  const candidates = parseIndexedXSearchResults(html, { query: 'web3 积分 活动', maxResults: 5 });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, '@ExampleProject');
});

test('skips English prose fragments before project mentions', () => {
  const payload = buildCandidatePayload([
    {
      author: '@airdrop_user',
      url: 'https://x.com/airdrop_user/status/2069000000000000000',
      text: 'I just started grinding on @KonnexWorld because the testnet rewards campaign is live.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'KonnexWorld');
});

test('skips Spanish prose fragments before friend mentions', () => {
  const payload = buildCandidatePayload([
    {
      author: '@crypto_es',
      url: 'https://x.com/crypto_es/status/2069000000000000001',
      text: 'Nuestro amigo @moyed compartio una guia; el proyecto real es @KonnexWorld con testnet rewards.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'KonnexWorld');
});

test('trims x quote UI text from display-name candidates', () => {
  const payload = buildCandidatePayload([
    {
      author: '@crypto_user',
      url: 'https://x.com/crypto_user/status/2069000000000000002',
      text: 'Canopy Network显示更多引用Rimas@CNPYNetwork·1小时 Testnet rewards are live.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'Canopy Network');
});

test('trims Chinese connective suffix from English project display names', () => {
  const payload = buildCandidatePayload([
    {
      author: '@crypto_user',
      url: 'https://x.com/crypto_user/status/2069000000000000003',
      text: 'Onchain cc 是由 @OnchainHQ 推出的 points campaign.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'Onchain cc');
});

test('skips first-person usage prose before product mentions', () => {
  const payload = buildCandidatePayload([
    {
      author: '@crypto_user',
      url: 'https://x.com/crypto_user/status/2069000000000000004',
      text: 'When I first started using @Bitget for launchpool campaigns, I tracked the rewards manually.',
    },
  ]);

  assert.equal(payload.candidates.length, 1);
  assert.equal(payload.candidates[0].name, 'Bitget');
});
