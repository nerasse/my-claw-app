import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, NativeModules, Platform, Text } from 'react-native';
import { describeStatus, ProtectionStep, ServerCare } from '../ServerCare';

jest.mock('../../core/guidedInstall', () => ({ ...jest.requireActual('../../core/guidedInstall'), frenchGuided: false }));

const original = Platform.OS;
const url = 'wss://vps.example.org/my-claw-app';
const manage = jest.fn();
const afterPair = jest.fn();
const probe = jest.fn();
const inspect = jest.fn();
const protectExisting = jest.fn();
const close = jest.fn();
const apply = jest.fn();
const pin = { fingerprint: 'SHA256:' + 'A'.repeat(43), algorithm: 'ecdsa-sha2-nistp256' };
const review = { session: 'single-use', mode: 'resume', driver: 'existing' };
let tree: ReactTestRenderer.ReactTestRenderer | undefined;

beforeEach(() => {
  for (const fn of [manage, afterPair, probe, inspect, protectExisting, close, apply]) fn.mockReset();
  probe.mockResolvedValue(pin);
  inspect.mockResolvedValue(review);
  close.mockResolvedValue(undefined);
  protectExisting.mockResolvedValue(true);
  (Platform as { OS: string }).OS = 'android';
  NativeModules.EasySsh = { management: true, available: true, manage, afterPair };
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => tree?.unmount());
  tree = undefined;
  (Platform as { OS: string }).OS = original;
  delete NativeModules.EasySsh;
  jest.restoreAllMocks();
});

test('rejects arbitrary output and distinguishes degraded status and a missing backup', () => {
  expect(() => describeStatus('STATUS1 1 1 1 0 1.0.0 secret')).toThrow();
  expect(() => describeStatus(true)).toThrow();
  expect(describeStatus('STATUS1 0 40 400 0 1.0.0')).toContain('Needs attention');
  expect(describeStatus('STATUS1 1 40 400 0 1.0.0')).toContain('No backup yet');
});

test.each([null, false, 'error'])('uncertain handoff (%s) requires acknowledgement before setup continues', async value => {
  if (value === 'error') afterPair.mockRejectedValueOnce(new Error('secret'));
  else afterPair.mockResolvedValueOnce(value);
  const onContinue = jest.fn();
  const backHandle = React.createRef<() => void>();
  await act(async () => { tree = ReactTestRenderer.create(<ProtectionStep {...{url, onContinue, backHandle}} />); });
  backHandle.current?.();
  expect(onContinue).not.toHaveBeenCalled();
  const content = JSON.stringify(tree!.toJSON());
  expect(content).toContain('Protection unconfirmed');
  expect(content).not.toContain('secret');
  expect(Alert.alert).not.toHaveBeenCalled();
  const proceed = tree!.root.find(n => n.props.accessibilityLabel === 'Continue without confirmed protection' && typeof n.props.onPress === 'function');
  await act(async () => { proceed.props.onPress(); });
  expect(onContinue).toHaveBeenCalledTimes(1);
});

test('unmanaged profiles do not trigger probes or display controls', async () => {
  manage.mockResolvedValueOnce(false);
  await act(async () => { tree = ReactTestRenderer.create(<ServerCare url={url} />); });
  expect(manage).toHaveBeenCalledTimes(1);
  expect(manage).toHaveBeenCalledWith(url, 'available');
  expect(tree?.toJSON()).toBeNull();
});

test('a lost confirmation reply exposes only verification until the key is proven again', async () => {
  manage.mockResolvedValueOnce('pending').mockResolvedValueOnce('STATUS1 1 2 3 0 1.0.0');
  await act(async () => { tree = ReactTestRenderer.create(<ServerCare url={url} />); });
  expect(JSON.stringify(tree?.toJSON())).not.toContain('Restart MyClaw');
  const check = tree!.root.find(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function');
  await act(async () => { check.props.onPress(); });
  expect(manage).toHaveBeenLastCalledWith(url, 'status');
  expect(JSON.stringify(tree?.toJSON())).toContain('Restart MyClaw');
});

test('a disruptive operation waits for confirmation and reports the resulting status', async () => {
  manage.mockResolvedValueOnce(true).mockResolvedValueOnce('STATUS1 1 2 3 0 1.0.0');
  await act(async () => { tree = ReactTestRenderer.create(<ServerCare url={url} />); });
  const backupButton = tree!.root.find(n => n.props.accessibilityRole === 'button' &&
    n.findAllByType(Text).some(t => t.props.children === 'Back up now') && typeof n.props.onPress === 'function');
  await act(async () => { backupButton.props.onPress(); });
  expect(manage).toHaveBeenCalledTimes(1);
  const buttons = jest.mocked(Alert.alert).mock.calls[0]?.[2];
  await act(async () => { buttons?.[1]?.onPress?.(); });
  expect(manage).toHaveBeenLastCalledWith(url, 'backup');
  expect(JSON.stringify(tree?.toJSON())).toContain('Healthy');
});

async function show(available: boolean | 'pending' | 'blocked' = false, address = url) {
  NativeModules.EasySsh = { ...NativeModules.EasySsh, probe, inspect, protectExisting, close, apply };
  manage.mockResolvedValue(available);
  await act(async () => { tree = ReactTestRenderer.create(<ServerCare url={address} />); });
}

function button(label: string) {
  return tree!.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
}

async function press(label: string) {
  await act(async () => { button(label).props.onPress(); });
}

function input(label: string) {
  return tree!.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function');
}

async function verify(recovery = false) {
  await press(recovery ? 'Retry after rollback' : 'Protect my VPS');
  await press('Read server fingerprint');
  await press('The fingerprints match');
  await act(async () => { input('SSH password').props.onChangeText('test-only'); });
  await press('Check server');
}

test('a paired owner can enroll without redeploying or pairing again, only after both confirmations', async () => {
  await show();
  expect(probe).not.toHaveBeenCalled();
  expect(JSON.stringify(tree?.toJSON())).toContain('without reinstalling');
  await press('Protect my VPS');
  await act(async () => {
    input('SSH user').props.onChangeText('admin');
    input('SSH port').props.onChangeText('2222');
  });
  await press('Read server fingerprint');
  expect(probe).toHaveBeenCalledWith({ host: 'vps.example.org', user: 'admin', port: 2222 });
  expect(JSON.stringify(tree?.toJSON())).toContain(pin.fingerprint);
  expect(JSON.stringify(tree?.toJSON())).not.toContain('SSH password');
  expect(inspect).not.toHaveBeenCalled();
  await press('The fingerprints match');
  expect(input('SSH password').props.secureTextEntry).toBe(true);
  await act(async () => { input('SSH password').props.onChangeText('test-only'); });
  await press('Check server');
  expect(inspect).toHaveBeenCalledWith({ host: 'vps.example.org', domain: 'vps.example.org', protectionUrl: url,
    user: 'admin', port: 2222, password: 'test-only', fingerprint: pin.fingerprint });
  expect(JSON.stringify(tree?.toJSON())).not.toContain('test-only');
  expect(protectExisting).not.toHaveBeenCalled();
  const confirm = button('Enable protection');
  await act(async () => { confirm.props.onPress(); confirm.props.onPress(); });
  expect(protectExisting).toHaveBeenCalledTimes(1);
  expect(protectExisting).toHaveBeenCalledWith({ session: review.session, url });
  expect(apply).not.toHaveBeenCalled();
  expect(afterPair).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(JSON.stringify(tree?.toJSON())).toContain('Restart MyClaw');
});

test.each(['ws://vps.example.org/my-claw-app', url + '?query', 'wss://user@vps.example.org/my-claw-app',
  'wss://vps.example.org:1234/my-claw-app', 'wss://vps.example.org/other'])('rejects unsupported server address %s', async address => {
  await show(false, address);
  expect(tree?.toJSON()).toBeNull();
  expect(manage).not.toHaveBeenCalled();
});

test('a blocked profile cannot initiate a second enrollment', async () => {
  await show('blocked');
  expect(tree?.toJSON()).toBeNull();
  expect(probe).not.toHaveBeenCalled();
});

test('cancelling the review closes the SSH session without touching the server', async () => {
  await show();
  await verify();
  await press('Cancel');
  expect(close).toHaveBeenCalledWith({ session: review.session });
  expect(protectExisting).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

test('switching servers during inspection releases a late SSH session', async () => {
  let resolve!: (value: typeof review) => void;
  inspect.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await show();
  await verify();
  await act(async () => { tree!.update(<ServerCare url="wss://another.example.org/my-claw-app" />); });
  await act(async () => { resolve(review); });
  expect(close).toHaveBeenCalledWith({ session: review.session });
  expect(protectExisting).not.toHaveBeenCalled();
  expect(JSON.stringify(tree?.toJSON())).not.toContain('Enable protection');
});

test('fresh install plans cannot be repurposed for enabling protection', async () => {
  inspect.mockResolvedValueOnce({ ...review, mode: 'fresh' });
  await show();
  await verify();
  expect(close).toHaveBeenCalledWith({ session: review.session });
  expect(JSON.stringify(tree?.toJSON())).toContain('No deployment');
  expect(apply).not.toHaveBeenCalled();
  expect(protectExisting).not.toHaveBeenCalled();
});

test.each([
  ['E_EASY_PROTECTED', 'already active'],
  ['E_EASY_KEY', 'key changed'],
  ['E_EASY_PROFILE', 'active profile changed'],
  ['E_EASY_OFFLINE', 'Reconnect MyClaw'],
  ['E_EASY_DOCKER', 'Check Docker'],
  ['E_EASY_SSH', 'administrator access'],
  ['E_EASY_RECOVERY', 'at least ten minutes'],
])('a refused check only shows safe guidance for %s', async (code, hint) => {
  inspect.mockRejectedValueOnce({ code, message: 'secret error' });
  await show();
  await verify();
  expect(JSON.stringify(tree?.toJSON())).toContain(hint);
  expect(JSON.stringify(tree?.toJSON())).not.toContain('secret error');
  expect(protectExisting).not.toHaveBeenCalled();
});

test('lost confirmation rechecks local enrollment and exposes a manual retry only after recovery guidance', async () => {
  await show();
  await verify();
  manage.mockResolvedValue('pending');
  protectExisting.mockRejectedValueOnce(new Error('secret error'));
  await press('Enable protection');
  expect(manage).toHaveBeenLastCalledWith(url, 'available');
  expect(JSON.stringify(tree?.toJSON())).toContain('at least ten minutes');
  expect(JSON.stringify(tree?.toJSON())).not.toContain('Restart MyClaw');
  expect(JSON.stringify(tree?.toJSON())).not.toContain('secret error');
  expect(probe).toHaveBeenCalledTimes(1);
  await verify(true);
  await press('Enable protection');
  expect(protectExisting).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(tree?.toJSON())).toContain('Restart MyClaw');
});
