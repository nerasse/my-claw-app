/**
 * The recorder inside the composer it lives in.
 *
 * The unit suite pins the component's own rule. This one pins the rule against its surroundings,
 * because the composer's row changes shape when a take starts: the text field and the spacer are
 * dropped so the take can fill the row. If that reshuffle remounted the recorder, the gesture would
 * die under the thumb on both platforms, which is exactly the failure the unit suite covers for the
 * component alone. A component can be right and still be broken by its parent.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Composer } from '../Composer';
import { deviceBridge } from '../../core/nativeBridge';
import { draftAttachmentsOf } from '../../core/drafts';
import { overlayStore } from '../../core/overlay';

const bridge = deviceBridge as jest.Mocked<typeof deviceBridge>;
const TAKE = { uri: 'file:///cache/voice.m4a', durationMs: 3400, sizeBytes: 13600, mimeType: 'audio/mp4' };

function touch(x: number, y: number): unknown {
  return {
    nativeEvent: { touches: [{ pageX: x, pageY: y }] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: x + y + 1,
      touchBank: [
        {
          touchActive: true,
          startPageX: 0,
          startPageY: 0,
          startTimeStamp: 0,
          currentPageX: x,
          currentPageY: y,
          currentTimeStamp: x + y + 1,
          previousPageX: x,
          previousPageY: y,
          previousTimeStamp: 0,
        },
      ],
    },
  };
}

/**
 * The microphone's host node, by the hint it alone offers: `Pressable` sets responder props of its
 * own, so the presence of those props says nothing about which node holds the take.
 */
function responderNode(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance {
  const hosts = tree.root.findAll(
    node =>
      typeof node.type === 'string' &&
      typeof node.props.onStartShouldSetResponder === 'function' &&
      typeof node.props.accessibilityHint === 'string' &&
      node.props.accessibilityHint.includes('slide left to delete'),
  );
  expect(hosts).toHaveLength(1);
  return hosts[0]!;
}

const THREAD = 'composer-voice-thread';
const VOICE = { threadId: THREAD, mediaBase: 'http://localhost', deviceInfo: null };

let tree: ReactTestRenderer.ReactTestRenderer | null = null;
let failed: jest.Mock;

function mount(): ReactTestRenderer.ReactTestRenderer {
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <Composer
        value=""
        onChange={() => {}}
        onSend={() => {}}
        voice={VOICE}
        onRecordingError={failed}
      />,
    );
  });
  return tree!;
}

beforeEach(() => {
  jest.useFakeTimers();
  failed = jest.fn();
  bridge.startRecording.mockResolvedValue('recording');
  bridge.stopRecording.mockResolvedValue(TAKE);
  bridge.cancelRecording.mockResolvedValue(undefined);
});

afterEach(() => {
  if (tree) ReactTestRenderer.act(() => tree?.unmount());
  tree = null;
  overlayStore.reset();
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.clearAllMocks();
});

describe('a take inside the composer', () => {
  it('survives the row losing its text field', async () => {
    const mounted = mount();
    const mic = responderNode(mounted);
    const pan = mic.props;

    await ReactTestRenderer.act(async () => {
      pan.onResponderGrant(touch(300, 700));
    });

    // The field and the spacer are gone, the microphone stayed: same host instance, same gesture.
    expect(responderNode(mounted) === mic).toBe(true);
    jest.advanceTimersByTime(800);

    await ReactTestRenderer.act(async () => {
      pan.onResponderRelease(touch(300, 700));
    });

    expect(bridge.stopRecording).toHaveBeenCalledTimes(1);
    expect(draftAttachmentsOf(THREAD)).toEqual([
      expect.objectContaining({ uri: TAKE.uri, audioAsVoice: true, durationMs: TAKE.durationMs }),
    ]);
    expect(failed).not.toHaveBeenCalled();
  });

  it('is not mounted at all once there is text to send instead', () => {
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <Composer value="hello" onChange={() => {}} onSend={() => {}} voice={VOICE} />,
      );
    });
    // A written message and a microphone compete for the same corner: the text wins it.
    expect(
      tree!.root.findAll(
        n => typeof n.props.accessibilityHint === 'string' && n.props.accessibilityHint.includes('slide left to delete'),
      ),
    ).toHaveLength(0);
  });

  it('plays a voice chip that only has the server copy', async () => {
    const chip = {
      id: 'voice-server',
      mediaId: 'media-1',
      filename: 'voice.m4a',
      type: 'audio' as const,
      mimeType: 'audio/mp4',
      audioAsVoice: true,
      durationMs: 3400,
    };
    const play = jest.spyOn(bridge, 'playAudio').mockResolvedValue(undefined);
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <GestureHandlerRootView style={{ flex: 1 }}>
          <Composer
            value=""
            onChange={() => {}}
            onSend={() => {}}
            attachments={[chip]}
            voice={{ ...VOICE, deviceInfo: { deviceId: 'dev', token: 'tok', ticket: 't-1' } }}
          />
        </GestureHandlerRootView>,
      );
    });
    const button = tree!.root.find(
      n => n.props.accessibilityLabel === 'Play voice message' && typeof n.props.onPress === 'function',
    );
    await ReactTestRenderer.act(async () => {
      button.props.onPress();
    });
    // The chip has no local uri: its bytes are the server's, reached by media id with the ticket.
    expect(play).toHaveBeenCalledWith('http://localhost/media/media-1?ticket=t-1', 1);
  });

  it('offers the server copy to save on a staged voice note too', async () => {
    const chip = {
      id: 'voice-server',
      mediaId: 'media-1',
      filename: 'voice.m4a',
      type: 'audio' as const,
      mimeType: 'audio/mp4',
      audioAsVoice: true,
      durationMs: 3400,
    };
    const download = jest.spyOn(bridge, 'downloadFile').mockResolvedValue({ path: '/Downloads/voice.m4a' });
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <GestureHandlerRootView style={{ flex: 1 }}>
          <Composer
            value=""
            onChange={() => {}}
            onSend={() => {}}
            attachments={[chip]}
            voice={{ ...VOICE, deviceInfo: { deviceId: 'dev', token: 'tok', ticket: 't-1' } }}
          />
        </GestureHandlerRootView>,
      );
    });
    const button = tree!.root.find(
      n => n.props.accessibilityLabel === 'Download' && typeof n.props.onPress === 'function',
    );
    ReactTestRenderer.act(() => {
      button.props.onPress();
    });
    const option = overlayStore
      .getState()
      .menu?.options.find(entry => 'label' in entry && entry.label === 'Save to Downloads') as
      | { onPress: () => void }
      | undefined;
    expect(option).toBeDefined();
    overlayStore.close();
    await ReactTestRenderer.act(async () => {
      option!.onPress();
    });
    expect(download).toHaveBeenCalledWith(
      'http://localhost/media/media-1?ticket=t-1',
      'voice.m4a',
      false,
      expect.any(String),
    );
    download.mockRestore();
  });
});
