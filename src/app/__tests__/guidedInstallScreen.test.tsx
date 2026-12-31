import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { NativeModules, Platform, Text, TextInput } from 'react-native';
import { PairingScreen, usePairing } from '../PairingScreen';
import { pairingStatus, resetPairingClient } from '../../core/pairingClient';
import { deviceBridge } from '../../core/nativeBridge';

jest.mock('../../components/PairScanner', () => ({ PairScanner: () => null }));

const platform = Platform.OS;
const ws = globalThis.WebSocket;
const host = 'vps.example.org';
const fingerprint = 'SHA256:' + 'A'.repeat(43);
const password = 'transient-password';
const plan = { session: 'one-time', driver: 'install', mode: 'fresh', distro: 'ubuntu', memory: 4000, disk: 30000 };
const ssh = { available: true, probe: jest.fn(), inspect: jest.fn(), apply: jest.fn(), close: jest.fn() };
const bridge = jest.mocked(deviceBridge);
let tree: ReactTestRenderer.ReactTestRenderer;
const sockets: PairSocket[] = [];
class PairSocket {
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  onmessage?: (event: { data: string }) => void;
  constructor(public url: string) { sockets.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
}

function Screen({ address }: { address: string }) {
  return <PairingScreen serverUrl={address} onUrlChange={jest.fn()} pairing={usePairing()} onClose={jest.fn()} />;
}

async function mount(address = '') {
  await act(async () => { tree = ReactTestRenderer.create(<Screen address={address} />); });
}

function button(label: string) {
  return tree.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
}

function texts() {
  return tree.root.findAllByType(Text).map(node => [node.props.children].flat(Infinity).join('')).join('\n');
}

async function press(label: string) {
  await act(async () => { button(label).props.onPress(); });
}

function field(label: string) {
  return tree.root.findAllByType(TextInput).find(n => n.props.accessibilityLabel === label)!;
}

async function fill(label: string, value: string) {
  await act(async () => { field(label).props.onChangeText(value); });
}

beforeEach(() => {
  jest.clearAllMocks();
  (Platform as { OS: string }).OS = 'android';
  (globalThis as Record<string, unknown>).WebSocket = PairSocket;
  sockets.length = 0;
  NativeModules.EasySsh = ssh;
  ssh.available = true;
  ssh.probe.mockResolvedValue({ fingerprint, algorithm: 'ecdsa-sha2-nistp256' });
  ssh.inspect.mockResolvedValue(plan);
  ssh.apply.mockResolvedValue({ url: 'https://' + host + '/pair#0123ABCD' });
  ssh.close.mockResolvedValue(undefined);
  bridge.prefsGetAll.mockResolvedValue({});
  bridge.adoptCredentials.mockResolvedValue(true);
});

afterEach(async () => {
  await act(async () => tree?.unmount());
  resetPairingClient();
  delete NativeModules.EasySsh;
  (globalThis as Record<string, unknown>).WebSocket = ws;
  (Platform as { OS: string }).OS = platform;
});

async function enterAccess() {
  await mount();
  await press('Install on my VPS');
  await fill('Server address', host);
  await press('Read server fingerprint');
  expect(ssh.probe).toHaveBeenCalledWith({ host, user: 'root', port: 22 });
  expect(field('SSH password')).toBeUndefined();
  expect(texts()).toContain(fingerprint);
  await press('The fingerprints match');
  expect(field('SSH password').props.secureTextEntry).toBe(true);
  await fill('SSH password', password);
  await press('Check server');
}

test('first launch checks the host and requires consent before the existing pairing client can join', async () => {
  await enterAccess();
  expect(ssh.inspect).toHaveBeenCalledWith({ host, domain: host, user: 'root', port: 22, fingerprint, password });
  expect(ssh.apply).not.toHaveBeenCalled();
  expect(texts()).toContain('Review installation');
  expect(texts()).not.toContain(password);
  const confirm = button('Install and pair');
  await act(async () => {
    confirm.props.onPress();
    confirm.props.onPress();
  });
  expect(ssh.apply).toHaveBeenCalledTimes(1);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session });
  const socket = sockets[0];
  expect(socket?.url).toBe('wss://' + host + '/my-claw-app/pair');
  expect(socket?.sent.map(frame => JSON.parse(frame))).toEqual([
    { type: 'pair.hello', kind: 'native', userAgent: 'my-claw-app' },
    { type: 'pair.claim', code: '0123ABCD' },
  ]);
  expect(texts()).not.toContain('0123ABCD');
  // The real server answers hello before it finishes the claim. A QR update
  // may arrive in another render while the server is saving the device.
  const challenge = { type: 'pair.challenge', code: 'WXYZ1234', resumeToken: 'resume', verification: '123', expiresAt: Date.now() + 600000 };
  for (const frame of [challenge, { ...challenge, qrSvg: '<svg/>' }]) {
    await act(async () => { socket?.onmessage?.({ data: JSON.stringify(frame) }); });
    expect(pairingStatus()).toEqual({ phase: 'waiting', code: '0123ABCD' });
    expect(socket?.readyState).toBe(PairSocket.OPEN);
    expect(texts()).toContain('Pairing your phone');
    expect(bridge.adoptCredentials).not.toHaveBeenCalled();
  }
  await act(async () => {
    socket?.onmessage?.({ data: JSON.stringify({ type: 'pair.granted', deviceId: 'native', token: 'test-token' }) });
  });
  expect(bridge.adoptCredentials).toHaveBeenCalledWith('native', 'test-token', 'https://' + host);
  expect(bridge.connect).toHaveBeenCalledWith('wss://' + host + '/my-claw-app');
  await act(async () => tree.unmount());
  expect(pairingStatus().phase).toBe('granted');
  expect(bridge.prefsSet).not.toHaveBeenCalled();
});

test('resuming a server waits for the invitation result and explains a real refusal', async () => {
  ssh.inspect.mockResolvedValueOnce({ ...plan, mode: 'resume', driver: 'existing' });
  await enterAccess();
  await press('Resume and pair');
  const socket = sockets[0]!;
  await act(async () => {
    socket.onmessage?.({ data: JSON.stringify({ type: 'pair.challenge', code: 'WXYZ1234', resumeToken: 'resume-token' }) });
  });
  expect(pairingStatus().phase).toBe('waiting');
  await act(async () => {
    socket.onmessage?.({ data: JSON.stringify({ type: 'pair.denied', reason: 'expired' }) });
  });
  expect(texts()).toContain('the code expired');
  expect(texts()).toContain('same server');
  expect(texts()).not.toContain('0123ABCD');
  expect(texts()).not.toContain('resume-token');
  expect(bridge.adoptCredentials).not.toHaveBeenCalled();
  expect(socket.readyState).toBe(3);
});

test('leaving during the first claim closes the socket and ignores a late grant', async () => {
  await enterAccess();
  await press('Install and pair');
  const socket = sockets[0]!;
  expect(pairingStatus().phase).toBe('waiting');
  await act(async () => tree.unmount());
  expect(socket.readyState).toBe(3);
  expect(pairingStatus().phase).toBe('idle');
  await act(async () => {
    socket.onmessage?.({ data: JSON.stringify({ type: 'pair.granted', deviceId: 'native', token: 'test-token' }) });
  });
  expect(bridge.adoptCredentials).not.toHaveBeenCalled();
  expect(bridge.connect).not.toHaveBeenCalled();
});

test('changing the SSH key stops before installation without surfacing terminal output', async () => {
  ssh.inspect.mockRejectedValueOnce({ code: 'E_EASY_KEY', message: 'exposed-secret' });
  await enterAccess();
  expect(texts()).toContain('server key changed');
  expect(texts()).not.toContain('exposed-secret');
  expect(ssh.apply).not.toHaveBeenCalled();
  expect(field('SSH password')).toBeUndefined();
});

test('the setup closes its temporary session on cancellation', async () => {
  await enterAccess();
  await press('Cancel installation');
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(ssh.apply).not.toHaveBeenCalled();
  expect(field('SSH password')).toBeUndefined();
});

test('a different returned endpoint is never paired', async () => {
  ssh.apply.mockResolvedValueOnce({ url: 'https://another.example.org/pair#0123ABCD' });
  await enterAccess();
  await press('Install and pair');
  expect(sockets).toHaveLength(0);
  expect(bridge.adoptCredentials).not.toHaveBeenCalled();
});

test('a resumed server already paired points to an invitation and preserves the existing device', async () => {
  ssh.inspect.mockResolvedValueOnce({ ...plan, mode: 'resume', driver: 'existing' });
  ssh.apply.mockRejectedValueOnce({ code: 'E_EASY_EXIT_37' });
  await enterAccess();
  await press('Resume and pair');
  expect(texts()).toContain('already paired');
  expect(sockets).toHaveLength(0);
  await press('Join an existing server');
  expect(texts()).toContain('With an invitation');
});

test('a completed installation cannot replace a profile activated during the wait', async () => {
  await enterAccess();
  bridge.prefsGetAll.mockResolvedValueOnce({}).mockResolvedValueOnce({ serverUrl: 'wss://existing.example.org' });
  await press('Install and pair');
  expect(sockets).toHaveLength(0);
  expect(texts()).toContain('active server changed');
});

test('protection requires explicit consent during a fresh Android install', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  expect(button('Protect my VPS').props.accessibilityState.checked).toBe(false);
  await press('Protect my VPS');
  await press('Install and pair');
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session, protect: true });
});

test('resuming a server cannot enable protection', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  ssh.inspect.mockResolvedValueOnce({ ...plan, mode: 'resume' });
  await enterAccess();
  expect(texts()).not.toContain('Enable optional protection');
  await press('Resume and pair');
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session });
});

test('cancelling the claim closes the reviewed administrator session before a manual pairing', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press('Protect my VPS');
  await press('Install and pair');
  expect(ssh.close).not.toHaveBeenCalled();
  await press('Cancel pairing');
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(pairingStatus().phase).toBe('idle');
});

test('a successful claim keeps the approved SSH session for the shell to complete protection', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press('Protect my VPS');
  await press('Install and pair');
  await act(async () => {
    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'pair.granted', deviceId: 'native', token: 'test-token' }) });
  });
  await act(async () => tree.unmount());
  expect(pairingStatus().phase).toBe('granted');
  expect(ssh.close).not.toHaveBeenCalled();
});

test('a fresh phone can skip the installer, even after reading the buying guide', async () => {
  await mount();
  await press('Help me choose a VPS');
  expect(texts()).toContain('Debian 13');
  await press('I have my server');
  await press('Join an existing server');
  expect(texts()).toContain('With an invitation');
  expect(ssh.probe).not.toHaveBeenCalled();
});

test('guided iOS builds use the same onboarding screens', async () => {
  (Platform as { OS: string }).OS = 'ios';
  await mount();
  expect(texts()).toContain('Install on my VPS');
});

test.each(['ios', 'web', 'existing', 'unbundled'])('preserves ordinary pairing for %s', async mode => {
  if (mode === 'ios' || mode === 'web') (Platform as { OS: string }).OS = mode;
  if (mode === 'ios' || mode === 'unbundled') ssh.available = false;
  await mount(mode === 'existing' ? 'https://existing.example.org' : '');
  expect(texts()).toContain('With an invitation');
  expect(texts()).not.toContain('Install on my VPS');
});
