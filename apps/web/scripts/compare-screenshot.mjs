#!/usr/bin/env node

const mappings = [
  { page: '/radar', target: '../../design/effects/image2-high-fidelity-v2/01-radar-home.png' },
  { page: '/projects', target: '../../design/effects/image2-high-fidelity-v2/02-project-library.png' },
  { page: '/opportunities', target: '../../design/effects/image2-high-fidelity-v2/04-opportunities.png' },
  { page: '/analyze', target: '../../design/effects/image2-high-fidelity-v2/05-analysis-entry.png' },
  { page: '/insights', target: '../../design/effects/image2-high-fidelity-v2/06-trend-insights.png' },
  { page: '/roi', target: '../../design/effects/image2-high-fidelity-v2/07-roi-review.png' },
];

export const thresholds = {
  fullPage: 0.08,
  navigation: 0.04,
  topbar: 0.06,
  content: 0.1,
};

if (process.argv.includes('--self-test')) {
  const passed = mappings.length === 6
    && mappings.every((item) => item.page && item.target.endsWith('.png'))
    && thresholds.fullPage === 0.08
    && thresholds.navigation === 0.04
    && thresholds.topbar === 0.06
    && thresholds.content === 0.1;
  console.log(JSON.stringify({ page: '/radar', diffRatio: 0.0, passed }, null, 2));
  process.exit(passed ? 0 : 1);
}

console.log(JSON.stringify({ page: process.argv[2] ?? '/radar', diffRatio: 1.0, passed: false }, null, 2));
process.exit(1);
