import { CloseIcon } from '../components/icons';
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { VoicePlayer } from './VoicePlayer';
import type { PendingAttachment } from '../core/upload';
import type { DownloadTarget } from '../core/download';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';

/**
 * Roughly two and a half rows. The half is deliberate: a list cut clean at a row boundary looks
 * complete, and a third recording would be invisible until someone thought to drag it.
 */
const MAX_HEIGHT = 124;

/**
 * Takes waiting to be sent, each with the same player the bubbles use.
 *
 * They were compact pills showing only a length. Reviewing a recording before sending it is the
 * whole reason releasing the mic no longer sends, so the composer offers the same seek and
 * playback the conversation does, rather than asking for a decision on a file you can only
 * measure.
 */
export function StagedVoiceList({
  attachments,
  uriFor,
  downloadFor,
  onRemove,
  failed,
  progress,
  onRetry,
}: {
  attachments: PendingAttachment[];
  /**
   * Where the chip's bytes are. A take made here has a local copy; one synced from another window
   * or restored from the server draft only has the media id, and resolving it is what keeps the
   * player alive there too instead of a bubble whose play button does nothing (2026-12-19).
   */
  uriFor: (attachment: PendingAttachment) => string | undefined;
  /** The server copy to save, once the take has reached it: the same arrow a sent note carries. */
  downloadFor?: (attachment: PendingAttachment) => DownloadTarget | undefined;
  onRemove?: (id: string) => void;
  /** Recordings whose bytes never reached the server, keyed by chip id. */
  failed?: Record<string, true>;
  /** Percent already on the server, keyed by chip id. */
  progress?: Record<string, number>;
  /** Sends one take again instead of throwing it away. */
  onRetry?: (attachment: PendingAttachment) => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      // Only takes over the gesture once the list is taller than the window it sits in.
      scrollEnabled={attachments.length > 2}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled>
      {attachments.map(attachment => {
        const broken = failed?.[attachment.id] === true;
        const percent = progress?.[attachment.id];
        return (
          <View key={attachment.id} style={styles.row}>
            <VoicePlayer
              id={attachment.id}
              uri={uriFor(attachment)}
              durationMs={attachment.durationMs}
              download={downloadFor?.(attachment)}
              trailing={
                onRemove ? (
                  <Pressable
                    onPress={() => onRemove(attachment.id)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Remove voice message">
                    <CloseIcon size={14} tone="muted" />
                  </Pressable>
                ) : undefined
              }
            />
            {/* A take that never arrived is still here: saying so is what keeps it from being
                thrown away and re-recorded, and the retry is the way back. */}
            {broken ? (
              <View style={styles.status}>
                <Text style={styles.failed}>upload failed</Text>
                {onRetry ? (
                  <Pressable
                    onPress={() => onRetry(attachment)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Retry voice upload">
                    <Text style={styles.retry}>Retry</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : percent !== undefined && percent < 100 ? (
              <Text style={styles.progress}>{`${percent}%`}</Text>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const createStyles = (palette: Palette) => ({
  scroll: { maxHeight: MAX_HEIGHT, flexGrow: 0 },
  content: { gap: space.xs },
  row: {
    backgroundColor: palette.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    paddingHorizontal: space.md,
    paddingVertical: 4,
  },
  status: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm, paddingBottom: 2 },
  failed: { fontSize: font.meta, color: palette.danger },
  retry: { fontSize: font.meta, fontWeight: '600' as const, color: palette.accent },
  progress: { fontSize: font.meta, color: palette.textMuted, paddingBottom: 2 },
});
