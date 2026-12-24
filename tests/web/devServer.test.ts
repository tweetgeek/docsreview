import path from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');

describe('the development server of the UI', () => {
  let server: ViteDevServer | null = null;

  afterEach(async () => {
    await server?.close();
  });

  it('serves the module api.ts itself instead of forwarding it to a backend', { timeout: 60_000 }, async () => {
    server = await createServer({
      configFile: path.join(ROOT, 'vite.config.ts'),
      root: path.join(ROOT, 'src/web'),
      logLevel: 'silent',
      server: { port: 0 },
      optimizeDeps: { noDiscovery: true },
    });
    await server.listen();
    const address = server.resolvedUrls?.local[0];

    const response = await fetch(new URL('api.ts', address));

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('createTauriTransport');
  });
});
