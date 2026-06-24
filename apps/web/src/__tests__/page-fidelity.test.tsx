import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import AnalyzePage from '../app/analyze/page';
import RoiPage from '../app/roi/page';
import { CandidateReviewScreen, InsightsScreen, OpportunitiesScreen, ProjectDetailScreen, ProjectsScreen, RadarScreen } from '../components/pages/HighFidelityScreens';

describe('V3 高保真页面结构契约', () => {
  it('雷达首页以矿工和撸毛用户的行动驾驶舱组织首屏', () => {
    const { container } = render(<RadarScreen />);

    expect(screen.getByRole('heading', { name: '雷达首页' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '今日行动驾驶舱' })).toBeInTheDocument();
    for (const label of ['矿工优先', '撸毛优先', '核验队列', '已验证机会', '待核验线索']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    for (const label of ['暂无已验证公开情报', '暂无已验证项目', '未验证不评分', '暂无已验证风险', '等待本地自动化采集']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    for (const forbidden of ['来源状态', '赛道', '自定义筛选', '设置预警']) {
      expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
    }
    for (const panel of ['今日新发现项目', '推荐关注', '高风险提醒', '机会类型分布', '热度趋势（24h）', '来源抓取健康度']) {
      expect(screen.getByText(panel)).toBeInTheDocument();
    }
    expect(container.querySelector('#risks')).toHaveTextContent('高风险提醒');
    expect(screen.queryByText('公开信息，无需登录')).not.toBeInTheDocument();
    cleanup();
  });

  it('雷达首页不会在机会 API 为空时用项目 API 伪装新发现', () => {
    render(
      <RadarScreen
        projects={[{
          slug: 'casper-network',
          canonical_name: 'Casper Network',
          primary_chain: 'Casper Testnet',
          category: 'testnet',
          current_score: 76,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 6,
          last_analyzed_at: null,
          recommendation: 'track',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-22T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'track',
          verification_run_id: '20260622T120000Z',
          source_url: 'https://forum.casper.network/example',
        }]}
      />,
    );

    expect(screen.queryByText('Casper Network')).not.toBeInTheDocument();
    expect(screen.getAllByText('暂无已验证发现项目').length).toBeGreaterThan(0);
    cleanup();
  });

  it('雷达首页会渲染来自机会 API 的已验证新发现项目', () => {
    render(
      <RadarScreen
        opportunities={[{
          project_slug: 'casper-network',
          project_name: 'Casper Network',
          opportunity_type: 'testnet_task',
          title: 'Casper Network 测试网任务',
          priority: 90,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '按官方文档完成测试网任务，并保留地址与任务证据。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(screen.getAllByText('Casper Network').length).toBeGreaterThan(0);
    expect(screen.getAllByText('测试网').length).toBeGreaterThan(0);
    expect(screen.getAllByText('测试网任务').length).toBeGreaterThan(0);
    expect(screen.getAllByText('90').length).toBeGreaterThan(0);
    cleanup();
  });

  it('项目库展示监控相关信息和候选队列，不展示写入边界说明', () => {
    render(<ProjectsScreen />);

    expect(screen.getByRole('heading', { name: '项目库' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '机会项目库表格' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '发现候选队列表格' })).toBeInTheDocument();
    for (const label of ['监控概览', '跟踪决策', '已核验项目 0', '已验证机会项目 0', '待核验总数 0', '证据记录 0']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('待核验队列每 1 小时自动消化')).toBeInTheDocument();
    for (const forbidden of ['保存的视图', '评分说明', '保存需登录', '公开信息，无需登录', '公开边界', '刷新项目', '导出项目']) {
      expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
    }
    cleanup();
  });

  it('候选核验页以管理视角展示待核验队列、自动化进度和 Codex 处理入口', () => {
    render(
      <CandidateReviewScreen
        candidates={[
          {
            candidate_id: 101,
            raw_name: 'Forum PoW Project',
            normalized_name: 'forum-pow-project',
            candidate_url: 'https://bitcointalk.org/index.php?topic=5588001.0',
            platform: 'public_bitcointalk_altcoins',
            confidence: 0.2,
            decision_status: 'pending_ai_review',
            reason: '原始发现候选已入库，等待 AI/智能体核验。',
            run_id: '20260624T020000Z',
            discovered_at: '2026-06-24T02:00:00Z',
            updated_at: '2026-06-24T02:15:00Z',
          },
          {
            candidate_id: 102,
            raw_name: 'Rejected Noise',
            normalized_name: 'rejected-noise',
            candidate_url: null,
            platform: 'public_airdrops_io',
            confidence: 0.1,
            decision_status: 'rejected',
            reason: '官方来源无法确认项目存在。',
            run_id: '20260624T010000Z',
            discovered_at: '2026-06-24T01:00:00Z',
            updated_at: '2026-06-24T01:30:00Z',
          },
        ]}
        candidatesTotal={12}
        candidateStatusCounts={{ pending_ai_review: 7, verified: 3, rejected: 2 }}
      />,
    );

    expect(screen.getByRole('heading', { name: '候选核验' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '候选核验队列表格' })).toHaveTextContent('Forum PoW Project');
    expect(screen.getByText('待核验 7')).toBeInTheDocument();
    expect(screen.getByText('已核验 3')).toBeInTheDocument();
    expect(screen.getByText('已拒绝 2')).toBeInTheDocument();
    expect(screen.getByText('自动核验每 30 分钟消费待核验队列')).toBeInTheDocument();
    for (const label of ['发现采集', 'AI 核验', '画像补全', '定期复核', '队列压力 7 条', '最近批次 20260624T020000Z']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole('button', { name: '交给 Codex 核验 Forum PoW Project' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '查看线索' })[0]).toHaveAttribute('href', 'https://bitcointalk.org/index.php?topic=5588001.0');
    cleanup();
  });

  it('公开页面不展示尚未接入真实功能的操作按钮', () => {
    render(
      <>
        <RadarScreen />
        <ProjectsScreen />
        <OpportunitiesScreen />
        <AnalyzePage />
        <InsightsScreen />
        <RoiPage />
      </>,
    );

    for (const forbidden of [
      '自定义筛选',
      '设置预警',
      '刷新项目',
      '导出项目',
      '刷新洞察',
      '手动开始扫描',
      '导出报告',
      '对比需真实样本',
      '更多',
      '生成执行清单',
    ]) {
      expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: '刷新数据' })).not.toBeInTheDocument();
    cleanup();
  });

  it('项目库必须以机会 API 为主展示机会类型，不能把跟踪决策当机会类型', () => {
    render(
      <ProjectsScreen
        projects={[{
          slug: 'casper-network',
          canonical_name: 'Casper Network',
          primary_chain: 'Casper Testnet',
          category: 'testnet',
          current_score: 76,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 6,
          last_analyzed_at: null,
          recommendation: 'track',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-22T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'track',
          verification_run_id: '20260622T120000Z',
          source_url: 'https://forum.casper.network/example',
        }]}
        opportunities={[{
          project_slug: 'casper-network',
          project_name: 'Casper Network',
          opportunity_type: 'mining_reward',
          title: 'Casper Network 测试网验证者奖励',
          priority: 90,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '按官方规则确认节点资格。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(screen.getAllByText('Casper Network').length).toBeGreaterThan(0);
    expect(screen.getAllByText('挖矿奖励').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Casper Testnet').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: '查看详情' })[0]).toHaveAttribute('href', '/projects/casper-network');
    expect(screen.queryByText('track')).not.toBeInTheDocument();
    expect(screen.queryByText('生成执行清单')).not.toBeInTheDocument();
    cleanup();
  });

  it('项目库不能在机会 API 为空时用项目画像伪装机会项目', () => {
    render(
      <ProjectsScreen
        projects={[{
          slug: 'mainnet-watch-only',
          canonical_name: 'Mainnet Watch Only',
          primary_chain: 'Ethereum',
          category: 'mainnet',
          current_score: 70,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 2,
          last_analyzed_at: null,
          recommendation: 'watch',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-22T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'watch',
          verification_run_id: '20260622T120000Z',
          source_url: 'https://example.com/mainnet-watch-only',
        }]}
      />,
    );

    expect(screen.getByText('Mainnet Watch Only')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '机会项目库表格' })).toHaveTextContent('暂无已验证机会项目');
    expect(screen.getByRole('table', { name: '已核验项目画像表格' })).toHaveTextContent('Mainnet Watch Only');
    expect(screen.getByText('暂无已验证机会项目，等待自动化任务核实空投、测试网任务、挖矿或激励证据')).toBeInTheDocument();
    cleanup();
  });

  it('机会中心包含空态、四列看板、表格和右侧执行区', () => {
    render(<OpportunitiesScreen />);

    expect(screen.getByRole('heading', { name: '机会中心' })).toBeInTheDocument();
    for (const label of ['暂无已验证机会', '未验证不推荐', '等待自动化核实', '今日执行', '继续观察', '等待证据', '暂不参与', '机会列表', '待执行清单', '风险队列']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    for (const forbidden of ['风险提示', '不构成收益承诺', '控制单项目投入', '保留证据截图', '避免频次异常']) {
      expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
    }
    cleanup();
  });

  it('机会中心会渲染来自 API 的已核验机会', () => {
    render(
      <OpportunitiesScreen
        opportunities={[{
          project_slug: 'casper-network',
          project_name: 'Casper Network',
          opportunity_type: 'testnet_task',
          title: 'Casper Network 测试网任务',
          priority: 90,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '按官方文档完成测试网任务，并保留地址与任务证据。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(screen.getAllByText('Casper Network').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Casper Network 测试网任务').length).toBeGreaterThan(0);
    expect(screen.getAllByText('测试网任务').length).toBeGreaterThan(0);
    expect(screen.getAllByText('已验证机会 1').length).toBeGreaterThan(0);
    cleanup();
  });

  it('机会中心筛选会真实过滤看板和表格项目', () => {
    render(
      <OpportunitiesScreen
        opportunities={[
          {
            project_slug: 'airdrop-alpha',
            project_name: 'Airdrop Alpha',
            opportunity_type: 'airdrop_program',
            title: 'Airdrop Alpha 空投计划',
            priority: 86,
            risk_level: 'low',
            confidence: 0.82,
            deadline_at: null,
            expected_cost_amount: null,
            expected_reward_text: null,
            recommended_action: '完成官方空投任务。',
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'testnet',
            stop_reason: null,
            is_seed: false,
          },
          {
            project_slug: 'mining-beta',
            project_name: 'Mining Beta',
            opportunity_type: 'mining_reward',
            title: 'Mining Beta PoW 挖矿奖励',
            priority: 83,
            risk_level: 'medium',
            confidence: 0.78,
            deadline_at: null,
            expected_cost_amount: null,
            expected_reward_text: null,
            recommended_action: '核对矿池和官方挖矿规则。',
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'testnet',
            stop_reason: null,
            is_seed: false,
          },
        ]}
      />,
    );

    expect(screen.getAllByText('当前筛选 2').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '挖矿' }));

    expect(screen.getAllByText('当前筛选 1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Mining Beta').length).toBeGreaterThan(0);
    expect(screen.queryByText('Airdrop Alpha')).not.toBeInTheDocument();
    cleanup();
  });

  it('机会中心状态和风险展示为中文，并提供项目详情入口', () => {
    render(
      <OpportunitiesScreen
        opportunities={[{
          project_slug: 'casper-network',
          project_name: 'Casper Network',
          opportunity_type: 'mining_reward',
          title: 'Casper Network 测试网验证者奖励',
          priority: 90,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '按官方文档验证节点奖励。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(screen.getAllByText('中风险').length).toBeGreaterThan(0);
    expect(screen.getAllByText('已发现').length).toBeGreaterThan(0);
    expect(screen.queryByText('medium')).not.toBeInTheDocument();
    expect(screen.queryByText('discovered')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看详情' })).toHaveAttribute('href', '/projects/casper-network');
    expect(screen.queryByText('生成执行清单')).not.toBeInTheDocument();
    cleanup();
  });

  it('项目详情页展示 AI 核验后的链接、机会规则、融资证据空态和证据来源', () => {
    render(
      <ProjectDetailScreen
        project={{
          slug: 'megaeth',
          canonical_name: 'MegaETH',
          primary_chain: 'MegaETH Testnet',
          category: 'testnet',
          current_score: 88,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 2,
          last_analyzed_at: null,
          recommendation: 'track',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-23T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'track',
          verification_run_id: '20260623T120000Z',
          source_url: 'https://megaeth.example/source',
          summary: 'MegaETH 已由 AI 核验，存在测试网空投机会。',
          website_url: 'https://megaeth.example',
          x_handle: '@megaeth',
          evidence: [{
            evidence_type: 'official',
            claim_type: 'airdrop_program',
            claim: '官方确认测试网空投计划。',
            quote_text: 'MegaETH testnet campaign is live.',
            source_url: 'https://megaeth.example/airdrop',
            captured_at: '2026-06-23T12:00:00Z',
            credibility_score: 0.9,
            is_seed: false,
          }],
          score_components: [{
            dimension: 'profile_evidence_completeness',
            score: 88,
            weight: 0.35,
            rationale: '证据完整。',
            confidence: 0.8,
          }],
          opportunities: [{
            project_slug: 'megaeth',
            project_name: 'MegaETH',
            opportunity_type: 'airdrop_program',
            title: 'MegaETH 空投计划',
            priority: 88,
            risk_level: 'medium',
            confidence: 0.8,
            deadline_at: null,
            expected_cost_amount: null,
            expected_reward_text: null,
            recommended_action: '核对官方任务入口并保留证据。',
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'testnet',
            stop_reason: null,
            is_seed: false,
          }],
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'MegaETH' })).toBeInTheDocument();
    expect(screen.getByText('AI 已核验')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'megaeth.example' }).some((link) => link.getAttribute('href') === 'https://megaeth.example')).toBe(true);
    expect(screen.getByText('MegaETH 空投计划')).toBeInTheDocument();
    expect(screen.getByText('核对官方任务入口并保留证据。')).toBeInTheDocument();
    expect(screen.getByText('融资情况')).toBeInTheDocument();
    expect(screen.getByText('暂无已核验融资信息')).toBeInTheDocument();
    expect(screen.getByText('暂无已核验团队信息')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '查看来源' }).some((link) => link.getAttribute('href') === 'https://megaeth.example/airdrop')).toBe(true);
    expect(screen.queryByText('生成执行清单')).not.toBeInTheDocument();
    cleanup();
  });

  it('项目详情页不会直接展示英文机会标题、证据摘录和评分维度', () => {
    render(
      <ProjectDetailScreen
        project={{
          slug: 'ethereal',
          canonical_name: 'Ethereal',
          primary_chain: 'Ethereum L2',
          category: 'mainnet',
          current_score: 90,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 2,
          last_analyzed_at: null,
          recommendation: 'track',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-23T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'track',
          verification_run_id: '20260623T120000Z',
          source_url: 'https://ethereal.example/source',
          summary: 'Ethereal 已由 AI 核验。',
          website_url: null,
          x_handle: null,
          evidence: [{
            evidence_type: 'official',
            claim_type: 'risk_assessment',
            claim: '官方文档说明保证金低于维持保证金会触发清算，参与交易和积分存在清算风险。',
            quote_text: "Liquidations are automatically triggered when a trader's margin falls below the cumulative maintenance margin requirement across all open positions.",
            source_url: 'https://ethereal.example/risk',
            captured_at: '2026-06-23T12:00:00Z',
            credibility_score: 0.9,
            is_seed: false,
          }],
          score_components: [{
            dimension: 'profile_evidence_completeness',
            score: 90,
            weight: 0.35,
            rationale: 'Score based on verified official evidence.',
            confidence: 0.8,
          }],
          opportunities: [{
            project_slug: 'ethereal',
            project_name: 'Ethereal',
            opportunity_type: 'points_program',
            title: 'Ethereal Points and USDe rewards',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            deadline_at: null,
            expected_cost_amount: null,
            expected_reward_text: 'All USDe rewards are distributed weekly.',
            recommended_action: 'Verify the points source, multiplier, deadline and sybil rules.',
            status: 'discovered',
            tracking_decision: 'track',
            lifecycle_stage: 'mainnet',
            stop_reason: null,
            is_seed: false,
          }],
        }}
      />,
    );

    expect(screen.getByText('Ethereal 积分与 USDe 奖励')).toBeInTheDocument();
    expect(screen.getByText('当交易者保证金低于所有持仓的累计维持保证金要求时，会自动触发清算。')).toBeInTheDocument();
    expect(screen.queryByText('Ethereal Points and USDe rewards')).not.toBeInTheDocument();
    expect(screen.queryByText(/Liquidations are automatically triggered/)).not.toBeInTheDocument();
    expect(screen.queryByText('profile_evidence_completeness')).not.toBeInTheDocument();
    expect(screen.queryByText('评分拆解')).not.toBeInTheDocument();
    expect(screen.queryByText('资料完整度')).not.toBeInTheDocument();
    cleanup();
  });

  it('项目详情页以真实项目信息和参与教程为主，不把核验证据当项目简介', () => {
    render(
      <ProjectDetailScreen
        project={{
          slug: 'abstract',
          canonical_name: 'Abstract',
          primary_chain: 'Abstract',
          category: 'mainnet',
          current_score: 90,
          risk_level: 'medium',
          confidence: 0.82,
          evidence_count: 4,
          last_analyzed_at: null,
          recommendation: 'watch',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-23T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'watch',
          verification_run_id: '20260623T120000Z',
          source_url: 'https://docs.abs.xyz/portal/overview',
          summary: 'Abstract 已由本地自动化任务发现，并经证据门禁核验后进入公开项目库。',
          website_url: 'https://abs.xyz/',
          x_handle: null,
          evidence: [
            {
              evidence_type: 'official',
              claim_type: 'project_exists',
              claim: 'Abstract 官方文档证明 Abstract Portal 与 Abstract Global Wallet 真实存在，并包含 XP 与 badges。',
              quote_text: 'The Portal is the homepage of consumer crypto. Users can manage their Abstract Global Wallet, earn XP and badges, and discover the top apps & creators in the ecosystem.',
              source_url: 'https://docs.abs.xyz/portal/overview',
              captured_at: '2026-06-23T12:00:00Z',
              credibility_score: 0.9,
              is_seed: false,
            },
            {
              evidence_type: 'official',
              claim_type: 'network_params',
              claim: '官方提供 Abstract 主网和测试网 RPC、浏览器与 API 信息。',
              quote_text: 'Chain ID 2741 11124 RPC URL https://api.mainnet.abs.xyz https://api.testnet.abs.xyz RPC URL (Websocket) wss://api.mainnet.abs.xyz/ws wss://api.testnet.abs.xyz/ws Explorer https://abscan.org/ https://sepolia.abscan.org/ Verify URL https://api.abscan.org/api https://api-sepolia.abscan.org/api',
              source_url: 'https://docs.abs.xyz/connect-to-abstract',
              captured_at: '2026-06-23T12:00:00Z',
              credibility_score: 0.9,
              is_seed: false,
            },
            {
              evidence_type: 'official',
              claim_type: 'points_program',
              claim: '官方文档确认 Abstract Portal 存在 XP 与 badges。',
              quote_text: 'Users and creators earn XP for: Using Abstract apps Streaming via Abstract Global Wallet Building successful apps. Earn XP by engaging with Abstract-powered apps listed on the Discover page.',
              source_url: 'https://docs.abs.xyz/portal/overview',
              captured_at: '2026-06-23T12:00:00Z',
              credibility_score: 0.9,
              is_seed: false,
            },
          ],
          score_components: [{
            dimension: 'profile_evidence_completeness',
            score: 90,
            weight: 0.35,
            rationale: 'Score based on verified official evidence.',
            confidence: 0.8,
          }],
          opportunities: [{
            project_slug: 'abstract',
            project_name: 'Abstract',
            opportunity_type: 'points_program',
            title: 'Abstract XP and badges',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.82,
            deadline_at: null,
            expected_cost_amount: null,
            expected_reward_text: null,
            recommended_action: '核对积分来源、倍率、截止时间和女巫规则。',
            status: 'discovered',
            tracking_decision: 'watch',
            lifecycle_stage: 'mainnet',
            stop_reason: null,
            is_seed: false,
          }],
        }}
      />,
    );

    expect(screen.getAllByText('Abstract Portal 是 Abstract 的 consumer crypto 入口，用户可以管理 Abstract Global Wallet、赚取 XP 和 badges，并发现生态中的应用和创作者。').length).toBeGreaterThan(0);
    expect(screen.queryByText(/官方文档证明 Abstract Portal/)).not.toBeInTheDocument();
    expect(screen.queryByText('资料链接')).not.toBeInTheDocument();
    expect(screen.queryByText('评分拆解')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('评分 90');
    expect(screen.getByText('主网区块浏览器')).toBeInTheDocument();
    expect(screen.getByText('测试网区块浏览器')).toBeInTheDocument();
    expect(screen.getByText('主网浏览器 API')).toBeInTheDocument();
    expect(screen.getByText('测试网浏览器 API')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '核验状态' }).closest('.panel')).toHaveTextContent('核验结果 已完成');
    expect(screen.getByRole('heading', { name: '核验状态' }).closest('.panel')).not.toHaveTextContent('核验方式');
    expect(screen.getByRole('heading', { name: '参与教程' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '参与教程' }).closest('.panel')).toHaveTextContent('打开 Abstract Portal 或官方入口');
    expect(screen.getByRole('heading', { name: '参与教程' }).closest('.panel')).toHaveTextContent('docs.abs.xyz/portal/overview');
    expect(screen.getByText('进入 Discover 页面，使用 Abstract-powered apps 获取 XP。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '社交渠道' })).toBeInTheDocument();
    expect(screen.getByText('暂无已核验社交链接')).toBeInTheDocument();
    cleanup();
  });

  it('项目详情页以项目资料为主，不把项目存在和重复证据类型当作主要内容', () => {
    render(
      <ProjectDetailScreen
        project={{
          slug: 'ethereal',
          canonical_name: 'Ethereal',
          primary_chain: 'Ethereal EVM appchain; settlement via Arbitrum One; Celestia DA',
          category: 'mainnet',
          current_score: 76,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 4,
          last_analyzed_at: null,
          recommendation: 'watch',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-23T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'watch',
          verification_run_id: '20260623T120000Z',
          source_url: 'https://docs.ethereal.trade/points/rewards-and-points',
          summary: 'Ethereal 已由本地自动化任务发现，并经证据门禁核验后进入公开项目库。',
          website_url: null,
          x_handle: null,
          opportunities: [{
            project_slug: 'ethereal',
            project_name: 'Ethereal',
            opportunity_type: 'points_program',
            title: 'Ethereal Points and USDe rewards',
            priority: 90,
            risk_level: 'medium',
            confidence: 0.8,
            deadline_at: null,
            expected_cost_amount: null,
            expected_reward_text: null,
            recommended_action: '核对积分来源、倍率、截止时间和女巫规则。',
            status: 'discovered',
            tracking_decision: 'watch',
            lifecycle_stage: 'mainnet',
            stop_reason: null,
            is_seed: false,
          }],
          evidence: [
            {
              evidence_type: 'discovery',
              claim_type: 'project_exists',
              claim: '官方文档确认 Ethereal 是围绕 USDe 构建的 perps DEX 和 DeFi 应用。',
              quote_text: 'Ethereal is the only perps DEX building a complete all-in-one DeFi money app around USDe',
              source_url: 'https://docs.ethereal.trade/',
              captured_at: '2026-06-23T12:00:00Z',
              credibility_score: 0.8,
              is_seed: false,
            },
            {
              evidence_type: 'discovery',
              claim_type: 'points_program',
              claim: '官方文档确认真实交易活动可获得 Ethereal Points。',
              quote_text: 'Ethereal Points: All authentic trading activity on Ethereal earns Ethereal Points.',
              source_url: 'https://docs.ethereal.trade/points/rewards-and-points',
              captured_at: '2026-06-23T12:00:00Z',
              credibility_score: 0.8,
              is_seed: false,
            },
            {
              evidence_type: 'discovery',
              claim_type: 'points_program',
              claim: '官方文档确认 Ethereal Points 每周发放。',
              quote_text: 'All USDe rewards are distributed weekly.',
              source_url: 'https://docs.ethereal.trade/points/rewards-and-points',
              captured_at: '2026-06-23T12:01:00Z',
              credibility_score: 0.8,
              is_seed: false,
            },
            {
              evidence_type: 'discovery',
              claim_type: 'team_info',
              claim: '官方文档说明测试资金需要联系 Discord 团队成员。',
              quote_text: 'Reach out to a team member Discord in #developer-support and we can provide testnet funds for development/testing.',
              source_url: 'https://docs.ethereal.trade/trading/perpetual-futures/ethereal-testnet',
              captured_at: '2026-06-23T12:02:00Z',
              credibility_score: 0.8,
              is_seed: false,
            },
            {
              evidence_type: 'discovery',
              claim_type: 'social_links',
              claim: '官网公开社交链接：https://x.com/etherealize_io https://discord.com/invite/ethereal https://github.com/ethereal-trade https://www.youtube.com/@Ethereal',
              quote_text: 'https://x.com/etherealize_io https://discord.com/invite/ethereal https://github.com/ethereal-trade https://www.youtube.com/@Ethereal',
              source_url: 'https://docs.ethereal.trade/',
              captured_at: '2026-06-23T12:03:00Z',
              credibility_score: 0.8,
              is_seed: false,
            },
          ],
          score_components: [],
        }}
      />,
    );

    expect(screen.getByText('项目资料')).toBeInTheDocument();
    expect(screen.getByText('项目简介')).toBeInTheDocument();
    expect(screen.getByText('核心链接')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '团队情况' })).toBeInTheDocument();
    expect(screen.getAllByText('Ethereal 是围绕 USDe 构建一体化 DeFi 资金应用的永续 DEX。').length).toBeGreaterThan(0);
    expect(screen.queryByText('官方文档确认 Ethereal 是围绕 USDe 构建的 perps DEX 和 DeFi 应用。')).not.toBeInTheDocument();
    expect(screen.queryByText('项目存在')).not.toBeInTheDocument();
    expect(screen.getByText('证据来源').closest('.panel')?.textContent?.match(/积分计划/g)).toHaveLength(1);
    const socialPanel = screen.getByRole('heading', { name: '社交渠道' }).closest('.panel');
    expect(socialPanel).toHaveTextContent('X / Twitter');
    expect(socialPanel).toHaveTextContent('Discord');
    expect(socialPanel).toHaveTextContent('GitHub');
    expect(socialPanel).toHaveTextContent('YouTube');
    expect(socialPanel).not.toHaveTextContent('暂无已核验社交链接');
    cleanup();
  });

  it('项目机会列表提供详情入口而不是伪执行按钮', () => {
    render(
      <ProjectsScreen
        opportunities={[{
          project_slug: 'megaeth',
          project_name: 'MegaETH',
          opportunity_type: 'airdrop_program',
          title: 'MegaETH 空投计划',
          priority: 88,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '核对官方任务入口并保留证据。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(screen.getByRole('link', { name: '查看详情' })).toHaveAttribute('href', '/projects/megaeth');
    expect(screen.queryByText('生成执行清单')).not.toBeInTheDocument();
    cleanup();
  });

  it('公开页面不得展示静态样例项目、假 KPI 或示例评分', () => {
    render(
      <>
        <ProjectsScreen />
        <OpportunitiesScreen />
        <AnalyzePage />
        <InsightsScreen />
        <RoiPage />
      </>,
    );

    for (const forbidden of [
      'Example Project',
      '23',
      '112',
      '31',
      '$18',
      'B+',
      '78 / 100',
      '项目复盘明细（共 130 条）',
      '证据预览（示例）',
      '结构化证据（示例）',
      '评分草稿（AI 生成）',
      '2024-04-20 → 2025-05-20',
      '0 / 0',
      '0%',
      '0x',
      '$0',
    ]) {
      expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
    }
    cleanup();
  });

  it('分析入口包含浏览器自动化安全边界、证据预览和 scan_run 日志', () => {
    render(<AnalyzePage />);

    expect(screen.getByRole('heading', { name: '分析入口 / 浏览器自动化搜索' })).toBeInTheDocument();
    for (const label of ['输入项目', '浏览器搜索', '生成评分', '不自动关注', '不转发', '不入群', '不执行链上操作', '仅读取公开页面内容', '浏览器自动化队列（scan_run）', '证据预览', '核验状态', '运行日志（scan_run）']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    cleanup();
  });

  it('趋势洞察覆盖 V2 第 6 张图的核心结构', () => {
    render(<InsightsScreen />);

    expect(screen.getByRole('heading', { name: '趋势洞察' })).toBeInTheDocument();
    for (const label of ['赛道热度趋势', '赛道热度热图', '信号总览', '赛道 / 公链榜单', '洞察解读', '关键证据', '风险主题']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText('公开信息，无需登录')).not.toBeInTheDocument();
    cleanup();
  });

  it('趋势洞察会基于已验证项目和机会 API 派生真实趋势数据', () => {
    render(
      <InsightsScreen
        projects={[{
          slug: 'casper-network',
          canonical_name: 'Casper Network',
          primary_chain: 'Casper Testnet',
          category: 'testnet',
          current_score: 76,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 6,
          last_analyzed_at: '2026-06-23T12:00:00Z',
          recommendation: 'track',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-23T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'track',
          verification_run_id: '20260623T120000Z',
          source_url: 'https://forum.casper.network/example',
        }]}
        opportunities={[{
          project_slug: 'casper-network',
          project_name: 'Casper Network',
          opportunity_type: 'mining_reward',
          title: 'Casper Network 测试网验证者奖励',
          priority: 90,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '按官方文档验证节点奖励。',
          status: 'discovered',
          tracking_decision: 'track',
          lifecycle_stage: 'testnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(document.body.textContent).toContain('阶段 测试网 1');
    expect(document.body.textContent).toContain('机会 挖矿奖励 1');
    expect(screen.getByText('Casper Testnet')).toBeInTheDocument();
    expect(screen.getAllByText('证据 6 条').length).toBeGreaterThan(0);
    expect(screen.queryByText('暂无已验证趋势数据')).not.toBeInTheDocument();
    cleanup();
  });

  it('趋势洞察的赛道热图和榜单不会把阶段或机会类型当作赛道', () => {
    render(
      <InsightsScreen
        projects={[{
          slug: 'ethereal',
          canonical_name: 'Ethereal',
          primary_chain: 'Ethereal EVM appchain; settlement via Arbitrum One; Celestia DA',
          category: 'mainnet',
          current_score: 76,
          risk_level: 'medium',
          confidence: 0.8,
          evidence_count: 13,
          last_analyzed_at: '2026-06-23T12:00:00Z',
          recommendation: 'watch',
          is_seed: false,
          verification_status: 'verified',
          freshness_status: 'fresh',
          verified_at: '2026-06-23T12:00:00Z',
          verification_method: 'local_agent_cross_source_review',
          tracking_decision: 'watch',
          verification_run_id: '20260623T120000Z',
          source_url: 'https://docs.ethereal.trade/example',
        }]}
        opportunities={[{
          project_slug: 'ethereal',
          project_name: 'Ethereal',
          opportunity_type: 'points_program',
          title: 'Ethereal Points and USDe rewards',
          priority: 90,
          risk_level: 'medium',
          confidence: 0.8,
          deadline_at: null,
          expected_cost_amount: null,
          expected_reward_text: null,
          recommended_action: '核对积分来源、倍率、截止时间和女巫规则。',
          status: 'discovered',
          tracking_decision: 'watch',
          lifecycle_stage: 'mainnet',
          stop_reason: null,
          is_seed: false,
        }]}
      />,
    );

    expect(screen.getAllByText('DEX').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('赛道热度热图')?.textContent).not.toContain('积分计划');
    expect(screen.queryByLabelText('赛道热度热图')?.textContent).not.toContain('主网');
    expect(screen.getByText('赛道 / 公链榜单').closest('.panel')?.textContent).toContain('DEX');
    expect(screen.getByText('赛道 / 公链榜单').closest('.panel')?.textContent).not.toContain('主网');
    cleanup();
  });

  it('ROI 复盘包含空态、趋势、分布、归因和明细表', () => {
    render(<RoiPage />);

    expect(screen.getByRole('heading', { name: 'ROI 复盘' })).toBeInTheDocument();
    for (const label of ['暂无已验证投入', '暂无已验证收益', '暂无已验证记录', '暂无命中率样本', '暂无 ROI 样本', '收益趋势（累计）', '机会类型表现', '收益状态分布', 'ROI 分布', '时间分布', '归因说明', '项目复盘明细']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    cleanup();
  });
});
