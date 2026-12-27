/**
 * Attachments on a cookie-authenticated client.
 *
 * The web build has no deviceId and no token: the session cookie is the credential. Every media
 * URL is therefore built without a credential query, and an identity that never resolves is what
 * turned every image in the browser into a bare filename.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Image, StyleSheet } from 'react-native';
import { AttachmentView } from '../AttachmentView';
import { recordDiag } from '../../core/diagnostics';
import type { AttachmentMeta } from '../../core/protocol';
import type { DeviceInfo } from '../../core/device';

jest.mock('../../core/diagnostics', () => ({ recordDiag: jest.fn() }));
// The player drags to seek through a gesture detector that needs a root view the unit tree
// does not have: what the test reads is the uri the player was handed, not the seek itself.
jest.mock('../VoiceNote', () => ({
  VoiceNote: ({ uri }: { uri: string | undefined }) => {
    const { Text } = jest.requireActual('react-native') as typeof import('react-native');
    return <Text testID="voice-note-uri">{uri}</Text>;
  },
}));
// The browser's credential rules: the cookie speaks, nothing goes in the URL. The native ones
// (the media ticket) are pinned in mediaUrl.test.ts.
jest.mock('../../core/serverUrl', () => jest.requireActual('../../core/serverUrl.web'));

const BASE = 'http://host:8080';

async function render(att: AttachmentMeta, deviceInfo: DeviceInfo | null) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <AttachmentView att={att} mediaBase={BASE} deviceInfo={deviceInfo} onOpen={() => {}} />,
    );
  });
  return tree;
}

function imageUris(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root
    .findAllByType(Image)
    .map(node => (node.props.source as { uri?: string } | undefined)?.uri ?? '');
}

describe('AttachmentView with a cookie session', () => {
  it('renders an image from its server preview, never the full original', async () => {
    // The bubble and the carousel draw the display-sized JPEG: the original is 3-8 MB and stays
    // for the viewer (which zooms it) and the download arrow.
    const tree = await render({ id: 'abc', type: 'image', filename: 'shot.png' }, { deviceId: '', token: '' });
    expect(imageUris(tree)).toEqual([`${BASE}/media/abc?thumb=1`]);
  });

  it('opens the viewer on the original, carrying the preview to draw first', async () => {
    const opened: Array<{ url: string; thumb?: string }> = [];
    let tree!: ReactTestRenderer.ReactTestRenderer;
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <AttachmentView
          att={{ id: 'img', type: 'image', filename: 'shot.png' }}
          mediaBase={BASE}
          deviceInfo={{ deviceId: '', token: '' }}
          onOpen={(_kind, target) => opened.push({ url: target.url, thumb: target.thumb })}
        />,
      );
    });
    const pressable = tree.root.findAll(node => typeof node.props?.onPress === 'function')[0];
    if (!pressable) throw new Error('the picture is not pressable');
    ReactTestRenderer.act(() => {
      pressable.props.onPress();
    });
    expect(opened).toEqual([{ url: `${BASE}/media/img`, thumb: `${BASE}/media/img?thumb=1` }]);
  });

  it('gives a video its server thumbnail', async () => {
    const tree = await render({ id: 'vid', type: 'video' }, { deviceId: '', token: '' });
    expect(imageUris(tree)).toEqual([`${BASE}/media/vid?thumb=1`]);
  });

  it('opens a file with the same url the viewer will fetch', async () => {
    const opened: Array<{ kind: string; url: string }> = [];
    let tree!: ReactTestRenderer.ReactTestRenderer;
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <AttachmentView
          att={{ id: 'doc', type: 'file', filename: 'notes.bin' }}
          mediaBase={BASE}
          deviceInfo={{ deviceId: '', token: '' }}
          onOpen={(kind, target) => opened.push({ kind, url: target.url })}
        />,
      );
    });
    const pressable = tree.root.findAll(node => typeof node.props?.onPress === 'function')[0];
    if (!pressable) throw new Error('the file chip is not pressable');
    ReactTestRenderer.act(() => {
      pressable.props.onPress();
    });
    expect(opened).toEqual([{ kind: 'file', url: `${BASE}/media/doc` }]);
  });

  it('sends a code file to the reader, carrying the server kind', async () => {
    const opened: Array<{ kind: string; fileKind?: string }> = [];
    let tree!: ReactTestRenderer.ReactTestRenderer;
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <AttachmentView
          att={{ id: 'py', type: 'file', filename: 'main.py', kind: 'code' }}
          mediaBase={BASE}
          deviceInfo={{ deviceId: '', token: '' }}
          onOpen={(kind, target) => opened.push({ kind, fileKind: target.kind })}
        />,
      );
    });
    const pressable = tree.root.findAll(node => typeof node.props?.onPress === 'function')[0];
    if (!pressable) throw new Error('the file chip is not pressable');
    ReactTestRenderer.act(() => {
      pressable.props.onPress();
    });
    // The bubble opens the code reader, and the reader needs the fine kind to pick its rendering.
    expect(opened).toEqual([{ kind: 'code', fileKind: 'code' }]);
  });

  it('sends a PDF to the PDF reader', async () => {
    const opened: Array<{ kind: string }> = [];
    let tree!: ReactTestRenderer.ReactTestRenderer;
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <AttachmentView
          att={{ id: 'doc', type: 'file', filename: 'rapport.pdf' }}
          mediaBase={BASE}
          deviceInfo={{ deviceId: '', token: '' }}
          onOpen={kind => opened.push({ kind })}
        />,
      );
    });
    const pressable = tree.root.findAll(node => typeof node.props?.onPress === 'function')[0];
    if (!pressable) throw new Error('the file chip is not pressable');
    ReactTestRenderer.act(() => {
      pressable.props.onPress();
    });
    expect(opened).toEqual([{ kind: 'pdf' }]);
  });


  it('renders from the server when the bubble carries an empty local uri', async () => {
    // A chip staged on one window and sent from another used to carry uri: '' into the bubble:
    // `??` read the empty string as a local copy, the media url was never used, and the picture
    // drew nowhere in the window that sent it until a reload (owner, 2026-12-05).
    const tree = await render({ id: 'abc', type: 'image', filename: 'shot.png', uri: '' }, { deviceId: '', token: '' });
    expect(imageUris(tree)).toEqual([`${BASE}/media/abc?thumb=1`]);
  });


  it('falls back to the original when the preview cannot be drawn', async () => {
    // A server ahead of the app, or a lost thumb: the picture still has to show. Only when the
    // original fails too does the attachment become a chip and a diagnostic.
    const tree = await render({ id: 'img', type: 'image', filename: 'shot.png' }, { deviceId: '', token: '' });
    expect(imageUris(tree)).toEqual([`${BASE}/media/img?thumb=1`]);

    ReactTestRenderer.act(() => {
      (tree.root.findAllByType(Image)[0]!.props as { onError: () => void }).onError();
    });
    expect(imageUris(tree)).toEqual([`${BASE}/media/img`]);

    ReactTestRenderer.act(() => {
      (tree.root.findAllByType(Image)[0]!.props as { onError: () => void }).onError();
    });
    expect(imageUris(tree)).toEqual([]);
  });

  it('renders a voice note from the server when the chip had no local uri', async () => {
    // A recording staged on one device and sent from another -- or after a restart, through the
    // draft sync -- reaches the bubble with no local copy. The empty uri the restored chip used
    // to carry read as a local copy and drew a bare file row instead of the player, so the
    // transcript had nowhere to sit (owner, 2026-12-05, the note sent eight days later).
    const tree = await render({ id: 'v1', type: 'audio', filename: 'voice.m4a', uri: '' }, { deviceId: '', token: '' });
    const note = tree.root.findByProps({ testID: 'voice-note-uri' });
    expect(note.props.children).toBe(`${BASE}/media/v1`);
  });

  it('has nothing to show before the identity resolves', async () => {
    const tree = await render({ id: 'abc', type: 'image', filename: 'shot.png' }, null);
    expect(imageUris(tree)).toEqual([]);
  });

  it('keeps the longest filename inside its bubble, ending in an ellipsis', async () => {
    // A sent file grew the chip past the bubble's 88% and ran off the right edge of the phone
    // (owner, 2026-12-19): the chip is capped at the bubble's width and the label yields.
    const name = 'Votre attestation de tiers payant 2026.pdf';
    const tree = await render({ id: 'doc', type: 'file', filename: name }, { deviceId: '', token: '' });
    const chip = tree.root.find(
      node => node.props.accessibilityLabel === `Open attachment ${name}` && typeof node.props.onPress === 'function',
    );
    const chipStyle = StyleSheet.flatten(chip.props.style) as { maxWidth?: unknown };
    expect(chipStyle.maxWidth).toBe('100%');
    const label = tree.root.find(node => node.props.children === name);
    expect(label.props.numberOfLines).toBe(1);
    const labelStyle = StyleSheet.flatten(label.props.style) as { flexShrink?: unknown };
    expect(labelStyle.flexShrink).toBe(1);
  });
});

/**
 * What a picture that never arrives looks like.
 *
 * The image branch ignored `deleted`, so an attachment the server could not resolve drew a full
 * stage and fetched an id that cannot exist (`media-0`): an empty box under a bare filename, which
 * reads as a picture still loading. Measured on the owner's phone (2026-09-15), that shape hid a
 * server-side resolution miss for a day -- the same bare filename the web had shown once before.
 */
describe('AttachmentView: an attachment with nothing to draw', () => {
  const failed = recordDiag as jest.Mock;

  beforeEach(() => {
    failed.mockClear();
  });

  it('draws a deleted image as a chip, never as a stage', async () => {
    const tree = await render({ id: 'gone', type: 'image', filename: 'shot.png', deleted: true }, { deviceId: '', token: '' });
    expect(imageUris(tree)).toEqual([]);
    const labels = tree.root.findAll(node => typeof node.children?.join === 'function');
    expect(JSON.stringify(labels.map(node => node.children.join('')))).toContain('shot.png (deleted)');
  });

  it('falls back to the chip when the bytes never come, and names it in the diagnostics', async () => {
    const tree = await render(
      { id: 'abc', type: 'image', filename: 'shot.png' },
      { deviceId: 'phone', token: 'secret-token', ticket: 'secret-ticket' },
    );
    expect(imageUris(tree)).toEqual([`${BASE}/media/abc?thumb=1`]);

    const image = tree.root.findAllByType(Image)[0]!;
    ReactTestRenderer.act(() => {
      (image.props as { onError: () => void }).onError();
    });
    // The preview's failure retries the original; the original's failure is the end of it.
    const original = tree.root.findAllByType(Image)[0]!;
    ReactTestRenderer.act(() => {
      (original.props as { onError: () => void }).onError();
    });

    // The stage is gone: no id left to fetch, so no second request and no empty box.
    expect(imageUris(tree)).toEqual([]);
    expect(failed).toHaveBeenCalledTimes(1);
    const report = failed.mock.calls[0]![0] as { message: string; stack: string };
    expect(report.message).toContain('failed to load');
    expect(report.stack).toContain('id=abc');
    // No credential reaches a log, neither the device token nor the media ticket.
    expect(report.stack).not.toContain('secret');
  });
});

describe("a picture takes its own shape", () => {
  const original = (Image as unknown as { getSize?: unknown }).getSize;

  it('sizes a wide capture by its ratio instead of the old 190 square', async () => {
    // The browser capture of a report is 1280x520. In a 350pt bubble that is a 142pt picture;
    // the square it replaces drew it 190x77 inside a 190 box, and the empty band under it is
    // what the owner kept scrolling past (2026-09-17).
    (Image as unknown as { getSize: unknown }).getSize = (_uri: string, ok?: (w: number, h: number) => void) =>
      ok?.(1280, 520);
    try {
      const tree = await render({ id: 'wide', type: 'image', filename: 'shot.png' }, { deviceId: 'd', token: 't' });
      const stage = tree.root.findAll(node => typeof node.props.onLayout === 'function')[0]!;
      ReactTestRenderer.act(() => {
        stage.props.onLayout({ nativeEvent: { layout: { width: 350 } } });
      });
      const box = StyleSheet.flatten(stage.props.style) as { height?: number };
      expect(box.height).toBe(142);
      expect(box.height).toBeLessThan(190);
    } finally {
      (Image as unknown as { getSize: unknown }).getSize = original;
    }
  });
});
