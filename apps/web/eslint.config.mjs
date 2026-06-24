import nextVitals from 'eslint-config-next/core-web-vitals';

const eslintConfig = [
  ...nextVitals,
  {
    ignores: ['.next/**', 'next-env.d.ts', 'test-results/**', 'playwright-report/**'],
  },
];

export default eslintConfig;
