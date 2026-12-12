import express from 'express';
import { N8NMCPEngine } from '../src/mcp-engine';
import DefaultEngine from '../src/mcp-engine';
import { SingleSessionHTTPServer } from '../src/http-server-single-session';

describe('N8NMCPEngine', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.AUTH_TOKEN = 'test-token-with-sufficient-length-32chars';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('exports N8NMCPEngine as both named and default export and sets LOG_LEVEL option', () => {
    expect(DefaultEngine).toBe(N8NMCPEngine);
    const engine = new N8NMCPEngine({ logLevel: 'error' });
    expect(process.env.LOG_LEVEL).toBe('error');
    expect(engine.getSessionInfo()).toEqual({ active: false });
  });

  it('delegates processRequest to server.handleRequest with skipAuth: true even without Authorization header', async () => {
    const engine = new N8NMCPEngine();
    const handleSpy = jest
      .spyOn(SingleSessionHTTPServer.prototype, 'handleRequest')
      .mockResolvedValue(undefined);

    const req = { headers: {}, method: 'POST', path: '/api/mcp' } as unknown as express.Request;
    const res = {} as express.Response;

    await engine.processRequest(req, res);

    expect(handleSpy).toHaveBeenCalledTimes(1);
    expect(handleSpy).toHaveBeenCalledWith(req, res, { skipAuth: true });
  });

  it('rethrows errors thrown by server.handleRequest in processRequest', async () => {
    const engine = new N8NMCPEngine();
    jest
      .spyOn(SingleSessionHTTPServer.prototype, 'handleRequest')
      .mockRejectedValue(new Error('transport boom'));

    const req = {} as express.Request;
    const res = {} as express.Response;

    await expect(engine.processRequest(req, res)).rejects.toThrow('transport boom');
  });

  it('returns healthy status from healthCheck and delegates getSessionInfo/start/shutdown', async () => {
    const engine = new N8NMCPEngine();
    const sessionSpy = jest
      .spyOn(SingleSessionHTTPServer.prototype, 'getSessionInfo')
      .mockReturnValue({ active: true, sessionId: 'single-session', age: 5 });
    const startSpy = jest
      .spyOn(SingleSessionHTTPServer.prototype, 'start')
      .mockResolvedValue(undefined);
    const shutdownSpy = jest
      .spyOn(SingleSessionHTTPServer.prototype, 'shutdown')
      .mockResolvedValue(undefined);

    const health = await engine.healthCheck();
    expect(health.status).toBe('healthy');
    expect(health.sessionActive).toBe(true);
    expect(health.version).toBe('2.3.2');
    expect(health.memoryUsage.unit).toBe('MB');

    expect(engine.getSessionInfo()).toEqual({ active: true, sessionId: 'single-session', age: 5 });
    expect(sessionSpy).toHaveBeenCalled();

    await engine.start();
    expect(startSpy).toHaveBeenCalledTimes(1);

    await engine.shutdown();
    expect(shutdownSpy).toHaveBeenCalledTimes(1);
  });

  it('returns unhealthy status when healthCheck fails', async () => {
    const engine = new N8NMCPEngine();
    jest
      .spyOn(SingleSessionHTTPServer.prototype, 'getSessionInfo')
      .mockImplementation(() => {
        throw new Error('session probe failed');
      });

    const health = await engine.healthCheck();
    expect(health).toEqual({
      status: 'unhealthy',
      uptime: 0,
      sessionActive: false,
      memoryUsage: { used: 0, total: 0, unit: 'MB' },
      version: '2.3.2',
    });
  });
});
