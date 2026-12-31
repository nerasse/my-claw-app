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
const agents: InstructionEntry = { ...user, file: 'AGENTS.md' };
const templates = profileTemplates([user, soul]);
const signal = () => new AbortController().signal;
const drafts: ProfileDraft[] = templates.map(template => ({...template, content: 'text', notes: 'text'}));

function list(entries: InstructionEntry[]) {
  instructionsStore.receive({
    type: 'instructions.list.result', entries, nested: [], files: ['USER.md', 'SOUL.md', 'AGENTS.md'], maxBytes: 262144,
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
  expect(profileTemplates([agents, soul, user]).map(t => t.file)).toEqual(['USER.md', 'SOUL.md', 'AGENTS.md']);
  const protectedEntries: InstructionEntry[] = [
    { ...user, template: false }, { ...user, template: undefined }, { ...user, workspace: 'work' },
    { ...user, origin: 'inherited' }, { ...user, off: true }, { ...user, empty: true },
    { ...user, origin: 'off' }, { ...user, sha: '' }, { ...user, file: 'CORE.md' },
    { ...agents, template: false }, { ...agents, template: undefined }, { ...agents, workspace: 'other' },
    { ...agents, file: 'project/AGENTS.md' }, { ...agents, origin: 'inherited' }, { ...agents, off: true },
  ];
  for (const entry of protectedEntries) expect(profileTemplates([entry])).toEqual([]);
});

test.each([true, false])('all three sections offer optional examples and keep answers separate (fr=%p)', fr => {
  const sections = Object.values(profileQuestions(fr));
  const keys = sections.flat().map(question => question.key);
  expect(new Set(keys).size).toBe(keys.length);
  for (const questions of sections) {
    expect(profileNotes(questions, {})).toBe('');
    const example = questions.find(q => q.suggestions?.length)!;
    expect(example.options).toBeUndefined();
    const answerText = example.suggestions![0] + ' (edited)';
    expect(profileNotes(questions, {[example.key]: answerText})).toBe(`- **${example.label}** — ${answerText}`);
  }
});

test('a fresh profile preserves each server template and writes only the approved answers to each file', async () => {
  list([user, soul, agents]);
  const initial = profileTemplates([user, soul, agents]);
  read('USER.md', {content: 'Server profile instructions'});
  read('SOUL.md', {content: 'Keep personal data private.'});
  const agentRules = '# Workspace\n\n## Red lines\nAsk before sending a message.';
  read('AGENTS.md', {content: agentRules});
  const changes = await previewProfile(initial, {name: 'Lou', assistant: 'Milo', planning: 'Proposer un plan'}, signal(), true);
  expect(changes.map(d => d.content)).toEqual([
    'Server profile instructions\n\n## Mon profil\n\n- **Prénom ou pseudo** — Lou\n',
    'Keep personal data private.\n\n## Préférences de conversation\n\n- **Nom de l’assistant** — Milo\n',
    agentRules + '\n\n## Préférences de travail\n\n- **Première étape** — Proposer un plan\n',
  ]);
  expect(bridge.sendMessage).toHaveBeenCalledTimes(3);
  for (const {file} of changes) answer({type: 'instructions.saved', file, workspace: 'default', ok: true, sha: 'saved'});
  const confirmed = jest.fn();
  await saveProfile(changes, signal(), confirmed);
  expect(confirmed.mock.calls).toEqual([['USER.md'], ['SOUL.md'], ['AGENTS.md']]);
  expect(JSON.parse(bridge.sendMessage.mock.calls[5]![0])).toEqual({
    type: 'instructions.set', file: 'AGENTS.md', workspace: 'default', sha: 'original', content: changes[2]!.content,
  });
  expect(profileTemplates([user, soul, agents].map(entry => ({...entry, template: false})))).toEqual([]);
});

test('AGENTS edited elsewhere after preview is never overwritten', async () => {
  list([agents]);
  read('AGENTS.md');
  const changes = await previewProfile(profileTemplates([agents]), {research: 'Links to sources'}, signal(), false);
  expect(changes[0]?.content).toContain('Initial rules\n\n## Working preferences');
  list([{...agents, sha: 'new-version', template: false}]);
  await expect(saveProfile(changes, signal(), jest.fn())).rejects.toBeInstanceOf(ProfileConflict);
  expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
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
