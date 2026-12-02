/**
 * The Updates page: the restart-the-download escape while a transfer is stuck, and the rest of
 * the page unchanged around it (owner, 2026-10-15: a stalled APK download left the button
 * disabled for the native read timeout, with no way out but killing the app).
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Text } from 'react-native';
import { UpdatesScreen } from '../UpdatesScreen';
import type { AppUpdatePhase } from '../../core/appUpdate';
import type { UpdateChannelChoice } from '../../core/prefs';
import type { UpdatePhase } from '../../core/serverUpdate';

jest.mock('../../core/appUpdateRuntime', () => ({ appUpdateSupported: true }));
jest.mock('../../core/connection', () => ({ connection: { send: jest.fn(() => Promise.resolve(true)) } }));
// The store raises a notice on a channel change; its 3.5 s timer outlives the test run.
jest.mock('../../core/overlay', () => ({ overlayStore: { notify: jest.fn() } }));

import { connection } from '../../core/connection';
import { updateChannelStore } from '../../core/updateChannel';

let send: jest.Mock;
beforeEach(() => {
  send = (connection.send as unknown as jest.Mock);
  send.mockClear();
  updateChannelStore.replace({ type: 'update.channel.result', channel: 'stable' });
});

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
}

function byLabel(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  return tree.root.findAll(
    node => node.props?.accessibilityLabel === label && typeof node.props?.onPress === 'function',
  );
}

function render(props: {
  appUpdatePhase: AppUpdatePhase;
  storeManaged?: boolean;
  onAppUpdateRestart?: () => void;
  updateChannel?: UpdateChannelChoice;
  onUpdateChannelChange?: (value: UpdateChannelChoice) => void;
}): ReactTestRenderer.ReactTestRenderer {
  let tree: ReactTestRenderer.ReactTestRenderer | null = null;
  const updatePhase: UpdatePhase = { kind: 'idle' };
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <UpdatesScreen
        connected
        serverVersion="0.7.113"
        appVersion="0.6.152"
        updatePhase={updatePhase}
        appUpdatePhase={props.appUpdatePhase}
        storeManaged={props.storeManaged ?? false}
        now={0}
        updateOnMobileData={false}
        onUpdateOnMobileDataChange={() => {}}
        updateChannel={props.updateChannel ?? 'default'}
        onUpdateChannelChange={props.onUpdateChannelChange ?? (() => {})}
        onUpdateServer={() => {}}
        onAppUpdate={() => {}}
        onAppUpdateRestart={props.onAppUpdateRestart ?? (() => {})}
        onAppUpdateInstallSettings={() => {}}
        onBack={() => {}}
      />,
    );
  });
  return tree!;
}

describe('UpdatesScreen', () => {
  it('offers the restart while a download runs, and hands the tap to it', () => {
    const onAppUpdateRestart = jest.fn();
    const tree = render({
      appUpdatePhase: { kind: 'downloading', version: '0.6.153', apkSize: 47_000_000, progress: 0.2 },
      onAppUpdateRestart,
    });
    const restart = byLabel(tree, 'Restart the app download');
    expect(restart.length).toBe(1);
    ReactTestRenderer.act(() => {
      restart[0]!.props.onPress();
    });
    expect(onAppUpdateRestart).toHaveBeenCalledTimes(1);
    expect(texts(tree).join('|')).toContain('stuck? restarting drops the partial file and starts over');
  });

  it('has no restart when nothing is downloading', () => {
    const tree = render({ appUpdatePhase: { kind: 'available', version: '0.6.153', apkSize: 47_000_000 } });
    expect(byLabel(tree, 'Restart the app download').length).toBe(0);
  });

  it('an error keeps the plain retry: no restart button, the message stays', () => {
    const tree = render({ appUpdatePhase: { kind: 'error', message: 'download failed' } });
    expect(byLabel(tree, 'Restart the app download').length).toBe(0);
    expect(texts(tree).join('|')).toContain('download failed');
  });

  it('offers the three channels and hands the tap over', () => {
    const onUpdateChannelChange = jest.fn();
    const tree = render({ appUpdatePhase: { kind: 'uptodate', version: '0.6.253' }, onUpdateChannelChange });
    expect(byLabel(tree, 'Update channel Follow server').length).toBe(1);
    expect(byLabel(tree, 'Update channel Stable').length).toBe(1);
    const nightly = byLabel(tree, 'Update channel Nightly');
    expect(nightly.length).toBe(1);
    expect(texts(tree).join('|')).toContain('the server picks the channel');
    ReactTestRenderer.act(() => {
      nightly[0]!.props.onPress();
    });
    expect(onUpdateChannelChange).toHaveBeenCalledWith('nightly');
  });

  it('a store build checks and tells, and hides every self-update control', () => {
    const tree = render({
      appUpdatePhase: { kind: 'available', version: '0.6.258', apkSize: 47_000_000 },
      storeManaged: true,
    });
    expect(texts(tree).join('|')).toContain('your F-Droid client delivers the update');
    expect(texts(tree).join('|')).toContain('Check again');
    // A store build cannot download, cannot install, cannot pick a channel the store ignores.
    expect(byLabel(tree, 'Update channel Nightly').length).toBe(0);
    expect(texts(tree).join('|')).not.toContain('Download on mobile data');
    expect(texts(tree).join('|')).not.toContain('tap Install');
  });

  it('hides the server channel section until the server has answered', () => {
    updateChannelStore.replace({ type: 'update.channel.result', channel: 'stable' });
    const tree = render({ appUpdatePhase: { kind: 'uptodate', version: '0.6.253' } });
    expect(byLabel(tree, 'Server update channel').length).toBe(1);
    expect(texts(tree).join('|')).toContain('channel · stable');
  });

  it('says what the current channel means, and moves when a switch lands', () => {
    const tree = render({ appUpdatePhase: { kind: 'uptodate', version: '0.6.254' } });
    expect(texts(tree).join('|')).toContain('tagged releases only');
    ReactTestRenderer.act(() => {
      updateChannelStore.replace({ type: 'update.channel.result', channel: 'nightly' });
    });
    expect(texts(tree).join('|')).toContain('builds of main');
    expect(texts(tree).join('|')).toContain('channel · nightly');
  });

  it('shows the switch in flight instead of a dead button', () => {
    const tree = render({ appUpdatePhase: { kind: 'uptodate', version: '0.6.254' } });
    ReactTestRenderer.act(() => {
      updateChannelStore.sending();
    });
    expect(texts(tree).join('|')).toContain('switching…');
  });

  it('switches the server channel through the picker and the confirmation', () => {
    const tree = render({ appUpdatePhase: { kind: 'uptodate', version: '0.6.253' } });
    ReactTestRenderer.act(() => {
      byLabel(tree, 'Server update channel')[0]!.props.onPress();
    });
    const nightly = byLabel(tree, 'Nightly');
    expect(nightly.length).toBe(1);
    ReactTestRenderer.act(() => {
      nightly[0]!.props.onPress();
    });
    // The confirmation sheet says what the switch does before anything is sent (the mount
    // read is a different frame).
    expect(send.mock.calls.some(c => c[0].includes('update.channel.set'))).toBe(false);
    const confirm = tree.root.findAll(
      node => node.props?.accessibilityRole === 'button' && typeof node.props?.onPress === 'function',
    );
    const switchRow = confirm.find(node => {
      const label = node.props.accessibilityLabel ?? node.props.children;
      return typeof label === 'string' && label.includes('Switch to nightly');
    });
    expect(switchRow).toBeDefined();
    ReactTestRenderer.act(() => {
      switchRow!.props.onPress();
    });
    const set = send.mock.calls.find(c => c[0].includes('update.channel.set'));
    expect(set).toBeDefined();
    expect(set![0]).toContain('"channel":"nightly"');
  });

  it('a device on nightly says what it follows', () => {
    const tree = render({ appUpdatePhase: { kind: 'uptodate', version: '0.6.253' }, updateChannel: 'nightly' });
    expect(texts(tree).join('|')).toContain('builds of main');
  });
});
