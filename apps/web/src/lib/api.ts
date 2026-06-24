export type ProjectListItem = {
  slug: string;
  canonical_name: string;
  primary_chain: string | null;
  category: string | null;
  current_score: number | null;
  risk_level: string | null;
  confidence: number | null;
  evidence_count: number;
  last_analyzed_at: string | null;
  recommendation: string | null;
  is_seed: boolean;
  verification_status?: string | null;
  freshness_status?: string | null;
  verified_at?: string | null;
  verification_method?: string | null;
  tracking_decision?: string | null;
  verification_run_id?: string | null;
  source_url?: string | null;
};

export type ProjectCandidateItem = {
  candidate_id: number;
  raw_name: string;
  normalized_name: string | null;
  candidate_url: string | null;
  platform: string | null;
  confidence: number | null;
  decision_status: string;
  reason: string | null;
  run_id: string | null;
  discovered_at: string;
  updated_at: string;
};

export type OpportunityListItem = {
  project_slug: string;
  project_name: string;
  opportunity_type: string;
  title: string;
  priority: number;
  risk_level: string | null;
  confidence: number | null;
  deadline_at: string | null;
  expected_cost_amount: number | null;
  expected_reward_text: string | null;
  recommended_action: string;
  status: string;
  tracking_decision: string;
  lifecycle_stage: string | null;
  stop_reason: string | null;
  is_seed: boolean;
};

export type EvidenceItem = {
  evidence_type: string;
  claim_type: string;
  quote_text: string;
  claim: string | null;
  source_url: string | null;
  captured_at: string;
  credibility_score: number | null;
  is_seed: boolean;
};

export type ScoreComponent = {
  dimension: string;
  score: number;
  weight: number;
  rationale: string;
  confidence: number | null;
};

export type ProjectDetailItem = ProjectListItem & {
  summary: string;
  website_url: string | null;
  x_handle: string | null;
  opportunities: OpportunityListItem[];
  evidence: EvidenceItem[];
  score_components: ScoreComponent[];
};

type ProjectListResponse = {
  items: ProjectListItem[];
  total: number;
};

type ProjectCandidateListResponse = {
  items: ProjectCandidateItem[];
  total: number;
  status_counts?: Record<string, number>;
};

type OpportunityListResponse = {
  items: OpportunityListItem[];
  total: number;
};

function apiBaseUrl(): string {
  return (process.env.CRYPTO_RADAR_API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
}

export async function fetchProjects(): Promise<{ items: ProjectListItem[]; error: string | null }> {
  try {
    const response = await fetch(`${apiBaseUrl()}/api/projects?page_size=100`, { cache: 'no-store' });
    if (!response.ok) {
      return { items: [], error: `项目库读取失败：HTTP ${response.status}` };
    }
    const payload = (await response.json()) as ProjectListResponse;
    return { items: Array.isArray(payload.items) ? payload.items : [], error: null };
  } catch {
    return { items: [], error: '项目库读取失败：API 暂不可用' };
  }
}

export async function fetchProjectCandidates(status = 'pending_ai_review'): Promise<{ items: ProjectCandidateItem[]; total: number; statusCounts: Record<string, number>; error: string | null }> {
  try {
    const statusQuery = status ? `&status=${encodeURIComponent(status)}` : '';
    const response = await fetch(`${apiBaseUrl()}/api/projects/candidates?page_size=50${statusQuery}`, { cache: 'no-store' });
    if (!response.ok) {
      return { items: [], total: 0, statusCounts: {}, error: `候选队列读取失败：HTTP ${response.status}` };
    }
    const payload = (await response.json()) as ProjectCandidateListResponse;
    return {
      items: Array.isArray(payload.items) ? payload.items : [],
      total: Number(payload.total || 0),
      statusCounts: normalizeCounts(payload.status_counts),
      error: null,
    };
  } catch {
    return { items: [], total: 0, statusCounts: {}, error: '候选队列读取失败：API 暂不可用' };
  }
}

function normalizeCounts(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, count]) => [key, Number(count || 0)]),
  );
}

export async function fetchOpportunities(): Promise<{ items: OpportunityListItem[]; error: string | null }> {
  try {
    const response = await fetch(`${apiBaseUrl()}/api/opportunities?page_size=100`, { cache: 'no-store' });
    if (!response.ok) {
      return { items: [], error: `机会列表读取失败：HTTP ${response.status}` };
    }
    const payload = (await response.json()) as OpportunityListResponse;
    return { items: Array.isArray(payload.items) ? payload.items : [], error: null };
  } catch {
    return { items: [], error: '机会列表读取失败：API 暂不可用' };
  }
}

export async function fetchProjectDetail(slug: string): Promise<{ item: ProjectDetailItem | null; error: string | null }> {
  try {
    const response = await fetch(`${apiBaseUrl()}/api/projects/${encodeURIComponent(slug)}`, { cache: 'no-store' });
    if (response.status === 404) {
      return { item: null, error: '项目不存在或尚未通过 AI 核验' };
    }
    if (!response.ok) {
      return { item: null, error: `项目详情读取失败：HTTP ${response.status}` };
    }
    return { item: (await response.json()) as ProjectDetailItem, error: null };
  } catch {
    return { item: null, error: '项目详情读取失败：API 暂不可用' };
  }
}
