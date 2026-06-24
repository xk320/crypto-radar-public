import { AppShell } from '../layout/AppShell';
import { DataTable } from '../ui/DataTable';
import { MetricCard } from '../ui/MetricCard';
import { StatusBadge } from '../ui/StatusBadge';

type Metric = {
  title: string;
  value: string;
  detail: string;
  tone: 'cyan' | 'green' | 'amber' | 'red';
};

type Row = { id: string } & Record<string, string>;

export function PublicDashboardPage({
  title,
  subtitle,
  badge,
  metrics,
  rows,
}: {
  title: string;
  subtitle: string;
  badge: string;
  metrics: Metric[];
  rows: Row[];
}) {
  const columns = Object.keys(rows[0] ?? {})
    .filter((key) => key !== 'id')
    .map((key) => ({ key, header: columnLabels[key] ?? key }));

  return (
    <AppShell>
      <section className="page-heading">
        <div>
          <p>{subtitle}</p>
          <h1>{title}</h1>
        </div>
        <StatusBadge tone="cyan">{badge}</StatusBadge>
      </section>

      <section className="metric-grid" aria-label={`${title}关键指标`}>
        {metrics.map((metric) => (
          <MetricCard key={metric.title} {...metric} />
        ))}
      </section>

      <DataTable caption={`${title}表格`} columns={columns} rows={rows} emptyMessage="暂无数据" />
    </AppShell>
  );
}

const columnLabels: Record<string, string> = {
  action: '推荐动作',
  category: '赛道',
  confidence: '置信度',
  cost: '预估成本',
  event: '事件',
  input: '输入',
  lesson: '经验记录',
  name: '项目',
  return: '收益',
  risk: '风险',
  score: '评分',
  signal: '机会信号',
  source: '来源',
  status: '状态',
  type: '类型',
};
