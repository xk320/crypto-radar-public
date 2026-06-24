import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(join(process.cwd(), 'scripts/local-public-source-discovery.mjs')).href;
const {
  collectAirdropAlert,
  collectAirdropsIo,
  collectAntpoolPowCommunity,
  collectBitcointalkAltcoinAnnouncements,
  collectBitmainSupport,
  collectCoinGeckoTrending,
  collectCryptoRankDropHunting,
  collectDefiLlama,
  collectDropsTabActivities,
  collectGitHubSearch,
  DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES,
  DEFAULT_PUBLIC_DISCOVERY_MAX_CANDIDATES,
  runPublicSourceDiscovery,
  sourceRotationOffset,
} = await import(moduleUrl);

test('bitcointalk altcoin announcements collector extracts recent ANN and mining project threads', async () => {
  const boardHtml = `
    <tr>
      <td class="windowbg">
        <span id="msg_66810001"><a href="https://bitcointalk.org/index.php?topic=5586001.0">[ANN] ExampleHash - New CPU/GPU PoW coin launch</a></span>
      </td>
      <td class="windowbg2"><a href="https://bitcointalk.org/index.php?action=profile;u=100">minerdev</a></td>
      <td class="windowbg" align="center">2</td>
      <td class="windowbg" align="center">128</td>
      <td class="windowbg2 lastpostcol"><span class="smalltext"><b>Today</b> at 07:15:00 AM<br />by <a href="#">minerdev</a></span></td>
    </tr>
    <tr>
      <td class="windowbg">
        <span id="msg_66810002"><a href="https://bitcointalk.org/index.php?topic=5586002.0">[ANN] OldStake token sale</a></span>
      </td>
      <td class="windowbg2"><a href="#">issuer</a></td>
      <td class="windowbg" align="center">1</td>
      <td class="windowbg" align="center">44</td>
      <td class="windowbg2 lastpostcol"><span class="smalltext">Today at 08:00:00 AM<br />by <a href="#">issuer</a></span></td>
    </tr>
    <tr>
      <td class="windowbg">
        <span id="msg_66810003"><a href="https://bitcointalk.org/index.php?topic=5586003.0">[ANN] RandomAlgo fair launch - yespower mining</a></span>
      </td>
      <td class="windowbg2"><a href="https://bitcointalk.org/index.php?action=profile;u=101">algo-dev</a></td>
      <td class="windowbg" align="center">0</td>
      <td class="windowbg" align="center">56</td>
      <td class="windowbg2 lastpostcol"><span class="smalltext">June 22, 2026, 09:30:00 PM<br />by <a href="#">algo-dev</a></span></td>
    </tr>
  `;
  const result = await collectBitcointalkAltcoinAnnouncements({
    maxCandidates: 10,
    now: new Date('2026-06-23T12:00:00Z'),
    fetchImpl: bitcointalkFetch(boardHtml, {
      'https://bitcointalk.org/index.php?topic=5586001.0': 'June 23, 2026, 07:00:00 AM',
      'https://bitcointalk.org/index.php?topic=5586002.0': 'June 23, 2026, 08:00:00 AM',
      'https://bitcointalk.org/index.php?topic=5586003.0': 'June 22, 2026, 09:30:00 PM',
    }),
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['ExampleHash', 'OldStake token sale', 'RandomAlgo']);
  assert.equal(result.candidates[0].source, 'public_bitcointalk_altcoins');
  assert.equal(result.candidates[0].evidence[0].source_type, 'bitcointalk_altcoin_announcement');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'mining_program');
  assert.equal(result.candidates[0].metadata.started_by, 'minerdev');
  assert.equal(result.candidates[0].metadata.topic_url, 'https://bitcointalk.org/index.php?topic=5586001.0');
  assert.equal(result.candidates[0].metadata.last_post_at, 'Today at 07:15:00 AM');
});

test('bitcointalk collector parses smf topic rows with icon columns and pagination', async () => {
  const boardHtml = `
    <tr>
      <td class="windowbg2" width="8%"><img src="topic.gif" /></td>
      <td class="windowbg">
        <span id="msg_66820001"><a href="https://bitcointalk.org/index.php?topic=5587001.0">[ANN] Block Zero (BLOZ) | RandomX CPU PoW | No Premine</a></span>
        <small id="pages66820001">&#171; <a href="https://bitcointalk.org/index.php?topic=5587001.0">1</a> <a href="https://bitcointalk.org/index.php?topic=5587001.20">2</a> &#187;</small>
      </td>
      <td class="windowbg2" valign="middle" width="14%">
        <a href="https://bitcointalk.org/index.php?action=profile;u=200">zero-dev</a>
      </td>
      <td class="windowbg" valign="middle" width="4%" align="center">12</td>
      <td class="windowbg" valign="middle" width="4%" align="center">345</td>
      <td class="windowbg2 lastpostcol" valign="middle" width="22%">
        <a href="https://bitcointalk.org/index.php?topic=5587001.msg66820002#new"><img src="last_post.gif" /></a>
        <span class="smalltext"><b>Today</b> at 09:01:02 AM<br />by <a href="https://bitcointalk.org/index.php?action=profile;u=201">reader</a></span>
      </td>
    </tr>
  `;
  const result = await collectBitcointalkAltcoinAnnouncements({
    maxCandidates: 10,
    now: new Date('2026-06-23T12:00:00Z'),
    fetchImpl: bitcointalkFetch(boardHtml, {
      'https://bitcointalk.org/index.php?topic=5587001.0': 'June 23, 2026, 09:00:00 AM',
    }),
  });

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].name, 'Block Zero');
  assert.equal(result.candidates[0].metadata.started_by, 'zero-dev');
  assert.equal(result.candidates[0].metadata.replies, 12);
  assert.equal(result.candidates[0].metadata.views, 345);
  assert.equal(result.candidates[0].metadata.last_post_at, 'Today at 09:01:02 AM');
  assert.equal(result.candidates[0].metadata.last_post_by, 'reader');
});

test('bitcointalk collector normalizes noisy announcement titles to project names', async () => {
  const rows = [
    ['5587101', 'ANN - Dilithion - Post-Quantum CPU-Mineable Cryptocurrency (RandomX + VDF)', 'Dilithion'],
    ['5587102', '(unofficial) New coin Quai PoW - 50,000 TPS (ProgPow - GPU)', 'Quai'],
    ['5587103', '[ANN][RATR] Ratatoskr Core - Yespower CPU Mining, Masternodes, ALPH Bridge', 'Ratatoskr Core'],
    ['5587104', '[ANN][SIG] Sigma Network - No Presale | No Premine | Hybrid PoE to PoW', 'Sigma Network'],
    ['5587105', '[ANN][GLAC] Glaciem - Monero fork with original CPU-only PoW (Lattice).', 'Glaciem'],
  ];
  const result = await collectBitcointalkAltcoinAnnouncements({
    maxCandidates: 10,
    now: new Date('2026-06-23T12:00:00Z'),
    fetchImpl: bitcointalkFetch(rows.map(([topicId, title]) => `
      <tr>
        <td class="windowbg"><span id="msg_${topicId}"><a href="https://bitcointalk.org/index.php?topic=${topicId}.0">${title}</a></span></td>
        <td class="windowbg2"><a href="https://bitcointalk.org/index.php?action=profile;u=${topicId}">poster-${topicId}</a></td>
        <td class="windowbg" align="center">0</td>
        <td class="windowbg" align="center">20</td>
        <td class="windowbg2 lastpostcol"><span class="smalltext">Today at 08:00:00 AM<br />by <a href="#">poster-${topicId}</a></span></td>
      </tr>
    `).join('\n'), Object.fromEntries(rows.map(([topicId, title]) => [
      `https://bitcointalk.org/index.php?topic=${topicId}.0`,
      'June 23, 2026, 08:00:00 AM',
    ]))),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), rows.map((row) => row[2]));
});

test('bitcointalk collector treats recent ANN topics as new project candidates even without mining words', async () => {
  const boardHtml = `
    <tr>
      <td class="windowbg"><span id="msg_6687301"><a href="https://bitcointalk.org/index.php?topic=5587301.0">[ANN] QuietChain - Privacy first network</a></span></td>
      <td class="windowbg2"><a href="https://bitcointalk.org/index.php?action=profile;u=3">quietdev</a></td>
      <td class="windowbg" align="center">0</td>
      <td class="windowbg" align="center">15</td>
      <td class="windowbg2 lastpostcol"><span class="smalltext">Today at 09:30:00 AM<br />by <a href="#">quietdev</a></span></td>
    </tr>
  `;

  const result = await collectBitcointalkAltcoinAnnouncements({
    urls: ['https://bitcointalk.org/index.php?board=159.0'],
    maxCandidates: 10,
    now: new Date('2026-06-23T12:00:00Z'),
    fetchImpl: bitcointalkFetch(boardHtml, {
      'https://bitcointalk.org/index.php?topic=5587301.0': 'June 23, 2026, 09:00:00 AM',
    }),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['QuietChain']);
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'campaign_window');
});

test('bitcointalk collector keeps only topics created within the last three days', async () => {
  const boardHtml = `
    <tr>
      <td class="windowbg"><span id="msg_6687201"><a href="https://bitcointalk.org/index.php?topic=5000001.0">[ANN] AncientBTC - SHA256 PoW mining</a></span></td>
      <td class="windowbg2"><a href="https://bitcointalk.org/index.php?action=profile;u=1">oldminer</a></td>
      <td class="windowbg" align="center">1000</td>
      <td class="windowbg" align="center">999999</td>
      <td class="windowbg2 lastpostcol"><span class="smalltext"><b>Today</b> at 07:15:00 AM<br />by <a href="#">oldminer</a></span></td>
    </tr>
    <tr>
      <td class="windowbg"><span id="msg_6687202"><a href="https://bitcointalk.org/index.php?topic=5587202.0">[ANN] FreshHash - RandomX CPU mining fair launch</a></span></td>
      <td class="windowbg2"><a href="https://bitcointalk.org/index.php?action=profile;u=2">freshminer</a></td>
      <td class="windowbg" align="center">1</td>
      <td class="windowbg" align="center">40</td>
      <td class="windowbg2 lastpostcol"><span class="smalltext"><b>Today</b> at 08:30:00 AM<br />by <a href="#">freshminer</a></span></td>
    </tr>
  `;
  const topicPages = new Map([
    ['https://bitcointalk.org/index.php?topic=5000001.0', bitcointalkTopicPage('[ANN] AncientBTC - SHA256 PoW mining', 'January 03, 2021, 01:00:00 PM')],
    ['https://bitcointalk.org/index.php?topic=5587202.0', bitcointalkTopicPage('[ANN] FreshHash - RandomX CPU mining fair launch', 'June 22, 2026, 09:00:00 AM')],
  ]);

  const result = await collectBitcointalkAltcoinAnnouncements({
    urls: ['https://bitcointalk.org/index.php?board=159.0'],
    maxCandidates: 10,
    now: new Date('2026-06-23T12:00:00Z'),
    fetchImpl: async (url) => textResponse(topicPages.get(url) || boardHtml),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['FreshHash']);
  assert.equal(result.candidates[0].metadata.topic_created_at, 'June 22, 2026, 09:00:00 AM');
});

test('airdropalert collector extracts active airdrop archive listings', async () => {
  const result = await collectAirdropAlert({
    maxCandidates: 10,
    fetchImpl: async () => textResponse(`
      <article class="et_pb_post airdrop_listing airdrop_category-new airdrop_category-gaming airdrop_blockchain-base">
        <a class="entry-featured-image-url" href="https://airdropalert.com/airdrops/bugati-mmo-game/">
          <img alt="BUGATI" />
        </a>
        <h2 class="entry-title"><a href="https://airdropalert.com/airdrops/bugati-mmo-game/">BUGATI</a></h2>
        <p class="post-meta"><span class="published">Jun 23, 2026</span></p>
        BUGATI gaming Active BUGATI is a fortress MMO game on Base where players build mobile battle fortresses and earn rewards.
      </article>
      <article class="et_pb_post airdrop_listing airdrop_category-potential-airdrops airdrop_blockchain-solana">
        <a class="entry-featured-image-url" href="https://airdropalert.com/airdrops/exponent-finance/"></a>
        <h2 class="entry-title"><a href="https://airdropalert.com/airdrops/exponent-finance/">Exponent Finance</a></h2>
        <p class="post-meta"><span class="published">Jun 21, 2026</span></p>
        Exponent Finance Active Users can stake, trade future yield and farm points.
      </article>
      <article class="et_pb_post post type-post">
        <h2><a href="https://airdropalert.com/blogs/not-an-airdrop/">Market blog</a></h2>
        General market article.
      </article>
    `),
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['BUGATI', 'Exponent Finance']);
  assert.equal(result.candidates[0].source, 'public_airdropalert');
  assert.equal(result.candidates[0].evidence[0].source_type, 'airdropalert');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'airdrop_program');
  assert.equal(result.candidates[0].metadata.blockchain, 'base');
  assert.equal(result.candidates[1].metadata.category, 'potential-airdrops');
});

test('airdropalert collector can rotate away from the first archive page window', async () => {
  const urls = [
    'https://airdropalert.com/airdrops/',
    'https://airdropalert.com/airdrops/page/2/',
    'https://airdropalert.com/airdrops/page/3/',
  ];
  const fetchImpl = async (url) => {
    const page = urls.indexOf(String(url)) + 1;
    return textResponse(`
      <article class="et_pb_post airdrop_listing airdrop_category-new airdrop_blockchain-base">
        <h2 class="entry-title"><a href="${url}project-${page}/">Project ${page}</a></h2>
        <p class="post-meta"><span class="published">Jun 23, 2026</span></p>
        Project ${page} Active Earn rewards and points.
      </article>
    `);
  };

  const firstWindow = await collectAirdropAlert({ maxCandidates: 2, urls, fetchImpl, rotationOffset: 0 });
  const rotatedWindow = await collectAirdropAlert({ maxCandidates: 2, urls, fetchImpl, rotationOffset: 1 });

  assert.deepEqual(firstWindow.candidates.map((candidate) => candidate.name), ['Project 1', 'Project 2']);
  assert.deepEqual(rotatedWindow.candidates.map((candidate) => candidate.name), ['Project 2', 'Project 3']);
});

test('public discovery derives deterministic per-source rotation offsets from run id', () => {
  assert.equal(sourceRotationOffset('airdropalert', '20260624T000000Z', 10), sourceRotationOffset('airdropalert', '20260624T000000Z', 10));
  assert.notEqual(sourceRotationOffset('airdropalert', '20260624T000000Z', 10), sourceRotationOffset('airdropalert', '20260624T020000Z', 10));
  assert.equal(sourceRotationOffset('airdropalert', '20260624T000000Z', 0), 0);
});

test('cryptorank drop hunting collector extracts fallback table opportunities', async () => {
  const nextData = {
    props: {
      pageProps: {
        fallbackTableData: {
          data: [
            {
              key: 'netrun-activity1174',
              rating: 57,
              coin: { key: 'netrun', symbol: 'NET', name: 'Netrun' },
              activityTypes: ['Mint NFT', 'Fill The Form', 'Getting a role', 'Social', 'Testnet'],
              status: 'VERIFICATION',
              statusUpdatedAt: '2026-06-22T04:30:48.042Z',
              createdAt: '2026-04-28T16:47:20.682Z',
              rewardType: 'Airdrop',
              noActiveTask: true,
            },
            {
              key: 'drop-protocol-activity504',
              rating: 110,
              coin: { key: 'drop-protocol', symbol: 'DROP', name: 'Drop Protocol' },
              activityTypes: ['Staking', 'Testnet', 'Point Farming'],
              status: 'POTENTIAL',
              statusUpdatedAt: '2026-06-20T04:30:48.042Z',
              rewardType: 'Airdrop',
              noActiveTask: false,
            },
            {
              key: 'old-activity1',
              coin: { key: 'old', name: 'Old Distributed' },
              activityTypes: ['Claim'],
              status: 'DISTRIBUTED',
              rewardType: 'Airdrop',
            },
          ],
        },
      },
    },
  };
  const result = await collectCryptoRankDropHunting({
    maxCandidates: 10,
    fetchImpl: async () => textResponse(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`),
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['Netrun', 'Drop Protocol']);
  assert.equal(result.candidates[0].source, 'public_cryptorank_drophunting');
  assert.equal(result.candidates[0].evidence[0].source_type, 'cryptorank_drophunting');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'testnet_task');
  assert.equal(result.candidates[1].evidence[0].supports_fact, 'points_program');
  assert.match(result.candidates[1].evidence[0].source_url, /drop-protocol-activity504/);
});

test('cryptorank drop hunting collector can rotate away from the first table window', async () => {
  const nextData = {
    props: {
      pageProps: {
        fallbackTableData: {
          data: Array.from({ length: 4 }, (_, index) => ({
            key: `rotated-${index}-activity${index}`,
            coin: { key: `rotated-${index}`, name: `Rotated ${index}` },
            activityTypes: ['Testnet'],
            status: 'POTENTIAL',
            rewardType: 'Airdrop',
          })),
        },
      },
    },
  };
  const fetchImpl = async () => textResponse(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`);

  const firstWindow = await collectCryptoRankDropHunting({ maxCandidates: 2, fetchImpl, rotationOffset: 0 });
  const rotatedWindow = await collectCryptoRankDropHunting({ maxCandidates: 2, fetchImpl, rotationOffset: 2 });

  assert.deepEqual(firstWindow.candidates.map((candidate) => candidate.name), ['Rotated 0', 'Rotated 1']);
  assert.deepEqual(rotatedWindow.candidates.map((candidate) => candidate.name), ['Rotated 2', 'Rotated 3']);
});

test('airdrops.io collector extracts ongoing confirmed and testnet opportunity cards', async () => {
  const result = await collectAirdropsIo({
    maxCandidates: 10,
    fetchImpl: async (url) => textResponse(`
      <article class="grid-33 airdrop-click ongoing confirmed project categories-blockchain-infrastructure" data-published="20260619140100" data-temperature="245">
        <div class="card-status-row"><div class="status-indicator ongoing">Ongoing</div><div class="badge-confirmed">Confirmed</div></div>
        <a href="https://airdrops.io/aether-2/"><h3>Aether</h3></a>
        <ul class="front-drop-list"><li class="est-value">Value: <span>~$250</span></li></ul>
      </article>
      <article class="grid-33 airdrop-click ongoing project categories-dex" data-published="20260617145907">
        <div class="card-status-row"><div class="status-indicator ongoing">Ongoing</div></div>
        <a href=https://airdrops.io/ekiden/><h3>Ekiden</h3></a>
        <ul class="front-drop-list"><li class="est-value">Actions: <span>Claim Testnet Tokens, Place Trades and Claim Discord Roles</span></li></ul>
      </article>
      <article class="grid-33 airdrop-click ended project">
        <div>Ended</div><a href="https://airdrops.io/old/"><h3>Old Drop</h3></a>
      </article>
    `),
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['Aether', 'Ekiden']);
  assert.equal(result.candidates[0].source, 'public_airdrops_io');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'airdrop_program');
  assert.equal(result.candidates[1].evidence[0].supports_fact, 'testnet_task');
  assert.equal(result.candidates[1].metadata.airdrops_io_status, 'ongoing');
});

test('public discovery fetches paginated airdrops.io category pages instead of only fixed first pages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  const seenUrls = [];
  const result = await runPublicSourceDiscovery(
    {
      PUBLIC_DISCOVERY_LOG_PATH: join(root, 'logs/public.log'),
      PUBLIC_DISCOVERY_LOCK_PATH: join(root, 'storage/public.lock'),
      PUBLIC_DISCOVERY_SOURCES: 'airdrops_io',
      PUBLIC_DISCOVERY_MAX_CANDIDATES: '8',
      PUBLIC_DISCOVERY_SOURCE_LIMIT: '8',
      PUBLIC_DISCOVERY_RUN_ID: '20260624T020000Z',
    },
    {
      fetchImpl: async (url) => {
        seenUrls.push(String(url));
        const path = new URL(String(url)).pathname.replace(/^\/|\/$/g, '').replace(/\//g, '-');
        return textResponse(`
          <article class="project ongoing confirmed">
            <div>Ongoing Confirmed</div>
            <a href="https://airdrops.io/${path}-protocol/"><h3>${path} Protocol</h3></a>
            <div>Actions: complete testnet tasks and earn points.</div>
          </article>
        `);
      },
    },
  );

  assert.equal(result.status, 'dry_run');
  assert.ok(seenUrls.some((url) => url === 'https://airdrops.io/latest/page/2/'));
  assert.ok(seenUrls.some((url) => url === 'https://airdrops.io/confirmed/page/2/'));
  assert.ok(result.payload.candidates.length >= 6);
});

test('public discovery default sources prioritize opportunity databases over market-only sources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  const result = await runPublicSourceDiscovery(
    {
      PUBLIC_DISCOVERY_LOG_PATH: join(root, 'logs/public.log'),
      PUBLIC_DISCOVERY_LOCK_PATH: join(root, 'storage/public.lock'),
      PUBLIC_DISCOVERY_MAX_CANDIDATES: '6',
      PUBLIC_DISCOVERY_SOURCE_LIMIT: '5',
    },
    {
      fetchImpl: async (url) => {
        if (String(url).includes('airdrops.io')) {
          return textResponse(`
            <article class="project ongoing confirmed">
              <div>Ongoing Confirmed</div>
              <a href="https://airdrops.io/aether-2/"><h3>Aether</h3></a>
              <span>Actions: Complete testnet trades and quests</span>
            </article>
          `);
        }
        if (String(url).includes('airdropalert.com')) {
          return textResponse(`
            <article class="airdrop_listing airdrop_category-new airdrop_blockchain-base">
              <h2 class="entry-title"><a href="https://airdropalert.com/airdrops/bugati-mmo-game/">BUGATI</a></h2>
              <p class="post-meta"><span class="published">Jun 23, 2026</span></p>
              BUGATI Active Earn rewards.
            </article>
          `);
        }
        if (String(url).includes('cryptorank.io')) {
          const nextData = { props: { pageProps: { fallbackTableData: { data: [{
            key: 'netrun-activity1174',
            coin: { key: 'netrun', name: 'Netrun' },
            activityTypes: ['Testnet'],
            status: 'POTENTIAL',
            rewardType: 'Airdrop',
          }] } } } };
          return textResponse(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`);
        }
        if (String(url).includes('dropstab')) {
          return textResponse(`
            <a href="/coins/opnet/activities"><h2>OP_NET - Testnet</h2><p>Join testnet campaign.</p></a>
          `);
        }
        if (String(url).includes('github')) {
          return jsonResponse({ items: [] });
        }
        if (String(url).includes('bitmain')) {
          return jsonResponse({ articles: [] });
        }
        if (String(url).includes('antpool')) {
          return jsonResponse([]);
        }
        if (String(url).includes('bitcointalk.org')) {
          if (String(url).includes('topic=5586004.0')) {
            return textResponse(bitcointalkTopicPage('[ANN] ForumHash - CPU mining fair launch', 'June 23, 2026, 08:00:00 AM'));
          }
          return textResponse(`
            <tr>
              <td><span id="msg_66810004"><a href="https://bitcointalk.org/index.php?topic=5586004.0">[ANN] ForumHash - CPU mining fair launch</a></span></td>
              <td><a href="#">forumdev</a></td><td>0</td><td>88</td>
              <td class="lastpostcol"><span class="smalltext">Today at 08:30:00 AM<br />by <a href="#">forumdev</a></span></td>
            </tr>
          `);
        }
        throw new Error(`unexpected url ${url}`);
      },
    },
  );

  assert.equal(result.status, 'dry_run');
  assert.ok(result.sources.includes('airdrops_io'));
  assert.ok(result.sources.includes('airdropalert'));
  assert.ok(result.sources.includes('cryptorank_drophunting'));
  assert.ok(result.sources.includes('dropstab'));
  assert.ok(result.sources.includes('antpool_pow'));
  assert.ok(result.sources.includes('bitcointalk_altcoins'));
  assert.equal(result.sources.includes('defillama'), false);
  assert.equal(result.sources.includes('coingecko'), false);
  assert.equal(result.sources.includes('github'), false);
  assert.equal(result.sources.includes('bitmain'), false);
  assert.deepEqual(result.payload.candidates.map((candidate) => candidate.source), [
    'public_airdrops_io',
    'public_airdropalert',
    'public_cryptorank_drophunting',
    'public_dropstab_activities',
    'public_bitcointalk_altcoins',
  ]);
});

test('dropstab activities collector emits opportunity-focused candidate-only evidence', async () => {
  const result = await collectDropsTabActivities({
    fetchImpl: async () => textResponse(`
      <html>
        <body>
          <a href="/coins/opnet/activities">
            <h2>OP_NET - Testnet</h2>
            <p>Join the Odyssey testnet campaign. Complete on-chain and social tasks to earn points.</p>
          </a>
          <a href="/coins/loopscale/activities">
            <h2>Loopscale - Point Farming</h2>
            <p>Lend and borrow assets on the platform to earn points.</p>
          </a>
          <a href="/coins/bitcoin">
            <h2>Bitcoin</h2>
            <p>Market price page without an opportunity.</p>
          </a>
        </body>
      </html>
    `),
  });

  assert.equal(result.status, 'ok');
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0].name, 'OP_NET');
  assert.equal(result.candidates[0].metadata.activity_title, 'OP_NET - Testnet');
  assert.equal(result.candidates[0].evidence[0].access_status, 'candidate_only');
  assert.equal(result.candidates[0].evidence[0].source_type, 'dropstab_activity');
  assert.match(result.candidates[0].evidence[0].source_url, /dropstab\.com\/coins\/opnet\/activities/);
});

test('dropstab activities collector treats cpu and gpu pow mining as opportunity signals', async () => {
  const result = await collectDropsTabActivities({
    fetchImpl: async () => textResponse(`
      <html>
        <body>
          <a href="/coins/cpuchain/activities">
            <h2>CPUChain - CPU PoW Launch</h2>
            <p>CPU mining campaign for a new proof of work network.</p>
          </a>
          <a href="/coins/gpuchain/activities">
            <h2>GPUChain - GPU PoW Mining</h2>
            <p>GPU mining rewards are live for early miners.</p>
          </a>
          <a href="/coins/random">
            <h2>Random Mainnet</h2>
            <p>General mainnet information without mining or rewards.</p>
          </a>
        </body>
      </html>
    `),
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['CPUChain', 'GPUChain']);
  assert.equal(result.candidates[0].metadata.activity_type, 'Mining');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'mining_reward');
});

test('dropstab activities collector can rotate away from the first activities window', async () => {
  const fetchImpl = async () => textResponse(`
    <a href="/coins/drop-0/activities"><h2>Drop 0 - Testnet</h2><p>Join testnet tasks.</p></a>
    <a href="/coins/drop-1/activities"><h2>Drop 1 - Points</h2><p>Earn points.</p></a>
    <a href="/coins/drop-2/activities"><h2>Drop 2 - Airdrop</h2><p>Complete quests for airdrop.</p></a>
    <a href="/coins/drop-3/activities"><h2>Drop 3 - Mining</h2><p>GPU mining rewards.</p></a>
  `);

  const firstWindow = await collectDropsTabActivities({ maxCandidates: 2, fetchImpl, rotationOffset: 0 });
  const rotatedWindow = await collectDropsTabActivities({ maxCandidates: 2, fetchImpl, rotationOffset: 2 });

  assert.deepEqual(firstWindow.candidates.map((candidate) => candidate.name), ['Drop 0', 'Drop 1']);
  assert.deepEqual(rotatedWindow.candidates.map((candidate) => candidate.name), ['Drop 2', 'Drop 3']);
});

test('default public github queries include pow cpu and gpu mining discovery terms', () => {
  assert.ok(DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES.some((query) => /proof of work/i.test(query)));
  assert.ok(DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES.some((query) => /\bcpu mining\b/i.test(query)));
  assert.ok(DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES.some((query) => /\bgpu mining\b/i.test(query)));
  assert.ok(DEFAULT_PUBLIC_DISCOVERY_GITHUB_QUERIES.some((query) => /\bpow\b/i.test(query) && /new coin|mining/i.test(query)));
});

test('dropstab activities collector prefers full project name over ticker symbol', async () => {
  const result = await collectDropsTabActivities({
    fetchImpl: async () => textResponse(`
      <a href="https://dropstab.com/coins/megaeth/activities">
        <span class="font-semibold text-sm overflow-hidden">MEGA</span>
        <span class="flex-1 text-xs font-medium overflow-hidden">MegaETH</span>
        <div>Point Farming</div>
      </a>
      <a href="https://dropstab.com/coins/simplechain/activities">
        <span class="font-semibold text-sm overflow-hidden">SIPC</span>
        <span class="flex-1 text-xs font-medium overflow-hidden">SimpleChain</span>
        <div>Testnet</div>
      </a>
    `),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['MegaETH', 'SimpleChain']);
});

test('dropstab activities collector handles reordered classes and compact activity titles', async () => {
  const result = await collectDropsTabActivities({
    fetchImpl: async () => textResponse(`
      <a href="https://dropstab.com/coins/megaeth/activities">
        <span class="overflow-hidden text-xs font-medium flex-1">MegaETH</span>
        <span class="text-sm font-semibold overflow-hidden">MEGA</span>
        <div>MegaETH Point Farming</div>
      </a>
      <a href="https://dropstab.com/coins/casper-network/activities">
        <h2>Casper Network Testnet Rewards Program</h2>
        <p>Complete testnet tasks to earn rewards.</p>
      </a>
    `),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['MegaETH', 'Casper Network']);
});

test('dropstab activities collector skips ticker-only cards and strips campaign suffixes', async () => {
  const result = await collectDropsTabActivities({
    fetchImpl: async () => textResponse(`
      <a href="https://dropstab.com/coins/unknown/activities">
        <span class="font-semibold text-sm overflow-hidden">MEGA</span>
        <div>Point Farming</div>
      </a>
      <a href="https://dropstab.com/coins/megaeth/activities">
        <h2>MegaETH Testnet Odyssey</h2>
        <p>Complete testnet tasks to earn points.</p>
      </a>
      <a href="https://dropstab.com/coins/project/activities">
        <h2>Project Season 2 Rewards</h2>
        <p>Join rewards campaign.</p>
      </a>
    `),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['MegaETH', 'Project']);
});

test('defillama collector emits candidate-only project evidence', async () => {
  const result = await collectDefiLlama({
    maxCandidates: 2,
    fetchImpl: async () => jsonResponse([
      { name: 'Old CEX', category: 'CEX', url: 'https://cex.example', description: 'Centralized exchange.', listedAt: 3 },
      { name: 'New Protocol', category: 'DeFi', url: 'https://new.example', description: 'New Protocol is a DeFi project.', slug: 'new-protocol', listedAt: 10, chains: ['Base'] },
    ]),
  });

  assert.equal(result.status, 'ok');
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].name, 'New Protocol');
  assert.equal(result.candidates[0].evidence[0].access_status, 'candidate_only');
  assert.equal(result.candidates[0].evidence[0].source_type, 'defillama');
});

test('coingecko trending collector emits public candidates without marking verified', async () => {
  const result = await collectCoinGeckoTrending({
    fetchImpl: async () => jsonResponse({ coins: [{ item: { id: 'arcium', name: 'Arcium', symbol: 'ARX', market_cap_rank: 362 } }] }),
  });

  assert.equal(result.candidates[0].source, 'public_coingecko_trending');
  assert.equal(result.candidates[0].evidence[0].access_status, 'candidate_only');
  assert.match(result.candidates[0].evidence[0].source_url, /coingecko/);
});

test('github search collector records query metadata and dedupes repositories', async () => {
  const result = await collectGitHubSearch({
    maxCandidates: 5,
    env: { PUBLIC_DISCOVERY_GITHUB_QUERIES: 'web3 testnet' },
    fetchImpl: async () => jsonResponse({
      items: [
        { name: 'demo', full_name: 'org/demo', html_url: 'https://github.com/org/demo', description: 'Web3 testnet repo.', stargazers_count: 3, updated_at: '2026-06-22T00:00:00Z' },
        { name: 'demo', full_name: 'org/demo-2', html_url: 'https://github.com/org/demo-2', description: 'Duplicate name.', stargazers_count: 1, updated_at: '2026-06-22T00:00:00Z' },
      ],
    }),
  });

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].metadata.query, 'web3 testnet');
  assert.equal(result.candidates[0].evidence[0].source_type, 'github_repository');
});

test('bitmain support collector extracts mineable project names from official antminer algorithm table', async () => {
  const result = await collectBitmainSupport({
    maxCandidates: 5,
    env: { PUBLIC_DISCOVERY_BITMAIN_SECTION_IDS: '360003281734' },
    fetchImpl: async (url) => {
      if (String(url).includes('/sections/360003281734/articles.json')) {
        return jsonResponse({
          articles: [{
            title: 'Algorithms and Corresponding ANTMINERs',
            html_url: 'https://support.bitmain.com/hc/en-us/articles/4414648885273-Algorithms-and-Corresponding-ANTMINERs',
            updated_at: '2026-06-20T00:00:00Z',
            body: `
              <p>Coins that ANTMINERs can mine and corresponding algorithms.</p>
              <table>
                <tr><td>Cryptocurrency</td><td>Full Name</td><td>Algorithm</td><td>ANTMINER</td></tr>
                <tr><td>KAS</td><td>Kaspa</td><td>kHeavyHash</td><td>KS5 Pro</td></tr>
                <tr><td>ALEO</td><td>Aleo</td><td>zkSNARK</td><td>AL1</td></tr>
              </table>
            `,
          }],
        });
      }
      return jsonResponse({ articles: [] });
    },
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['Kaspa', 'Aleo']);
  assert.equal(result.candidates[0].source, 'public_bitmain_support');
  assert.equal(result.candidates[0].evidence[0].source_type, 'bitmain_support');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'mining_program');
  assert.equal(result.candidates[0].evidence[0].access_status, 'candidate_only');
  assert.equal(result.candidates[0].metadata.coin_symbol, 'KAS');
  assert.equal(result.candidates[0].metadata.antminer, 'KS5 Pro');
});

test('bitmain support collector maps antminer specification titles to project names', async () => {
  const result = await collectBitmainSupport({
    maxCandidates: 5,
    env: { PUBLIC_DISCOVERY_BITMAIN_SECTION_IDS: '360002496253' },
    fetchImpl: async () => jsonResponse({
      articles: [
        {
          title: 'KS5 Pro Specifications',
          html_url: 'https://support.bitmain.com/hc/en-us/articles/ks5-pro',
          updated_at: '2026-06-20T00:00:00Z',
          body: '<p>ANTMINER KS5 Pro specifications.</p>',
        },
        {
          title: 'ALPH Miner AL1 Specifications',
          html_url: 'https://support.bitmain.com/hc/en-us/articles/al1',
          updated_at: '2026-06-21T00:00:00Z',
          body: '<p>ALPH Miner AL1 specifications.</p>',
        },
      ],
    }),
  });

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['Alephium', 'Kaspa']);
  assert.equal(result.candidates[0].metadata.antminer, 'AL1');
  assert.equal(result.candidates[0].metadata.coin_symbol, 'ALPH');
  assert.equal(result.candidates[1].metadata.antminer, 'KS5 Pro');
  assert.equal(result.candidates[1].metadata.coin_symbol, 'KAS');
});

test('antpool pow community collector extracts project, official links, rewards and post snapshot', async () => {
  const result = await collectAntpoolPowCommunity({
    maxCandidates: 5,
    fetchImpl: async (url) => {
      assert.match(String(url), /\/wp-json\/wp\/v2\/posts/);
      return jsonResponse([
        {
          id: 1024,
          date_gmt: '2026-06-23T00:10:00',
          modified_gmt: '2026-06-23T00:12:00',
          link: 'https://www.antpool.com/powCommunity/detail/1024',
          title: { rendered: 'ANTPOOL MegaHash (MHX) Mining Campaign' },
          excerpt: { rendered: '<p>Mine MHX and share 300,000 MHX mining rewards.</p>' },
          content: {
            rendered: `
              <p>Project: MegaHash (MHX)</p>
              <p>Official website: <a href="https://megahash.example">https://megahash.example</a></p>
              <p>Mining reward: 300,000 MHX during the launch campaign.</p>
            `,
          },
        },
      ]);
    },
  });

  assert.equal(result.status, 'ok');
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].name, 'MegaHash');
  assert.equal(result.candidates[0].source, 'public_antpool_pow_community');
  assert.equal(result.candidates[0].evidence[0].source_type, 'antpool_pow_community');
  assert.equal(result.candidates[0].evidence[0].supports_fact, 'mining_reward');
  assert.equal(result.candidates[0].evidence[0].access_status, 'candidate_only');
  assert.match(result.candidates[0].evidence[0].quote_text, /300,000 MHX/);
  assert.deepEqual(result.candidates[0].metadata.official_links, ['https://megahash.example/']);
  assert.equal(result.candidates[0].metadata.post_id, 1024);
  assert.match(result.candidates[0].metadata.post_snapshot_text, /Project: MegaHash/);
});

test('antpool pow community collector retries retryable cloudflare 504 responses', async () => {
  let calls = 0;
  const result = await collectAntpoolPowCommunity({
    maxCandidates: 5,
    env: {
      ANTPOOL_POW_MAX_RETRIES: '1',
      ANTPOOL_POW_RETRY_DELAY_MS: '0',
    },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return errorJsonResponse(504, {
          error_name: 'origin_gateway_timeout',
          retryable: true,
          retry_after: 120,
        });
      }
      return jsonResponse([
        {
          id: 2048,
          date_gmt: '2026-06-23T01:10:00',
          link: 'https://www.antpool.com/powCommunity/detail/2048',
          title: { rendered: 'ANTPOOL RetryHash (RTH) Mining Campaign' },
          excerpt: { rendered: '<p>Mining rewards are available for RetryHash.</p>' },
          content: { rendered: '<p>Project: RetryHash (RTH)</p><p>Reward campaign.</p>' },
        },
      ]);
    },
  });

  assert.equal(calls, 2);
  assert.equal(result.status, 'ok');
  assert.equal(result.candidates[0].name, 'RetryHash');
});

test('public discovery keeps bitmain support available only when explicitly enabled', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  const result = await runPublicSourceDiscovery(
    {
      PUBLIC_DISCOVERY_LOG_PATH: join(root, 'logs/public.log'),
      PUBLIC_DISCOVERY_LOCK_PATH: join(root, 'storage/public.lock'),
      PUBLIC_DISCOVERY_SOURCES: 'bitmain',
      PUBLIC_DISCOVERY_MAX_CANDIDATES: '2',
      PUBLIC_DISCOVERY_SOURCE_LIMIT: '2',
    },
    {
      fetchImpl: async () => jsonResponse({
        articles: [{
          title: 'Algorithms and Corresponding ANTMINERs',
          html_url: 'https://support.bitmain.com/hc/en-us/articles/4414648885273-Algorithms-and-Corresponding-ANTMINERs',
          updated_at: '2026-06-20T00:00:00Z',
          body: '<table><tr><td>Cryptocurrency</td><td>Full Name</td><td>Algorithm</td><td>ANTMINER</td></tr><tr><td>KAS</td><td>Kaspa</td><td>kHeavyHash</td><td>KS5 Pro</td></tr></table>',
        }],
      }),
    },
  );

  assert.equal(result.status, 'dry_run');
  assert.equal(result.source_statuses[0].source, 'bitmain');
  assert.equal(result.payload.candidates[0].name, 'Kaspa');
});

test('public discovery continues without browser and writes a log', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  await mkdir(join(root, 'logs'), { recursive: true });
  const logPath = join(root, 'logs/public.log');
  const result = await runPublicSourceDiscovery(
    {
      PUBLIC_DISCOVERY_LOG_PATH: logPath,
      PUBLIC_DISCOVERY_LOCK_PATH: join(root, 'storage/public.lock'),
      PUBLIC_DISCOVERY_SOURCES: 'dropstab,defillama,coingecko',
      PUBLIC_DISCOVERY_MAX_CANDIDATES: '5',
    },
    {
      fetchImpl: async (url) => {
        if (String(url).includes('dropstab')) {
          return textResponse(`
            <a href="/coins/opnet/activities">
              <h2>OP_NET - Testnet</h2>
              <p>Join the Odyssey testnet campaign and complete tasks to earn points.</p>
            </a>
          `);
        }
        if (String(url).includes('llama')) {
          return jsonResponse([{ name: 'Protocol A', category: 'DeFi', url: 'https://a.example', description: 'Protocol A exists.', slug: 'protocol-a', listedAt: 1 }]);
        }
        return jsonResponse({ coins: [{ item: { id: 'coin-b', name: 'Coin B', symbol: 'B' } }] });
      },
    },
  );

  assert.equal(result.status, 'dry_run');
  assert.equal(result.payload.candidates.length, 3);
  const log = await readFile(logPath, 'utf8');
  assert.match(log, /public_dropstab_activities/);
  assert.match(log, /public_defillama/);
  assert.match(log, /public_coingecko_trending/);
});

test('public discovery uses a production-sized default candidate cap', async () => {
  assert.ok(DEFAULT_PUBLIC_DISCOVERY_MAX_CANDIDATES >= 60);
});

test('public discovery diversifies candidates across enabled public sources before applying cap', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  const logPath = join(root, 'logs/public.log');
  const result = await runPublicSourceDiscovery(
    {
      PUBLIC_DISCOVERY_LOG_PATH: logPath,
      PUBLIC_DISCOVERY_LOCK_PATH: join(root, 'storage/public.lock'),
      PUBLIC_DISCOVERY_SOURCES: 'dropstab,defillama',
      PUBLIC_DISCOVERY_MAX_CANDIDATES: '6',
      PUBLIC_DISCOVERY_SOURCE_LIMIT: '6',
    },
    {
      fetchImpl: async (url) => {
        if (String(url).includes('dropstab')) {
          return textResponse(Array.from({ length: 6 }, (_, index) => `
            <a href="/coins/drop-${index}/activities">
              <h2>Drop ${index} - Testnet</h2>
              <p>Join the testnet campaign and complete tasks to earn points.</p>
            </a>
          `).join('\n'));
        }
        return jsonResponse(Array.from({ length: 6 }, (_, index) => ({
          name: `Llama ${index}`,
          category: 'DeFi',
          url: `https://llama-${index}.example`,
          description: `Llama ${index} exists.`,
          slug: `llama-${index}`,
          listedAt: 100 - index,
        })));
      },
    },
  );

  assert.equal(result.status, 'dry_run');
  assert.deepEqual(
    result.payload.candidates.map((candidate) => candidate.source),
    [
      'public_dropstab_activities',
      'public_defillama',
      'public_dropstab_activities',
      'public_defillama',
      'public_dropstab_activities',
      'public_defillama',
    ],
  );
});

test('public discovery rotates cryptorank and dropstab windows by run id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  const envBase = {
    PUBLIC_DISCOVERY_LOG_PATH: join(root, 'logs/public.log'),
    PUBLIC_DISCOVERY_LOCK_PATH: join(root, 'storage/public.lock'),
    PUBLIC_DISCOVERY_SOURCES: 'cryptorank_drophunting,dropstab',
    PUBLIC_DISCOVERY_MAX_CANDIDATES: '4',
    PUBLIC_DISCOVERY_SOURCE_LIMIT: '4',
  };
  const baselineRunId = findRunIdForOffset('cryptorank_drophunting', 4, 0);
  const cryptorankRotatedRunId = findRunIdForOffset('cryptorank_drophunting', 4, 2);
  const dropstabRotatedRunId = findRunIdForOffset('dropstab', 4, 2);
  const fetchImpl = async (url) => {
    if (String(url).includes('cryptorank.io')) {
      const nextData = { props: { pageProps: { fallbackTableData: { data: Array.from({ length: 4 }, (_, index) => ({
        key: `rank-${index}-activity${index}`,
        coin: { key: `rank-${index}`, name: `Rank ${index}` },
        activityTypes: ['Testnet'],
        status: 'POTENTIAL',
        rewardType: 'Airdrop',
      })) } } } };
      return textResponse(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`);
    }
    return textResponse(Array.from({ length: 4 }, (_, index) => `
      <a href="/coins/drop-${index}/activities"><h2>Drop ${index} - Testnet</h2><p>Join testnet tasks.</p></a>
    `).join('\n'));
  };

  const firstRun = await runPublicSourceDiscovery({ ...envBase, PUBLIC_DISCOVERY_RUN_ID: baselineRunId }, { fetchImpl });
  const cryptorankRotatedRun = await runPublicSourceDiscovery({ ...envBase, PUBLIC_DISCOVERY_RUN_ID: cryptorankRotatedRunId }, { fetchImpl });
  const dropstabRotatedRun = await runPublicSourceDiscovery({ ...envBase, PUBLIC_DISCOVERY_RUN_ID: dropstabRotatedRunId }, { fetchImpl });

  assert.notDeepEqual(
    firstRun.payload.candidates.map((candidate) => candidate.name),
    cryptorankRotatedRun.payload.candidates.map((candidate) => candidate.name),
  );
  assert.ok(cryptorankRotatedRun.payload.candidates.some((candidate) => candidate.name === 'Rank 2'));
  assert.ok(dropstabRotatedRun.payload.candidates.some((candidate) => candidate.name === 'Drop 2'));
});

test('public discovery recovers a stale lock file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crypto-radar-public-discovery-'));
  const logPath = join(root, 'logs/public.log');
  const lockPath = join(root, 'storage/public.lock');
  await mkdir(join(root, 'logs'), { recursive: true });
  await mkdir(join(root, 'storage'), { recursive: true });
  await writeFile(lockPath, 'stale\n', 'utf8');
  await utimes(lockPath, new Date(Date.now() - 10_000), new Date(Date.now() - 10_000));

  const result = await runPublicSourceDiscovery(
    {
      PUBLIC_DISCOVERY_LOG_PATH: logPath,
      PUBLIC_DISCOVERY_LOCK_PATH: lockPath,
      PUBLIC_DISCOVERY_LOCK_TTL_MS: '1',
      PUBLIC_DISCOVERY_SOURCES: 'defillama',
    },
    {
      fetchImpl: async () => jsonResponse([
        { name: 'Recovered Protocol', category: 'DeFi', url: 'https://recovered.example', description: 'Recovered Protocol exists.', slug: 'recovered-protocol', listedAt: 1 },
      ]),
    },
  );

  assert.equal(result.status, 'dry_run');
  assert.equal(result.payload.candidates[0].name, 'Recovered Protocol');
});

function findRunIdForOffset(source, count, expectedOffset) {
  for (let index = 0; index < 1000; index += 1) {
    const runId = `20260624T${String(index).padStart(6, '0')}Z`;
    if (sourceRotationOffset(source, runId, count) === expectedOffset) return runId;
  }
  throw new Error(`cannot find run id for ${source} offset ${expectedOffset}`);
}

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  };
}

function errorJsonResponse(status, payload) {
  return {
    ok: false,
    status,
    json: async () => payload,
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

function bitcointalkFetch(boardHtml, topicDates) {
  return async (url) => {
    const date = topicDates[String(url)];
    return textResponse(date ? bitcointalkTopicPage('', date) : boardHtml);
  };
}

function bitcointalkTopicPage(title, postedAt) {
  return `
    <table class="bordercolor">
      <tr>
        <td class="msgcl1">
          <a name="msg66872000"></a>
          <div style="font-weight: bold;" class="subject" id="subject_66872000">
            <a href="https://bitcointalk.org/index.php?topic=5587202.msg66872000#msg66872000">${title}</a>
          </div>
          <div class="smalltext">${postedAt}</div>
          <div class="post">Proof of Work launch details.</div>
        </td>
      </tr>
    </table>
  `;
}
