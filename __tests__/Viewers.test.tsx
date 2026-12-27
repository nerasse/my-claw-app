/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { ImageViewer } from '../src/app/ImageViewer';
import { ImageZoom } from '@likashefqet/react-native-image-zoom';
import { TextViewer } from '../src/app/TextViewer';

const TOP = 40;

// The shared mock reports a zero top inset, which hides exactly the bug these tests are
// about: a phone with a status bar is the only case where the offsets matter.
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context/jest/mock').default;
  return { ...actual, useSafeAreaInsets: () => ({ top: 40, bottom: 16, left: 0, right: 0 }) };
});

function flatten(style: unknown): Record<string, string | number | undefined> {
  return (StyleSheet.flatten(style as never) ?? {}) as Record<string, string | number | undefined>;
}

/** Every view of the tree, outermost first. */
function views(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance[] {
  return tree.root.findAll(node => String(node.type) === 'View', { deep: true });
}

async function render(element: React.JSX.Element): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(element);
  });
  return tree;
}

test('the image viewer keeps its controls clear of the status bar', async () => {
  const tree = await render(
    <ImageViewer
      images={[{ url: 'http://h/media/1', filename: 'photo.png' }]}
      index={0}
      onClose={() => {}}
    />,
  );

  // The layer is laid out against the shell's outer box: a negative top would lift the whole
  // stage off-screen, and the bar padding would only buy back what the offset just took.
  const stage = flatten(views(tree)[0]!.props.style);
  expect(stage.top ?? 0).toBe(0);

  const bar = views(tree).find(node => {
    const style = flatten(node.props.style);
    return style.position === 'absolute' && style.top === 0 && style.paddingTop !== undefined;
  });
  expect(bar).toBeDefined();
  expect(flatten(bar!.props.style).paddingTop as number).toBeGreaterThanOrEqual(TOP);

  await ReactTestRenderer.act(async () => tree.unmount());
});

test('the text viewer starts below the status bar', async () => {
  const tree = await render(
    <TextViewer url="http://h/media/2" filename="notes.md" onClose={() => {}} />,
  );

  const stage = flatten(views(tree)[0]!.props.style);
  expect(stage.top).toBe(TOP);

  await ReactTestRenderer.act(async () => tree.unmount());
});

test('the gallery opens on the thumbnail and mounts only the current original', async () => {
  // A run of five captures used to mount five full-resolution zoomable images on one tap: the
  // whole carousel was downloaded and decoded before the tapped picture settled. The previews
  // stand for every page, and the zoomable original exists only for the page on screen.
  const images = [0, 1, 2].map(i => ({
    url: `http://h/media/${i}`,
    thumb: `http://h/media/${i}?thumb=1`,
    filename: `shot-${i}.png`,
  }));
  const tree = await render(<ImageViewer images={images} index={1} onClose={() => {}} />);

  const zoomables = tree.root.findAllByType(ImageZoom);
  expect(zoomables).toHaveLength(1);
  expect((zoomables[0]!.props as { uri?: string }).uri).toBe('http://h/media/1');

  const previews = tree.root
    .findAll(node => String(node.type) === 'Image')
    .map(node => (node.props.source as { uri?: string }).uri);
  expect(previews).toEqual([
    'http://h/media/0?thumb=1',
    'http://h/media/1?thumb=1',
    'http://h/media/2?thumb=1',
  ]);

  // A thumbnail that fails to draw on an off-screen page falls back to that page's original.
  const offscreen = tree.root.findAll(node => String(node.type) === 'Image')[0]!;
  await ReactTestRenderer.act(async () => {
    (offscreen.props as { onError: () => void }).onError();
  });
  const previewsAfter = tree.root
    .findAll(node => String(node.type) === 'Image')
    .map(node => (node.props.source as { uri?: string }).uri);
  expect(previewsAfter).toEqual([
    'http://h/media/0',
    'http://h/media/1?thumb=1',
    'http://h/media/2?thumb=1',
  ]);

  // Stepping to the next page moves the zoomable original with it.
  await ReactTestRenderer.act(async () => {
    tree.root.findAll(node => node.props.accessibilityLabel === 'Next image')[0]!.props.onPress();
  });
  const after = tree.root.findAllByType(ImageZoom);
  expect(after).toHaveLength(1);
  expect((after[0]!.props as { uri?: string }).uri).toBe('http://h/media/2');

  await ReactTestRenderer.act(async () => tree.unmount());
});
