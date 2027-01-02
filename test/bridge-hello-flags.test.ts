import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';

type Options = ConstructorParameters<typeof DeskBridge>[0];
const open: { close(): unknown }[] = [];
afterEach(async () => { for (const item of open.splice(0).reverse()) await item.close(); });

const shared = { id: 'share', name: 'Receipts', path: join(tmpdir(), 'Receipts'), workspaceId: '1:2' };
const always = ['protocol', 'fleetReadPage', 'desk', 'device', 'folders'];
/** Every optional feature a PC can offer. The phone hides a feature whose flag is missing and shows no error, so add new flags here too. */
const flags = ['chatSync', 'pcModels', 'settingsApprovals', 'fleetDecide', 'pullRequests', 'fleetLead', 'fleetLeadPicks', 'fleetLeadStart',
  'fleetLeadSteer', 'fleetLeadUpdate', 'fleetLeadPicture', 'fileReview', 'fleetLeadTimeline'];

async function hello(features: object, options: Partial<Options> = {}, approveSettings = false) {
  const key = generateKeyPair();
  const host = { name: () => 'PC', version: () => '1', ...features } as unknown as Options['host'];
  const bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => [], save: async () => undefined,
    config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, approveSettings, port: 0, folders: [shared] },
    fixtureLeadTimeline: options.reviewFiles && { deviceKey: key.publicKey.toString('base64url'), folderId: shared.id, workspaceId: shared.workspaceId, current: () => undefined },
    ...options });
  open.push(bridge);
  await bridge.start();
  const offer = decodeQr(bridge.createOffer().qr);
  const phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: key, pair: { id: offer.pairing, code: offer.code } });
  open.push(phone);
  await phone.connect();
  return phone.request<Record<string, unknown>>('hello', { protocol: 1 });
}

it('tells the phone about every feature this PC offers', async () => {
  const yes = () => true;
  const answer = await hello({ chats: {}, models: {}, settings: {}, pulls: {}, decideFleet: yes, hasLead: yes, canStartLead: yes, canSteerLead: yes, canUpdateLead: yes, canLookLead: yes },
    { reviewFiles: {} as Options['reviewFiles'] }, true);
  expect(Object.keys(answer).sort()).toEqual([...always, ...flags].sort());
  for (const flag of flags) expect(answer[flag], flag).toBe(true);
});

it('names no feature that this PC lacks', async () => {
  expect(Object.keys(await hello({})).sort()).toEqual([...always].sort());
});
