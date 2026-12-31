import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter, Linking, Text, TextInput } from 'react-native';
import { accountsStore } from '../../core/accounts';
import { agentsStore } from '../../core/agents';
import { connection } from '../../core/connection';
import { modelStore } from '../../core/model';
import { deviceBridge } from '../../core/nativeBridge';
import { GuidedProvider } from '../GuidedProvider';

jest.mock('../../core/setupProfile', () => ({frenchProfile: false}));

const bridge = jest.mocked(deviceBridge);
const plan = {provider: 'personal', name: 'ChatGPT personal', kind: 'codex', connected: false};
const code = {url: 'https://auth.openai.com/codex/device', code: 'A1-B2', expiresAt: Date.now() + 600000};
const go = {key: 'opencode-go', type: 'openai', baseUrl: 'https://opencode.ai/zen/go/v1', keyEnv: 'OPENCODE_GO_API_KEY',
  discover: true, keyPresent: true, models: 1};
const accounts = (...list: object[]) => ({type: 'accounts.result', accounts: list});
const config = (...providers: object[]) => ({type: 'agents.config.result', defaultModel: '', providers, agents: []});
const names = (present: string[] = []) => ({type: 'providers.env.result', present, names: present, usedBy: {}});
const catalog = (provider: string, defaultModel = '') => ({
  type: 'model.list.result', defaultModel, models: [
    {id: 'else/mini', provider: 'else', label: 'Unrelated'},
    {id: provider + '/missing-mini', provider, label: 'Unavailable'},
    {id: provider + '/standard', provider, label: 'Available standard'},
    {id: provider + '/mini-flash', provider, label: 'Available light'},
  ], unavailable: [{id: provider + '/missing-mini'}],
});
const sent = () => bridge.sendMessage.mock.calls.map(args => JSON.parse(args[0]) as Record<string, unknown>);
const advanced = jest.fn();
const leave = jest.fn();
const backHandle = React.createRef<() => void>();
let tree: ReactTestRenderer.ReactTestRenderer;
let unsubscribe: () => void;

function emit(frame: object) {
  DeviceEventEmitter.emit('claw:ws:message', {text: JSON.stringify(frame)});
}

function answer(...frames: object[]) {
  for (const frame of frames) {
    bridge.sendMessage.mockImplementationOnce(async () => { emit(frame); return true; });
  }
}

function button(label: string) {
  return tree.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
}

async function press(label: string, twice = false) {
  const {onPress} = button(label).props;
  await act(async () => { onPress(); if (twice) onPress(); });
}

function texts() {
  return tree.root.findAllByType(Text).map(node => [node.props.children].flat(Infinity).join('')).join('\n');
}

beforeEach(async () => {
  jest.clearAllMocks();
  agentsStore.reset();
  accountsStore.reset();
  modelStore.reset();
  bridge.sendMessage.mockReset().mockResolvedValue(true);
  bridge.getConnectionState.mockResolvedValue('connected');
  // Mirror the same three replies the shell normally routes on another listener.
  unsubscribe = connection.onFrame(frame => {
    if (frame.type === 'accounts.result') accountsStore.replace(frame);
    if (frame.type === 'agents.config.result') agentsStore.receive(frame);
    if (frame.type === 'model.list.result') modelStore.replaceCatalog(frame);
  });
  await act(async () => {
    tree = ReactTestRenderer.create(<GuidedProvider onAdvanced={advanced} onBack={leave} backHandle={backHandle} />);
  });
});

afterEach(async () => {
  unsubscribe();
  await act(async () => tree.unmount());
  jest.restoreAllMocks();
});

test('ChatGPT sign-in waits for approval and lets the owner confirm a runnable model for that exact account', async () => {
  expect(texts()).toContain('Which AI do you want to use?');
  answer(accounts(), {...accounts(plan), added: plan.provider}, accounts({...plan, login: code}));
  await press('ChatGPT', true);
  expect(sent()).toEqual([
    {type: 'accounts.get'}, {type: 'accounts.add', name: 'ChatGPT', kind: 'codex'},
    {type: 'accounts.login', provider: 'personal'},
  ]);
  expect(texts()).toContain(code.code);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await press('Open ChatGPT');
  expect(open).toHaveBeenCalledWith(code.url);
  await act(async () => { emit(catalog('personal')); emit(accounts({...plan, connected: true})); });
  expect(texts()).not.toContain(code.code);
  expect(texts()).toContain('Available light');
  await press('Change model');
  expect(texts()).not.toContain('Unrelated');
  expect(texts()).not.toContain('Unavailable');
  await press('Available standard');
  answer({...config(), defaultModel: 'personal/standard'}, catalog('personal', 'personal/standard'));
  await press('Use this model', true);
  expect(sent().slice(3)).toEqual([
    {type: 'agents.model.set', agent: 'global', model: 'personal/standard'}, {type: 'model.list'},
  ]);
});

test('reopening a pending ChatGPT login reuses the same account and code', async () => {
  answer(accounts({...plan, login: code}));
  await press('ChatGPT');
  expect(texts()).toContain(code.code);
  await act(async () => { backHandle.current?.(); });
  answer(accounts({...plan, connected: true}));
  await press('ChatGPT');
  expect(sent().map(s => s.type)).toEqual(['accounts.get', 'accounts.get']);
  await act(async () => { emit(catalog('personal')); });
  expect(texts()).toContain('Use this model');
});

test('an unexpected ChatGPT URL is never offered to the owner', async () => {
  answer(accounts({...plan, login: {...code, url: 'https://auth.openai.com.invalid/codex/device'}}));
  await press('ChatGPT');
  expect(texts()).not.toContain('Open ChatGPT');
  expect(texts()).not.toContain(code.code);
  expect(texts()).toContain('Try again');
});

test('OpenCode Go stores a key before declaring one provider and waits for its own models', async () => {
  answer(config(), names());
  await press('OpenCode Go');
  const input = tree.root.findByType(TextInput);
  expect(input.props.secureTextEntry).toBe(true);
  await act(async () => { input.props.onChangeText(' fake-key '); });
  answer(config(), names(), names([go.keyEnv]), config(go));
  await press('Connect OpenCode Go', true);
  expect(sent().slice(-2)).toEqual([
    {type: 'providers.env.set', name: go.keyEnv, value: 'fake-key'},
    {type: 'providers.upsert', key: go.key, providerType: 'openai', baseUrl: go.baseUrl,
      apiKeyEnv: go.keyEnv, group: 'OpenCode Go', discover: true, pricingProvider: 'opencode-go'},
  ]);
  expect(texts()).not.toContain('fake-key');
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  await act(async () => { emit(catalog(go.key)); });
  expect(texts()).toContain('Use this model');
});

test('OpenCode Go reuses its provider and does not ask for a saved key again', async () => {
  answer(config(go), names([go.keyEnv]));
  await press('OpenCode Go');
  await act(async () => { emit(catalog(go.key)); });
  expect(texts()).toContain('Available light');
  expect(sent().map(s => s.type)).toEqual(['agents.config.get', 'providers.env.list']);
});

test('a refused key can be corrected without creating a second provider or showing raw discovery errors', async () => {
  const failed = {...go, discovery: {state: 'failed', error: 'HTTP 401 private-content'}};
  answer(config(failed), names([go.keyEnv]));
  await press('OpenCode Go');
  expect(texts()).toContain('Check your key and plan');
  expect(texts()).not.toContain('private-content');
  await act(async () => { tree.root.findByType(TextInput).props.onChangeText('replacement'); });
  answer(config(failed), names([go.keyEnv]), names([go.keyEnv]));
  await press('Connect OpenCode Go');
  await act(async () => { emit(config(go)); emit(catalog(go.key)); });
  expect(texts()).toContain('Use this model');
  expect(sent().filter(s => s.type === 'providers.env.set')).toHaveLength(1);
  expect(sent().map(s => s.type)).not.toContain('providers.upsert');
});

test('an interrupted save can finish with the key already on the server', async () => {
  answer(config(), names([go.keyEnv]));
  await press('OpenCode Go');
  answer(config(), names([go.keyEnv]), config(go));
  await press('Use my saved key');
  expect(sent().map(s => s.type)).not.toContain('providers.env.set');
  expect(sent().filter(s => s.type === 'providers.upsert')).toHaveLength(1);
});

test('a shared key or occupied provider is never overwritten', async () => {
  answer(config(), {...names([go.keyEnv]), usedBy: {other: go.keyEnv}});
  await press('OpenCode Go');
  expect(texts()).toContain('custom settings');
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  await press('Back');
  answer(config({...go, baseUrl: 'https://different.example'}));
  await press('OpenCode Go');
  expect(texts()).toContain('custom settings');
  expect(sent().map(s => s.type)).toEqual(['agents.config.get', 'providers.env.list', 'agents.config.get']);
  await press('Other providers');
  expect(advanced).toHaveBeenCalledTimes(1);
});

test('offline errors and leaving while waiting never create an account or disclose server errors', async () => {
  bridge.getConnectionState.mockResolvedValueOnce('disconnected');
  await press('ChatGPT');
  expect(sent()).toHaveLength(0);
  expect(texts()).toContain('Check your server connection');
  answer({type: 'error', scope: 'accounts', message: 'do-not-display'});
  await press('Try again');
  expect(texts()).not.toContain('do-not-display');
  await press('Try again');
  await press('Back');
  await act(async () => { emit(accounts()); backHandle.current?.(); });
  expect(leave).toHaveBeenCalledTimes(1);
  expect(sent().map(s => s.type)).toEqual(['accounts.get', 'accounts.get']);
});
