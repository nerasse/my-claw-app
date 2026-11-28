/**
 * The run's clock: live frames vs the server's log.
 *
 * Live frames mint the run's startTs from the device clock at frame arrival, while the log's
 * run_start is written after routing and snapshot. The same run therefore showed a longer
 * span live than after a reload ("2.1 s" live vs "643 ms" reloaded, measured 2026-11-28).
 * Once a page carries the run's own meta, the server's clock wins on the items too.
 */

import { chatStore } from '../chat';
import type { HistoryEntry } from '../protocol';

const T = 'thread-clock';
const ISO = (ms: number): string => new Date(ms).toISOString();
const T0 = Date.parse('2026-11-28T20:00:00.000Z');

beforeEach(() => {
  chatStore.clearAll();
  jest.useRealTimers();
});

test('a page carrying the running run meta moves the items onto the server clock', () => {
  jest.useFakeTimers();
  // The device clock has already run 2.1 s when the run's start frame arrives.
  jest.setSystemTime(T0 + 2_100);
  chatStore.addUserMessage(T, 'e-user', 'go', []);
  chatStore.startRun(T, 'run-1');
  chatStore.startStream(T, 'b-answer');
  chatStore.appendDelta(T, 'b-answer', 'hello');
  jest.useRealTimers();

  const item = (): { startTs?: number; endTs?: number } | undefined => {
    const found = chatStore.getItems(T).find(entry => entry.id === 'b-answer');
    return found?.run;
  };
  expect(item()?.startTs).toBe(T0 + 2_100);

  // The server's page: run_start was journalled at T0, the run is still going.
  const entries: HistoryEntry[] = [
    { id: 'e-user', role: 'user', text: 'go', ts: ISO(T0), attachments: [] },
    {
      id: 'b-answer',
      role: 'assistant',
      text: 'hello',
      ts: ISO(T0 + 643),
      attachments: [],
      run: { id: 'run-1', status: 'running', startTs: ISO(T0) },
    },
  ];
  chatStore.handleSyncResult(T, entries, 'b-answer', 'b-answer', true, undefined, undefined, false, 0);

  expect(item()?.startTs).toBe(T0);
  expect(item()?.endTs).toBeUndefined();
});

test('a lastRun verdict settles the run on the server clock, start included', () => {
  jest.useFakeTimers();
  jest.setSystemTime(T0 + 5_000);
  chatStore.addUserMessage(T, 'e-user', 'go', []);
  chatStore.startRun(T, 'run-9');
  chatStore.startStream(T, 'b-x');
  chatStore.appendDelta(T, 'b-x', 'hi');
  jest.useRealTimers();

  chatStore.handleSyncResult(T, [], 'b-x', 'b-x', false, undefined, undefined, false, 0, {
    id: 'run-9',
    status: 'done',
    startTs: ISO(T0),
    endTs: ISO(T0 + 643),
  });

  const found = chatStore.getItems(T).find(entry => entry.id === 'b-x');
  expect(found?.run?.status).toBe('done');
  expect(found?.run?.startTs).toBe(T0);
  expect(found?.run?.endTs).toBe(T0 + 643);
});
