/**
 * What a child's run ending means for the drawer above it.
 *
 * The drawer's row for a conversation says how many sub-agents it still has working, and that
 * number is read off the session listing. Nothing refreshed the listing while the owner stayed in
 * a child's own chat, so its parent kept saying "1 sub-agent working" over an idle child -- the
 * one surface that contradicts the run end the chat just drew (owner, 2026-11-26).
 */
const mockSend = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
jest.mock('../connection', () => ({ connection: { send: (frame: string) => mockSend(frame) } }));

import { chatStore } from '../chat';
import { routeServerFrame, type ServerFrameHandlers } from '../frameRouter';
import type { ServerFrame } from '../protocol';

const handlers = {
  activeThreadId: () => 'sub-0123456789abcdef',
  subagentParent: () => 'parent-thread',
} as unknown as ServerFrameHandlers;

function route(frame: ServerFrame): void {
  routeServerFrame(frame, handlers);
}

const sentTypes = (): string[] => mockSend.mock.calls.map(([frame]) => (JSON.parse(frame) as { type: string }).type);

beforeEach(() => {
  mockSend.mockClear();
  chatStore.clearAll();
});

test("a child's run ending asks for the listing again, so the drawer's count follows it", () => {
  chatStore.startRun('sub-0123456789abcdef', 'r1');
  route({ type: 'chat.run.end', threadId: 'sub-0123456789abcdef', reason: 'done' });
  expect(sentTypes()).toContain('session.list');
});

test('a conversation ending does not: its own row is what the listing would re-read', () => {
  chatStore.startRun('parent-thread', 'r1');
  route({ type: 'chat.run.end', threadId: 'parent-thread', reason: 'done' });
  expect(sentTypes()).not.toContain('session.list');
});
