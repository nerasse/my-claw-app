/**
 * The liveness watch: a run whose end frame never arrived holds its thread live for good, and
 * the only witness that can settle it is the server. These tests drive `runWatchCheck` with an
 * explicit clock, against the store's own stamps.
 */
const mockSend = jest.fn<Promise<boolean>, [string]>(() => Promise.resolve(true));
jest.mock('../connection', () => ({ connection: { send: (frame: string) => mockSend(frame) } }));

import { chatStore } from '../chat';
import { resetRunWatch, runWatchCheck } from '../runWatch';

const THREAD = 'conv-1';
const SUB = 'sub-0123456789abcdef';
const SESSION_LIST = JSON.stringify({ type: 'session.list' });

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-01T13:00:00.000Z'));
  mockSend.mockClear();
  chatStore.clearAll();
  resetRunWatch();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('the run liveness watch', () => {
  test('asks the server for the truth about a run silent past the first threshold', () => {
    chatStore.startRun(THREAD, 'r1');
    // No frame has named the thread: the run is as silent as it can be the moment it opened.
    jest.setSystemTime(new Date('2026-12-01T13:03:00.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledWith(SESSION_LIST);
  });

  test('a run the server is still talking about is left alone', () => {
    chatStore.startRun(THREAD, 'r1');
    jest.setSystemTime(new Date('2026-12-01T13:02:59.000Z'));
    runWatchCheck();
    expect(mockSend).not.toHaveBeenCalled();
  });

  test('backs off while the silence holds, and one ask at a time', () => {
    chatStore.startRun(THREAD, 'r1');
    // First ask at 3 min of silence.
    jest.setSystemTime(new Date('2026-12-01T13:03:00.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledTimes(1);
    // The next ask waits for the doubled gap, and the floor keeps the ticks between them quiet.
    jest.setSystemTime(new Date('2026-12-01T13:05:59.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date('2026-12-01T13:09:00.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  test('a frame that names the thread resets the ladder', () => {
    chatStore.startRun(THREAD, 'r1');
    jest.setSystemTime(new Date('2026-12-01T13:03:00.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledTimes(1);
    // The server speaks again: the silence is counted afresh, from the shorter first rung.
    chatStore.noteThreadActivity(THREAD);
    jest.setSystemTime(new Date('2026-12-01T13:05:59.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date('2026-12-01T13:08:00.000Z'));
    runWatchCheck();
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  test('nothing is asked once no run is held active', () => {
    jest.setSystemTime(new Date('2026-12-01T14:00:00.000Z'));
    runWatchCheck();
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe('what a listing may settle', () => {
  test('a sub-agent run survives a session list that never lists it', () => {
    chatStore.startRun(SUB, 'r1');
    // The listing walks conversations only: the child is absent, and that absence is not its end.
    chatStore.seedRuns([THREAD]);
    expect(chatStore.hasActiveRun(SUB)).toBe(true);
  });

  test('a conversation the listing no longer holds is settled, silence or not', () => {
    chatStore.startRun(THREAD, 'r1');
    chatStore.seedRuns([]);
    expect(chatStore.hasActiveRun(THREAD)).toBe(false);
  });
});
