import { CloseIcon } from '../components/icons';
/**
 * The web host for a web page: an `iframe` over the server's render view, with JavaScript on.
 *
 * A generated page is an artifact, not a listing: it renders as itself, scripts and all, the way
 * a chart or a canvas from a CDN deserves (owner, 2026-12-14). Three fences hold that:
 * `sandbox="allow-scripts allow-forms"` without `allow-same-origin`, so the frame is an opaque
 * origin that can read neither this app's cookie nor its DOM; the `?view=render` URL the frame
 * loads, whose CSP refuses `'self'` on every directive, so the page's code reaches the internet
 * but never this origin's APIs; and the HttpOnly session cookie, which sits in no URL and no
 * opaque-origin document. A raw open of the same file still gets the `default-src 'none'` page
 * of the old fence. The source face of the toggle reads the same file as code.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { CodeEditor } from '../components/CodeEditor';
import { DEFAULT_EDITOR_FONT_SIZE } from '../components/codeeditor/protocol';
import { languageForFile } from '../components/codeeditor/document';
import { DownloadControl } from '../components/DownloadControl';
import { HtmlModeToggle } from '../components/HtmlModeToggle';
import { FullscreenToggle, ViewerStage } from '../components/ViewerChrome';
import { useDismissKeyboard } from '../core/keyboard';
import { withView } from '../core/utils';
import { font, radius, space, type Palette, useTheme, useThemedStyles } from '../theme';

/** CSS on purpose: an `iframe` is a DOM element, not a React Native view. */
const IFRAME_STYLE = { flex: 1, width: '100%', border: 'none', background: '#ffffff' } as const;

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
  const [source, setSource] = useState(false);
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
          <CloseIcon size={18} tone="faint" />
        </Pressable>
      </View>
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
              <ActivityIndicator />
            </View>
          )
        ) : (
          <iframe src={withView(url, 'render')} title={filename} sandbox="allow-scripts allow-forms" style={IFRAME_STYLE} />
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
  centered: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const },
  error: { textAlign: 'center' as const, fontSize: font.meta, color: palette.textFaint, padding: space.lg },
});
