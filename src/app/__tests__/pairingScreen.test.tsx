/**
 * A store build (the fdroid flavor) ships no proprietary scanner, so the QR button must not be
 * offered there: the camera would open and never fire, a dead end with no explanation. The typed
 * code path is the pairing route on those builds, same as on the web.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Text } from 'react-native';
import { PairingScreen } from '../PairingScreen';

jest.mock('../../core/platform', () => ({ scannerSupported: true }));
jest.mock('../../core/pairingClient', () => ({
  pairingStatus: () => ({ phase: 'idle' }),
  startPairing: jest.fn(),
  cancelPairing: jest.fn(),
  requestAccess: jest.fn(),
  onPairingStatus: () => () => {},
}));
jest.mock('../../core/serverUrl', () => ({
  isValidServerUrl: () => true,
}));
jest.mock('../../core/keyboard', () => ({ useDismissKeyboard: () => {} }));
jest.mock('../../components/PairScanner', () => ({ PairScanner: () => null }));
jest.mock('../../core/connection', () => ({ connection: { send: jest.fn(() => Promise.resolve(true)) } }));

import { setAppStoreForTest, resetAppStore } from '../../core/appStore';

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map(node => [node.props.children].flat(Infinity).join(''));
}

function hasScanButton(tree: ReactTestRenderer.ReactTestRenderer): boolean {
  return tree.root.findAll(node => node.props?.accessibilityLabel === 'Scan a pairing code').length > 0;
}

function render(): ReactTestRenderer.ReactTestRenderer {
  let tree: ReactTestRenderer.ReactTestRenderer | null = null;
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <PairingScreen
        serverUrl="https://example.invalid"
        onUrlChange={() => {}}
        pairing={{ phase: 'idle' }}
        onClose={() => {}}
      />,
    );
  });
  return tree!;
}

afterEach(() => {
  ReactTestRenderer.act(() => {
    resetAppStore();
  });
});

describe('PairingScreen on a store build', () => {
  it('offers the scan on the github lineage', () => {
    const tree = render();
    expect(hasScanButton(tree)).toBe(true);
    expect(texts(tree).join('|')).toContain('scan the QR');
  });

  it('a store build hides the scan and points at the typed code', () => {
    ReactTestRenderer.act(() => {
      setAppStoreForTest('fdroid');
    });
    const tree = render();
    expect(hasScanButton(tree)).toBe(false);
    expect(texts(tree).join('|')).toContain('type the code it shows');
  });
});
