import type { ReactNode } from 'react';

type BadgeTone = 'cyan' | 'green' | 'amber' | 'red' | 'muted';

export function StatusBadge({ children, tone = 'muted' }: { children: ReactNode; tone?: BadgeTone }) {
  return <span className={`status-badge status-badge-${tone}`}>{children}</span>;
}
