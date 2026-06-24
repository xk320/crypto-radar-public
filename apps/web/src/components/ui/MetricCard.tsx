import type { ReactNode } from 'react';

type MetricTone = 'cyan' | 'green' | 'amber' | 'red';

export function MetricCard({
  title,
  value,
  detail,
  tone = 'cyan',
}: {
  title: string;
  value: ReactNode;
  detail: string;
  tone?: MetricTone;
}) {
  return (
    <section className={`metric-card metric-card-${tone}`}>
      <p>{title}</p>
      <strong>{value}</strong>
      <span>{detail}</span>
    </section>
  );
}
