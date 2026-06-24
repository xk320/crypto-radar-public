'use client';

import { useMemo, useState, type ReactNode } from 'react';

import type { EvidenceItem, OpportunityListItem, ProjectCandidateItem, ProjectDetailItem, ProjectListItem } from '../../lib/api';
import { AppShell } from '../layout/AppShell';
import { StatusBadge } from '../ui/StatusBadge';

const roiRows: ReactNode[][] = [];

export function RadarScreen({
  projects = [],
  opportunities = [],
  candidatesTotal = 0,
  candidateStatusCounts = {},
  apiError = null,
}: {
  projects?: ProjectListItem[];
  opportunities?: OpportunityListItem[];
  candidatesTotal?: number;
  candidateStatusCounts?: Record<string, number>;
  apiError?: string | null;
}) {
  const discoveredRows = opportunities.map(opportunityToRadarDiscoveryRow);
  const watchRows = opportunities
    .filter((opportunity) => ['track', 'watch'].includes(opportunity.tracking_decision || ''))
    .map(opportunityToRadarWatchRow);
  const riskRows = opportunities
    .filter((opportunity) => opportunity.risk_level && opportunity.risk_level !== 'low')
    .map(opportunityToRiskRow);
  const verifiedCount = projects.filter((project) => project.verification_status === 'verified').length;
  const evidenceCount = projects.reduce((total, project) => total + project.evidence_count, 0);
  const opportunityCount = opportunities.length;
  const pendingCandidateCount = Math.max(
    (candidateStatusCounts.pending_ai_review || 0) + (candidateStatusCounts.new || 0),
    candidatesTotal,
  );
  const discoveryColumns = ['项目', '阶段', '机会类型', '优先级', '热度趋势', '状态', '窗口'];
  const watchColumns = ['项目', '阶段', '机会类型', '优先级', '机会', '状态', '下一步'];
  return (
    <AppShell>
      <PageHeading title="雷达首页" subtitle="实时监控全网加密项目动态，发现早期机会" />
      <ActionHero
        projects={projects}
        opportunities={opportunities}
        pendingCandidateCount={pendingCandidateCount}
        riskCount={riskRows.length}
        evidenceCount={evidenceCount}
      />
      <HomeActionGrid
        opportunities={opportunities}
        pendingCandidateCount={pendingCandidateCount}
        riskCount={riskRows.length}
        evidenceCount={evidenceCount}
      />
      <EmptyStateStrip
        rows={projects.length || opportunityCount
          ? [`已验证项目 ${verifiedCount}`, `新发现机会 ${opportunityCount}`, `证据记录 ${evidenceCount}`, `中高风险 ${riskRows.length}`, '本地自动化已同步']
          : ['暂无已验证公开情报', '暂无已验证项目', '未验证不评分', '暂无已验证风险', '等待本地自动化采集']}
      />
      <div className="layout-main-aside">
        <div className="right-stack">
          <Panel title="今日新发现项目">
            <CompactTable
              columns={discoveryColumns}
              rows={discoveredRows}
              emptyText={apiError || '暂无已验证发现项目'}
            />
          </Panel>
          <Panel title="推荐关注">
            <CompactTable columns={watchColumns} rows={watchRows} emptyText="暂无已验证关注项目" />
          </Panel>
        </div>
        <aside className="right-stack">
          <Panel id="risks" title="高风险提醒">
            <CompactTable columns={['项目', '风险等级', '风险类型', '发现时间']} rows={riskRows} emptyText="暂无已验证风险" />
          </Panel>
          <Panel title="机会类型分布">
            <MetricList rows={opportunityDistribution(projects, opportunities)} />
          </Panel>
          <div className="grid-2">
            <Panel title="热度趋势（24h）"><EmptyVisual text="暂无已验证趋势数据" /></Panel>
            <Panel title="来源抓取健康度"><MetricList rows={projects.length || opportunityCount ? [`项目 API ${projects.length} 个`, `机会 API ${opportunityCount} 个`, `证据记录 ${evidenceCount} 条`] : ['未启动自动化采集任务']} /></Panel>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}

function HomeActionGrid({
  opportunities,
  pendingCandidateCount,
  riskCount,
  evidenceCount,
}: {
  opportunities: OpportunityListItem[];
  pendingCandidateCount: number;
  riskCount: number;
  evidenceCount: number;
}) {
  const topOpportunities = opportunities
    .filter((item) => item.tracking_decision === 'track')
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 3);
  const queueState = pendingCandidateCount
    ? `${pendingCandidateCount} 条线索等待交叉核验`
    : '暂无待核验候选';

  return (
    <section className="home-action-grid" aria-label="用户行动面板">
      <div className="today-card">
        <span className="section-kicker">今日行动</span>
        <h2>把时间花在已经有证据的机会里</h2>
        <p>矿工先看算力/窗口，撸毛用户先看任务/积分；候选只进入核验队列，不进入推荐。</p>
        <div className="truth-row">
          <span>{evidenceCount} 条证据</span>
          <span>{riskCount} 个中高风险</span>
          <span>{queueState}</span>
        </div>
      </div>
      <div className="priority-card-list" aria-label="优先机会">
        {topOpportunities.length ? topOpportunities.map((item) => (
          <OpportunityPreviewCard item={item} key={`${item.project_slug}-${item.title}`} />
        )) : (
          <div className="empty-opportunity-card">
            <strong>暂无已验证可执行机会</strong>
            <small>等待自动化任务完成来源核验后展示</small>
          </div>
        )}
      </div>
    </section>
  );
}

function OpportunityPreviewCard({ item }: { item: OpportunityListItem }) {
  return (
    <a className="opportunity-preview-card" href={`/projects/${item.project_slug}`}>
      <span className="opportunity-preview-meta">{opportunityLabel(item.opportunity_type)} · {riskLabel(item.risk_level)}</span>
      <strong>{item.project_name}</strong>
      <p>{displayOpportunityAction(item)}</p>
      <span className="opportunity-preview-score">优先级 {item.priority}</span>
    </a>
  );
}

function ActionHero({
  projects,
  opportunities,
  pendingCandidateCount,
  riskCount,
  evidenceCount,
}: {
  projects: ProjectListItem[];
  opportunities: OpportunityListItem[];
  pendingCandidateCount: number;
  riskCount: number;
  evidenceCount: number;
}) {
  const miningOpportunities = opportunities.filter(isMiningOpportunity);
  const airdropOpportunities = opportunities.filter(isAirdropOpportunity);
  const todayActions = opportunities
    .filter((item) => item.tracking_decision === 'track')
    .sort((a, b) => b.priority - a.priority);
  const topAction = todayActions[0];

  return (
    <section className="action-hero" aria-label="今日行动驾驶舱">
      <div className="action-hero-copy">
        <span className="eyebrow">已验证优先 · 候选不推荐</span>
        <h2>今天先判断哪些机会值得投入时间和算力</h2>
        <p>
          矿工看挖矿窗口和成本风险，撸毛用户看积分、空投和测试网任务；没有证据的线索只进入核验队列。
        </p>
      </div>
      <div className="action-stats" aria-label="行动指标">
        <ActionStat label="已验证机会" value={opportunities.length} detail={topAction ? displayOpportunityTitle(topAction) : '暂无已验证可执行机会'} tone="blue" />
        <ActionStat label="待核验线索" value={pendingCandidateCount} detail="只作为线索，不评分、不推荐" tone="amber" />
        <ActionStat label="证据记录" value={evidenceCount} detail={`${projects.length} 个项目来源可回读`} tone="green" />
        <ActionStat label="中高风险" value={riskCount} detail="参与前先看风险与来源" tone="red" />
      </div>
      <div className="action-lanes" aria-label="用户行动分组">
        <ActionLane
          title="矿工优先"
          metric={`${miningOpportunities.length} 个`}
          body={miningOpportunities[0] ? displayOpportunityTitle(miningOpportunities[0]) : '暂无已验证挖矿机会'}
          href="/opportunities"
        />
        <ActionLane
          title="撸毛优先"
          metric={`${airdropOpportunities.length} 个`}
          body={airdropOpportunities[0] ? displayOpportunityTitle(airdropOpportunities[0]) : '暂无已验证空投 / 积分机会'}
          href="/opportunities"
        />
        <ActionLane
          title="核验队列"
          metric={`${pendingCandidateCount} 条`}
          body={pendingCandidateCount ? '先交叉核验来源，再升级为机会' : '暂无待核验候选'}
          href="/candidates"
        />
      </div>
    </section>
  );
}

function ActionStat({ label, value, detail, tone }: { label: string; value: number; detail: string; tone: 'blue' | 'green' | 'amber' | 'red' }) {
  return (
    <article className={`action-stat action-stat-${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function ActionLane({ title, metric, body, href }: { title: string; metric: string; body: string; href: string }) {
  return (
    <a className="action-lane" href={href}>
      <span>{title}</span>
      <strong>{metric}</strong>
      <small>{body}</small>
    </a>
  );
}

export function ProjectsScreen({
  projects = [],
  opportunities = [],
  candidates = [],
  candidatesTotal = candidates.length,
  candidateStatusCounts = {},
  apiError = null,
}: {
  projects?: ProjectListItem[];
  opportunities?: OpportunityListItem[];
  candidates?: ProjectCandidateItem[];
  candidatesTotal?: number;
  candidateStatusCounts?: Record<string, number>;
  apiError?: string | null;
}) {
  const projectBySlug = new Map(projects.map((project) => [project.slug, project]));
  const profileRows = projects.map(projectProfileToRow);
  const projectRows = opportunities.map((opportunity) => opportunityProjectToRow(opportunity, projectBySlug.get(opportunity.project_slug)));
  const candidateRows = candidates.map(candidateToRow);
  const verifiedOpportunitySlugs = new Set(opportunities.map((opportunity) => opportunity.project_slug));
  const verifiedCount = verifiedOpportunitySlugs.size;
  const verifiedProjectCount = projects.filter((project) => project.verification_status === 'verified').length;
  const pendingCandidatePageCount = candidates.filter((candidate) => candidate.decision_status === 'pending_ai_review').length;
  const pendingCandidateCount = Math.max(
    (candidateStatusCounts.pending_ai_review || 0) + (candidateStatusCounts.new || 0),
    pendingCandidatePageCount,
  );
  const latestCandidateUpdatedAt = latestDate(candidates.map((candidate) => candidate.updated_at));
  const freshCount = projects.filter((project) => verifiedOpportunitySlugs.has(project.slug) && project.freshness_status === 'fresh').length;
  const trackCount = opportunities.filter((opportunity) => opportunity.tracking_decision === 'track').length;
  const watchCount = opportunities.filter((opportunity) => opportunity.tracking_decision === 'watch').length;
  const evidenceCount = projects
    .reduce((total, project) => total + project.evidence_count, 0);
  return (
    <AppShell>
      <PageHeading title="项目库" subtitle="展示候选、已核验项目和已确认机会，未核验内容不会进入机会推荐" />
      <ProjectLibraryHero
        verifiedProjectCount={verifiedProjectCount}
        verifiedCount={verifiedCount}
        pendingCandidateCount={pendingCandidateCount}
        evidenceCount={evidenceCount}
      />
      <ProjectCardGrid
        projects={projects}
        opportunities={opportunities}
        projectBySlug={projectBySlug}
        apiError={apiError}
      />
      <div className="layout-main-aside">
        <div className="right-stack">
          <Panel title="机会项目监控列表">
            <CompactTable
              label="机会项目库表格"
              columns={['项目', '阶段', '链', '机会类型', '项目来源', '优先级', '信号新鲜度', '证据', '风险', '详情']}
              rows={projectRows}
              emptyText={apiError || '暂无已验证机会项目，等待自动化任务核实空投、测试网任务、挖矿或激励证据'}
            />
          </Panel>
          <Panel title="已核验项目画像">
            <CompactTable
              label="已核验项目画像表格"
              columns={['项目', '阶段', '链', '项目来源', '风险', '评分', '证据', '核验', '详情']}
              rows={profileRows}
              emptyText="暂无已核验项目画像"
            />
          </Panel>
          <Panel title="发现候选队列">
            <CompactTable
              label="发现候选队列表格"
              columns={['候选项目', '来源', '状态', '发现批次', '更新时间', '线索链接']}
              rows={candidateRows}
              emptyText="暂无待核验候选"
            />
          </Panel>
        </div>
        <aside className="right-stack">
          <Panel title="监控概览">
            <MetricList rows={[
              `已核验项目 ${verifiedProjectCount}`,
              `已验证机会项目 ${verifiedCount}`,
              `新鲜机会项目 ${freshCount}`,
              `待核验总数 ${pendingCandidateCount}`,
              `最近队列更新 ${formatDate(latestCandidateUpdatedAt)}`,
              '待核验队列每 1 小时自动消化',
              '新项目发现每 2 小时自动执行',
              '已验证项目每 6 小时复核',
              `跟踪队列 ${trackCount}`,
              `观察队列 ${watchCount}`,
              `证据记录 ${evidenceCount}`,
            ]} />
          </Panel>
          <Panel title="跟踪决策">
            <CompactTable
              columns={['决策', '数量']}
              rows={[
                ['跟踪', trackCount],
                ['观察', watchCount],
                ['暂缓', opportunities.filter((opportunity) => opportunity.tracking_decision === 'skip').length],
                ['停止', opportunities.filter((opportunity) => ['stop', 'stop_tracking'].includes(opportunity.tracking_decision)).length],
              ]}
              emptyText="暂无跟踪决策"
            />
          </Panel>
        </aside>
      </div>
    </AppShell>
  );
}

function ProjectLibraryHero({
  verifiedProjectCount,
  verifiedCount,
  pendingCandidateCount,
  evidenceCount,
}: {
  verifiedProjectCount: number;
  verifiedCount: number;
  pendingCandidateCount: number;
  evidenceCount: number;
}) {
  return (
    <section className="project-library-hero" aria-label="项目库总览">
      <div>
        <span className="section-kicker">Verified Project Feed</span>
        <h2>先看已核验画像，再决定是否加入跟踪</h2>
        <p>候选线索、已验证项目、机会证据分层展示；未核验内容不会混入推荐。</p>
      </div>
      <div className="project-library-stats">
        <span>已核验 <b>{verifiedProjectCount}</b></span>
        <span>机会项目 <b>{verifiedCount}</b></span>
        <span>待核验 <b>{pendingCandidateCount}</b></span>
        <span>证据 <b>{evidenceCount}</b></span>
      </div>
    </section>
  );
}

function ProjectCardGrid({
  projects,
  opportunities,
  projectBySlug,
  apiError,
}: {
  projects: ProjectListItem[];
  opportunities: OpportunityListItem[];
  projectBySlug: Map<string, ProjectListItem>;
  apiError: string | null;
}) {
  const cards = opportunities.slice(0, 8);

  return (
    <section className="project-card-grid" aria-label="项目卡片流">
      {cards.length ? cards.map((opportunity) => {
        const project = projectBySlug.get(opportunity.project_slug);
        return (
          <a className="project-card-large" href={`/projects/${opportunity.project_slug}`} key={`${opportunity.project_slug}-${opportunity.title}`}>
            <span className="mini-logo">{opportunity.project_name.slice(0, 1)}</span>
            <div>
              <strong>{opportunity.project_name}</strong>
              <small>{project?.primary_chain || opportunity.lifecycle_stage || '待核实链'}</small>
            </div>
            <p>{displayOpportunityTitle(opportunity)}</p>
            <div className="project-card-tags">
              <span>{opportunityLabel(opportunity.opportunity_type)}</span>
              <span>{riskLabel(opportunity.risk_level || project?.risk_level)}</span>
              <span>{project ? `${project.evidence_count} 条证据` : '已核验'}</span>
            </div>
            <b>{opportunity.priority}</b>
          </a>
        );
      }) : (
        <div className="empty-opportunity-card">
          <strong>{apiError || '暂无已验证机会项目'}</strong>
          <small>{projects.length ? '项目画像已读取，等待机会 API 返回已验证机会' : '等待自动化任务完成核验'}</small>
        </div>
      )}
    </section>
  );
}

export function CandidateReviewScreen({
  candidates = [],
  candidatesTotal = candidates.length,
  candidateStatusCounts = {},
  apiError = null,
}: {
  candidates?: ProjectCandidateItem[];
  candidatesTotal?: number;
  candidateStatusCounts?: Record<string, number>;
  apiError?: string | null;
}) {
  const [reviewRequests, setReviewRequests] = useState<Record<number, string>>({});
  const pendingCandidates = candidates.filter((candidate) => ['pending_ai_review', 'new'].includes(candidate.decision_status));
  const resolvedCandidates = candidates.filter((candidate) => !['pending_ai_review', 'new'].includes(candidate.decision_status));
  const pendingCount = Math.max(
    (candidateStatusCounts.pending_ai_review || 0) + (candidateStatusCounts.new || 0),
    pendingCandidates.length,
  );
  const verifiedCount = candidateStatusCounts.verified || resolvedCandidates.filter((candidate) => candidate.decision_status === 'verified').length;
  const rejectedCount = candidateStatusCounts.rejected || resolvedCandidates.filter((candidate) => candidate.decision_status === 'rejected').length;
  const needsReviewCount = candidateStatusCounts.conflicting || candidateStatusCounts.stale || resolvedCandidates.filter((candidate) => ['conflicting', 'stale'].includes(candidate.decision_status)).length;
  const latestUpdatedAt = latestDate(candidates.map((candidate) => candidate.updated_at));
  const latestRunId = candidates.find((candidate) => candidate.run_id)?.run_id || '暂无批次';
  const pendingRows = pendingCandidates.map((candidate) => candidateReviewQueueRow(candidate, reviewRequests[candidate.candidate_id], requestCodexReview));
  const resolvedRows = resolvedCandidates.map(candidateReviewHistoryRow);

  async function requestCodexReview(candidate: ProjectCandidateItem) {
    setReviewRequests((current) => ({ ...current, [candidate.candidate_id]: '提交中' }));
    try {
      const response = await fetch('/api/candidates/codex-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidate_id: candidate.candidate_id }),
      });
      if (!response.ok) {
        setReviewRequests((current) => ({ ...current, [candidate.candidate_id]: `请求失败：HTTP ${response.status}` }));
        return;
      }
      setReviewRequests((current) => ({ ...current, [candidate.candidate_id]: '已交给 Codex 处理队列' }));
    } catch {
      setReviewRequests((current) => ({ ...current, [candidate.candidate_id]: '请求失败：服务不可用' }));
    }
  }

  return (
    <AppShell>
      <PageHeading title="候选核验" subtitle="管理未核验项目队列，跟踪自动核验进度，并对重点候选交给 Codex 优先处理" />
      <CandidateCommandHero
        pendingCount={pendingCount}
        verifiedCount={verifiedCount}
        rejectedCount={rejectedCount}
        needsReviewCount={needsReviewCount}
        latestUpdatedAt={latestUpdatedAt}
        latestRunId={latestRunId}
      />
      <EmptyStateStrip rows={[
        `候选总数 ${candidatesTotal}`,
        `待核验 ${pendingCount}`,
        `已核验 ${verifiedCount}`,
        `已拒绝 ${rejectedCount}`,
        `需复核 ${needsReviewCount}`,
      ]} />
      <PendingCandidateDeck
        candidates={pendingCandidates}
        requestCodexReview={requestCodexReview}
        reviewRequests={reviewRequests}
        apiError={apiError}
      />
      <div className="layout-main-aside">
        <div className="right-stack">
          <Panel title="待核验明细">
            <CompactTable
              label="候选核验队列表格"
              columns={['候选项目', '来源', '优先级', '状态', '发现批次', '更新时间', '线索', 'Codex 处理']}
              rows={pendingRows}
              emptyText={apiError || '暂无待核验候选'}
            />
          </Panel>
          <Panel title="已处理候选">
            <CompactTable
              label="候选核验历史表格"
              columns={['候选项目', '来源', '状态', '处理结论', '批次', '更新时间', '线索']}
              rows={resolvedRows}
              emptyText="暂无已处理候选"
            />
          </Panel>
        </div>
        <aside className="right-stack">
          <Panel title="自动核验进度">
            <VerificationPipeline
              pendingCount={pendingCount}
              latestUpdatedAt={latestUpdatedAt}
              latestRunId={latestRunId}
            />
          </Panel>
          <Panel title="状态分布">
            <CompactTable
              columns={['状态', '数量']}
              rows={candidateStatusRows(candidateStatusCounts, candidates)}
              emptyText="暂无候选状态"
            />
          </Panel>
          <Panel title="管理规则">
            <CheckList rows={[
              '候选发现即入库，未核验项目不评分、不推荐',
              'X、Bitcointalk、空投聚合站只能作为线索',
              '交给 Codex 处理只提高处理优先级，不直接改成已核验',
              'AI 核验必须回读官网、文档、GitHub、区块浏览器或可信数据源',
            ]} />
          </Panel>
        </aside>
      </div>
    </AppShell>
  );
}

function CandidateCommandHero({
  pendingCount,
  verifiedCount,
  rejectedCount,
  needsReviewCount,
  latestUpdatedAt,
  latestRunId,
}: {
  pendingCount: number;
  verifiedCount: number;
  rejectedCount: number;
  needsReviewCount: number;
  latestUpdatedAt: string | null;
  latestRunId: string;
}) {
  return (
    <section className="candidate-command" aria-label="候选核验指挥舱">
      <div className="candidate-command-copy">
        <span className="section-kicker">自动核验中枢</span>
        <h2>线索先进隔离区，证据齐了才升级为机会</h2>
        <p>适合 X、Bitcointalk、空投站的高噪声来源：先排队、再交叉核验、最后入项目画像。</p>
      </div>
      <div className="candidate-command-meter" aria-label="候选状态概览">
        <strong>{pendingCount}</strong>
        <span>待核验线索</span>
        <small>最近批次 {latestRunId}</small>
      </div>
      <div className="candidate-command-stats">
        <span>已核验 <b>{verifiedCount}</b></span>
        <span>已拒绝 <b>{rejectedCount}</b></span>
        <span>需复核 <b>{needsReviewCount}</b></span>
        <span>最近更新 <b>{formatDate(latestUpdatedAt)}</b></span>
      </div>
      <ol className="command-step-strip" aria-label="自动核验进度概览">
        <li><b>01</b><span>发现采集<small>X / Bitcointalk / 空投站</small></span></li>
        <li><b>02</b><span>AI 核验<small>官网、文档、GitHub 交叉验证</small></span></li>
        <li><b>03</b><span>画像补全<small>阶段、机会、风险、证据入库</small></span></li>
        <li><b>04</b><span>定期复核<small>已验证项目每 6 小时检查</small></span></li>
      </ol>
    </section>
  );
}

function PendingCandidateDeck({
  candidates,
  reviewRequests,
  requestCodexReview,
  apiError,
}: {
  candidates: ProjectCandidateItem[];
  reviewRequests: Record<number, string>;
  requestCodexReview: (candidate: ProjectCandidateItem) => void;
  apiError: string | null;
}) {
  return (
    <section className="candidate-deck" aria-label="候选行动卡片">
      {candidates.length ? candidates.slice(0, 6).map((candidate) => (
        <article className="candidate-card" key={candidate.candidate_id}>
          <div>
            <span className="candidate-source">{platformLabel(candidate.platform)}</span>
            <h3>{candidate.raw_name}</h3>
            <p>{displayChineseText(candidate.reason, '等待 AI/智能体核验，未进入机会推荐。')}</p>
          </div>
          <div className="candidate-card-meta">
            <span>{candidatePriorityLabel(candidate)}优先级</span>
            <span>{candidateStatusLabel(candidate.decision_status)}</span>
            <span>{formatDate(candidate.updated_at)}</span>
          </div>
          <div className="candidate-card-actions">
            {candidate.candidate_url ? <a href={candidate.candidate_url} target="_blank" rel="noreferrer">查看线索</a> : <span>暂无链接</span>}
            <button
              className="ghost-button"
              type="button"
              onClick={() => requestCodexReview(candidate)}
            >
              交给 Codex 核验
            </button>
          </div>
          {reviewRequests[candidate.candidate_id] ? <small>{reviewRequests[candidate.candidate_id]}</small> : null}
        </article>
      )) : (
        <div className="empty-opportunity-card">
          <strong>{apiError || '暂无待核验候选'}</strong>
          <small>候选不会被伪装成已验证机会</small>
        </div>
      )}
    </section>
  );
}

function VerificationPipeline({
  pendingCount,
  latestUpdatedAt,
  latestRunId,
}: {
  pendingCount: number;
  latestUpdatedAt: string | null;
  latestRunId: string;
}) {
  const steps = [
    ['发现采集', 'X / Bitcointalk / 空投站', '15 分钟到 2 小时'],
    ['AI 核验', '交叉验证官网、文档、GitHub', '每 30 分钟消费'],
    ['画像补全', '阶段、机会、风险、证据入库', '核验通过后'],
    ['定期复核', '已验证项目重新检查', '每 6 小时'],
  ] as const;

  return (
    <div className="verification-flow panel-body">
      <div className="flow-summary">
        <span>自动核验每 30 分钟消费待核验队列</span>
        <strong>队列压力 {pendingCount} 条</strong>
      </div>
      <ol className="flow-track" aria-label="自动核验流水线">
        {steps.map(([title, detail, cadence], index) => (
          <li key={title}>
            <span className="flow-index">{index + 1}</span>
            <div>
              <strong>{title}</strong>
              <small>{detail}</small>
              <em>{cadence}</em>
            </div>
          </li>
        ))}
      </ol>
      <div className="flow-meta">
        <span>最近队列更新 {formatDate(latestUpdatedAt)}</span>
        <span>最近批次 {latestRunId}</span>
      </div>
    </div>
  );
}

function projectProfileToRow(project: ProjectListItem): ReactNode[] {
  return [
    <ProjectCell key={`${project.slug}-profile-name`} name={project.canonical_name} code={project.slug} href={`/projects/${project.slug}`} />,
    lifecycleLabel(project.category),
    project.primary_chain || '待补充',
    projectSourceLink(project),
    riskLabel(project.risk_level),
    project.current_score ?? '未评分',
    `${project.evidence_count} 条`,
    verificationResultLabel(project.verification_status),
    <a key={`${project.slug}-profile-detail`} href={`/projects/${project.slug}`}>查看详情</a>,
  ];
}

function candidateReviewQueueRow(
  candidate: ProjectCandidateItem,
  requestStatus: string | undefined,
  onRequestReview: (candidate: ProjectCandidateItem) => void,
): ReactNode[] {
  return [
    <ProjectCell key={`${candidate.candidate_id}-candidate-name`} name={candidate.raw_name} code={`候选 #${candidate.candidate_id}`} />,
    platformLabel(candidate.platform),
    candidatePriorityLabel(candidate),
    candidateStatusLabel(candidate.decision_status),
    candidate.run_id || '暂无批次',
    formatDate(candidate.updated_at),
    candidate.candidate_url ? <a key={`${candidate.candidate_id}-candidate-source`} href={candidate.candidate_url} target="_blank" rel="noreferrer">查看线索</a> : '暂无链接',
    <span className="inline-action" key={`${candidate.candidate_id}-manual-review`}>
      <button
        className="ghost-button"
        type="button"
        onClick={() => onRequestReview(candidate)}
        aria-label={`交给 Codex 核验 ${candidate.raw_name}`}
      >
        交给 Codex 核验
      </button>
      {requestStatus ? <small>{requestStatus}</small> : null}
    </span>,
  ];
}

function candidateReviewHistoryRow(candidate: ProjectCandidateItem): ReactNode[] {
  return [
    candidate.raw_name,
    platformLabel(candidate.platform),
    candidateStatusLabel(candidate.decision_status),
    displayChineseText(candidate.reason, '暂无处理结论'),
    candidate.run_id || '暂无批次',
    formatDate(candidate.updated_at),
    candidate.candidate_url ? <a key={`${candidate.candidate_id}-history-source`} href={candidate.candidate_url} target="_blank" rel="noreferrer">查看线索</a> : '暂无链接',
  ];
}

function candidatePriorityLabel(candidate: ProjectCandidateItem): string {
  const text = `${candidate.raw_name} ${candidate.platform || ''} ${candidate.candidate_url || ''}`.toLowerCase();
  if (/pow|gpu|cpu|mining|mineable|bitcointalk|ann|airdrop|testnet|points|reward|incentive/.test(text)) return '高';
  if ((candidate.confidence || 0) >= 0.5) return '中';
  return '普通';
}

function candidateStatusRows(statusCounts: Record<string, number>, candidates: ProjectCandidateItem[]): ReactNode[][] {
  const counts = { ...statusCounts };
  for (const candidate of candidates) {
    if (Object.keys(statusCounts).length) break;
    counts[candidate.decision_status] = (counts[candidate.decision_status] || 0) + 1;
  }
  return Object.entries(counts)
    .sort(([a], [b]) => candidateStatusSort(a) - candidateStatusSort(b))
    .map(([status, count]) => [candidateStatusLabel(status), count]);
}

function candidateStatusSort(status: string): number {
  const order: Record<string, number> = {
    pending_ai_review: 1,
    unverified: 2,
    new: 3,
    conflicting: 4,
    stale: 5,
    verified: 6,
    rejected: 7,
  };
  return order[status] || 99;
}

function candidateToRow(candidate: ProjectCandidateItem): ReactNode[] {
  return [
    candidate.raw_name,
    platformLabel(candidate.platform),
    candidateStatusLabel(candidate.decision_status),
    candidate.run_id || '暂无批次',
    formatDate(candidate.updated_at),
    candidate.candidate_url ? <a key={`${candidate.candidate_id}-candidate-url`} href={candidate.candidate_url} target="_blank" rel="noreferrer">查看线索</a> : '暂无链接',
  ];
}

export function ProjectDetailScreen({ project = null, apiError = null }: { project?: ProjectDetailItem | null; apiError?: string | null }) {
  if (!project) {
    return (
      <AppShell>
        <PageHeading title="项目详情" subtitle="项目必须先由自动化任务发现，并通过 AI 核验证据后才会展示详情" />
        <Panel title="暂无项目详情">
          <EmptyVisual text={apiError || '暂无已核验项目详情'} />
        </Panel>
      </AppShell>
    );
  }
  const fundingEvidence = project.evidence.filter(isFundingEvidence);
  const teamEvidence = project.evidence.filter(isTeamEvidence);
  const opportunityRows = project.opportunities.map(opportunityDetailRow);
  const evidenceRows = displayEvidenceItems(project.evidence).map(evidenceDetailRow);
  const projectIntro = projectIntroText(project);
  const tutorialRows = participationTutorialRows(project);
  const socialRows = socialChannelRows(project);

  return (
    <AppShell>
      <section className="hero-detail">
        <div className="hero-logo">{project.canonical_name.slice(0, 1)}</div>
        <div>
          <h1>{project.canonical_name}</h1>
          <p>{projectIntro}</p>
          <div className="chip-row">
            <StatusBadge tone="green">AI 已核验</StatusBadge>
            <StatusBadge tone="cyan">{lifecycleLabel(project.category)}</StatusBadge>
            <StatusBadge tone={project.risk_level === 'low' ? 'green' : 'amber'}>{riskLabel(project.risk_level)}</StatusBadge>
          </div>
        </div>
        <MetricList rows={[
          `链 ${project.primary_chain || '待核实'}`,
          `核验状态 ${verificationResultLabel(project.verification_status)}`,
          `证据 ${project.evidence_count} 条`,
          `核验 ${formatDate(project.verified_at)}`,
        ]} />
      </section>
      <div className="detail-layout">
        <div className="right-stack">
          <Panel title="项目资料">
            <CompactTable
              columns={['字段', '内容']}
              rows={projectProfileRows(project, projectIntro)}
              emptyText="暂无已核验项目资料"
            />
          </Panel>
          <div className="grid-2">
            <Panel title="核心链接">
              <CompactTable columns={['类型', '链接']} rows={projectLinks(project)} emptyText="暂无已核验链接" />
            </Panel>
            <Panel title="融资情况">
              {fundingEvidence.length
                ? <CompactTable columns={['结论', '来源']} rows={fundingEvidence.map(fundingDetailRow)} />
                : <EmptyVisual text="暂无已核验融资信息" />}
            </Panel>
          </div>
          <div className="grid-2">
            <Panel title="团队情况">
              {teamEvidence.length
                ? <CompactTable columns={['结论', '来源']} rows={dedupeEvidenceByClaimType(teamEvidence).map(fundingDetailRow)} />
                : <EmptyVisual text="暂无已核验团队信息" />}
            </Panel>
            <Panel title="核验状态">
              <MetricList rows={[
                `核验结果 ${verificationResultLabel(project.verification_status)}`,
              ]} />
            </Panel>
          </div>
          <div className="grid-2">
            <Panel title="参与教程">
              <CompactTable columns={['步骤', '操作']} rows={tutorialRows} emptyText="暂无已核验参与教程" />
            </Panel>
            <Panel title="社交渠道">
              <CompactTable columns={['渠道', '链接']} rows={socialRows} emptyText="暂无已核验社交链接" />
            </Panel>
          </div>
          <Panel title="机会与规则">
            <CompactTable
              columns={['机会', '类型', '状态', '优先级', '规则 / 行动', '奖励', '截止']}
              rows={opportunityRows}
              emptyText="暂无已核验机会规则"
            />
          </Panel>
          <Panel title="证据来源">
            <CompactTable columns={['类型', '结论', '摘录', '来源']} rows={evidenceRows} emptyText="暂无证据记录" />
          </Panel>
        </div>
        <aside className="right-stack">
          <Panel title="参与判断">
            <MetricList rows={[
              `跟踪建议 ${trackingLabel(project.tracking_decision || project.recommendation)}`,
              `机会方向 ${project.opportunities.length ? uniqueLabels(project.opportunities.map((item) => opportunityLabel(item.opportunity_type))).join('、') : '暂无已核验机会'}`,
              `证据状态 ${project.evidence_count ? `已核验 ${project.evidence_count} 条` : '未完成'}`,
            ]} />
          </Panel>
          <Panel title="风险评估">
            <MetricList rows={[
              `风险等级 ${riskLabel(project.risk_level)}`,
              `可信度 ${formatConfidence(project.confidence)}`,
              '以已核验证据为准，不构成收益承诺',
            ]} />
          </Panel>
        </aside>
      </div>
    </AppShell>
  );
}

export function OpportunitiesScreen({ opportunities = [], apiError = null }: { opportunities?: OpportunityListItem[]; apiError?: string | null }) {
  const [activeFilter, setActiveFilter] = useState('all');
  const filteredOpportunities = useMemo(
    () => opportunities.filter((item) => opportunityMatchesFilter(item, activeFilter)),
    [opportunities, activeFilter],
  );
  const opportunityRows = filteredOpportunities.map((item) => opportunityToRow(item));
  const boardColumns = [
    { title: '今日执行', items: filteredOpportunities.filter((item) => item.tracking_decision === 'track' && item.priority >= 80) },
    { title: '继续观察', items: filteredOpportunities.filter((item) => item.tracking_decision === 'watch' || item.priority < 80) },
    { title: '等待证据', items: filteredOpportunities.filter((item) => item.status === 'pending' || item.status === 'discovered') },
    { title: '暂不参与', items: filteredOpportunities.filter((item) => ['skip', 'stop', 'archive'].includes(item.tracking_decision)) },
  ];
  return (
    <AppShell>
      <PageHeading title="机会中心" subtitle="跟踪空投、挖矿、推广和测试网机会" />
      <OpportunityConsumerHero opportunities={filteredOpportunities} />
      <EmptyStateStrip rows={opportunities.length
        ? [`已验证机会 ${opportunities.length}`, `当前筛选 ${filteredOpportunities.length}`, `跟踪机会 ${filteredOpportunities.filter((item) => item.tracking_decision === 'track').length}`, `高优先级 ${filteredOpportunities.filter((item) => item.priority >= 80).length}`, `中高风险 ${filteredOpportunities.filter((item) => item.risk_level && item.risk_level !== 'low').length}`]
        : ['暂无已验证机会', '未验证不推荐', '等待自动化核实', '暂无已验证风险', '暂无已验证成本']} />
      <div className="tabs">
        {opportunityFilters.map((filter) => (
          <button
            className={activeFilter === filter.key ? 'active' : ''}
            type="button"
            aria-pressed={activeFilter === filter.key}
            key={filter.key}
            onClick={() => setActiveFilter(filter.key)}
          >
            {filter.label}
          </button>
        ))}
      </div>
      <OpportunityCardRail opportunities={filteredOpportunities} apiError={apiError} />
      <div className="opportunity-layout">
        <div className="right-stack">
          <section className="board" aria-label="机会执行看板">
            {boardColumns.map((column) => (
              <div className="board-column" key={column.title}>
                <h3>{column.title}</h3>
                {column.items.slice(0, 3).map((item) => (
                  <article className="board-card" key={`${column.title}-${item.project_slug}-${item.title}`}>
                    <strong>{item.project_name}</strong>
                    <p>{displayOpportunityTitle(item)} · {opportunityLabel(item.opportunity_type)} · {displayOpportunityAction(item)}</p>
                    <StatusBadge tone={item.risk_level === 'low' ? 'green' : 'amber'}>{riskLabel(item.risk_level)}</StatusBadge>
                  </article>
                ))}
              </div>
            ))}
          </section>
          <Panel title="机会列表">
            <CompactTable columns={['项目', '机会', '类型', '优先级', '风险', '证据', '状态', '详情']} rows={opportunityRows} emptyText={apiError || '暂无已验证机会'} />
          </Panel>
        </div>
        <aside className="right-stack">
          <Panel title="待执行清单"><CheckList rows={filteredOpportunities.length ? filteredOpportunities.filter((item) => item.tracking_decision === 'track').slice(0, 5).map((item) => `${item.project_name}：${displayOpportunityAction(item)}`) : ['暂无已验证待执行事项']} /></Panel>
          <Panel title="风险队列">
            <CompactTable columns={['项目', '风险', '证据']} rows={filteredOpportunities.filter((item) => item.risk_level && item.risk_level !== 'low').map((item) => [item.project_name, riskLabel(item.risk_level), statusLabel(item.status)])} emptyText="暂无已验证风险" />
          </Panel>
        </aside>
      </div>
    </AppShell>
  );
}

function OpportunityConsumerHero({ opportunities }: { opportunities: OpportunityListItem[] }) {
  const tracking = opportunities.filter((item) => item.tracking_decision === 'track');
  const mining = opportunities.filter(isMiningOpportunity);
  const airdrop = opportunities.filter(isAirdropOpportunity);

  return (
    <section className="opportunity-hero" aria-label="机会中心总览">
      <div>
        <span className="section-kicker">Opportunity Feed</span>
        <h2>按投入动作浏览机会，而不是按表格找项目</h2>
        <p>只展示已验证机会；候选、噪声和证据不足项目留在核验队列。</p>
      </div>
      <div className="opportunity-hero-stats">
        <span>跟踪 <b>{tracking.length}</b></span>
        <span>挖矿 <b>{mining.length}</b></span>
        <span>空投/积分 <b>{airdrop.length}</b></span>
      </div>
    </section>
  );
}

function OpportunityCardRail({ opportunities, apiError }: { opportunities: OpportunityListItem[]; apiError: string | null }) {
  const visible = opportunities.slice(0, 8);

  return (
    <section className="opportunity-card-rail" aria-label="机会卡片流">
      {visible.length ? visible.map((item) => (
        <article className="opportunity-card-large" key={`${item.project_slug}-${item.title}`}>
          <div className="opportunity-card-head">
            <span>{opportunityLabel(item.opportunity_type)}</span>
            <b>{item.priority}</b>
          </div>
          <h3>{item.project_name}</h3>
          <p>{displayOpportunityTitle(item)}</p>
          <div className="opportunity-card-tags">
            <span>{riskLabel(item.risk_level)}</span>
            <span>{statusLabel(item.status)}</span>
            <span>{item.deadline_at ? new Date(item.deadline_at).toISOString().slice(0, 10) : '持续核验'}</span>
          </div>
          <a href={`/projects/${item.project_slug}`}>查看证据</a>
        </article>
      )) : (
        <div className="empty-opportunity-card">
          <strong>{apiError || '暂无已验证机会'}</strong>
          <small>未验证线索不会出现在机会卡片流</small>
        </div>
      )}
    </section>
  );
}

export function AnalyzeScreen() {
  return (
    <AppShell>
      <PageHeading title="分析入口 / 浏览器自动化搜索" subtitle="没有 API 时，通过已登录浏览器读取公开页面并生成证据草稿" badge="不保证数据实时性，仅基于公开页面分析" />
      <section className="stepper" aria-label="分析步骤">
        <div className="step"><b>1</b><span><strong>输入项目</strong><br />填写项目和关键词</span></div>
        <div className="step active"><b>2</b><span><strong>浏览器搜索</strong><br />选择来源并手动开始扫描</span></div>
        <div className="step"><b>3</b><span><strong>生成评分</strong><br />AI 生成评分与结论草稿</span></div>
      </section>
      <div className="analysis-layout">
        <Panel title="输入项目">
          <div className="panel-body">
            <FormPreview />
            <div className="safe-box spaced">
              <strong>安全承诺</strong>
              <CheckList rows={['不自动关注', '不转发', '不入群', '不执行链上操作', '仅读取公开页面内容']} />
            </div>
          </div>
        </Panel>
        <div className="right-stack">
          <Panel title="来源选择"><CheckList rows={['X / Twitter（公开帖子与主页）', '项目官网（首页与相关页面）', 'Medium / Substack', 'GitHub（公开仓库）', 'CoinMarketCap', 'CoinGecko']} /></Panel>
          <Panel title="浏览器自动化队列（scan_run）"><MetricList rows={['暂无运行中的 scan_run', '等待本地自动化任务生成真实执行清单']} /></Panel>
          <Panel title="证据预览"><EvidenceTable /></Panel>
          <Panel title="结构化证据"><pre className="code-block">{`{
  "status": "empty",
  "reason": "暂无已验证项目证据"
}`}</pre></Panel>
        </div>
        <aside className="right-stack">
          <Panel title="核验状态">
            <div className="panel-body">
              <EmptyVisual text="暂无已验证评分" />
              <MetricList rows={['暂无已验证评分', '未验证项目不会生成评级', '等待本地自动化核实']} />
            </div>
          </Panel>
          <Panel title="运行日志（scan_run）"><Timeline rows={['暂无真实运行日志']} /></Panel>
        </aside>
      </div>
    </AppShell>
  );
}

export function InsightsScreen({
  projects = [],
  opportunities = [],
  apiError = null,
}: {
  projects?: ProjectListItem[];
  opportunities?: OpportunityListItem[];
  apiError?: string | null;
}) {
  const insights = buildTrendInsights(projects, opportunities);
  return (
    <AppShell>
      <PageHeading title="趋势洞察" subtitle="观察赛道热度、信号变化、叙事聚类和风险主题" />
      <div className="insights-layout">
        <div className="right-stack">
          <Panel title="赛道热度趋势">
            {insights.hasData ? <MetricList rows={insights.trendRows} /> : <EmptyVisual text={apiError || '暂无已验证趋势数据'} />}
          </Panel>
          <div className="grid-2">
            <Panel title="赛道热度热图">
              {insights.hasData ? <HeatMap labels={insights.heatLabels} /> : <EmptyVisual text="暂无已验证热图数据" />}
            </Panel>
            <Panel title="信号总览"><MetricList rows={insights.signalRows} /></Panel>
          </div>
          <Panel title="赛道 / 公链榜单"><CompactTable columns={['排名', '赛道', '主链', '热度', '证据', '风险']} rows={insights.rankingRows} emptyText="暂无已验证赛道趋势" /></Panel>
        </div>
        <aside className="right-stack">
          <Panel title="洞察解读"><div className="panel-body">{insights.summary}</div></Panel>
          <Panel title="关键证据"><EvidenceTable rows={insights.evidenceRows} /></Panel>
          <Panel title="风险主题"><MetricList rows={insights.riskRows} /></Panel>
        </aside>
      </div>
    </AppShell>
  );
}

export function RoiScreen() {
  return (
    <AppShell>
      <PageHeading title="ROI 复盘" subtitle="记录与复盘空投、挖矿、推广等机会的投入、收益与归因" />
      <EmptyStateStrip rows={['暂无已验证投入', '暂无已验证收益', '暂无已验证记录', '暂无命中率样本', '暂无 ROI 样本', '暂无已验证失败记录']} />
      <div className="roi-layout">
        <Panel title="收益趋势（累计）"><EmptyVisual text="暂无已验证收益趋势" /></Panel>
        <Panel title="机会类型表现"><CompactTable columns={['机会类型', '投入（USD）', '已实现收益（USD）', '中位 ROI']} rows={[]} emptyText="暂无已验证 ROI 样本" /></Panel>
      </div>
      <div className="grid-4 spaced">
        <Panel title="收益状态分布"><EmptyVisual text="暂无已验证收益记录" /></Panel>
        <Panel title="ROI 分布"><EmptyVisual text="暂无已验证 ROI 分布" /></Panel>
        <Panel title="时间分布"><EmptyVisual text="暂无已验证时间分布" /></Panel>
        <Panel title="归因说明"><MetricList rows={['暂无已验证归因样本']} /></Panel>
      </div>
      <Panel title="项目复盘明细" className="spaced">
        <CompactTable columns={['项目', '机会类型', '投入时间', '投入金额', '收益状态', 'ROI', '证据', '复盘结论']} rows={roiRows} emptyText="暂无已验证复盘记录" />
      </Panel>
    </AppShell>
  );
}

function PageHeading({ title, subtitle, badge }: { title: string; subtitle: string; badge?: string }) {
  return (
    <section className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {badge ? <StatusBadge tone="cyan">{badge}</StatusBadge> : null}
    </section>
  );
}

function EmptyStateStrip({ rows }: { rows: string[] }) {
  return (
    <section className="empty-state-strip" aria-label="空态指标">
      {rows.map((row) => <span key={row}>{row}</span>)}
    </section>
  );
}

function Panel({ title, action, className = '', id, children }: { title: string; action?: string; className?: string; id?: string; children: ReactNode }) {
  return (
    <section className={`panel ${className}`} id={id}>
      <div className="panel-header">
        <h2>{title}</h2>
        {action ? <a href="#">{action}</a> : null}
      </div>
      {children}
    </section>
  );
}

function CompactTable({ columns, rows, label, emptyText = '暂无数据' }: { columns: ReactNode[]; rows: ReactNode[][]; label?: string; emptyText?: string }) {
  return (
    <div className="compact-table-wrap">
      <table aria-label={label}>
        <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length}>{emptyText}</td></tr>
          ) : rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

function ProjectCell({ name, code, href }: { name: string; code: string; href?: string }) {
  const content = <><span className="mini-logo">{name.slice(0, 1)}</span><span>{name}<small>{code}</small></span></>;
  return href
    ? <a className="project-cell" href={href}>{content}</a>
    : <span className="project-cell">{content}</span>;
}

function Spark() {
  return <span className="sparkline" aria-label="热度趋势" />;
}

function MetricList({ rows }: { rows: string[] }) {
  return <ul className="metric-list panel-body">{rows.map((row) => <li key={row}><span>{row}</span></li>)}</ul>;
}

function EmptyVisual({ text }: { text: string }) {
  return <div className="panel-body empty-visual">{text}</div>;
}

function HeatMap({ labels }: { labels: string[] }) {
  return (
    <div className="heatmap panel-body" aria-label="赛道热度热图">
      {labels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}
    </div>
  );
}

function CheckList({ rows }: { rows: string[] }) {
  return <ul className="check-list">{rows.map((row) => <li key={row}><span><span className="dot" /> {row}</span></li>)}</ul>;
}

function Timeline({ rows }: { rows: string[] }) {
  return <ol className="timeline-list panel-body">{rows.map((row) => <li key={row}>{row}</li>)}</ol>;
}

function EvidenceTable({ rows = [] }: { rows?: ReactNode[][] }) {
  return (
    <CompactTable
      columns={['项目', '来源', '结论']}
      rows={rows}
      emptyText="暂无证据记录"
    />
  );
}

function FormPreview() {
  return (
    <div className="form-grid">
      <label>项目名称<input placeholder="等待自动化任务填充" /></label>
      <label>官方网站<input placeholder="等待来源核验" /></label>
      <label>X / Twitter 链接<input placeholder="仅作为候选线索" /></label>
      <label>关键词<input placeholder="由本地采集任务生成" /></label>
      <label>所属链<input placeholder="核实后展示" /></label>
      <label>赛道<input placeholder="核实后展示" /></label>
    </div>
  );
}

function opportunityProjectToRow(opportunity: OpportunityListItem, project?: ProjectListItem): ReactNode[] {
  return [
    <ProjectCell key={`${opportunity.project_slug}-name`} name={opportunity.project_name} code={opportunity.project_slug} href={`/projects/${opportunity.project_slug}`} />,
    lifecycleLabel(opportunity.lifecycle_stage),
    project?.primary_chain || '待核实',
    opportunityLabel(opportunity.opportunity_type),
    project ? projectSourceLink(project) : '待补充',
    <span key={`${opportunity.project_slug}-priority`} className="score">{opportunity.priority}</span>,
    freshnessLabel(project?.freshness_status),
    project ? `${project.evidence_count} 条` : '已核验',
    riskLabel(opportunity.risk_level || project?.risk_level),
    <a key={`${opportunity.project_slug}-project-detail`} href={`/projects/${opportunity.project_slug}`}>查看详情</a>,
  ];
}

function projectToRadarDiscoveryRow(project: ProjectListItem): ReactNode[] {
  return [
    <ProjectCell key={`${project.slug}-radar-name`} name={project.canonical_name} code={project.slug} />,
    project.primary_chain || '待核实',
    <StatusBadge key={`${project.slug}-type`} tone={project.category === 'testnet' ? 'cyan' : 'muted'}>{lifecycleLabel(project.category)}</StatusBadge>,
    <span key={`${project.slug}-score`} className="score">{project.current_score ?? '证据不足'}</span>,
    <Spark key={`${project.slug}-spark`} />,
    project.source_url ? <a key={`${project.slug}-source`} href={project.source_url} target="_blank" rel="noreferrer">查看来源</a> : '等待补充',
    project.verified_at ? new Date(project.verified_at).toISOString().slice(0, 10) : '已核验',
  ];
}

function projectToRadarWatchRow(project: ProjectListItem): ReactNode[] {
  return [
    <ProjectCell key={`${project.slug}-watch-name`} name={project.canonical_name} code={project.slug} />,
    project.primary_chain || '待核实',
    trackingLabel(project.tracking_decision || project.recommendation),
    <span key={`${project.slug}-watch-score`} className="score">{project.current_score ?? '证据不足'}</span>,
    `${project.evidence_count} 条证据`,
    freshnessLabel(project.freshness_status),
    project.source_url ? <a key={`${project.slug}-watch-source`} href={project.source_url} target="_blank" rel="noreferrer">查看来源</a> : '等待补充',
  ];
}

function projectToRiskRow(project: ProjectListItem): ReactNode[] {
  return [
    project.canonical_name,
    riskLabel(project.risk_level),
    project.category === 'testnet' ? '测试网执行风险' : '机会参与风险',
    project.verified_at ? new Date(project.verified_at).toISOString().slice(0, 10) : '已核验',
  ];
}

function opportunityToRadarDiscoveryRow(opportunity: OpportunityListItem): ReactNode[] {
  return [
    <ProjectCell key={`${opportunity.project_slug}-radar-name`} name={opportunity.project_name} code={opportunity.project_slug} />,
    lifecycleLabel(opportunity.lifecycle_stage),
    <StatusBadge key={`${opportunity.project_slug}-type`} tone={opportunity.lifecycle_stage === 'testnet' ? 'cyan' : 'muted'}>{opportunityLabel(opportunity.opportunity_type)}</StatusBadge>,
    <span key={`${opportunity.project_slug}-priority`} className="score">{opportunity.priority}</span>,
    <Spark key={`${opportunity.project_slug}-spark`} />,
    statusLabel(opportunity.status),
    opportunity.deadline_at ? new Date(opportunity.deadline_at).toISOString().slice(0, 10) : '持续核验',
  ];
}

function opportunityToRadarWatchRow(opportunity: OpportunityListItem): ReactNode[] {
  return [
    <ProjectCell key={`${opportunity.project_slug}-watch-name`} name={opportunity.project_name} code={opportunity.project_slug} />,
    lifecycleLabel(opportunity.lifecycle_stage),
    opportunityLabel(opportunity.opportunity_type),
    <span key={`${opportunity.project_slug}-watch-priority`} className="score">{opportunity.priority}</span>,
    displayOpportunityTitle(opportunity),
    statusLabel(opportunity.status),
    displayOpportunityAction(opportunity),
  ];
}

function opportunityToRiskRow(opportunity: OpportunityListItem): ReactNode[] {
  return [
    opportunity.project_name,
    riskLabel(opportunity.risk_level),
    opportunityLabel(opportunity.opportunity_type),
    opportunity.deadline_at ? new Date(opportunity.deadline_at).toISOString().slice(0, 10) : '持续核验',
  ];
}

function opportunityToRow(opportunity: OpportunityListItem): ReactNode[] {
  return [
    <ProjectCell key={`${opportunity.project_slug}-opportunity-name`} name={opportunity.project_name} code={opportunity.project_slug} href={`/projects/${opportunity.project_slug}`} />,
    displayOpportunityTitle(opportunity),
    opportunityLabel(opportunity.opportunity_type),
    opportunity.priority,
    riskLabel(opportunity.risk_level),
    opportunity.confidence === null || opportunity.confidence === undefined ? '已核验' : `${Math.round(opportunity.confidence * 100)}%`,
    statusLabel(opportunity.status),
    <a key={`${opportunity.project_slug}-opportunity-detail`} href={`/projects/${opportunity.project_slug}`}>查看详情</a>,
  ];
}

function displayOpportunityTitle(opportunity: OpportunityListItem): string {
  const raw = String(opportunity.title || '').trim();
  if (hasChinese(raw)) return raw;
  const lower = raw.toLowerCase();
  if (lower.includes('points') && lower.includes('usde')) return `${opportunity.project_name} 积分与 USDe 奖励`;
  if (lower.includes('airdrop genesis credits')) return `${opportunity.project_name} 空投积分`;
  if (lower.includes('gravity points')) return `${opportunity.project_name} Gravity Points`;
  if (lower.includes('testnet')) return `${opportunity.project_name} 测试网任务`;

  const labels: Record<string, string> = {
    airdrop_claim: '空投领取窗口',
    airdrop_program: '空投计划',
    testnet_task: '测试网任务',
    points_program: '积分计划',
    mining_reward: '挖矿奖励',
    mining_program: '挖矿计划',
    incentive_program: '激励计划',
    campaign_window: '活动窗口',
  };
  return `${opportunity.project_name} ${labels[opportunity.opportunity_type] || '机会'}`;
}

function displayOpportunityAction(opportunity: OpportunityListItem): string {
  return displayChineseText(opportunity.recommended_action, fallbackOpportunityAction(opportunity.opportunity_type));
}

function displayRewardText(opportunity: OpportunityListItem): string {
  if (!opportunity.expected_reward_text) return '暂无已核验证据';
  return displayChineseText(opportunity.expected_reward_text, '奖励规则待 AI 翻译；请通过来源链接核验。');
}

function fallbackOpportunityAction(type: string): string {
  const actions: Record<string, string> = {
    airdrop_claim: '核对官方领取窗口、资格条件和反撸风险后再操作。',
    airdrop_program: '跟踪官方任务、积分规则和截止时间。',
    testnet_task: '按官方文档完成测试网任务，并保留地址与任务证据。',
    points_program: '核对积分来源、倍率、截止时间和女巫规则。',
    mining_reward: '核对官方挖矿规则、矿池入口、收益口径和成本风险。',
    mining_program: '核对官方挖矿规则、矿池入口、收益口径和成本风险。',
    incentive_program: '核对官方激励规则、参与条件、截止时间和风险。',
    campaign_window: '核对官方活动窗口、参与条件和截止时间。',
  };
  return actions[type] || '继续核验官方机会规则。';
}

function opportunityDetailRow(opportunity: OpportunityListItem): ReactNode[] {
  return [
    displayOpportunityTitle(opportunity),
    opportunityLabel(opportunity.opportunity_type),
    statusLabel(opportunity.status),
    <span key={`${opportunity.project_slug}-${opportunity.title}-priority`} className="score">{opportunity.priority}</span>,
    displayOpportunityAction(opportunity),
    displayRewardText(opportunity),
    opportunity.deadline_at ? formatDate(opportunity.deadline_at) : '持续核验',
  ];
}

function evidenceDetailRow(evidence: EvidenceItem): ReactNode[] {
  return [
    evidenceFactLabel(evidence.claim_type),
    displayEvidenceClaim(evidence),
    displayEvidenceQuote(evidence),
    evidence.source_url ? <a key={`${evidence.source_url}-source`} href={evidence.source_url} target="_blank" rel="noreferrer">查看来源</a> : '暂无来源链接',
  ];
}

function projectProfileRows(project: ProjectDetailItem, intro: string): ReactNode[][] {
  return [
    ['项目简介', intro],
    ['赛道', inferSectorLabel(project, project.opportunities[0])],
    ['阶段', lifecycleLabel(project.category)],
    ['主链 / 网络', project.primary_chain || '暂无已核验证据'],
    ['机会方向', project.opportunities.length ? uniqueLabels(project.opportunities.map((item) => opportunityLabel(item.opportunity_type))).join('、') : '暂无已核验机会'],
    ['跟踪判断', trackingLabel(project.tracking_decision)],
  ];
}

function projectIntroText(project: ProjectDetailItem): string {
  const profileEvidence = project.evidence.find((item) => item.claim_type === 'project_exists')
    || project.evidence.find((item) => /项目简介|项目定位|project|protocol|dex|defi|network|infrastructure/i.test(`${item.claim || ''} ${item.quote_text || ''}`));
  if (profileEvidence) {
    const intro = displayProjectIntroEvidence(profileEvidence);
    if (intro) return intro;
  }
  return displayChineseText(project.summary, `${project.canonical_name} 暂无已核验项目简介。`);
}

function displayProjectIntroEvidence(evidence: EvidenceItem): string | null {
  const quote = translateKnownEnglishText(evidence.quote_text);
  if (quote && !isVerificationStatement(quote)) return quote;
  if (hasChinese(evidence.quote_text) && !isVerificationStatement(evidence.quote_text)) return evidence.quote_text;
  if (evidence.claim && hasChinese(evidence.claim) && !isVerificationStatement(evidence.claim)) return evidence.claim;
  return null;
}

function isVerificationStatement(value: string | null | undefined): boolean {
  return /证明|确认|存在|真实存在|已由|核验|verified|evidence/i.test(String(value || ''));
}

function displayEvidenceItems(evidence: EvidenceItem[]): EvidenceItem[] {
  return dedupeEvidenceByClaimType(evidence.filter((item) => item.claim_type !== 'project_exists' && !isFundingEvidence(item) && !isTeamEvidence(item)));
}

function dedupeEvidenceByClaimType(evidence: EvidenceItem[]): EvidenceItem[] {
  const byType = new Map<string, EvidenceItem>();
  for (const item of evidence) {
    const key = item.claim_type || item.evidence_type || 'other';
    const existing = byType.get(key);
    if (!existing || evidenceRank(item) > evidenceRank(existing)) byType.set(key, item);
  }
  return [...byType.values()];
}

function evidenceRank(item: EvidenceItem): number {
  return (item.credibility_score || 0) * 1000 + (item.source_url ? 100 : 0) + (item.claim ? item.claim.length : 0) + (item.quote_text ? item.quote_text.length : 0);
}

function fundingDetailRow(evidence: EvidenceItem): ReactNode[] {
  return [
    displayEvidenceClaim(evidence),
    evidence.source_url ? <a key={`${evidence.source_url}-funding-source`} href={evidence.source_url} target="_blank" rel="noreferrer">查看来源</a> : '暂无来源链接',
  ];
}

function displayEvidenceClaim(evidence: EvidenceItem): string {
  return displayChineseText(evidence.claim || '', '已核验证据，原始来源可回读。');
}

function displayEvidenceQuote(evidence: EvidenceItem): string {
  const translated = translateKnownEnglishText(evidence.quote_text);
  if (translated) return translated;
  if (hasChinese(evidence.quote_text)) return evidence.quote_text;
  if (evidence.claim && hasChinese(evidence.claim)) return evidence.claim;
  return '英文原始摘录已归档，等待 AI 翻译；请通过来源链接核验。';
}

function scoreDimensionLabel(value: string): string {
  const labels: Record<string, string> = {
    profile_evidence_completeness: '资料完整度',
    lifecycle_verification: '阶段核验',
    risk_transparency: '风险透明度',
    tracking_confidence: '跟踪可信度',
    heat: '热度',
    opportunity: '机会质量',
    timing: '时机',
    capital_efficiency: '资金效率',
  };
  return labels[value] || displayChineseText(value.replaceAll('_', ' '), '评分维度');
}

function scoreRationaleLabel(value: string): string {
  return displayChineseText(value, '基于已核验官方证据评分。');
}

function displayChineseText(value: string | null | undefined, fallback: string): string {
  const text = String(value || '').trim();
  if (!text) return fallback;
  const translated = translateKnownEnglishText(text);
  if (translated) return translated;
  if (hasChinese(text)) return text;
  return fallback;
}

function hasChinese(value: string): boolean {
  return /[\u3400-\u9fff]/.test(value);
}

function translateKnownEnglishText(value: string | null | undefined): string | null {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const dictionary: Array<[RegExp, string]> = [
    [/liquidations are automatically triggered when a trader's margin falls below the cumulative maintenance margin requirement across all open positions/i, '当交易者保证金低于所有持仓的累计维持保证金要求时，会自动触发清算。'],
    [/all usde rewards are distributed weekly/i, '所有 USDe 奖励每周发放。'],
    [/snapshots are taken wednesdays at 23:59 utc and points are distributed weekly on fridays/i, '每周三 23:59 UTC 截图，积分每周五发放。'],
    [/ethereal points: all authentic trading activity on ethereal earns ethereal points/i, 'Ethereal 上的真实交易活动可获得 Ethereal Points。'],
    [/celestia data availability/i, '使用 Celestia 数据可用性。'],
    [/settlement via arbitrum one/i, '通过 Arbitrum One 结算。'],
    [/ethereal is deployed as an evm appchain with the following configuration/i, 'Ethereal 作为 EVM 应用链部署，并提供网络配置。'],
    [/ethereal is the only perps dex building a complete all-in-one defi money app around usde/i, 'Ethereal 是围绕 USDe 构建一体化 DeFi 资金应用的永续 DEX。'],
    [/reach out to a team member discord.*provide testnet funds/i, '官方说明可在 Discord 联系团队成员获取开发和测试用测试网资金，目前没有公开 faucet。'],
    [/rpc:.*chain id:.*gas token:.*explorer:/i, '官方提供测试网 RPC、Chain ID、Gas Token 和浏览器信息。'],
    [/the ethereal testnet can be accessed.*community feedback is actively encouraged/i, 'Ethereal 测试网可访问，官方鼓励社区反馈。'],
    [/verify the points source, multiplier, deadline and sybil rules/i, '核对积分来源、倍率、截止时间和女巫规则。'],
    [/score based on verified official evidence/i, '基于已核验官方证据评分。'],
    [/the portal is the homepage of consumer crypto\. users can manage their abstract global wallet, earn xp and badges, and discover the top apps & creators in the ecosystem/i, 'Abstract Portal 是 Abstract 的 consumer crypto 入口，用户可以管理 Abstract Global Wallet、赚取 XP 和 badges，并发现生态中的应用和创作者。'],
    [/users and creators earn xp for: using abstract apps streaming via abstract global wallet building successful apps.*earn xp by engaging with abstract-powered apps listed on the discover page/i, '用户和创作者可以通过使用 Abstract 应用、通过 Abstract Global Wallet streaming、构建成功应用，以及在 Discover 页面参与 Abstract-powered apps 获取 XP。'],
  ];
  for (const [pattern, translated] of dictionary) {
    if (pattern.test(lower)) return translated;
  }
  return null;
}

function projectLinks(project: ProjectDetailItem): ReactNode[][] {
  const links: Array<{ label: string; url: string; text?: string }> = [];
  if (project.website_url) links.push({ label: linkLabel(project.website_url, '官网'), url: project.website_url });
  if (project.source_url) links.push({ label: linkLabel(project.source_url, '发现来源'), url: project.source_url, text: '查看来源' });
  for (const evidence of project.evidence) {
    if (evidence.source_url) links.push({ label: linkLabel(evidence.source_url, evidence.claim_type === 'project_exists' ? '官方资料' : '证据来源'), url: evidence.source_url });
    if (evidence.claim_type === 'social_links') continue;
    for (const url of extractUrls(evidence.quote_text)) links.push({ label: linkLabel(url, '来源链接'), url });
  }
  const seen = new Set<string>();
  const rows: ReactNode[][] = [];
  for (const link of links) {
    if (!isClickableUrl(link.url)) continue;
    const key = link.url.replace(/\/$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push([link.label, <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.text || readableUrl(link.url)}</a>]);
  }
  return rows.slice(0, 12);
}

function socialChannelRows(project: ProjectDetailItem): ReactNode[][] {
  const links: Array<{ label: string; url: string; text?: string }> = [];
  if (project.x_handle) {
    const handle = project.x_handle.startsWith('@') ? project.x_handle.slice(1) : project.x_handle;
    links.push({ label: 'X / Twitter', url: `https://x.com/${handle}`, text: `@${handle}` });
  }
  for (const evidence of project.evidence) {
    const candidates = [evidence.source_url, ...extractUrls(evidence.quote_text), ...extractUrls(evidence.claim)].filter(Boolean) as string[];
    for (const url of candidates) {
      const label = socialChannelLabel(url);
      if (label) links.push({ label, url });
    }
  }
  const seen = new Set<string>();
  return links
    .filter((link) => isClickableUrl(link.url))
    .filter((link) => {
      const key = `${link.label}:${link.url.replace(/\/$/, '').toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => socialChannelPriority(left.label) - socialChannelPriority(right.label))
    .slice(0, 10)
    .map((link) => [link.label, <a key={`${link.label}-${link.url}`} href={link.url} target="_blank" rel="noreferrer">{link.text || readableUrl(link.url)}</a>]);
}

function socialChannelPriority(label: string): number {
  const priorities: Record<string, number> = {
    'X / Twitter': 1,
    Discord: 2,
    Telegram: 3,
    GitHub: 4,
    LinkedIn: 5,
    YouTube: 6,
    Medium: 7,
  };
  return priorities[label] || 99;
}

function participationTutorialRows(project: ProjectDetailItem): ReactNode[][] {
  const opportunity = project.opportunities[0];
  if (!opportunity) return [];
  const officialLink = project.website_url || project.source_url;
  const portalUrl = findProjectUrl(project, /portal|discover|docs\./i) || officialLink;
  const portalLink = portalUrl ? <a href={portalUrl} target="_blank" rel="noreferrer">{readableUrl(portalUrl)}</a> : null;
  const projectName = project.canonical_name;
  if (opportunity.opportunity_type === 'points_program') {
    return [
      ['1', portalLink ? <>打开 {projectName} Portal 或官方入口：{portalLink}</> : `打开 ${projectName} Portal 或官方入口。`],
      ['2', '连接或创建官方支持的钱包账户，确认不是钓鱼域名。'],
      ['3', projectName === 'Abstract' ? '进入 Discover 页面，使用 Abstract-powered apps 获取 XP。' : '按官方积分页面完成真实交互任务。'],
      ['4', '定期回看积分、badges、倍率、截止时间和女巫规则变更。'],
      ['5', '保留钱包地址、任务记录和关键页面截图，异常时先暂停操作。'],
    ];
  }
  if (['mining_reward', 'mining_program'].includes(opportunity.opportunity_type)) {
    return [
      ['1', officialLink ? <>打开官方挖矿公告或矿池入口：<a href={officialLink} target="_blank" rel="noreferrer">{readableUrl(officialLink)}</a></> : '打开官方挖矿公告或矿池入口。'],
      ['2', '核对算法、矿机/GPU/CPU 要求、钱包地址格式和收益结算口径。'],
      ['3', '小规模试跑，记录算力、成本、出块或结算数据。'],
      ['4', '持续观察官方公告、矿池状态和是否存在临时关闭风险。'],
    ];
  }
  if (['airdrop_claim', 'airdrop_program', 'testnet_task', 'incentive_program', 'campaign_window'].includes(opportunity.opportunity_type)) {
    return [
      ['1', officialLink ? <>打开官方任务或活动入口：<a href={officialLink} target="_blank" rel="noreferrer">{readableUrl(officialLink)}</a></> : '打开官方任务或活动入口。'],
      ['2', '核对参与条件、截止时间、奖励口径和反撸规则。'],
      ['3', '按官方教程完成任务，不执行来源不明的签名或授权。'],
      ['4', '保存任务记录、地址、截图和官方公告链接。'],
    ];
  }
  return [
    ['1', officialLink ? <>打开官方入口：<a href={officialLink} target="_blank" rel="noreferrer">{readableUrl(officialLink)}</a></> : '打开官方入口。'],
    ['2', '先核对参与条件、成本、奖励和风险规则。'],
    ['3', '小额或低风险试做，并保留证据。'],
  ];
}

function findProjectUrl(project: ProjectDetailItem, pattern: RegExp): string | null {
  const urls = [
    project.website_url,
    project.source_url,
    ...project.evidence.flatMap((evidence) => [evidence.source_url, ...extractUrls(evidence.quote_text), ...extractUrls(evidence.claim)]),
  ].filter(Boolean) as string[];
  return urls.find((url) => pattern.test(url)) || null;
}

function isFundingEvidence(evidence: EvidenceItem): boolean {
  return /funding|financing|raise|raised|investor|backed|融资|投资|领投/i.test(
    `${evidence.claim_type} ${evidence.claim || ''} ${evidence.quote_text}`,
  );
}

function isTeamEvidence(evidence: EvidenceItem): boolean {
  return /team|founder|co-founder|developer|discord|团队|创始人|成员|开发者/i.test(
    `${evidence.claim_type} ${evidence.claim || ''} ${evidence.quote_text}`,
  );
}

function linkLabel(url: string, fallback: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('x.com') || lower.includes('twitter.com')) return 'X / Twitter';
  if (lower.includes('discord.')) return 'Discord';
  if (lower.includes('t.me') || lower.includes('telegram.')) return 'Telegram';
  if (lower.includes('github.com')) return 'GitHub';
  if (lower.includes('portal')) return 'Portal 文档';
  if (lower.includes('discover')) return 'Discover';
  if (lower.includes('bridge')) return 'Bridge';
  if (lower.includes('connect-to-abstract')) return '网络配置文档';
  if (lower.includes('docs.')) return '官方文档';
  if (lower.includes('api.mainnet') || lower.includes('mainnet') && lower.includes('rpc')) return '主网 RPC';
  if (lower.includes('api.testnet') || lower.includes('testnet') && lower.includes('rpc')) return '测试网 RPC';
  if (lower.includes('wss://') && lower.includes('mainnet')) return '主网 WebSocket RPC';
  if (lower.includes('wss://') && lower.includes('testnet')) return '测试网 WebSocket RPC';
  if (lower.includes('api.abscan.org/api')) return '主网浏览器 API';
  if (lower.includes('api-sepolia.abscan.org/api')) return '测试网浏览器 API';
  if (lower.includes('sepolia') && lower.includes('scan')) return '测试网区块浏览器';
  if (lower.includes('abscan.org') || lower.includes('explorer')) return '主网区块浏览器';
  if (lower.includes('rpc')) return 'RPC';
  if (lower.includes('testnet')) return '测试网入口';
  if (lower.includes('forum')) return '官方论坛';
  return fallback;
}

function socialChannelLabel(url: string): string | null {
  const lower = url.toLowerCase();
  if (lower.includes('x.com') || lower.includes('twitter.com')) return 'X / Twitter';
  if (lower.includes('discord.')) return 'Discord';
  if (lower.includes('t.me') || lower.includes('telegram.')) return 'Telegram';
  if (lower.includes('github.com')) return 'GitHub';
  if (lower.includes('linkedin.com')) return 'LinkedIn';
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'YouTube';
  if (lower.includes('medium.com')) return 'Medium';
  return null;
}

function verificationResultLabel(value: string | null | undefined): string {
  const status = String(value || '').toLowerCase();
  return ['verified', 'completed', 'complete', 'passed'].includes(status) ? '已完成' : '未完成';
}

function isClickableUrl(url: string): boolean {
  return /^(https?|wss?):\/\//i.test(url);
}

function readableUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    return url;
  }
}

function extractUrls(value: string | null | undefined): string[] {
  return [...String(value || '').matchAll(/(?:https?|wss?):\/\/[^\s)]+/gi)].map((match) => match[0].replace(/[.,;]+$/, ''));
}

function uniqueLabels(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function evidenceFactLabel(value: string): string {
  const labels: Record<string, string> = {
    project_exists: '项目简介',
    chain_status: '链状态',
    testnet_status: '测试网状态',
    mainnet_status: '主网状态',
    network_params: '网络参数',
    risk_assessment: '风险评估',
    airdrop_claim: '空投领取',
    airdrop_program: '空投计划',
    testnet_task: '测试网任务',
    incentive_program: '激励计划',
    points_program: '积分计划',
    mining_reward: '挖矿奖励',
    mining_program: '挖矿计划',
    campaign_window: '活动窗口',
    team_info: '团队情况',
    funding: '融资情况',
    financing: '融资情况',
  };
  return labels[value] || displayChineseText(value.replaceAll('_', ' '), '其他信息');
}

function latestDate(values: Array<string | null | undefined>): string | null {
  const timestamps = values
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter((value) => Number.isFinite(value));
  if (!timestamps.length) return null;
  return new Date(Math.max(...timestamps)).toISOString();
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '暂无已核验证据';
  return new Date(value).toISOString().slice(0, 10);
}

function formatConfidence(value: number | null | undefined): string {
  if (value === null || value === undefined) return '暂无已核验证据';
  return `${Math.round(value * 100)}%`;
}

function buildTrendInsights(projects: ProjectListItem[], opportunities: OpportunityListItem[]) {
  const projectBySlug = new Map(projects.map((project) => [project.slug, project]));
  const hasData = projects.length > 0 || opportunities.length > 0;
  const sectorCounts = countBy(trendSectorItems(projects, opportunities, projectBySlug), (item) => item.sector);
  const opportunityTypeCounts = countBy(opportunities, (item) => opportunityLabel(item.opportunity_type));
  const lifecycleCounts = countBy(opportunities, (item) => lifecycleLabel(item.lifecycle_stage));
  const riskCounts = countBy(opportunities, (item) => riskLabel(item.risk_level || projectBySlug.get(item.project_slug)?.risk_level));
  const evidenceTotal = projects.reduce((total, project) => total + project.evidence_count, 0);
  const highPriorityCount = opportunities.filter((item) => item.priority >= 80).length;
  const trackCount = opportunities.filter((item) => item.tracking_decision === 'track').length;

  const rankingRows = opportunities
    .map((opportunity) => {
      const project = projectBySlug.get(opportunity.project_slug);
      return {
        opportunity,
        project,
        heat: opportunity.priority + (project?.evidence_count || 0),
      };
    })
    .sort((a, b) => b.heat - a.heat)
    .slice(0, 8)
    .map(({ opportunity, project, heat }, index) => [
      index + 1,
      inferSectorLabel(project, opportunity),
      project?.primary_chain || '待核实',
      heat,
      project ? `证据 ${project.evidence_count} 条` : '机会已核验',
      riskLabel(opportunity.risk_level || project?.risk_level),
    ]);

  const trendRows = hasData
    ? [
      `已验证机会 ${opportunities.length}`,
      `已验证项目 ${projects.length}`,
      `高优先级机会 ${highPriorityCount}`,
      `跟踪机会 ${trackCount}`,
      `证据 ${evidenceTotal} 条`,
    ]
    : ['暂无已验证趋势数据'];

  const signalRows = hasData
    ? [
      ...topCountRows(sectorCounts, '赛道'),
      ...topCountRows(opportunityTypeCounts, '机会'),
      ...topCountRows(lifecycleCounts, '阶段'),
    ].slice(0, 6)
    : ['暂无已验证趋势信号'];

  const riskRows = hasData
    ? topCountRows(riskCounts, '风险')
    : ['暂无已验证风险主题'];

  const heatLabels = hasData
    ? [...sectorCounts.keys()].slice(0, 12)
    : [];

  const evidenceRows = opportunities.slice(0, 6).map((opportunity) => {
    const project = projectBySlug.get(opportunity.project_slug);
    return [
      opportunity.project_name,
      project?.source_url ? <a key={`${opportunity.project_slug}-source`} href={project.source_url} target="_blank" rel="noreferrer">来源</a> : 'API',
      `${opportunityLabel(opportunity.opportunity_type)} · ${project ? `证据 ${project.evidence_count} 条` : statusLabel(opportunity.status)}`,
    ];
  });

  const summary = hasData
    ? `基于 ${projects.length} 个已验证项目和 ${opportunities.length} 条已验证机会生成；最高优先级为 ${opportunities[0]?.project_name || '暂无'}，仅使用可回读 API 数据聚合。`
    : '暂无已验证洞察。系统不会基于静态样例生成趋势判断。';

  return {
    hasData,
    trendRows,
    signalRows,
    rankingRows,
    riskRows,
    heatLabels,
    evidenceRows,
    summary,
  };
}

function trendSectorItems(
  projects: ProjectListItem[],
  opportunities: OpportunityListItem[],
  projectBySlug: Map<string, ProjectListItem>,
) {
  if (opportunities.length) {
    return opportunities.map((opportunity) => ({
      sector: inferSectorLabel(projectBySlug.get(opportunity.project_slug), opportunity),
    }));
  }
  return projects.map((project) => ({ sector: inferSectorLabel(project) }));
}

function inferSectorLabel(project?: ProjectListItem, opportunity?: OpportunityListItem): string {
  const sourceText = [
    project?.canonical_name,
    project?.primary_chain,
    opportunity?.project_name,
    opportunity?.title,
    opportunity?.opportunity_type,
    opportunity?.recommended_action,
    opportunity?.expected_reward_text,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/(\bdex\b|\bperp\b|\bperps\b|swap|amm|交易|永续|去中心化交易|usde)/i.test(sourceText)) return 'DEX';
  if (/(\bdefi\b|liquidity|lending|borrow|yield|vault|staking|流动性|借贷|收益|质押)/i.test(sourceText)) return 'DeFi';
  if (/(\bai\b|agent|model|neural|neura|inference|智能体|模型|推理)/i.test(sourceText)) return 'AI';
  if (/(\bpow\b|cpupow|gpupow|gpu|cpu|hashrate|miner|mining|挖矿)/i.test(sourceText)) return 'PoW / 挖矿';
  if (/(gamefi|gaming|game|游戏)/i.test(sourceText)) return 'GameFi';
  if (/(social|farcaster|creator|内容|社交)/i.test(sourceText)) return '社交';
  if (/(bridge|interoperability|cross[-\s]?chain|跨链|互操作)/i.test(sourceText)) return '跨链';
  if (/(layer\s?2|\bl2\b|rollup|arbitrum|optimism|base|megaeth|abstract)/i.test(sourceText)) return 'Layer2';
  if (/(infrastructure|appchain|validator|node|rpc|modular|celestia|data availability|\bda\b|chain|network|testnet|基础设施|验证者|节点|模块化)/i.test(sourceText)) return '基础设施';
  return '其他';
}

function countBy<T>(items: T[], getKey: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function topCountRows(counts: Map<string, number>, prefix: string) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
    .map(([key, count]) => `${prefix} ${key} ${count}`);
}

function opportunityLabel(value: string): string {
  const labels: Record<string, string> = {
    airdrop_claim: '空投领取',
    airdrop_program: '空投计划',
    testnet_task: '测试网任务',
    points_program: '积分计划',
    mining_reward: '挖矿奖励',
    mining_program: '挖矿计划',
    incentive_program: '激励计划',
    campaign_window: '活动窗口',
  };
  return labels[value] || value;
}

function isMiningOpportunity(item: OpportunityListItem): boolean {
  return ['mining_reward', 'mining_program'].includes(item.opportunity_type)
    || /pow|gpu|cpu|miner|mining|hashrate|挖矿|矿工|算力/i.test(`${item.title} ${item.recommended_action}`);
}

function isAirdropOpportunity(item: OpportunityListItem): boolean {
  return ['airdrop_claim', 'airdrop_program', 'points_program', 'testnet_task', 'incentive_program', 'campaign_window'].includes(item.opportunity_type)
    || /airdrop|points|testnet|reward|incentive|空投|积分|测试网|激励|奖励/i.test(`${item.title} ${item.recommended_action}`);
}

const opportunityFilters = [
  { key: 'all', label: '全部' },
  { key: 'airdrop', label: '空投' },
  { key: 'mining', label: '挖矿' },
  { key: 'promotion', label: '推广' },
  { key: 'testnet', label: '测试网' },
  { key: 'whitelist', label: '白名单' },
];

function opportunityMatchesFilter(item: OpportunityListItem, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'airdrop') return ['airdrop_claim', 'airdrop_program'].includes(item.opportunity_type);
  if (filter === 'mining') return ['mining_reward', 'mining_program'].includes(item.opportunity_type);
  if (filter === 'promotion') return ['incentive_program', 'campaign_window'].includes(item.opportunity_type);
  if (filter === 'testnet') return item.opportunity_type === 'testnet_task' || item.lifecycle_stage === 'testnet';
  if (filter === 'whitelist') return /white\s*list|allowlist|白名单/i.test(`${item.title} ${item.recommended_action}`);
  return true;
}

function lifecycleLabel(value: string | null): string {
  const labels: Record<string, string> = {
    testnet: '测试网',
    mainnet: '主网',
    prelaunch: '启动前',
    archived: '已归档',
    unknown: '待核实',
  };
  return labels[String(value || 'unknown').toLowerCase()] || value || '待核实';
}

function riskLabel(value: string | null | undefined): string {
  const labels: Record<string, string> = {
    low: '低风险',
    medium: '中风险',
    high: '高风险',
    critical: '极高风险',
    unknown: '待评估',
  };
  return labels[String(value || 'unknown').toLowerCase()] || value || '待评估';
}

function statusLabel(value: string | null | undefined): string {
  const labels: Record<string, string> = {
    discovered: '已发现',
    pending_ai_review: '待 AI 核验',
    pending: '待补证据',
    watching: '观察中',
    open: '待执行',
    completed: '已完成',
    rejected: '已拒绝',
    expired: '已过期',
    archived: '已归档',
    unknown: '待核实',
  };
  return labels[String(value || 'unknown').toLowerCase()] || value || '待核实';
}

function candidateStatusLabel(value: string | null | undefined): string {
  const labels: Record<string, string> = {
    new: '新候选',
    unverified: '未核验',
    pending_ai_review: '待 AI 核验',
    verified: '已核验',
    rejected: '已拒绝',
    conflicting: '需复核',
    stale: '已过期',
  };
  return labels[String(value || 'pending_ai_review').toLowerCase()] || '待 AI 核验';
}

function platformLabel(value: string | null | undefined): string {
  const source = String(value || '').toLowerCase();
  if (source.includes('x_local_collector')) return 'X / Twitter';
  if (source.includes('bitcointalk')) return 'Bitcointalk';
  if (source.includes('antpool')) return 'ANTPOOL';
  if (source.includes('airdrops')) return 'Airdrops.io';
  if (source.includes('airdropalert')) return 'AirdropAlert';
  if (source.includes('cryptorank')) return 'CryptoRank';
  if (source.includes('dropstab')) return 'DropsTab';
  if (source.includes('public')) return '公开网页';
  return value || '未知来源';
}

function projectSourceLink(project: ProjectListItem): ReactNode {
  if (!project.source_url) return '待补充';
  return <a key={`${project.slug}-project-source`} href={project.source_url} target="_blank" rel="noreferrer">{sourceHostLabel(project.source_url)}</a>;
}

function sourceHostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '来源链接';
  }
}

function trackingLabel(value: string | null | undefined): string {
  const labels: Record<string, string> = {
    track: '跟踪',
    watch: '观察',
    skip: '暂缓',
    stop: '停止',
    stop_tracking: '停止跟踪',
    archive: '归档',
    unknown: '待决策',
  };
  return labels[String(value || 'unknown').toLowerCase()] || value || '待决策';
}

function freshnessLabel(value: string | null | undefined): string {
  const labels: Record<string, string> = {
    fresh: '已复核',
    unknown: '待复核',
    stale: '需复核',
    duplicate: '重复归档',
  };
  return labels[String(value || 'fresh').toLowerCase()] || value || '已复核';
}

function opportunityDistribution(projects: ProjectListItem[], opportunities: OpportunityListItem[] = []): string[] {
  if (opportunities.length) {
    const counts = new Map<string, number>();
    for (const opportunity of opportunities) {
      const key = opportunityLabel(opportunity.opportunity_type);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].map(([category, count]) => `${category} ${count}`);
  }
  if (!projects.length) return ['暂无已验证机会类型'];
  const counts = new Map<string, number>();
  for (const project of projects) {
    const key = project.category && project.category !== 'unknown' ? project.category : 'other';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].map(([category, count]) => `${category} ${count}`);
}
