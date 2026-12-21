const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createShutdownHandler } = require('../src/index');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

describe('graceful shutdown handler', () => {
  test('closes idle connections, waits for server.close, ends DB pool, and exits 0', async () => {
    const events = [];
    const fakeServer = {
      closeIdleConnections() {
        events.push('closeIdleConnections');
      },
      close(cb) {
        events.push('server.close');
        setImmediate(cb);
      },
    };
    const fakePool = {
      async end() {
        events.push('pool.end');
      },
    };
    let exitCode = null;

    const shutdown = createShutdownHandler({
      getServer: () => fakeServer,
      pool: fakePool,
      log: (msg) => events.push(msg),
      exit: (code) => {
        exitCode = code;
        events.push(`exit:${code}`);
      },
    });

    await Promise.all([shutdown('SIGTERM'), shutdown('SIGTERM')]);

    assert.equal(exitCode, 0);
    assert.deepEqual(events, [
      'Received SIGTERM, shutting down gracefully...',
      'closeIdleConnections',
      'server.close',
      'pool.end',
      'exit:0',
    ]);
  });

  test('exits 0 via fallback timer if server.close hangs', async () => {
    let exitCode = null;
    const exitPromise = new Promise((resolve) => {
      const shutdown = createShutdownHandler({
        getServer: () => ({ close() {} }),
        pool: { async end() {} },
        log: () => {},
        timeoutMs: 30,
        exit: (code) => {
          exitCode = code;
          resolve();
        },
      });
      shutdown('SIGTERM');
    });

    await exitPromise;
    assert.equal(exitCode, 0);
  });

  test('real server entrypoint exits with code 0 when SIGTERM is emitted', async () => {
    const port = await findFreePort();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quotebrace-shutdown-'));
    const repoRoot = path.resolve(__dirname, '..', '..');
    const dbShim = path.join(repoRoot, 'e2e', 'database.js');
    const entry = path.join(repoRoot, 'server', 'src', 'index.js');

    // Use an inline wrapper so we can deliver a real in-process SIGTERM event
    // cross-platform (Windows child.kill('SIGTERM') calls TerminateProcess).
    const wrapper = `
      require(${JSON.stringify(dbShim)});
      process.stdin.on('data', (chunk) => {
        if (chunk.toString().includes('STOP')) process.emit('SIGTERM');
      });
      const { start } = require(${JSON.stringify(entry)});
      start().catch((err) => { console.error(err); process.exit(1); });
    `;

    const env = {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      SESSION_SECRET: 'test-secret-for-graceful-shutdown-check-1234',
      SEED_USERNAME: 'shutdownowner',
      SEED_PASSWORD: 'shutdownpassword123',
      NODE_ENV: 'test',
    };
    delete env.DATABASE_URL;
    delete env.GEMINI_API_KEY;

    const child = spawn(process.execPath, ['-e', wrapper], {
      cwd: repoRoot,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    const exitPromise = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (code, signal) => resolve({ code, signal }));
    });

    // Wait for server to be ready and serve an HTTP request (creating a keep-alive socket)
    const deadline = Date.now() + 15000;
    let healthy = false;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // retry until listening
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(healthy, `Server never became healthy. stdout=${stdout}\nstderr=${stderr}`);

    child.stdin.write('STOP\n');
    const result = await exitPromise;
    fs.rmSync(dataDir, { recursive: true, force: true });

    assert.equal(result.code, 0, `Expected exit code 0, got code=${result.code} signal=${result.signal}\nstdout=${stdout}\nstderr=${stderr}`);
    assert.match(stdout, /Received SIGTERM, shutting down gracefully/);
  });
});
