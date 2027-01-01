import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter, NativeModules, Platform, useWindowDimensions } from 'react-native';
import App from '../src/App';
import { accountsStore } from '../src/core/accounts';
import { agentsStore } from '../src/core/agents';
import { chatStore } from '../src/core/chat';
import { instructionsStore } from '../src/core/instructions';
import { modelStore } from '../src/core/model';
import { deviceBridge } from '../src/core/nativeBridge';
import { resetPairingClient } from '../src/core/pairingClient';
import { prefs } from '../src/core/prefs';
import { frenchProfile as fr, profileQuestions } from '../src/core/setupProfile';
import { labelsOf, renderApp, renderAppHome, textsOf, unmount, waitFor, type Tree } from '../test-utils/render';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions');

const bridge = jest.mocked(deviceBridge);
const previousSocket = globalThis.WebSocket;
const previousOS = Platform.OS;
const host = 'guided.example.org';
const account = { provider: 'personal', name: 'ChatGPT personal', kind: 'codex', connected: false };
const noModel = { type: 'model.list.result', defaultModel: '', models: [] };
const model = { provider: 'personal', id: 'personal/mini', label: 'My model' };
const ready = { ...noModel, defaultModel: model.id, models: [model] };
const entries = ['USER.md', 'SOUL.md', 'AGENTS.md'].map(file =>
  ({workspace: 'default', file, template: true, origin: 'own', sha: file + '-sha', bytes: 42, from: 'default'}));
const instructions = {type: 'instructions.list.result', nested: [], files: entries.map(e => e.file), maxBytes: 262144, entries};
const questions = profileQuestions(fr);
const next = fr ? 'Continuer' : 'Continue';
const hasWelcome = (tree: Tree) => tree.root.findAll(n => n.props.testID === 'guided-welcome').length > 0;
const sent = (type: string) => bridge.sendMessage.mock.calls.map(([text]) => JSON.parse(text)).filter(frame => frame.type === type);

async function press(tree: Tree, label: string) {
  const button = tree.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  await act(async () => { button.props.onPress(); });
}

function field(tree: Tree, label: string) {
  return tree.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function');
}

async function answer(tree: Tree, label: string, value: string) {
  await act(async () => { field(tree, label).props.onChangeText(value); });
}

async function emit(frame: object) {
  await act(async () => {
    DeviceEventEmitter.emit('claw:ws:message', {text: JSON.stringify(frame)});
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  (useWindowDimensions as unknown as jest.Mock).mockReturnValue({width: 390, height: 844, scale: 2, fontScale: 1});
  (Platform as {OS: string}).OS = 'android';
  NativeModules.EasySsh = {available: true};
  resetPairingClient();
  accountsStore.reset();
  agentsStore.reset();
  chatStore.clearAll();
  instructionsStore.reset();
  modelStore.reset();
  bridge.prefsGetAll.mockResolvedValue({});
  bridge.adoptCredentials.mockResolvedValue(true);
  bridge.getConnectionState.mockResolvedValue('connected');
  bridge.sendMessage.mockResolvedValue(true);
});

afterEach(() => {
  resetPairingClient();
  delete NativeModules.EasySsh;
  (globalThis as Record<string, unknown>).WebSocket = previousSocket;
  (Platform as {OS: string}).OS = previousOS;
});

test.each(['docker', 'native'])('one continuous phone journey from a blank %s install through ChatGPT, three profile files and the first chat', async runtime => {
  const native = runtime === 'native';
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    onmessage?: (event: {data: string}) => void;
    constructor() { Socket.current = this; }
    send() {}
    close() { this.readyState = 3; }
  }
  (globalThis as Record<string, unknown>).WebSocket = Socket;
  let finish!: (ok: boolean) => void;
  const afterPair = jest.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const inspect = jest.fn().mockResolvedValue({
    session: 'session', driver: native ? 'native' : 'install', mode: 'fresh', distro: 'ubuntu', memory: 4000, disk: 30000,
  });
  const apply = jest.fn().mockResolvedValue({url: 'https://' + host + '/pair#0123ABCD', diskFreeMiB: 20000});
  NativeModules.EasySsh = {
    available: true,
    management: true,
    nativeInstall: native,
    afterPair,
    probe: async () => ({fingerprint: 'SHA256:' + 'A'.repeat(43), algorithm: 'ecdsa-sha2-nistp256'}),
    inspect,
    apply,
    close: async () => {},
  };
  await prefs.hydrate();
  let tree!: Tree;
  await act(async () => { tree = ReactTestRenderer.create(<App />); });
  try {
    const install = native ? fr ? 'Installer en natif sur mon VPS' : 'Install natively on my VPS' : 'Install on my VPS';
    await waitFor(() => labelsOf(tree).includes(install));
    await press(tree, install);
    await answer(tree, 'Server address', host);
    await press(tree, 'Read server fingerprint');
    await press(tree, 'The fingerprints match');
    await answer(tree, 'SSH password', 'fixture');
    await press(tree, 'Check server');
    expect(inspect).toHaveBeenCalledWith({
      host, domain: host, user: 'root', port: 22, fingerprint: 'SHA256:' + 'A'.repeat(43), password: 'fixture',
      ...(native ? {runtime: 'native'} : {}),
    });
    await press(tree, native ? fr ? 'Installer en natif et connecter' : 'Install natively and pair'
      : fr ? 'Installer et protéger' : 'Install and protect');
    expect(apply).toHaveBeenCalledWith(native ? {session: 'session'} : {session: 'session', protect: true});
    for (const frame of [
      {type: 'pair.challenge', code: 'WXYZ1234', resumeToken: 'resume'},
      {type: 'pair.granted', deviceId: 'native', token: 'test-token'},
    ]) {
      await act(async () => { Socket.current.onmessage?.({data: JSON.stringify(frame)}); });
    }
    expect(tree.root.findAll(n => n.props.testID === 'home-screen')).toHaveLength(0);
    await emit(noModel);
    if (native) {
      expect(afterPair).not.toHaveBeenCalled();
    } else {
      expect(afterPair).toHaveBeenCalledWith('wss://' + host + '/my-claw-app');
      expect(labelsOf(tree)).not.toContain('ChatGPT');
      await act(async () => { finish(true); });
      expect(labelsOf(tree)).not.toContain('ChatGPT');
      await press(tree, fr ? 'Continuer' : 'Continue');
      expect(afterPair).toHaveBeenCalledTimes(1);
    }
    expect(labelsOf(tree)).toEqual(expect.arrayContaining(['ChatGPT', 'OpenCode Go']));
    expect(labelsOf(tree)).not.toContain('Setup step Pick a model');
    await press(tree, 'ChatGPT');
    await emit({type: 'accounts.result', accounts: []});
    expect(sent('accounts.add')).toHaveLength(1);
    await emit({type: 'accounts.result', added: account.provider, accounts: [account]});
    expect(sent('accounts.login')).toHaveLength(1);
    await emit({type: 'accounts.result', accounts: [{...account,
      login: {url: 'https://auth.openai.com/codex/device', code: 'A1-B2', expiresAt: Date.now() + 600000}}]});
    expect(labelsOf(tree)).toContain(fr ? 'Ouvrir ChatGPT' : 'Open ChatGPT');
    await emit({...noModel, models: [model]});
    await emit({type: 'accounts.result', accounts: [{...account, connected: true}]});
    await press(tree, fr ? 'Utiliser ce modèle' : 'Use this model');
    expect(sent('agents.model.set')).toMatchObject([{agent: 'global', model: model.id}]);
    await emit({type: 'agents.config.result', defaultModel: model.id, agents: [], providers: []});
    await emit(ready);
    expect(sent('instructions.list').length).toBeGreaterThan(0);
    await emit(instructions);
    await answer(tree, questions['USER.md'][0]!.prompt, 'Lou');
    await press(tree, fr ? 'Français' : 'English');
    await press(tree, next);
    await press(tree, 'Milo');
    await press(tree, fr ? 'Coach bienveillant' : 'Friendly coach');
    await press(tree, next);
    await press(tree, fr ? 'Proposer un plan' : 'Suggest a plan');
    await press(tree, fr ? 'Voir le résultat' : 'Preview profile');
    for (const entry of entries) {
      expect(sent('instructions.get').at(-1)?.file).toBe(entry.file);
      await emit({...entry, type: 'instructions.file', editable: true, content: 'Preserve this.'});
    }
    expect(sent('instructions.set')).toHaveLength(0);
    await press(tree, fr ? 'Enregistrer et discuter' : 'Save and chat');
    for (const entry of entries) {
      expect(sent('instructions.set').at(-1)).toMatchObject({file: entry.file, sha: entry.sha,
        content: expect.stringContaining('Preserve this.')});
      await emit({type: 'instructions.saved', workspace: 'default', file: entry.file, ok: true, conflict: false, sha: 'updated'});
    }
    expect(sent('instructions.set')).toHaveLength(3);
    expect(sent('instructions.set')[1].content).toContain(fr ? 'Encourage-moi' : 'Encourage me');
    expect(sent('session.workspace.set')).toMatchObject([{workspace: 'default'}]);
    expect(hasWelcome(tree)).toBe(true);
    expect(textsOf(tree).join(' ')).toContain('Lou');
    expect(textsOf(tree).join(' ')).toContain('Milo');
    expect(textsOf(tree).join(' ')).toContain(fr ? 'Go libres' : 'GB free');
    expect(prefs.get().guidedSetup).toBeNull();
    await emit(ready);
    expect(sent('session.workspace.set')).toHaveLength(1);
    await press(tree, fr ? 'Dire « salut »' : 'Say hello');
    expect(sent('chat.send')).toHaveLength(0);
    await press(tree, 'Send message');
    expect(sent('chat.send')).toMatchObject([{text: fr ? 'Salut !' : 'Hello!'}]);
    expect(hasWelcome(tree)).toBe(false);
  } finally {
    await unmount(tree);
  }
});

test('upgrade on a paired phone opens the AI step even after the old model skip', async () => {
  const afterPair = jest.fn();
  NativeModules.EasySsh = { available: true, management: true, afterPair };
  bridge.prefsGetAll.mockResolvedValue({setupSkipped: 'model,location'});
  const tree = await renderAppHome();
  await emit(noModel);
  expect(labelsOf(tree)).toContain('ChatGPT');
  expect(prefs.get().guidedSetup).toBe('pending');
  await emit(ready);
  await emit({...instructions, entries: entries.map(entry => ({...entry, template: false}))});
  await press(tree, fr ? 'Commencer à discuter' : 'Start chatting');
  expect(prefs.get().setupSkipped).toEqual(['location']);
  expect(afterPair).not.toHaveBeenCalled();
  expect(hasWelcome(tree)).toBe(true);
  expect(sent('instructions.set')).toHaveLength(0);
  await unmount(tree);
});

test('a provider already connected before interruption resumes on the profile without another login', async () => {
  bridge.prefsGetAll.mockResolvedValue({guidedSetup: 'pending'});
  const tree = await renderAppHome();
  await emit(ready);
  await emit(instructions);
  expect(labelsOf(tree)).toContain(questions['USER.md'][0]!.prompt);
  expect(sent('accounts.add')).toHaveLength(0);
  await press(tree, fr ? 'Plus tard' : 'Not now');
  expect(hasWelcome(tree)).toBe(true);
  await unmount(tree);
});

test('a blocked send resumes the guide and returns to the unsent draft in the same conversation', async () => {
  bridge.prefsGetAll.mockResolvedValue({guidedSetup: 'later', lastThreadId: 't-default'});
  const tree = await renderApp({seedCatalog: false});
  await emit(noModel);
  await answer(tree, 'Message to send', 'draft test');
  await press(tree, 'Send message');
  expect(labelsOf(tree)).toContain('ChatGPT');
  await emit(ready);
  await emit(instructions);
  await press(tree, fr ? 'Plus tard' : 'Not now');
  expect(field(tree, 'Message to send').props.value).toBe('draft test');
  expect(sent('session.workspace.set')).toHaveLength(0);
  expect(sent('chat.send')).toHaveLength(0);
  await unmount(tree);
});

test('a configured server stays on the home screen', async () => {
  const tree = await renderAppHome();
  await emit(ready);
  expect(labelsOf(tree)).not.toContain('ChatGPT');
  expect(labelsOf(tree)).toContain('New conversation');
  await unmount(tree);
});
