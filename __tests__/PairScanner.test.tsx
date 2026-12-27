/**
 * The scanner is the app's second camera surface: opening it must ask for the permission itself,
 * and a refused or blocked grant must say why and leave a way out, never a silent empty frame.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { AppState, Linking, PermissionsAndroid, Platform, Text } from 'react-native';
import { PairScanner } from '../src/components/PairScanner';

const expoCamera = require('expo-camera') as {
  Camera: {
    getCameraPermissionsAsync: jest.Mock;
    requestCameraPermissionsAsync: jest.Mock;
  };
};

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map(node => [node.props.children].flat(Infinity).join(''));
}

function hasCamera(tree: ReactTestRenderer.ReactTestRenderer): boolean {
  return tree.root.findAll(node => String(node.type) === 'CameraView').length > 0;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve();
    });
  }
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = tree.root.findAll(
    node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
    { deep: true },
  )[0];
  if (!target) throw new Error(`no pressable labelled ${label}`);
  await ReactTestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush();
}

async function renderScanner(props: { onClose?: () => void } = {}): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<PairScanner onCode={jest.fn()} onClose={props.onClose ?? jest.fn()} />);
  });
  await flush();
  return tree;
}

let originalOs: typeof Platform.OS;

beforeEach(() => {
  originalOs = Platform.OS;
  Platform.OS = 'android';
  expoCamera.Camera.requestCameraPermissionsAsync.mockReset();
  expoCamera.Camera.getCameraPermissionsAsync.mockReset();
});

afterEach(() => {
  Platform.OS = originalOs;
  jest.restoreAllMocks();
});

test('opening the scanner asks for the camera permission and shows the camera once granted', async () => {
  const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
  const request = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);

  const tree = await renderScanner();

  expect(check).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.CAMERA);
  expect(request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.CAMERA);
  expect(hasCamera(tree)).toBe(true);
});

test('a refused camera permission shows why and offers to ask again', async () => {
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
  const request = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);

  const tree = await renderScanner();

  expect(hasCamera(tree)).toBe(false);
  expect(texts(tree).join('|')).toContain('The scanner needs the camera.');
  expect(texts(tree).join('|')).toContain('Allow');

  request.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  await press(tree, 'Allow the camera');

  expect(request).toHaveBeenCalledTimes(2);
  expect(hasCamera(tree)).toBe(true);
});

test('a blocked camera permission points at the settings, and enabling it there shows the camera', async () => {
  const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  let onAppState: ((state: string) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, handler: (state: string) => void) => {
    if (type === 'change') onAppState = handler;
    return { remove: jest.fn() };
  }) as unknown as typeof AppState.addEventListener);

  const tree = await renderScanner();

  expect(texts(tree).join('|')).toContain('Camera access is off for this app');
  await press(tree, 'Open the system settings');
  expect(openSettings).toHaveBeenCalled();

  // The owner enables the camera in the system settings and comes back.
  check.mockResolvedValue(true);
  await ReactTestRenderer.act(async () => {
    onAppState?.('active');
  });
  await flush();
  expect(hasCamera(tree)).toBe(true);
});

test('a camera check that fails says so instead of rendering nothing', async () => {
  jest.spyOn(PermissionsAndroid, 'check').mockRejectedValue(new Error('permissions unavailable'));
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  const onClose = jest.fn();

  const tree = await renderScanner({ onClose });

  expect(hasCamera(tree)).toBe(false);
  expect(texts(tree).join('|')).toContain('The camera is not available. Type the code instead.');
  await press(tree, 'Type the code instead');
  expect(onClose).toHaveBeenCalled();
});

describe('on iOS', () => {
  beforeEach(() => {
    Platform.OS = 'ios';
  });

  test('the scanner asks expo-camera for the grant and shows the camera once allowed', async () => {
    expoCamera.Camera.requestCameraPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true, status: 'denied' });

    const tree = await renderScanner();

    expect(expoCamera.Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(hasCamera(tree)).toBe(false);
    expect(texts(tree).join('|')).toContain('The scanner needs the camera.');

    expoCamera.Camera.requestCameraPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true, status: 'granted' });
    await press(tree, 'Allow the camera');
    expect(hasCamera(tree)).toBe(true);
  });
});
