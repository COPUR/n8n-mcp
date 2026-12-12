import fs from 'fs';
import path from 'path';

interface LockPackage {
  version?: string;
}

interface PackageLock {
  packages: Record<string, LockPackage>;
}

interface RuntimePackage {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

function getResolvedVersions(lock: PackageLock, pkgName: string): string[] {
  const versions = new Set<string>();
  const marker = `node_modules/${pkgName}`;

  for (const [pkgPath, entry] of Object.entries(lock.packages || {})) {
    if (!pkgPath.endsWith(marker)) continue;
    const prefix = pkgPath.slice(0, pkgPath.length - marker.length);
    if (prefix === '' || prefix.endsWith('/')) {
      if (entry.version) versions.add(entry.version);
    }
  }

  return Array.from(versions).sort();
}

describe('Critical transitive dependency security overrides [PLT-125]', () => {
  const repoRoot = path.resolve(__dirname, '..');
  const lock: PackageLock = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8')
  );
  const runtimePkg: RuntimePackage = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package.runtime.json'), 'utf8')
  );

  test.each([
    ['ws', ['8.23.1']],
    ['convict', ['6.2.5']],
    ['handlebars', ['4.7.10']],
    ['tar', ['8.0.2']],
    ['simple-git', ['4.3.0']],
    ['@simple-git/argv-parser', ['3.1.3']],
    ['protobufjs', ['7.6.6']],
    ['proxy-addr', ['2.0.8']],
    ['sha.js', ['2.4.12']],
    ['mongodb', ['7.8.0']],
  ])('%s is pinned in package-lock.json to %p', (pkgName, expected) => {
    expect(getResolvedVersions(lock, pkgName)).toEqual(expected);
  });

  test('fast-xml-parser is pinned to 4.5.5 or 5.5.6 across all lockfile entries', () => {
    const versions = getResolvedVersions(lock, 'fast-xml-parser');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['4.5.5', '5.5.6']).toContain(version);
    }
  });

  test('form-data is pinned to 2.5.6 or 4.0.6 across all lockfile entries', () => {
    const versions = getResolvedVersions(lock, 'form-data');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['2.5.6', '4.0.6']).toContain(version);
    }
  });

  test('runtime image dependencies exclude expr-eval / @langchain/community / n8n (GHSA-q9v2-7m5w-4693 waiver)', () => {
    const runtimeDeps = {
      ...runtimePkg.dependencies,
      ...runtimePkg.optionalDependencies,
    };
    expect(runtimeDeps['expr-eval']).toBeUndefined();
    expect(runtimeDeps['@langchain/community']).toBeUndefined();
    expect(runtimeDeps['n8n']).toBeUndefined();
  });
});
