import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter, NativeModules, Platform, Text, TextInput } from 'react-native';
import { PairingScreen, usePairing } from '../PairingScreen';
import { frenchGuided as fr } from '../../core/guidedInstall';
import { pairingStatus, resetPairingClient, startPairing } from '../../core/pairingClient';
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

async function enterAccess(choice = 'Install on my VPS') {
  await mount();
  await press(choice);
  await checkServer();
}

async function checkServer() {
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

const protect = fr ? 'Installer et protéger' : 'Install and protect';
const resume = fr ? 'Reprendre et protéger' : 'Resume and protect';
const defer = fr ? 'Protéger plus tard' : 'Protect later';
const confirmDefer = fr ? 'Je comprends, continuer sans protection' : 'I understand, continue without protection';
const chooseNative = fr ? 'Installer en natif sur mon VPS' : 'Install natively on my VPS';
const chooseDocker = fr ? 'Installer avec Docker Guided' : 'Install with Docker Guided';
const installNative = fr ? 'Installer en natif et connecter' : 'Install natively and pair';
const resumeNative = fr ? 'Reprendre en natif et connecter' : 'Resume native setup and pair';
const nativePlan = { ...plan, driver: 'native' };
const channel = 'MyClawGuidedProgress';

function step(phase: string, session = plan.session) {
  DeviceEventEmitter.emit(channel, { session, phase });
}

async function grant() {
  await act(async () => {
    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'pair.granted', deviceId: 'native', token: 'test-token' }) });
  });
}

test('native progress accepts only the current session, even before the first render, and skips absent steps', async () => {
  NativeModules.EasySsh = { ...ssh, nativeInstall: true, nativeCare: true };
  ssh.inspect.mockResolvedValueOnce({ ...nativePlan, mode: 'resume' });
  let finish!: (value: { url: string }) => void;
  ssh.apply.mockImplementationOnce(() => {
    step('verify');
    return new Promise(resolve => { finish = resolve; });
  });
  await enterAccess(chooseNative);
  await press(resumeNative);
  expect(texts()).toContain(fr ? 'Vérification du VPS' : 'Checking the VPS');
  await act(async () => {
    step('download');
    step('download');
    step('initialize');
    step('pair', 'stale');
    step('raw terminal output');
    DeviceEventEmitter.emit(channel, null);
  });
  expect(texts()).toContain('Chromium');
  for (const hidden of [plan.session, password, 'raw terminal output', fr ? 'Initialisation du VPS' : 'Waiting for first boot']) {
    expect(texts()).not.toContain(hidden);
  }
  await act(async () => { step('updates'); });
  expect(texts()).toContain(fr ? 'Correctifs de sécurité' : 'Security updates');
  expect(texts().split('\n').filter(t => t === (fr ? 'Installation de MyClaw' : 'Installing MyClaw'))).toHaveLength(1);
  await act(async () => { step('pair'); });
  expect(texts()).toContain(fr ? 'Préparation de la connexion' : 'Preparing to pair');
  expect(sockets).toHaveLength(0);
  await act(async () => { finish({ url: 'https://' + host + '/pair#0123ABCD' }); });
  expect(texts()).not.toContain(fr ? 'Temps écoulé' : 'Time elapsed');
  await grant();
  expect(pairingStatus().phase).toBe('granted');
});

test('a silent native receiver shows elapsed time without inferring any server step', async () => {
  NativeModules.EasySsh = { ...ssh, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce(nativePlan);
  let fail!: (reason: unknown) => void;
  ssh.apply.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await enterAccess(chooseNative);
  jest.useFakeTimers();
  try {
    await press(installNative);
    expect(texts()).toContain(fr ? 'Envoi au VPS' : 'Sending the installer');
    await act(async () => { jest.advanceTimersByTime(65000); });
    expect(texts()).toContain('01:05');
    expect(texts()).toContain(fr ? 'En attente du VPS' : 'Waiting for the VPS');
    await act(async () => { step('updates'); });
    expect(texts()).not.toContain(fr ? 'Étapes précédentes' : 'Previous steps');
    await act(async () => { step('packages'); });
    expect(texts()).toContain(fr ? 'Installation des paquets Linux' : 'Installing Linux packages');
    await act(async () => { fail({ code: 'E_EASY_EXIT_41' }); });
    await act(async () => { step('start'); });
    expect(texts()).toContain('APT');
    expect(texts()).not.toContain('01:05');
  } finally {
    jest.useRealTimers();
  }
});

test('leaving during native setup detaches the progress listener before the SSH reply', async () => {
  NativeModules.EasySsh = { ...ssh, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce(nativePlan);
  let finish!: (value: { url: string }) => void;
  ssh.apply.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await enterAccess(chooseNative);
  const listen = jest.spyOn(DeviceEventEmitter, 'addListener');
  try {
    await press(installNative);
    const index = listen.mock.calls.findIndex(([name]) => name === channel);
    const remove = jest.spyOn(listen.mock.results[index]!.value, 'remove');
    await act(async () => tree.unmount());
    expect(remove).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ url: 'https://' + host + '/pair#0123ABCD' }); });
    expect(sockets).toHaveLength(0);
  } finally {
    listen.mockRestore();
  }
});

test.each(['fresh', 'resume'])('native %s reviews the service and pairs without a Docker protection handoff', async mode => {
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce({ ...nativePlan, mode });
  await mount();
  expect(texts()).toContain(chooseNative);
  expect(texts().indexOf(chooseNative)).toBeLessThan(texts().indexOf(chooseDocker));
  await press(chooseNative);
  await checkServer();
  expect(ssh.inspect).toHaveBeenCalledWith({ host, domain: host, user: 'root', port: 22, fingerprint, password, runtime: 'native' });
  for (const text of ['systemd', 'root', 'SSH', 'Let’s Encrypt', 'https://' + host,
    fr ? 'sans Docker' : 'without Docker', fr ? 'pare-feu' : 'firewall', fr ? 'aucune sauvegarde' : 'no backups']) {
    expect(texts()).toContain(text);
  }
  for (const text of [password, protect, resume, defer, 'Chromium', 'Install and pair']) expect(texts()).not.toContain(text);
  expect(ssh.apply).not.toHaveBeenCalled();
  await press(mode === 'fresh' ? installNative : resumeNative);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session });
  await grant();
  expect(pairingStatus()).toMatchObject({ phase: 'granted', protection: undefined });
});

test.each([
  ['fresh', 'CARE1 ok ok ok ok no on unknown'],
  ['fresh', 'CARE1 ok ok ok ok no busy unknown'],
  ['resume', undefined],
  ['resume', 'invalid secret output'],
])('native %s requests care with consent, pairs even with optional result %s', async (mode, care) => {
  const nativeMaintain = jest.fn();
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true, nativeCare: true, nativeMaintain };
  ssh.inspect.mockResolvedValueOnce({ ...nativePlan, mode });
  ssh.apply.mockResolvedValueOnce({ url: 'https://' + host + '/pair#0123ABCD', diskFreeMiB: 12345, care });
  await enterAccess(chooseNative);
  expect(ssh.apply).not.toHaveBeenCalled();
  expect(texts()).toContain(fr ? 'correctifs de sécurité Linux' : 'automatic Linux security updates');
  expect(texts()).toContain(fr ? 'SSH et le pare-feu' : 'SSH and the firewall');
  expect(texts()).toContain(fr ? 'sauvegardes' : 'backups');
  expect(texts()).toContain(fr ? 'Mon VPS' : 'My VPS');
  expect(texts()).not.toContain(protect);
  await press(mode === 'fresh' ? installNative : resumeNative);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session, nativeCare: true });
  expect(nativeMaintain).not.toHaveBeenCalled();
  expect(texts()).not.toContain('secret output');
  await grant();
  expect(pairingStatus()).toMatchObject({ phase: 'granted', protection: undefined, diskFreeMiB: 12345 });
});

test.each(['45', '46'])('unsafe native setup stops before pairing on exit %s', async code => {
  NativeModules.EasySsh = { ...ssh, nativeInstall: true, nativeCare: true };
  ssh.inspect.mockResolvedValueOnce(nativePlan);
  ssh.apply.mockRejectedValueOnce({ code: 'E_EASY_EXIT_' + code, message: 'sensitive output' });
  await enterAccess(chooseNative);
  await press(installNative);
  expect(sockets).toHaveLength(0);
  expect(texts()).toContain(code === '45' ? fr ? 'identité du serveur' : 'server identity'
    : fr ? 'service privé' : 'private service');
  expect(texts()).not.toContain('sensitive output');
});

test('native care is never sent with Docker installation', async () => {
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true, nativeCare: true };
  await enterAccess(chooseDocker);
  expect(texts()).not.toContain(fr ? 'correctifs de sécurité Linux' : 'automatic Linux security updates');
  await press(protect);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session, protect: true });
});

test('native package contention keeps the target but requires a fresh review before resuming', async () => {
  NativeModules.EasySsh = { ...ssh, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce(nativePlan).mockResolvedValueOnce({ ...nativePlan, mode: 'resume', session: 'retry' });
  let fail!: (error: unknown) => void;
  ssh.apply.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await enterAccess(chooseNative);
  await press(installNative);
  for (const text of ['15 minutes', '40 minutes', 'HTTPS', fr ? 'ce profil' : 'this profile']) {
    expect(texts()).toContain(text);
  }
  await act(async () => { fail({ code: 'E_EASY_EXIT_41', message: 'SECRET' }); });
  expect(texts()).toContain('APT');
  expect(texts()).not.toContain('SECRET');
  expect(field('Server address').props.value).toBe(host);
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(sockets).toHaveLength(0);
  await checkServer();
  expect(ssh.probe).toHaveBeenCalledTimes(2);
  expect(ssh.apply).toHaveBeenCalledTimes(1);
  await press(resumeNative);
  expect(ssh.apply).toHaveBeenLastCalledWith({ session: 'retry' });
  await grant();
  expect(pairingStatus()).toMatchObject({ phase: 'granted', protection: undefined });
});

test.each([
  { choice: chooseNative, response: plan },
  { choice: chooseNative, response: { ...nativePlan, mode: 'migrate' } },
  { choice: chooseDocker, response: nativePlan },
])('rejects a $response.driver/$response.mode plan for $choice before consent', async ({ choice, response }) => {
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce(response);
  await enterAccess(choice);
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(texts()).not.toContain(installNative);
  expect(texts()).not.toContain(protect);
  expect(ssh.apply).not.toHaveBeenCalled();
  expect(sockets).toHaveLength(0);
});

test.each(['native', 'docker'])('switching away from a cancelled %s review requires a fresh confirmation', async first => {
  const nativeFirst = first === 'native';
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce(nativeFirst ? nativePlan : plan).mockResolvedValueOnce(nativeFirst ? plan : nativePlan);
  await enterAccess(nativeFirst ? chooseNative : chooseDocker);
  const stalePress = button(nativeFirst ? installNative : protect).props.onPress;
  await press(nativeFirst && fr ? 'Annuler l’installation' : 'Cancel installation');
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  await press('Back');
  await press(nativeFirst ? chooseDocker : chooseNative);
  await checkServer();
  expect(ssh.probe).toHaveBeenCalledTimes(2);
  expect(ssh.inspect).toHaveBeenLastCalledWith({
    host, domain: host, user: 'root', port: 22, fingerprint, password, ...(nativeFirst ? {} : { runtime: 'native' }),
  });
  await act(async () => { stalePress(); });
  expect(ssh.apply).not.toHaveBeenCalled();
  expect(ssh.close).toHaveBeenCalledTimes(1);
  await press(nativeFirst ? protect : installNative);
  expect(ssh.apply).toHaveBeenCalledWith(nativeFirst ? { session: plan.session, protect: true } : { session: plan.session });
});

test('a native install cannot take over a profile that changed while the server was installing', async () => {
  NativeModules.EasySsh = { ...ssh, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce(nativePlan);
  await enterAccess(chooseNative);
  bridge.prefsGetAll.mockResolvedValueOnce({}).mockResolvedValueOnce({ activeServer: 'other' });
  await press(installNative);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session });
  expect(sockets).toHaveLength(0);
  expect(bridge.adoptCredentials).not.toHaveBeenCalled();
});

test('an already paired native server directs the user to request an invitation', async () => {
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true };
  ssh.inspect.mockResolvedValueOnce({ ...nativePlan, mode: 'resume' });
  ssh.apply.mockRejectedValueOnce({ code: 'E_EASY_EXIT_38', message: 'private-output' });
  await enterAccess(chooseNative);
  await press(resumeNative);
  expect(texts()).toContain(fr ? 'déjà associé' : 'already paired');
  expect(texts()).not.toContain('private-output');
  expect(sockets).toHaveLength(0);
  await press('Join an existing server');
  expect(texts()).toContain('With an invitation');
});

test.each(['fresh', 'resume'])('the %s Android review offers protection and carries consent through the claim', async mode => {
  NativeModules.EasySsh = { ...ssh, management: true };
  if (mode === 'resume') ssh.inspect.mockResolvedValueOnce({ ...plan, mode, driver: 'existing' });
  await enterAccess();
  expect(texts()).toContain(fr ? 'Recommandé' : 'Recommended');
  expect(texts()).toContain(fr ? 'console série' : 'serial console');
  expect(texts()).not.toContain('Install and pair');
  expect(texts()).not.toContain('Resume and pair');
  expect(texts()).not.toContain(confirmDefer);
  expect(ssh.apply).not.toHaveBeenCalled();
  const action = button(mode === 'resume' ? resume : protect);
  await act(async () => {
    action.props.onPress();
    action.props.onPress();
  });
  expect(ssh.apply).toHaveBeenCalledTimes(1);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session, protect: true });
  await grant();
  await act(async () => tree.unmount());
  expect(pairingStatus()).toMatchObject({ phase: 'granted', protection: 'protect' });
  expect(ssh.close).not.toHaveBeenCalled();
});

test('declining protection shows the risk and can be cancelled without losing the reviewed SSH session', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press(defer);
  expect(texts()).toContain('root');
  expect(texts()).toContain(fr ? 'Réglages → Mon VPS' : 'Settings → My VPS');
  expect(texts()).not.toContain(password);
  expect(ssh.apply).not.toHaveBeenCalled();
  await press(fr ? 'Revenir à la protection' : 'Back to protection');
  expect(ssh.close).not.toHaveBeenCalled();
  expect(texts()).not.toContain(confirmDefer);
  await press(protect);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session, protect: true });
});

test('only explicit deferral continues without enrolling and reaches the shell as deferred', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  ssh.inspect.mockResolvedValueOnce({ ...plan, mode: 'resume', driver: 'existing' });
  await enterAccess();
  await press(defer);
  expect(ssh.apply).not.toHaveBeenCalled();
  await press(confirmDefer);
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session });
  await grant();
  expect(pairingStatus()).toMatchObject({ phase: 'granted', protection: 'defer' });
});

test('cancelling the claim closes the reviewed administrator session before a manual pairing', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press(protect);
  expect(ssh.close).not.toHaveBeenCalled();
  await press('Cancel pairing');
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(pairingStatus().phase).toBe('idle');
});

test('leaving during the protection warning releases the review without installing', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press(defer);
  await act(async () => tree.unmount());
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(ssh.apply).not.toHaveBeenCalled();
});

test('a late successful installation cannot start protection or pair a phone after leaving', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  let resolve!: (value: { url: string }) => void;
  ssh.apply.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await enterAccess();
  await press(protect);
  await act(async () => tree.unmount());
  await act(async () => { resolve({ url: 'https://' + host + '/pair#0123ABCD' }); });
  expect(ssh.close).toHaveBeenCalledTimes(1);
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(sockets).toHaveLength(0);
});

test('a claim refusal closes an approved protection session without exposing the code', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press(protect);
  await act(async () => {
    sockets[0]!.onmessage?.({ data: JSON.stringify({ type: 'pair.denied', reason: 'expired' }) });
  });
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(texts()).not.toContain('0123ABCD');
  expect(pairingStatus().phase).toBe('idle');
});

test('a different invitation grant cannot inherit the administrator handoff', async () => {
  NativeModules.EasySsh = { ...ssh, management: true };
  await enterAccess();
  await press(protect);
  await act(async () => { startPairing('https://other.example.org', '0123ABCD'); });
  await act(async () => {
    sockets[1]!.onmessage?.({ data: JSON.stringify({ type: 'pair.granted', deviceId: 'native', token: 'test-token' }) });
  });
  await act(async () => tree.unmount());
  expect(ssh.close).toHaveBeenCalledWith({ session: plan.session });
  expect(pairingStatus()).toMatchObject({ phase: 'granted', url: 'wss://other.example.org/my-claw-app' });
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

test('guided iOS builds keep pairing and explain that protection is separate', async () => {
  (Platform as { OS: string }).OS = 'ios';
  NativeModules.EasySsh = { ...ssh, management: true, nativeInstall: true };
  await enterAccess();
  expect(ssh.inspect).toHaveBeenCalledWith({ host, domain: host, user: 'root', port: 22, fingerprint, password });
  expect(texts()).toContain(fr ? 'protection du VPS reste à configurer séparément' : 'configure VPS protection separately');
  expect(texts()).not.toContain(protect);
  await press('Install and pair');
  expect(ssh.apply).toHaveBeenCalledWith({ session: plan.session });
  await grant();
  expect(pairingStatus()).toMatchObject({ phase: 'granted', protection: undefined });
});

test.each(['ios', 'web', 'existing', 'unbundled'])('preserves ordinary pairing for %s', async mode => {
  if (mode === 'ios' || mode === 'web') (Platform as { OS: string }).OS = mode;
  if (mode === 'ios' || mode === 'unbundled') ssh.available = false;
  await mount(mode === 'existing' ? 'https://existing.example.org' : '');
  expect(texts()).toContain('With an invitation');
  expect(texts()).not.toContain('Install on my VPS');
});
