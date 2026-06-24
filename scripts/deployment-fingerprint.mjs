#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const FINGERPRINT_PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'apps/web/package.json',
  'apps/web/src',
  'services/api/requirements-dev.txt',
  'services/api/app',
  'scripts',
  'infra/deploy',
];

export async function computeDeploymentFingerprint(projectRoot = PROJECT_ROOT) {
  const root = resolve(projectRoot);
  const files = [];
  for (const item of FINGERPRINT_PATHS) {
    files.push(...await collectFiles(root, item));
  }
  files.sort();
  const hash = createHash('sha256');
  for (const file of files) {
    const relativePath = relative(root, file).replaceAll('\\', '/');
    hash.update(`${relativePath}\0`);
    hash.update(await readFile(file));
    hash.update('\0');
  }
  return {
    algorithm: 'sha256',
    fingerprint: hash.digest('hex'),
    file_count: files.length,
    files: files.map((file) => relative(root, file).replaceAll('\\', '/')),
  };
}

export async function writeDeploymentManifest(projectRoot = PROJECT_ROOT, outputPath = 'apps/web/public/deployment.json') {
  const manifest = {
    ...await computeDeploymentFingerprint(projectRoot),
    generated_at: new Date().toISOString(),
  };
  const target = resolve(projectRoot, outputPath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

async function collectFiles(root, item) {
  const target = resolve(root, item);
  let entries;
  try {
    entries = await readdir(target, { withFileTypes: true });
  } catch {
    try {
      await readFile(target);
      return [target];
    } catch {
      return [];
    }
  }
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.name === '__pycache__') continue;
    if (entry.name.endsWith('.pyc')) continue;
    const fullPath = resolve(target, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectFiles(root, relative(root, fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function parseArgs(argv) {
  const options = { projectRoot: PROJECT_ROOT, outputPath: 'apps/web/public/deployment.json', write: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--project-root') options.projectRoot = argv[++index];
    if (arg === '--output') options.outputPath = argv[++index];
    if (arg === '--write') options.write = true;
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  const action = options.write
    ? writeDeploymentManifest(options.projectRoot, options.outputPath)
    : computeDeploymentFingerprint(options.projectRoot);
  action
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error.stack || error.message}\n`);
      process.exitCode = 1;
    });
}
