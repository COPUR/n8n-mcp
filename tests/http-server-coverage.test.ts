import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import net from 'net';
import { N8NDocumentationMCPServer } from '../src/mcp/server';
import { logger } from '../src/utils/logger';
import { startFixedHTTPServer, validateEnvironment, loadAuthToken } from '../src/http-server';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

function sendHttp(
  port: number,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {},
  body?: string
): Promise<{ status: number; json: any; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: {
          Connection: 'close',
          ...headers,
        },
        agent: false,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed: any = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode ?? 0, json: parsed, text: raw });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

describe('Fixed HTTP server (src/http-server.ts) comprehensive coverage', () => {
  const originalEnv = { ...process.env };
  const listenerBaseline: Record<string, Function[]> = {};
  let capturedServer: http.Server | null = null;

  beforeAll(() => {
    for (const ev of ['SIGTERM', 'SIGINT', 'uncaughtException', 'unhandledRejection']) {
      listenerBaseline[ev] = process.listeners(ev as any).slice();
    }
  });

  beforeEach(() => {
    process.env.MCP_MODE = 'http';
    delete process.env.AUTH_TOKEN_FILE;
    delete process.env.N8N_API_URL;
    delete process.env.N8N_API_KEY;
    delete process.env.BASE_URL;
    delete process.env.PUBLIC_URL;
    delete process.env.TRUST_PROXY;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    if (capturedServer && capturedServer.listening) {
      await new Promise<void>((resolve) => capturedServer!.close(() => resolve()));
    }
    capturedServer = null;
    for (const ev of ['SIGTERM', 'SIGINT', 'uncaughtException', 'unhandledRejection']) {
      const current = process.listeners(ev as any);
      for (const fn of current) {
        if (!listenerBaseline[ev].includes(fn)) {
          process.removeListener(ev as any, fn as any);
        }
      }
    }
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('loads token from file and logs default-token warnings in validateEnvironment()', () => {
    const tmpFile = path.join(os.tmpdir(), `fixed-http-token-${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, '  file-secret-token-32-chars-minimum-123  \n');
    try {
      delete process.env.AUTH_TOKEN;
      process.env.AUTH_TOKEN_FILE = tmpFile;
      expect(loadAuthToken()).toBe('file-secret-token-32-chars-minimum-123');
    } finally {
      fs.unlinkSync(tmpFile);
    }

    const warnSpy = jest.spyOn(logger, 'warn');
    delete process.env.AUTH_TOKEN_FILE;
    process.env.AUTH_TOKEN = 'REPLACE_THIS_AUTH_TOKEN_32_CHARS_MIN_abcdefgh';
    process.env.MCP_MODE = 'http';
    validateEnvironment();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Using default AUTH_TOKEN'));
  });

  it('handles all routes, Bearer auth branches, JSON-RPC methods, errors, and shutdown lifecycle', async () => {
    const port = await getFreePort();
    const defaultToken = 'REPLACE_THIS_AUTH_TOKEN_32_CHARS_MIN_abcdefgh';
    process.env.PORT = String(port);
    process.env.HOST = '127.0.0.1';
    process.env.TRUST_PROXY = '1';
    process.env.AUTH_TOKEN = defaultToken;
    process.env.MCP_MODE = 'http';

    const origListen = http.Server.prototype.listen;
    jest.spyOn(http.Server.prototype, 'listen').mockImplementation(function (
      this: http.Server,
      ...args: any[]
    ) {
      capturedServer = this;
      return origListen.apply(this, args as any);
    });

    const intervalSpy = jest.spyOn(global, 'setInterval').mockImplementation((fn: any) => {
      fn();
      return { unref: () => {} } as any;
    });
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as any);
    const execSpy = jest
      .spyOn(N8NDocumentationMCPServer.prototype, 'executeTool')
      .mockResolvedValueOnce({ essential: true })
      .mockRejectedValueOnce(new Error('test-tools failure'))
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('tool call failure'));

    await startFixedHTTPServer();
    await new Promise((r) => setTimeout(r, 30));

    expect(intervalSpy).toHaveBeenCalled();
    expect(capturedServer).not.toBeNull();

    // GET & OPTIONS routes
    expect((await sendHttp(port, 'OPTIONS', '/mcp')).status).toBe(204);
    const rootRes = await sendHttp(port, 'GET', '/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.json.authentication.type).toBe('Bearer Token');

    const healthRes = await sendHttp(port, 'GET', '/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.json.mode).toBe('http-fixed');

    const versionRes = await sendHttp(port, 'GET', '/version');
    expect(versionRes.status).toBe(200);
    expect(Array.isArray(versionRes.json.tools)).toBe(true);

    const ttOk = await sendHttp(port, 'GET', '/test-tools');
    expect(ttOk.status).toBe(200);
    expect(ttOk.json.status).toBe('ok');

    const ttErr = await sendHttp(port, 'GET', '/test-tools');
    expect(ttErr.status).toBe(200);
    expect(ttErr.json.status).toBe('error');

    const mcpInfo = await sendHttp(port, 'GET', '/mcp');
    expect(mcpInfo.status).toBe(200);

    const notFound = await sendHttp(port, 'GET', '/does-not-exist');
    expect(notFound.status).toBe(404);

    // POST /mcp auth checks
    expect((await sendHttp(port, 'POST', '/mcp', {}, '{}')).status).toBe(401);
    expect((await sendHttp(port, 'POST', '/mcp', { Authorization: 'Basic abc' }, '{}')).status).toBe(401);
    expect((await sendHttp(port, 'POST', '/mcp', { Authorization: 'Bearer wrong' }, '{}')).status).toBe(401);

    const authHeaders = { Authorization: `Bearer ${defaultToken}` };

    // initialize
    const initRes = await sendHttp(
      port,
      'POST',
      '/mcp',
      authHeaders,
      JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1 })
    );
    expect(initRes.status).toBe(200);
    expect(initRes.json.result.serverInfo.name).toBe('n8n-documentation-mcp');

    // tools/list without & with n8n API configured
    const listPlain = await sendHttp(
      port,
      'POST',
      '/mcp',
      authHeaders,
      JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 2 })
    );
    expect(listPlain.status).toBe(200);
    const baseCount = listPlain.json.result.tools.length;

    process.env.N8N_API_URL = 'https://n8n.example.com';
    process.env.N8N_API_KEY = 'dummy-key';
    const listMgmt = await sendHttp(
      port,
      'POST',
      '/mcp',
      authHeaders,
      JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 3 })
    );
    expect(listMgmt.status).toBe(200);
    expect(listMgmt.json.result.tools.length).toBeGreaterThanOrEqual(baseCount);

    // tools/call ok + error
    const callOk = await sendHttp(
      port,
      'POST',
      '/mcp',
      authHeaders,
      JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 't1', arguments: {} }, id: 4 })
    );
    expect(callOk.status).toBe(200);
    expect(callOk.json.result.content[0].text).toContain('"ok": true');

    const callErr = await sendHttp(
      port,
      'POST',
      '/mcp',
      authHeaders,
      JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 't2' }, id: 5 })
    );
    expect(callErr.status).toBe(200);
    expect(callErr.json.error.code).toBe(-32603);
    expect(execSpy).toHaveBeenCalledTimes(4);

    // unknown method & parse error
    const unknownRes = await sendHttp(
      port,
      'POST',
      '/mcp',
      authHeaders,
      JSON.stringify({ jsonrpc: '2.0', method: 'nope/method', id: 6 })
    );
    expect(unknownRes.json.error.code).toBe(-32601);

    const parseErr = await sendHttp(port, 'POST', '/mcp', authHeaders, '{invalid-json');
    expect(parseErr.status).toBe(400);
    expect(parseErr.json.error.code).toBe(-32700);

    // Server error events & graceful shutdown signal handlers
    capturedServer!.emit('error', Object.assign(new Error('in use'), { code: 'EADDRINUSE' }));
    capturedServer!.emit('error', new Error('unexpected error'));
    expect(exitSpy).toHaveBeenCalledWith(1);

    const origSetTimeout = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation((fn: any, ms?: number) => {
      if (ms === 10000) {
        return { unref: () => {} } as any;
      }
      return origSetTimeout(fn, ms);
    });

    const newSigterm = process
      .listeners('SIGTERM')
      .find((fn) => !listenerBaseline['SIGTERM'].includes(fn));
    expect(newSigterm).toBeDefined();
    await newSigterm!('SIGTERM' as any);
    await new Promise((r) => origSetTimeout(r, 30));
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('exercises PUBLIC_URL startup log branch and shuts down cleanly', async () => {
    const port = await getFreePort();
    process.env.PORT = String(port);
    process.env.HOST = '127.0.0.1';
    process.env.PUBLIC_URL = 'https://fixed.example.com';
    process.env.AUTH_TOKEN = 'valid-fixed-token-at-least-32-characters';

    const origListen = http.Server.prototype.listen;
    jest.spyOn(http.Server.prototype, 'listen').mockImplementation(function (
      this: http.Server,
      ...args: any[]
    ) {
      capturedServer = this;
      return origListen.apply(this, args as any);
    });
    jest.spyOn(global, 'setInterval').mockImplementation((fn: any) => {
      fn();
      return { unref: () => {} } as any;
    });
    const origSetTimeout = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation((fn: any, ms?: number) => {
      if (ms === 10000) {
        return { unref: () => {} } as any;
      }
      return origSetTimeout(fn, ms);
    });
    jest.spyOn(process, 'exit').mockImplementation((() => undefined) as any);

    await startFixedHTTPServer();
    await new Promise((r) => origSetTimeout(r, 200));

    expect((await sendHttp(port, 'GET', '/health')).status).toBe(200);

    const newSigterm = process
      .listeners('SIGTERM')
      .find((fn) => !listenerBaseline['SIGTERM'].includes(fn));
    if (newSigterm) {
      await newSigterm('SIGTERM' as any);
      await new Promise((r) => origSetTimeout(r, 30));
    }
  });
});
