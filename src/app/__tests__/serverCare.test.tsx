import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, NativeModules, Platform, Text } from 'react-native';
import { describeStatus, finishServerCare, ServerCare } from '../ServerCare';

const original = Platform.OS;
const url = 'wss://vps.example.org/my-claw-app';
const manage = jest.fn();
const afterPair = jest.fn();
let tree: ReactTestRenderer.ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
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

test('ordinary pairing stays silent and raw native exceptions never reach the user', async () => {
  afterPair.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('secret'));
  await finishServerCare(url);
  expect(Alert.alert).not.toHaveBeenCalled();
  await finishServerCare(url);
  expect(Alert.alert).toHaveBeenCalledWith('Check your server', expect.not.stringContaining('secret'));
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
  const button = tree!.root.find(n => n.props.accessibilityRole === 'button' &&
    n.findAllByType(Text).some(t => t.props.children === 'Back up now') && typeof n.props.onPress === 'function');
  await act(async () => { button.props.onPress(); });
  expect(manage).toHaveBeenCalledTimes(1);
  const buttons = jest.mocked(Alert.alert).mock.calls[0]?.[2];
  await act(async () => { buttons?.[1]?.onPress?.(); });
  expect(manage).toHaveBeenLastCalledWith(url, 'backup');
  expect(JSON.stringify(tree?.toJSON())).toContain('Healthy');
});
