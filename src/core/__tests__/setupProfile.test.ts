import { DeviceEventEmitter } from 'react-native';
import { instructionsStore } from '../instructions';
import { deviceBridge } from '../nativeBridge';
import type { InstructionEntry } from '../protocol';
import {
  previewProfile, ProfileConflict, profileNotes, profileQuestions, profileTemplates, saveProfile,
  type ProfileDraft, type ProfileTemplate,
} from '../setupProfile';

const bridge = jest.mocked(deviceBridge);
const user: InstructionEntry = {
  file: 'USER.md', workspace: 'default', origin: 'own', from: 'default', template: true, bytes: 42, sha: 'original',
};
const soul: InstructionEntry = { ...user, file: 'SOUL.md' };
const templates = profileTemplates([user, soul]);
const signal = () => new AbortController().signal;
const drafts: ProfileDraft[] = templates.map(template => ({...template, content: 'text', notes: 'text'}));

function list(entries: InstructionEntry[]) {
  instructionsStore.receive({
    type: 'instructions.list.result', entries, nested: [], files: ['USER.md', 'SOUL.md'], maxBytes: 262144,
  });
}

function emit(frame: Record<string, unknown>) {
  DeviceEventEmitter.emit('claw:ws:message', {text: JSON.stringify(frame)});
}

function answer(frame: Record<string, unknown>) {
  bridge.sendMessage.mockImplementationOnce(async () => { emit(frame); return true; });
}

function read(file: ProfileTemplate['file'], over: Record<string, unknown> = {}) {
  answer({type: 'instructions.file', file, workspace: 'default', editable: true,
    origin: 'own', sha: 'original', content: 'Initial rules', ...over});
}

beforeEach(() => {
  jest.clearAllMocks();
  list([user, soul]);
});

test('only the default workspace’s live, confirmed templates are candidates', () => {
  expect(profileTemplates([soul, user]).map(t => t.file)).toEqual(['USER.md', 'SOUL.md']);
  const protectedEntries: InstructionEntry[] = [
    { ...user, template: false }, { ...user, template: undefined }, { ...user, workspace: 'work' },
    { ...user, origin: 'inherited' }, { ...user, off: true }, { ...user, empty: true },
    { ...user, origin: 'off' }, { ...user, sha: '' }, { ...user, file: 'AGENTS.md' },
  ];
  for (const entry of protectedEntries) expect(profileTemplates([entry])).toEqual([]);
});

test('one Markdown item per answer, no empty items or cross-file fields, in both languages', () => {
  const values = { name: '  Lou \n  Martin ', language: '  ', assistant: 'Milo', tone: 'Tutoiement' };
  expect(profileNotes(profileQuestions(false)['USER.md'], values)).toBe('- **Preferred name** — Lou Martin');
  const french = profileNotes(profileQuestions(true)['SOUL.md'], values);
  expect(french).toContain('**Nom de l’assistant** — Milo');
  expect(french).toContain('**Ton** — Tutoiement');
  expect(french).not.toContain('Lou');
});

test('preview skips empty sections, preserves the shipped SOUL and creates a fallback without a sha', async () => {
  list([user, {...soul, origin: 'fallback'}]);
  read('SOUL.md', {origin: 'fallback'});
  const changes = await previewProfile(profileTemplates(instructionsStore.getSnapshot().entries), {assistant: 'Milo'}, signal(), false);
  expect(changes).toHaveLength(1);
  expect(changes[0]?.content).toBe('Initial rules\n\n## Conversation preferences\n\n- **Assistant name** — Milo\n');
  expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
  answer({type: 'instructions.saved', file: 'SOUL.md', workspace: 'default', ok: true, sha: 'updated'});
  const confirmed = jest.fn();
  await saveProfile(changes, signal(), confirmed);
  expect(confirmed).toHaveBeenCalledWith('SOUL.md');
  expect(JSON.parse(bridge.sendMessage.mock.calls[1]![0])).toEqual({
    type: 'instructions.set', file: 'SOUL.md', workspace: 'default', content: changes[0]?.content,
  });
});

test.each([{sha: 'changed'}, {editable: false}, {origin: 'inherited'}])('stale template during preview refuses any write %p', async over => {
  read('USER.md', over);
  await expect(previewProfile(templates, {name: 'Lou'}, signal())).rejects.toBeInstanceOf(ProfileConflict);
  expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
  expect(bridge.sendMessage.mock.calls[0]![0]).not.toContain('Lou');
});

test('a layer disabled on another device between writes is left untouched even if the hash is unchanged', async () => {
  const confirmed = jest.fn();
  bridge.sendMessage.mockImplementationOnce(async () => {
    list([user, {...soul, origin: 'off', off: true, empty: true}]);
    emit({type: 'instructions.saved', file: 'USER.md', workspace: 'default', ok: true, sha: 'new-user'});
    return true;
  });
  await expect(saveProfile(drafts, signal(), confirmed)).rejects.toBeInstanceOf(ProfileConflict);
  expect(confirmed.mock.calls).toEqual([['USER.md']]);
  expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
});

test('a refused first file stops the second and a partial save reports only committed files', async () => {
  const confirmed = jest.fn();
  const refused = {type: 'instructions.saved', workspace: 'default', ok: false, conflict: true};
  answer({...refused, file: 'USER.md'});
  await expect(saveProfile(drafts, signal(), confirmed)).rejects.toBeInstanceOf(ProfileConflict);
  expect(confirmed).not.toHaveBeenCalled();
  expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
  answer({type: 'instructions.saved', file: 'USER.md', workspace: 'default', ok: true, sha: 'new-user'});
  answer({...refused, file: 'SOUL.md'});
  await expect(saveProfile(drafts, signal(), confirmed)).rejects.toBeInstanceOf(ProfileConflict);
  expect(confirmed.mock.calls).toEqual([['USER.md']]);
});

test('offline, rejected send, aborted screen or disconnect never start the next write', async () => {
  const confirmed = jest.fn();
  bridge.getConnectionState.mockResolvedValueOnce('disconnected');
  await expect(saveProfile(drafts, signal(), confirmed)).rejects.toThrow();
  expect(bridge.sendMessage).not.toHaveBeenCalled();
  bridge.sendMessage.mockResolvedValueOnce(false);
  await expect(saveProfile(drafts, signal(), confirmed)).rejects.toThrow();
  const controller = new AbortController();
  bridge.sendMessage.mockImplementationOnce(async () => { controller.abort(); return true; });
  await expect(saveProfile(drafts, controller.signal, confirmed)).rejects.toThrow();
  bridge.sendMessage.mockImplementationOnce(async () => {
    DeviceEventEmitter.emit('claw:ws:state', {state: 'disconnected'});
    return true;
  });
  await expect(saveProfile(drafts, signal(), confirmed)).rejects.toThrow();
  expect(confirmed).not.toHaveBeenCalled();
  expect(bridge.sendMessage).toHaveBeenCalledTimes(3);
});

test('a queued frame without confirmation times out and cannot be revived by a late response', async () => {
  jest.useFakeTimers();
  try {
    const confirmed = jest.fn();
    await Promise.all([
      expect(saveProfile(drafts, signal(), confirmed)).rejects.toThrow(),
      jest.advanceTimersByTimeAsync(15001),
    ]);
    emit({type: 'instructions.saved', file: 'USER.md', workspace: 'default', ok: true, sha: 'late'});
    expect(confirmed).not.toHaveBeenCalled();
    expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
