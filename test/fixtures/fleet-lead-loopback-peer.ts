import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PhoneHost, type HostDeps } from '../../src/main/bridge/host';
import { generateKeyPair } from '../../src/main/bridge/noise';
import { defaultBridgeConfig, DeskBridge, deviceId } from '../../src/main/bridge/server';
import { createLeadCoordinator, proposeLeadAttempt } from '../../src/main/fleet/lead-coordinator';
import { createLeadRun, reduceLeadRun } from '../../src/main/fleet/lead-reducer';

// A child-only protocol for disposable interop tests. The start line carries only a synthetic public key.
async function* input() {
  let line = '', remaining = 2048;
  for await (const chunk of process.stdin) {
    for (const byte of chunk as Buffer) {
      if (--remaining < 0) throw new Error('Input limit');
      if (byte === 10) {
        yield line.endsWith('\r') ? line.slice(0, -1) : line;
        line = '';
      } else {
        if (line.length === 160 || (byte !== 13 && (byte < 32 || byte > 126))) throw new Error('Invalid line');
        line += String.fromCharCode(byte);
      }
    }
  }
  if (line) throw new Error('Incomplete line');
}

function emit(value: object) { process.stdout.write(JSON.stringify(value) + '\n'); }

async function serve() {
  if (process.stdin.isTTY) throw new Error('Test stdin required');
  const lines = input();
  const first = await lines.next();
  const start = /^orbit-peer\/1 (selected|ordinary) ([A-Za-z0-9_-]{43})$/.exec(first.value ?? '');
  if (!start) throw new Error('Invalid start');
  const [, mode, publicKey] = start;
  const phoneKey = Buffer.from(publicKey, 'base64url');
  if (phoneKey.length !== 32 || phoneKey.toString('base64url') !== publicKey) throw new Error('Invalid public key');

  // The synthetic folder is only a label for the projection; nothing in it is read or created.
  const folder = { id: 'interop-fixture', name: 'TimelineFixture', path: join(tmpdir(), 'TimelineFixture'), workspaceId: '2:3' };
  const job = { job: 'loopback-interop', revision: 1 };
  const draft = createLeadRun({ ...job, now: 10, deadline: 900, plan: {
    goal: 'Review sample pages', folder: folder.path, parallel: 2, turns: 4, minutes: 6,
    tasks: [{ name: 'Read overview', scope: 'overview', after: [] }, { name: 'Read reference', scope: 'reference', after: [] }],
  } });
  if (!draft) throw new Error('Invalid synthetic plan');
  const initial = createLeadCoordinator(reduceLeadRun(draft, { ...job, now: 11, type: 'approve-plan' }), 30,
    [{ id: 'overview', capMicros: 15 }, { id: 'reference', capMicros: 15 }]);
  if (!initial) throw new Error('Invalid synthetic coordinator');
  const advance = proposeLeadAttempt(initial, { ...job, task: 1, attempt: 1, attemptId: 'sample-first', now: 12, quoteMicros: 3 });
  if (advance.status !== 'reserved') throw new Error('Invalid synthetic reservation');

  let snapshot: Readonly<{ coordinator: typeof initial; waitForRead?: () => Promise<void> }> = Object.freeze({ coordinator: initial });
  let armed = false;
  let release: (() => void) | undefined;
  let fallbackReads = 0, writes = 0;
  const legacyList = () => { fallbackReads++; return []; };
  const refuse = (): never => { writes++; throw new Error('Fixture host has no write operations'); };
  const refuseAsync = async () => refuse();
  const host: HostDeps = {
    name: () => 'Timeline fixture', version: () => '0.3.0', threads: legacyList, busy: () => false, allows: () => false,
    create: refuseAsync, send: refuseAsync, act: refuseAsync, decide: refuseAsync, stop: refuse, publish: refuse,
    fleet: { tasks: legacyList, start: refuseAsync, startShared: refuseAsync, control: refuse,
      steer: refuse, answer: refuse },
  };
  const identity = generateKeyPair();
  const server = new DeskBridge({
    identity, host: new PhoneHost(host), bind: '127.0.0.1', addresses: () => [], save: async () => {},
    config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, port: 0, folders: [folder],
      devices: [{ id: deviceId(phoneKey), name: 'Interop fixture', key: publicKey, added: 1 }] },
    ...(mode === 'selected' ? { fixtureLeadTimeline: Object.freeze({
      deviceKey: publicKey, folderId: folder.id, workspaceId: folder.workspaceId, current: () => snapshot,
    }) } : {}),
  });

  try {
    await server.start();
    if (!server.port) throw new Error('Test listener missing');
    emit({ event: 'listening', port: server.port, deskPublicKey: identity.publicKey.toString('base64url') });
    for await (const command of lines) {
      if (command === 'inspect') emit({ event: 'counts', fallbackReads, writes });
      else if (command === 'next' && mode === 'selected' && !armed && snapshot.coordinator === initial) {
        snapshot = Object.freeze({ coordinator: advance.state });
        emit({ event: 'advanced' });
      } else if (command === 'arm-read' && mode === 'selected' && !armed) {
        armed = true;
        let heldOnce = false;
        snapshot = Object.freeze({ coordinator: snapshot.coordinator, waitForRead: async () => {
          if (heldOnce) return;
          heldOnce = true;
          await new Promise<void>(done => { release = done; emit({ event: 'at-read-barrier' }); });
        } });
        emit({ event: 'armed' });
      } else if (command === 'invalidate-read' && mode === 'selected' && release) {
        // Only the sharing epoch changes. The selected object, authenticated client and request are unchanged.
        await server.update({ fleetAccess: false });
        await server.update({ fleetAccess: true });
        release();
        release = undefined;
        emit({ event: 'invalidated' });
      } else {
        throw new Error('Unknown or out-of-order command');
      }
    }
  } finally {
    release?.();
    await server.close();
  }
}

// EOF closes the owned fixture. The hard deadline also closes it if its parent forgets to close stdin.
const deadline = setTimeout(() => process.stdin.destroy(), 90_000).unref();
try { await serve(); }
catch {
  process.stderr.write('Fleet timeline test peer failed.\n');
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  process.stdin.destroy();
}
