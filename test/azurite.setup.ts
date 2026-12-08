import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';
import path from 'node:path';

export const AZURITE_PORT = 10_010;

// A cold start can be slow where antivirus scans node_modules on first load.
const STARTUP_TIMEOUT_MS = 120_000;

const waitForPort = (port: number, timeoutMs: number, child: ChildProcess) =>
  new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let exitCode: number | null | undefined;
    child.once('exit', (code) => {
      exitCode = code;
    });
    const attempt = () => {
      const socket = createConnection({ host: '127.0.0.1', port }, () => {
        socket.end();
        resolve();
      });
      socket.on('error', () => {
        socket.destroy();
        if (exitCode !== undefined) reject(new Error(`Azurite exited with code ${exitCode} before listening on port ${port}`));
        else if (Date.now() > deadline) reject(new Error(`Azurite did not start on port ${port} within ${timeoutMs / 1000}s`));
        else setTimeout(attempt, 200);
      });
    };
    attempt();
  });

let azurite: ChildProcess | undefined;

export async function setup() {
  const bin = path.join(__dirname, '..', 'node_modules', 'azurite', 'dist', 'src', 'blob', 'main.js');
  azurite = spawn(
    process.execPath,
    [
      bin,
      '--blobHost',
      '127.0.0.1',
      '--blobPort',
      String(AZURITE_PORT),
      '--inMemoryPersistence',
      '--skipApiVersionCheck',
      '--disableTelemetry',
      '--silent',
      '--loose',
    ],
    { stdio: 'ignore' }
  );
  await waitForPort(AZURITE_PORT, STARTUP_TIMEOUT_MS, azurite);
}

export async function teardown() {
  azurite?.kill();
}
