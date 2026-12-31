import ReactTestRenderer from 'react-test-renderer';
import { DeviceEventEmitter, useWindowDimensions } from 'react-native';
import { instructionsStore } from '../src/core/instructions';
import { modelStore } from '../src/core/model';
import { deviceBridge } from '../src/core/nativeBridge';
import { frenchProfile as fr, profileQuestions } from '../src/core/setupProfile';
import { labelsOf, press, renderApp, textsOf, unmount, waitFor } from '../test-utils/render';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions');

const bridge = jest.mocked(deviceBridge);
const guide = fr ? 'Setup step Personnaliser MyClaw' : 'Setup step Personalize MyClaw';
const user = { workspace: 'default', file: 'USER.md', template: true, origin: 'own', sha: 'user-ver', bytes: 42, from: 'default' };
const soul = { ...user, file: 'SOUL.md', sha: 'soul-ver' };
const instructions = { type: 'instructions.list.result', nested: [], files: ['USER.md', 'SOUL.md'], maxBytes: 262144 };
const file = { type: 'instructions.file', editable: true, content: 'Keep personal data private.' };
const saved = { type: 'instructions.saved', workspace: 'default', ok: true, conflict: false, sha: 'updated' };
type Tree = ReactTestRenderer.ReactTestRenderer;

function sent(type: string) {
  return bridge.sendMessage.mock.calls.map(([text]) => JSON.parse(text) as Record<string, unknown>)
    .filter(frame => frame.type === type);
}

function emit(frame: Record<string, unknown>) {
  return ReactTestRenderer.act(async () => {
    DeviceEventEmitter.emit('claw:ws:message', {text: JSON.stringify(frame)});
  });
}

function answer(tree: Tree, label: string, value: string) {
  return ReactTestRenderer.act(async () => {
    tree.root.find(node => node.props.accessibilityLabel === label && !!node.props.onChangeText)
      .props.onChangeText(value);
  });
}

async function setup(userCustomized = false) {
  const tree = await renderApp({ seedCatalog: false });
  await emit({type: 'model.list.result', models: [], defaultModel: ''});
  await waitFor(() => labelsOf(tree).includes('Setup step Pick a model'));
  expect(sent('instructions.list').length).toBeGreaterThan(0);
  await emit({...instructions, entries: [{...user, template: !userCustomized}, soul]});
  await press(tree, guide);
  bridge.sendMessage.mockClear();
  return tree;
}

beforeEach(() => {
  jest.clearAllMocks();
  (useWindowDimensions as unknown as jest.Mock).mockReturnValue({width: 390, height: 844, scale: 2, fontScale: 1});
  instructionsStore.reset();
  modelStore.reset();
  bridge.prefsGetAll.mockResolvedValue({themeMode: 'dark', lastThreadId: 't-default'});
});

test('first run previews both files locally, waits for each acknowledgement and refreshes the steps', async () => {
  const tree = await setup();
  const questions = profileQuestions(fr);
  await answer(tree, questions['USER.md'][0]!.prompt, 'Lou');
  await press(tree, fr ? 'Continuer' : 'Continue');
  await answer(tree, questions['SOUL.md'][0]!.prompt, 'Milo');
  await press(tree, fr ? 'Courtes' : 'Brief');
  await press(tree, fr ? 'Voir le résultat' : 'Preview profile');
  expect(sent('instructions.get').map(f => f.file)).toEqual(['USER.md']);
  await emit({...file, ...user});
  expect(sent('instructions.get').map(f => f.file)).toEqual(['USER.md', 'SOUL.md']);
  await emit({...file, ...soul});
  expect(sent('instructions.set')).toHaveLength(0);
  await press(tree, fr ? 'Aperçu de SOUL.md' : 'Preview SOUL.md');
  expect(textsOf(tree).join(' ')).toContain(file.content);
  expect(textsOf(tree).join(' ')).toContain('Milo');
  expect(textsOf(tree).join(' ')).toContain('Lou');
  await press(tree, fr ? 'Enregistrer mon profil' : 'Save my profile');
  expect(sent('instructions.set')).toEqual([{
    type: 'instructions.set', file: 'USER.md', workspace: 'default', sha: 'user-ver', content: expect.stringContaining('Lou'),
  }]);
  await emit({...saved, file: 'USER.md', workspace: 'elsewhere'});
  await emit({...saved, file: 'SOUL.md'});
  expect(sent('instructions.set')).toHaveLength(1);
  await emit({...saved, file: 'USER.md'});
  const next = sent('instructions.set')[1];
  expect(next).toMatchObject({file: 'SOUL.md', workspace: 'default', sha: 'soul-ver'});
  expect(next?.content).toContain(file.content);
  expect(next?.content).toContain('Milo');
  expect(next?.content).toContain(fr ? 'Courtes' : 'Brief');
  await emit({...saved, file: 'SOUL.md'});
  await press(tree, fr ? 'Retour à la configuration' : 'Return to setup');
  expect(sent('instructions.list').length).toBeGreaterThan(0);
  await emit({...instructions, entries: [user, soul].map(entry => ({...entry, template: false}))});
  expect(labelsOf(tree)).not.toContain(guide);
  expect(labelsOf(tree)).toContain('Setup step Tell the agent who you are, done');
  await unmount(tree);
});

test('Escape walks the profile questions before leaving setup and keeps the answers', async () => {
  const tree = await setup();
  const name = profileQuestions(fr)['USER.md'][0]!.prompt;
  await answer(tree, name, 'Lou');
  await press(tree, fr ? 'Continuer' : 'Continue');
  const escape = () => ReactTestRenderer.act(async () => {
    DeviceEventEmitter.emit('claw:hotkey', { combo: 'escape' });
  });
  await escape();
  expect(tree.root.find(node => node.props.accessibilityLabel === name && !!node.props.onChangeText).props.value).toBe('Lou');
  await escape();
  expect(labelsOf(tree)).toContain(guide);
  expect(sent('instructions.set')).toHaveLength(0);
  await unmount(tree);
});

test('an existing USER.md stays untouched, and the advanced editor still opens for SOUL.md', async () => {
  const tree = await setup(true);
  expect(labelsOf(tree)).not.toContain(profileQuestions(fr)['USER.md'][0]!.prompt);
  await press(tree, fr ? 'Modifier SOUL.md' : 'Edit SOUL.md');
  expect(sent('instructions.get')).toEqual([{type: 'instructions.get', workspace: 'default', file: 'SOUL.md'}]);
  await press(tree, 'Back to instructions');
  await waitFor(() => labelsOf(tree).includes(guide));
  expect(sent('instructions.set')).toHaveLength(0);
  await unmount(tree);
});
