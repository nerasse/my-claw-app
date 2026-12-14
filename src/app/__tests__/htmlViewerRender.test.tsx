/**
 * The HTML viewer's two faces: the page as an artifact, and the code behind it.
 *
 * The preview is the point (owner, 2026-12-14): a generated page renders as itself, scripts and
 * all, over the server's `?view=render`. The two rules this pins are the fence and the exit:
 * the WebView is handed the render view and never the raw URL, and the source face reads the
 * raw one -- the text is the same either way, and only the rendered page runs.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { HtmlViewer } from '../HtmlViewer';

jest.mock('react-native-webview', () => {
  const ReactMock = require('react');
  const { View } = require('react-native');
  const MockWebView = (props: Record<string, unknown>) => ReactMock.createElement(View, props);
  return { __esModule: true, WebView: MockWebView, default: MockWebView };
});

const BODY = '<!doctype html><html><body><script>hi()</script></body></html>';
const URL = 'http://host:8080/media/abc?ticket=device.123.sig';

function respond(): void {
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    headers: { get: () => String(BODY.length) },
    text: async () => BODY,
  });
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<HtmlViewer url={URL} filename="report.html" onClose={() => {}} />);
  });
  await ReactTestRenderer.act(async () => {
    await Promise.resolve();
  });
  return tree;
}

const toggle = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAll(n => typeof n.props?.onPress === 'function' && /source|rendered page/i.test(String(n.props?.accessibilityLabel)))[0];

/** The uri of the frame that holds the page, if the preview is up. The editor's own host is a
 * WebView too (a local asset), so the search is for the media url rather than any uri. */
const webviewUri = (tree: ReactTestRenderer.ReactTestRenderer): string | undefined =>
  tree.root
    .findAll(n => typeof n.props?.source?.uri === 'string' && n.props.source.uri.includes('/media/'))
    .map(n => n.props.source.uri as string)[0];

beforeEach(() => {
  respond();
});

afterEach(() => {
  (global.fetch as jest.Mock).mockReset();
});

test('the preview loads the render view, scripts on, and never the raw url', async () => {
  const tree = await render();
  expect(webviewUri(tree)).toBe(`${URL}&view=render`);
  ReactTestRenderer.act(() => {
    tree.unmount();
  });
});

test('the source face reads the raw url and hands the editor the file', async () => {
  const tree = await render();
  ReactTestRenderer.act(() => {
    toggle(tree).props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(global.fetch).toHaveBeenCalledWith(URL);
  expect(tree.root.findAll(n => n.props?.readOnly === true && n.props?.value === BODY).length).toBe(1);
  expect(webviewUri(tree)).toBeUndefined();
  ReactTestRenderer.act(() => {
    tree.unmount();
  });
});

test('the toggle goes back to the rendered page', async () => {
  const tree = await render();
  ReactTestRenderer.act(() => {
    toggle(tree).props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  ReactTestRenderer.act(() => {
    toggle(tree).props.onPress();
  });
  expect(webviewUri(tree)).toBe(`${URL}&view=render`);
  ReactTestRenderer.act(() => {
    tree.unmount();
  });
});
