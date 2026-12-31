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
    ['ws', ['8.23.4']],
    ['convict', ['6.2.5']],
    ['handlebars', ['4.7.10']],
    ['tar', ['8.2.3']],
    ['simple-git', ['4.3.0']],
    ['@simple-git/argv-parser', ['3.1.3']],
    ['protobufjs', ['7.6.6']],
    ['proxy-addr', ['2.0.8']],
    ['sha.js', ['2.4.12']],
    ['mongodb', ['7.8.0']],
    ['axios', ['1.23.0']],
    ['@xmldom/xmldom', ['0.8.15']],
    ['fast-uri', ['3.1.9']],
    ['multer', ['2.5.0']],
    ['@grpc/grpc-js', ['1.13.6']],
    ['qs', ['6.16.1']],
    ['sanitize-html', ['2.19.0']],
    ['postcss', ['8.5.23']],
    ['body-parser', ['2.4.0']],
    ['path-to-regexp', ['8.4.0']],
    ['follow-redirects', ['1.16.3']],
    ['mammoth', ['1.12.3']],
    ['on-headers', ['1.1.0']],
    ['yaml', ['2.8.3']],
    ['node-forge', ['1.7.0']],
    ['adm-zip', ['0.6.1']],
    ['lodash', ['4.18.1']],
    ['mysql2', ['3.27.0']],
    ['picomatch', ['2.3.2']],
    ['tmp', ['0.2.7']],
    ['validator', ['13.15.22']],
    ['@babel/core', ['7.29.6']],
    ['@smithy/config-resolver', ['4.4.0']],
    ['@supabase/auth-js', ['2.70.0']],
    ['fflate', ['0.7.5']],
    ['mailparser', ['3.9.3']],
    ['moment', ['2.31.0']],
    ['nanoid', ['3.3.20']],
    ['flatted', ['3.6.1']],
    ['linkify-it', ['5.0.2']],
    ['compression', ['1.8.2']],
    ['lodash-es', ['4.18.1']],
    ['underscore', ['1.13.8']],
    ['tar-fs', ['2.1.6']],
    ['@modelcontextprotocol/sdk', ['1.32.2']],
    ['toml', ['5.0.1']],
    ['nodemailer', ['10.6.6']],
    ['langchain', ['0.3.37']],
    ['@langchain/core', ['0.3.80']],
    ['langsmith', ['0.14.6']],
    ['serialize-javascript', ['7.1.5']],
    ['playwright', ['1.66.0']],
    ['uuid', ['11.1.1']],
  ])('%s is pinned in package-lock.json to %p', (pkgName, expected) => {
    expect(getResolvedVersions(lock, pkgName)).toEqual(expected);
  });

  test('http-cache-semantics is pinned to exact 4.3.0 in overrides and package-lock.json', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    expect(pkg.overrides['http-cache-semantics']).toBe('4.3.0');
    expect(getResolvedVersions(lock, 'http-cache-semantics')).toEqual(['4.3.0']);
  });

  test('bn.js is pinned to 4.12.3 or 5.2.3 across all lockfile entries [PLT-142]', () => {
    const versions = getResolvedVersions(lock, 'bn.js');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['4.12.3', '5.2.3']).toContain(version);
    }
  });

  test('ajv is pinned to 6.14.0, 7.2.4, or 8.18.0 across all lockfile entries [PLT-142]', () => {
    const versions = getResolvedVersions(lock, 'ajv');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['6.14.0', '7.2.4', '8.18.0']).toContain(version);
    }
  });

  test('brace-expansion is pinned to 1.1.21, 2.1.7, or 5.1.4 across all lockfile entries [PLT-142]', () => {
    const versions = getResolvedVersions(lock, 'brace-expansion');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['1.1.21', '2.1.7', '5.1.4']).toContain(version);
    }
  });

  test('semver is pinned to 5.7.3, 6.3.2, or 7.8.6 across package.json overrides and package-lock.json [PLT-157]', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    expect(pkg.overrides['semver@5']).toBe('5.7.3');
    expect(pkg.overrides['semver@6']).toBe('6.3.2');
    expect(pkg.overrides['semver@7']).toBe('7.8.6');
    const versions = getResolvedVersions(lock, 'semver');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['5.7.3', '6.3.2', '7.8.6']).toContain(version);
    }
  });

  test('minimatch is pinned to 3.1.4, 5.1.8, 9.0.7, or 10.2.3 across all lockfile entries [PLT-142]', () => {
    const versions = getResolvedVersions(lock, 'minimatch');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['3.1.4', '5.1.8', '9.0.7', '10.2.3']).toContain(version);
    }
  });

  test('fast-xml-parser is pinned to 4.5.7 or 5.12.1 across all lockfile entries', () => {
    const versions = getResolvedVersions(lock, 'fast-xml-parser');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['4.5.7', '5.12.1']).toContain(version);
    }
  });

  test('undici is pinned to 6.29.1 or 7.30.1 across all lockfile entries [PLT-141]', () => {
    const versions = getResolvedVersions(lock, 'undici');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['6.29.1', '7.30.1']).toContain(version);
    }
  });

  test('js-yaml is pinned to 3.15.3 or 4.3.3 across all lockfile entries [PLT-141]', () => {
    const versions = getResolvedVersions(lock, 'js-yaml');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['3.15.3', '4.3.3']).toContain(version);
    }
  });

  test('form-data is pinned to 2.5.6 or 4.0.6 across all lockfile entries', () => {
    const versions = getResolvedVersions(lock, 'form-data');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['2.5.6', '4.0.6']).toContain(version);
    }
  });

  test('runtime image dependencies exclude expr-eval / @langchain/community / n8n / showdown and bump axios [PLT-141]', () => {
    const runtimeDeps = {
      ...runtimePkg.dependencies,
      ...runtimePkg.optionalDependencies,
    };
    expect(runtimeDeps['expr-eval']).toBeUndefined();
    expect(runtimeDeps['@langchain/community']).toBeUndefined();
    expect(runtimeDeps['n8n']).toBeUndefined();
    expect(runtimeDeps['showdown']).toBeUndefined();
    expect(runtimeDeps['nodemailer']).toBeUndefined();
    expect(runtimeDeps['mysql2']).toBeUndefined();
    expect(runtimeDeps['adm-zip']).toBeUndefined();
    expect(runtimeDeps['axios']).toBe('^1.20.0');
    expect(runtimeDeps['@modelcontextprotocol/sdk']).toBe('^1.32.2');
    expect(runtimeDeps['uuid']).toBe('11.1.1');
  });

  test('package-lock.json preserves npm@10.9.9 nested peer entries required by Dockerfile.railway [PLT-145][PLT-146]', () => {
    const requiredNestedEntries = [
      'node_modules/@n8n/n8n-nodes-langchain/node_modules/better-sqlite3',
      'node_modules/@n8n/n8n-nodes-langchain/node_modules/gaxios',
      'node_modules/@n8n/n8n-nodes-langchain/node_modules/pyodide',
    ];
    for (const pkgPath of requiredNestedEntries) {
      expect(lock.packages[pkgPath]).toBeDefined();
    }
  });

  test('jws is pinned to 3.2.3 or 4.0.1 across all lockfile entries [PLT-127]', () => {
    const versions = getResolvedVersions(lock, 'jws');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['3.2.3', '4.0.1']).toContain(version);
    }
  });

  test('semver 5.x entries are pinned to 5.7.3 across lockfile entries [PLT-127]', () => {
    const v5 = getResolvedVersions(lock, 'semver').filter((v) => v.startsWith('5.'));
    expect(v5).toEqual(['5.7.3']);
  });

  test('glob 10.x/11.x entries are pinned to 10.5.0 or 11.1.0 across lockfile entries [PLT-127]', () => {
    const versions = getResolvedVersions(lock, 'glob');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(['7.2.3', '10.5.0', '11.1.0']).toContain(version);
    }
  });

  test('uuid is pinned to exact CJS-compatible 11.1.1 in package.json, overrides, package.runtime.json, and loads via CommonJS require [PLT-150]', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    expect(rootPkg.dependencies?.uuid).toBe('11.1.1');
    expect(rootPkg.overrides?.uuid).toBe('11.1.1');
    expect(runtimePkg.dependencies?.uuid).toBe('11.1.1');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const uuidMod = require('uuid');
    expect(typeof uuidMod.v4).toBe('function');
    expect(uuidMod.v4()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  test('sanitize-html is pinned to exact 2.19.0 (>=2.18.1, GHSA-c9rx-x947-fp3h) in overrides and package-lock.json [PLT-156]', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    expect(rootPkg.overrides?.['sanitize-html']).toBe('2.19.0');
    expect(getResolvedVersions(lock, 'sanitize-html')).toEqual(['2.19.0']);
  });

  test('tedious is pinned to exact 20.6.0 (>=20.4.1, GHSA-2mw9-3rwf-qwcg) in overrides and package-lock.json [PLT-154]', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    expect(rootPkg.overrides?.['tedious']).toBe('20.6.0');
    expect(getResolvedVersions(lock, 'tedious')).toEqual(['20.6.0']);
  });
});
