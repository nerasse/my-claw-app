import React from 'react';
import { Text } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { GuidedWelcome, type GuidedWelcomeInfo } from '../GuidedWelcome';

jest.mock('../../core/setupProfile', () => ({ frenchProfile: true }));

let tree: Renderer.ReactTestRenderer;

function show(info: GuidedWelcomeInfo, onSuggest?: (draft: string) => void) {
  act(() => { tree = Renderer.create(<GuidedWelcome info={info} onSuggest={onSuggest} />); });
  return tree.root.findAllByType(Text).map(node => node.props.children).join(' ');
}

afterEach(() => {
  act(() => tree.unmount());
});

test('greets the owner in the first empty chat and offers editable drafts', () => {
  const fill = jest.fn();
  const text = show({ name: '  Lina ', assistant: 'Atlas', diskFreeMiB: 10240 }, fill);
  expect(text).toContain('Configuration terminée');
  expect(text).toContain('Bonjour Lina !');
  expect(text).toContain('Je suis Atlas. Que souhaites-tu faire aujourd’hui ?');
  expect(text).toContain('10,7 Go libres sur le serveur à l’installation');
  expect(fill).not.toHaveBeenCalled();
  const hello = tree.root.findByProps({ accessibilityLabel: 'Dire « salut »' });
  act(() => hello.props.onPress());
  expect(fill).toHaveBeenCalledTimes(1);
  expect(fill).toHaveBeenCalledWith('Salut !');
});

test.each([undefined, -1, NaN, Infinity])('omits unavailable space (%s) and suggestions over a saved draft', diskFreeMiB => {
  const text = show({ diskFreeMiB, name: ' ', assistant: '' });
  expect(text).toContain('Bonjour !');
  expect(text).toContain('Je suis MyClaw.');
  expect(text).not.toContain('Go libres');
  expect(tree.root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
});
