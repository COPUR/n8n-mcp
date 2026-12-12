import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import net from 'net';
import express from 'express';
import { SingleSessionHTTPServer } from '../src/http-server-single-session';
import { N8NDocumentationMCPServer } from '../src/mcp/server';
import { logger } from '../src/utils/logger';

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

function createMockReq(headers: Record<string, string> = {}, omitGet = false): express.Request {
  const req: any = {
    headers,
    method: 'POST',
    path: '/mcp',
    ip: '127.0.0.1',
    body: { jsonrpc: '2.0', method: 'tools/list', id: 1 },
  };
  if (!omitGet) {
    req.get = (name: string) => headers[name.toLowerCase()];
  }
  return req as express.Request;
}

function createMockRes(): express.Response & { statusCode: number; body: any } {
  const res: any = {
    statusCode: 200,
    headersSent: false,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      this.headersSent = true;
      return this;
    },
    setHeader() {
      return this;
    },
    on() {
      return this;
    },
  };
  return res;
}

describe('SingleSessionHTTPServer comprehensive coverage', () => {
  const originalEnv = { ...process.env };
  const validToken = 'valid-token-at-least-32-characters-long';

  beforeEach(() => {
    process.env.AUTH_TOKEN = validToken;
    delete process.env.AUTH_TOKEN_FILE;
    process.env.MCP_MODE = 'http';
    delete process.env.TRUST_PROXY;
    delete process.env.BASE_URL;
    delete process.env.PUBLIC_URL;
    delete process.env.PORT;
    delete process.env.HOST;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  describe('environment & token loading', () => {
    it('loads AUTH_TOKEN from AUTH_TOKEN_FILE and rejects missing token or unreadable file', () => {
      const tmpFile = path.join(os.tmpdir(), `n8n-mcp-token-${Date.now()}.txt`);
      fs.writeFileSync(tmpFile, `  ${validToken}  \n`);
      try {
        delete process.env.AUTH_TOKEN;
        process.env.AUTH_TOKEN_FILE = tmpFile;
        const srv = new SingleSessionHTTPServer();
        expect(srv.getSessionInfo()).toEqual({ active: false });
      } finally {
        fs.unlinkSync(tmpFile);
      }

      process.env.AUTH_TOKEN_FILE = path.join(os.tmpdir(), 'does-not-exist-token-file.txt');
      expect(() => new SingleSessionHTTPServer()).toThrow(/No authentication token found/);

      delete process.env.AUTH_TOKEN_FILE;
      process.env.AUTH_TOKEN = '   ';
      expect(() => new SingleSessionHTTPServer()).toThrow(/No authentication token found/);
    });

    it('logs security warning when using default AUTH_TOKEN in http mode', () => {
      const warnSpy = jest.spyOn(logger, 'warn');
      process.env.AUTH_TOKEN = 'REPLACE_THIS_AUTH_TOKEN_32_CHARS_MIN_abcdefgh';
      process.env.MCP_MODE = 'http';
      new SingleSessionHTTPServer();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Using default AUTH_TOKEN')
      );
    });
  });

  describe('authenticateRequest and handleRequest paths', () => {
    it('rejects missing header, non-Bearer scheme, and bad token, and handles req without get()', async () => {
      const srv = new SingleSessionHTTPServer();
      try {
        const resMissing = createMockRes();
        await srv.handleRequest(createMockReq({}, true), resMissing);
        expect(resMissing.statusCode).toBe(401);
        expect(resMissing.body.error.code).toBe(-32001);

        const resNonBearer = createMockRes();
        await srv.handleRequest(
          createMockReq({ authorization: 'Basic dXNlcjpwYXNz', 'user-agent': 'ua-fallback' }, true),
          resNonBearer
        );
        expect(resNonBearer.statusCode).toBe(401);
        expect(resNonBearer.body.error.code).toBe(-32001);

        const resBad = createMockRes();
        await srv.handleRequest(createMockReq({ authorization: 'Bearer wrong-secret' }), resBad);
        expect(resBad.statusCode).toBe(401);
      } finally {
        await srv.shutdown();
      }
    });

    it('accepts valid Bearer token with extra spaces and supports skipAuth: true', async () => {
      const srv = new SingleSessionHTTPServer();
      jest.spyOn(N8NDocumentationMCPServer.prototype, 'connect').mockResolvedValue(undefined);
      const transportSpy = jest
        .spyOn(
          require('@modelcontextprotocol/sdk/server/streamableHttp.js').StreamableHTTPServerTransport
            .prototype,
          'handleRequest'
        )
        .mockResolvedValue(undefined);

      try {
        const resValid = createMockRes();
        await srv.handleRequest(
          createMockReq({ authorization: `Bearer   ${validToken}  ` }),
          resValid
        );
        expect(resValid.statusCode).toBe(200);
        expect(transportSpy).toHaveBeenCalledTimes(1);

        const resSkip = createMockRes();
        await srv.handleRequest(createMockReq({}), resSkip, { skipAuth: true });
        expect(resSkip.statusCode).toBe(200);
        expect(transportSpy).toHaveBeenCalledTimes(2);
      } finally {
        await srv.shutdown();
      }
    });

    it('resets expired session (even if old close fails), catches transport errors (dev vs prod), and propagates resetSession errors', async () => {
      const srv = new SingleSessionHTTPServer();
      jest.spyOn(N8NDocumentationMCPServer.prototype, 'connect').mockResolvedValue(undefined);
      const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
      const closeSpy = jest
        .spyOn(StreamableHTTPServerTransport.prototype, 'close')
        .mockRejectedValueOnce(new Error('close failure'))
        .mockResolvedValue(undefined);
      const transportHandleSpy = jest
        .spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest')
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('dev transport failure'))
        .mockRejectedValueOnce(new Error('prod transport failure'));

      try {
        // First request creates session
        await srv.handleRequest(createMockReq({ authorization: `Bearer ${validToken}` }), createMockRes());
        // Force expiry via private field
        (srv as any).session.lastAccess = new Date(Date.now() - 31 * 60 * 1000);

        // Second request hits expired session reset (close throws warn) + dev 500 error
        process.env.NODE_ENV = 'development';
        const resDev = createMockRes();
        await srv.handleRequest(createMockReq({ authorization: `Bearer ${validToken}` }), resDev);
        expect(closeSpy).toHaveBeenCalled();
        expect(resDev.statusCode).toBe(500);
        expect(resDev.body.error.data).toBe('dev transport failure');

        // Third request hits prod 500 error (data undefined)
        process.env.NODE_ENV = 'production';
        const resProd = createMockRes();
        await srv.handleRequest(createMockReq({ authorization: `Bearer ${validToken}` }), resProd);
        expect(resProd.statusCode).toBe(500);
        expect(resProd.body.error.data).toBeUndefined();
        expect(transportHandleSpy).toHaveBeenCalledTimes(3);

        // Fourth: shutdown calls close cleanly, then force resetSession failure
        await srv.shutdown();
        jest.spyOn(N8NDocumentationMCPServer.prototype, 'connect').mockRejectedValueOnce(new Error('connect boom'));
        const resInitErr = createMockRes();
        await srv.handleRequest(createMockReq({ authorization: `Bearer ${validToken}` }), resInitErr);
        expect(resInitErr.statusCode).toBe(500);
      } finally {
        await srv.shutdown();
      }
    });
  });

  describe('HTTP server start(), routes, error handlers, and shutdown()', () => {
    it('serves GET /, /health, /mcp, OPTIONS, POST /mcp auth, 404, default-token timer, and server error events', async () => {
      const port = await getFreePort();
      process.env.PORT = String(port);
      process.env.HOST = '127.0.0.1';
      process.env.TRUST_PROXY = '1';
      process.env.AUTH_TOKEN = 'REPLACE_THIS_AUTH_TOKEN_32_CHARS_MIN_abcdefgh';
      process.env.MCP_MODE = 'http';

      const intervalSpy = jest.spyOn(global, 'setInterval').mockImplementation((fn: any) => {
        fn();
        return { unref: () => {} } as any;
      });
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as any);

      const srv = new SingleSessionHTTPServer();
      await srv.start();
      // Wait briefly for app.listen callback
      await new Promise((r) => setTimeout(r, 30));

      try {
        expect(intervalSpy).toHaveBeenCalled();

        const optRes = await sendHttp(port, 'OPTIONS', '/mcp');
        expect(optRes.status).toBe(204);

        const rootRes = await sendHttp(port, 'GET', '/');
        expect(rootRes.status).toBe(200);
        expect(rootRes.json.authentication.type).toBe('Bearer Token');

        const healthRes = await sendHttp(port, 'GET', '/health');
        expect(healthRes.status).toBe(200);
        expect(healthRes.json.mode).toBe('single-session');

        const infoRes = await sendHttp(port, 'GET', '/mcp');
        expect(infoRes.status).toBe(200);
        expect(infoRes.json.endpoints.mcp.path).toBe('/mcp');

        const unauthRes = await sendHttp(port, 'POST', '/mcp', {}, '{}');
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.json.error.code).toBe(-32001);

        const notFoundRes = await sendHttp(port, 'GET', '/unknown-route');
        expect(notFoundRes.status).toBe(404);

        const expressSrv = (srv as any).expressServer;
        expressSrv.emit('error', Object.assign(new Error('addr in use'), { code: 'EADDRINUSE' }));
        expressSrv.emit('error', new Error('generic server error'));
        expect(exitSpy).toHaveBeenCalledWith(1);
      } finally {
        await srv.shutdown();
      }
    });

    it('logs configured PUBLIC_URL branch on start()', async () => {
      const port = await getFreePort();
      process.env.PORT = String(port);
      process.env.HOST = '127.0.0.1';
      process.env.PUBLIC_URL = 'https://mcp.example.com';

      const srv = new SingleSessionHTTPServer();
      await srv.start();
      await new Promise((r) => setTimeout(r, 30));
      try {
        const healthRes = await sendHttp(port, 'GET', '/health');
        expect(healthRes.status).toBe(200);
      } finally {
        await srv.shutdown();
      }
    });
  });
});
