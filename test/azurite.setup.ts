import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';
import path from 'node:path';

export const AZURITE_PORT = 10_010;

const waitForPort = (port: number, timeoutMs: number) =>
  new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const attempt = () => {
      const socket = createConnection({ host: '127.0.0.1', port }, () => {
        socket.end();
        resolve();
      });
      socket.on('error', () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`Azurite did not start on port ${port}`));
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
    [bin, '--blobHost', '127.0.0.1', '--blobPort', String(AZURITE_PORT), '--inMemoryPersistence', '--skipApiVersionCheck', '--silent', '--loose'],
    { stdio: 'ignore' }
  );
  await waitForPort(AZURITE_PORT, 30_000);
}

export async function teardown() {
  azurite?.kill();
}
