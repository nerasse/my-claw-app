/**
 * A voice take belongs to the conversation that started it.
 *
 * The recorder is one device-wide resource, so its take cannot live in whichever composer is on
 * screen: switching conversations used to carry the locked recorder into the other chat, where
 * stopping it staged the note in that chat instead of the one that recorded it.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ChatScreen } from '../ChatScreen';
import { chatStore } from '../../core/chat';
import { clearAllDrafts, draftAttachmentsOf } from '../../core/drafts';
import { deviceBridge, deviceEvents, VOICE_STATUS_EVENT } from '../../core/nativeBridge';
import { ThemeContext } from '../../theme';
import { lightPalette } from '../../theme/palettes';
import { waitFor } from '../../../test-utils/render';

const bridge = deviceBridge as jest.Mocked<typeof deviceBridge>;
const noop = (): void => {};
const A = 'voice-thread-a';
const B = 'voice-thread-b';
const TAKE = { uri: 'file:///cache/voice-a.m4a', durationMs: 3400, sizeBytes: 13600, mimeType: 'audio/mp4' };

function props(threadId: string) {
  return {
    threadId,
    title: 'A conversation',
    subtitle: '',
    connectionState: 'connected',
    mediaBase: 'http://localhost',
    deviceInfo: { deviceId: 'dev-test', token: 'token-test' },
    autoFocusHero: false,
    onOpenDrawer: noop,
    onStatusPress: noop,
    onSend: noop,
    locationEnabled: false,
    onBubbleMenu: noop,
    onResend: noop,
    onOpenImage: noop,
    onOpenText: noop,
    onOpenVideo: noop,
    onOpenPdf: noop,
    onOpenHtml: noop,
    onOpenOffice: noop,
    onOpenArchive: noop,
    onOpenFile: noop,
    onOpenMenu: noop,
    onOpenModel: noop,
    onCommandEntered: () => false,
    streaming: false,
    onStop: noop,
    onQuestionReply: noop,
    onNewThread: noop,
    subagentDoors: new Map(),
    onLoadOlder: noop,
  } as unknown as React.ComponentProps<typeof ChatScreen>;
}

let clock = 0;
function touch(x: number, y: number, previous?: { x: number; y: number }): unknown {
  const timestamp = ++clock;
  return {
    nativeEvent: { touches: [{ pageX: x, pageY: y }] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: timestamp,
      touchBank: [
        {
          touchActive: true,
          startPageX: 0,
          startPageY: 0,
          startTimeStamp: 0,
          currentPageX: x,
          currentPageY: y,
          currentTimeStamp: timestamp,
          previousPageX: previous?.x ?? x,
          previousPageY: previous?.y ?? y,
          previousTimeStamp: 0,
        },
      ],
    },
  };
}

function responder(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance {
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

let tree: ReactTestRenderer.ReactTestRenderer | null = null;

function render(threadId: string): ReactTestRenderer.ReactTestRenderer {
  const element = (id: string) => (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeContext.Provider value={{ palette: lightPalette, dark: false, mode: 'light', themeId: 'sable' }}>
        <ChatScreen {...props(id)} />
      </ThemeContext.Provider>
    </GestureHandlerRootView>
  );
  if (!tree) {
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(element(threadId));
    });
  } else {
    ReactTestRenderer.act(() => {
      tree!.update(element(threadId));
    });
  }
  return tree!;
}

/** Hold the microphone, slide up to lock, and lift: the hands-free take on thread A. */
async function lockRecordingOn(threadId: string): Promise<void> {
  const mounted = render(threadId);
  const mic = responder(mounted);
  await ReactTestRenderer.act(async () => {
    mic.props.onResponderGrant(touch(300, 700));
  });
  await ReactTestRenderer.act(async () => {
    mic.props.onResponderMove(touch(302, 600, { x: 300, y: 700 }));
    mic.props.onResponderRelease(touch(302, 600));
  });
  expect(
    mounted.root.findAll(n => n.props.accessibilityLabel === 'Recording, hands free').length,
  ).toBeGreaterThan(0);
}

function labels(mounted: ReactTestRenderer.ReactTestRenderer, label: string): ReactTestRenderer.ReactTestInstance[] {
  return mounted.root.findAll(
    n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  );
}

function allLabelled(mounted: ReactTestRenderer.ReactTestRenderer, label: string): ReactTestRenderer.ReactTestInstance[] {
  return mounted.root.findAll(n => n.props.accessibilityLabel === label);
}

beforeEach(() => {
  jest.useFakeTimers();
  clearAllDrafts();
  chatStore.clearAll();
  chatStore.seedHistory(A, [{ role: 'user', ts: '2026-01-01T00:00:01.000Z', id: 'a-1', text: 'hello' }]);
  chatStore.seedHistory(B, [{ role: 'user', ts: '2026-01-01T00:00:02.000Z', id: 'b-1', text: 'other' }]);
  bridge.startRecording.mockReset().mockResolvedValue('file:///cache/voice-a.m4a');
  bridge.stopRecording.mockReset().mockResolvedValue(TAKE);
  bridge.cancelRecording.mockReset().mockResolvedValue(undefined);
  bridge.uploadFile.mockClear();
});

afterEach(() => {
  if (tree) ReactTestRenderer.act(() => tree?.unmount());
  tree = null;
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('a locked take stays on its conversation and stops there after a session switch', async () => {
  await lockRecordingOn(A);

  render(B);
  expect(labels(tree!, 'Stop recording')).toHaveLength(0);
  expect(allLabelled(tree!, 'Recording in another conversation').length).toBeGreaterThan(0);
  expect(bridge.stopRecording).not.toHaveBeenCalled();

  render(A);
  expect(labels(tree!, 'Stop recording')).toHaveLength(1);

  const stop = labels(tree!, 'Stop recording')[0]!;
  await ReactTestRenderer.act(async () => {
    stop.props.onPress();
  });
  await waitFor(() => draftAttachmentsOf(A).length === 1);
  await waitFor(() => draftAttachmentsOf(A)[0]?.mediaId === 'media-1');

  // The take landed in the conversation that started it, and no other.
  expect(draftAttachmentsOf(A)).toEqual([
    expect.objectContaining({ uri: TAKE.uri, audioAsVoice: true, durationMs: TAKE.durationMs, mediaId: 'media-1' }),
  ]);
  expect(draftAttachmentsOf(B)).toHaveLength(0);
  // The upload carried its thread, not whichever composer was showing when the stop landed.
  expect(bridge.uploadFile.mock.calls[0]?.[4]).toBe(A);
});

test('a notification stop while reading another chat lands in the origin conversation', async () => {
  await lockRecordingOn(A);

  render(B);
  await ReactTestRenderer.act(async () => {
    deviceEvents.emit(VOICE_STATUS_EVENT, { state: 'stopped', recording: TAKE });
  });
  await waitFor(() => draftAttachmentsOf(A).length === 1);
  // A second copy of the same native frame is not a second note.
  await ReactTestRenderer.act(async () => {
    deviceEvents.emit(VOICE_STATUS_EVENT, { state: 'stopped', recording: TAKE });
  });

  expect(draftAttachmentsOf(A)).toHaveLength(1);
  expect(draftAttachmentsOf(B)).toHaveLength(0);
  // The chat on screen did not adopt the take.
  expect(labels(tree!, 'Remove voice message')).toHaveLength(0);
  expect(bridge.uploadFile.mock.calls[0]?.[4]).toBe(A);

  // Opening the origin conversation finds the note waiting there.
  render(A);
  expect(labels(tree!, 'Remove voice message')).toHaveLength(1);
  expect(draftAttachmentsOf(A)).toHaveLength(1);
});

test('a locked take survives leaving the chat screen and lands in its draft', async () => {
  await lockRecordingOn(A);
  ReactTestRenderer.act(() => tree?.unmount());
  tree = null;

  await ReactTestRenderer.act(async () => {
    deviceEvents.emit(VOICE_STATUS_EVENT, { state: 'stopped', recording: TAKE });
  });
  await waitFor(() => draftAttachmentsOf(A).length === 1);
  expect(draftAttachmentsOf(B)).toHaveLength(0);

  render(A);
  expect(labels(tree!, 'Remove voice message').length).toBeGreaterThan(0);
});
