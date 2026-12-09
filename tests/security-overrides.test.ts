// Security dependency overrides (9 Dec 2026): mongodb 7.8.0 (GHSA-qmhq-mh7j-xr7c critical, GHSA-77w5-j825-v4qm high)
// and tar 8.0.2 (GHSA-5qxq-cgm8-6j7r, GHSA-343g-5v7x-x325, GHSA-9239-v992-p74f high). tar 8 needs Node >= 22, so every
// setup-node step in the workflows must use Node 22 LTS.
import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

function cmp(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

function installed(name: string): string[] {
  return Object.entries<any>(lock.packages)
    .filter(([p]) => p === `node_modules/${name}` || p.endsWith(`/node_modules/${name}`))
    .map(([, v]) => v.version);
}

describe('security dependency overrides', () => {
  it('declares overrides mongodb 7.8.0 and tar 8.0.2 and keeps the existing ws override', () => {
    expect(pkg.overrides.mongodb).toBe('7.8.0');
    expect(pkg.overrides.tar).toBe('8.0.2');
    expect(pkg.overrides.ws).toBe('8.23.1');
  });

  it('resolves every installed mongodb to >= 7.8.0 in the lockfile', () => {
    const versions = installed('mongodb');
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(cmp(v, '7.8.0')).toBeGreaterThanOrEqual(0);
  });

  it('resolves every installed tar to >= 8.0.2 in the lockfile', () => {
    const versions = installed('tar');
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(cmp(v, '8.0.2')).toBeGreaterThanOrEqual(0);
  });

  it('runs every workflow setup-node step on Node 22 LTS', () => {
    const dir = path.join(root, '.github', 'workflows');
    const versions: string[] = [];
    for (const f of fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of text.matchAll(/node-version:\s*['"]?([^'"\n]+)['"]?/g)) versions.push(`${f}:${m[1].trim()}`);
    }
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(v).toMatch(/:22(\.\d+\.\d+)?$/);
  });
});
