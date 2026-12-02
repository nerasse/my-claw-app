/**
 * The update modal on a store build: F-Droid owns the install, so an available update is
 * told, not offered. The primary action (Download) would hand the store an APK it cannot
 * install over its own signature, so the card keeps only Later.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Text } from 'react-native';
import { AppUpdateModal } from '../AppUpdateModal';
import type { AppUpdatePhase } from '../../core/appUpdate';

jest.mock('../../core/nativeBridge', () => ({
  deviceBridge: {},
  useTransferProgress: () => null,
  deviceEvents: { on: () => () => {} },
}));

function render(props: { storeManaged: boolean }): ReactTestRenderer.ReactTestRenderer {
  let tree: ReactTestRenderer.ReactTestRenderer | null = null;
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <AppUpdateModal
        phase={available}
        currentVersion="0.6.257"
        storeManaged={props.storeManaged}
        onPrimary={() => {}}
        onDismiss={() => {}}
      />,
    );
  });
  return tree!;
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
}

function primaryButtons(tree: ReactTestRenderer.ReactTestRenderer) {
  return tree.root.findAll(
    node => typeof node.props?.onPress === 'function' && node.props?.accessibilityLabel?.endsWith('app update'),
  );
}

const available: AppUpdatePhase = { kind: 'available', version: '0.6.258', apkSize: 47_000_000 };

describe('AppUpdateModal on a store build', () => {
  it('tells where the update lives instead of offering a download', () => {
    const tree = render({ storeManaged: true });
    expect(texts(tree).join('|')).toContain('F-Droid delivers it');
    expect(primaryButtons(tree).length).toBe(0);
  });

  it('the github lineage keeps the one-tap download', () => {
    const tree = render({ storeManaged: false });
    expect(texts(tree).join('|')).toContain('0.6.258');
    expect(primaryButtons(tree).length).toBe(1);
  });
});
