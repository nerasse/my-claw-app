import { CloseIcon } from '../components/icons';
/**
 * The Android host for every web document: a page (html, htm, xhtml) or a drawing (svg), in one
 * WebView with JavaScript on, over the server's render view.
 *
 * A generated page is an artifact, not a listing: it renders as itself, scripts and all, the way
 * a chart or a canvas from a CDN deserves (owner, 2026-12-14). A drawing is the same kind of
 * document -- a plotting library writes its colours into a `<style>` block and its gradients
 * into filters, and the native SVG view only ever draws a subset of that, which is why an SVG
 * opens here too.
 *
 * The fence moved with it. The URL the WebView loads carries `?view=render`, whose CSP refuses
 * `'self'` on every directive, so the page's code reaches the internet but never this origin's
 * APIs; the credential in that URL is the read-only media ticket (`media-ticket.ts`), not the
 * device token. A raw open of the same file, without the render view, still gets the
 * `default-src 'none'` page of the old fence.
 *
 * `originWhitelist` stays `['*']`: the document's origin is the server's and a redirect inside it
 * must not blank the view. When the engine refuses the URL itself -- a 401 after the ticket
 * turned, a connection error -- the stage falls back to the source face rather than sit blank:
 * the file is always readable, even when it cannot be drawn.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { CodeEditor } from '../components/CodeEditor';
import { DEFAULT_EDITOR_FONT_SIZE } from '../components/codeeditor/protocol';
import { languageForFile } from '../components/codeeditor/document';
import { DownloadControl } from '../components/DownloadControl';
import { HtmlModeToggle } from '../components/HtmlModeToggle';
import { FullscreenToggle, ViewerStage } from '../components/ViewerChrome';
import { useDismissKeyboard } from '../core/keyboard';
import { withView } from '../core/utils';
import { font, radius, space, type Palette, useTheme, useThemedStyles } from '../theme';

export function HtmlViewer({
  url,
  filename,
  embedded = false,
  onToggleFullscreen,
  onClose,
}: {
  url: string;
  filename: string;
  /** Drawn inside the right-hand pane instead of over the window. See ViewerChrome. */
  embedded?: boolean;
  onToggleFullscreen?: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const { dark } = useTheme();
  useDismissKeyboard();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [source, setSource] = useState(false);
  /** The engine refused the document: the source face is then the only honest answer. */
  const [fellBack, setFellBack] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);

  // The source face fetches the raw URL, not the render view: the text is the same either way,
  // and the strict page's CSP cannot get in the way of a plain fetch.
  useEffect(() => {
    if (!source || text !== null || textError !== null) return;
    let cancelled = false;
    fetch(url)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then(value => {
        if (!cancelled) setText(value);
      })
      .catch(err => {
        if (!cancelled) setTextError(err instanceof Error ? err.message : 'cannot fetch');
      });
    return () => {
      cancelled = true;
    };
  }, [source, url, text, textError]);

  /** The view could not load the document at all; a subresource refusal is not this. */
  const failRender = (): void => {
    setStatus('error');
    setSource(true);
    setFellBack(true);
  };

  return (
    <ViewerStage embedded={embedded} insetTop style={styles.stage}>
      <View style={styles.topBar}>
        <Text style={styles.title} numberOfLines={1}>
          {filename}
        </Text>
        <HtmlModeToggle source={source} onChange={setSource} />
        <DownloadControl targets={[{ url, filename }]} />
        {onToggleFullscreen ? <FullscreenToggle embedded={embedded} onPress={onToggleFullscreen} /> : null}
        <Pressable
          onPress={onClose}
          hitSlop={12}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel="Close file view"
        >
          <CloseIcon size={18} tone="text" />
        </Pressable>
      </View>

      {fellBack ? (
        <Text style={styles.notice}>this document could not be drawn, so here is its source</Text>
      ) : null}

      <View style={styles.body}>
        {source ? (
          text !== null ? (
            <CodeEditor
              value={text}
              language={languageForFile(filename)}
              readOnly
              dark={dark}
              fontSize={DEFAULT_EDITOR_FONT_SIZE}
              onError={err => setTextError(err instanceof Error ? err.message : 'editor failed')}
            />
          ) : textError !== null ? (
            <Text style={styles.error}>could not read the source ({textError})</Text>
          ) : (
            <View style={styles.centered}>
              <ActivityIndicator color="#888" />
            </View>
          )
        ) : (
          <>
            <WebView
              source={{ uri: withView(url, 'render') }}
              javaScriptEnabled
              originWhitelist={['*']}
              setSupportMultipleWindows={false}
              onLoadEnd={() => setStatus(current => (current === 'error' ? current : 'ready'))}
              onError={failRender}
              style={styles.web}
            />
            {status === 'loading' ? (
              <View style={styles.overlay} pointerEvents="none">
                <ActivityIndicator color="#888" />
              </View>
            ) : null}
            {status === 'error' ? (
              <View style={styles.overlay}>
                <Text style={styles.error}>could not open this page</Text>
              </View>
            ) : null}
          </>
        )}
      </View>
    </ViewerStage>
  );
}

const createStyles = (palette: Palette) => ({
  stage: { backgroundColor: palette.bg },
  topBar: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
    backgroundColor: palette.surface,
  },
  title: { flex: 1, fontSize: font.body, fontWeight: '600' as const, color: palette.text },
  close: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  body: { flex: 1, backgroundColor: '#ffffff' },
  web: { flex: 1, backgroundColor: '#ffffff' },
  centered: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const },
  overlay: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    padding: space.lg,
  },
  error: { textAlign: 'center' as const, fontSize: font.meta, color: palette.textFaint, padding: space.lg },
  notice: {
    fontSize: font.small,
    color: palette.textFaint,
    backgroundColor: palette.surfaceAlt,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
});
