import path from 'node:path';
import { defineConfig } from '@playwright/test';

// One test server with its own data directory for each spec file.
const servers = [
  { name: 'projects', port: 4599 },
  { name: 'tree', port: 4600 },
  { name: 'preview', port: 4601 },
];

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  webServer: servers.map(({ name, port }) => ({
    command: `node tests/e2e/prepare.mjs ${name} && target/debug/docsreview-test-server --web-dir dist/web-http --port ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    env: {
      DOCSREVIEW_TOKEN: 'e2e',
      DOCSREVIEW_DATA_DIR: path.resolve('tests/e2e/.work', name, 'data'),
    },
  })),
});
