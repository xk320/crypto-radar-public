import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1536, height: 1024 }, deviceScaleFactor: 1 });

const pages = [
  ['/radar', '../../design/effects/image2-high-fidelity-v2/01-radar-home.png', '../../design/implementation-screenshots/task10/01-radar-home.png'],
  ['/projects', '../../design/effects/image2-high-fidelity-v2/02-project-library.png', '../../design/implementation-screenshots/task10/02-project-library.png'],
  ['/opportunities', '../../design/effects/image2-high-fidelity-v2/04-opportunities.png', '../../design/implementation-screenshots/task10/04-opportunities.png'],
  ['/analyze', '../../design/effects/image2-high-fidelity-v2/05-analysis-entry.png', '../../design/implementation-screenshots/task10/05-analysis-entry.png'],
  ['/insights', '../../design/effects/image2-high-fidelity-v2/06-trend-insights.png', '../../design/implementation-screenshots/task10/06-trend-insights.png'],
  ['/roi', '../../design/effects/image2-high-fidelity-v2/07-roi-review.png', '../../design/implementation-screenshots/task10/07-roi-review.png'],
] as const;

for (const [path, target, output] of pages) {
  test(`V2 visual baseline mapping ${path}`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status(), `${path} 不应返回 404`).toBeLessThan(400);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByText('公开信息，无需登录').first()).toBeVisible();

    const targetPath = join(process.cwd(), target);
    const outputPath = join(process.cwd(), output);
    const targetImage = await readFile(targetPath);
    expect(readPngSize(targetImage)).toEqual({ width: 1536, height: 1024 });

    await mkdir(dirname(outputPath), { recursive: true });
    const screenshot = await page.screenshot({ path: outputPath, fullPage: false });
    expect(screenshot.byteLength).toBeGreaterThan(10_000);
  });
}

function readPngSize(buffer: Buffer) {
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}
