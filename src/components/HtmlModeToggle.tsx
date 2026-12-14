import React from 'react';
import { Pressable, Text } from 'react-native';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';

/**
 * The preview/source switch of the HTML viewer's top bar.
 *
 * A generated page is two documents at once: what it looks like, and the code the agent wrote.
 * The preview is the point of the viewer (owner, 2026-12-14), but the source is one tap away
 * rather than a download -- the same file, read as text, the way the code reader shows it.
 *
 * The label names the mode a tap lands in, never the one on screen: "Source" while the page is
 * rendered, "Preview" while the code is showing.
 */
export function HtmlModeToggle({
  source,
  onChange,
}: {
  /** Whether the viewer is on its source face right now. */
  source: boolean;
  onChange: (source: boolean) => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      onPress={() => onChange(!source)}
      hitSlop={8}
      style={styles.pill}
      accessibilityRole="button"
      accessibilityLabel={source ? 'Show the rendered page' : 'Show the page source'}>
      <Text style={styles.label}>{source ? 'Preview' : 'Source'}</Text>
    </Pressable>
  );
}

const createStyles = (palette: Palette) => ({
  pill: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: palette.surfaceAlt,
  },
  label: { fontSize: font.small, color: palette.text },
});
