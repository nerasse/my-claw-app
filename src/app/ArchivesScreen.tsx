import { ChevronIcon, MoreIcon } from '../components/icons';
import React, { useCallback, useMemo } from 'react';
import { FlatList, Platform, Pressable, Text, View } from 'react-native';
import { ThreadRow } from '../components/ThreadRow';
import type { FolderSummary, SessionSummary } from '../core/protocol';
import { archiveSections } from '../core/folders';
import { useScrollIndicator } from '../components/ScrollIndicator';
import { font, radius, space, type Palette, useThemedStyles } from '../theme';
import { useDismissKeyboard } from '../core/keyboard';

/**
 * One line of the archive: a folder's heading, or a conversation. Same flattened shape as the
 * drawer's list, for the same reason: the virtualized list is tuned around a flat array.
 */
type ArchiveEntry =
  | { kind: 'header'; key: string; folder: FolderSummary; count: number }
  | { kind: 'row'; key: string; session: SessionSummary };

/**
 * The conversations the owner filed away. They are whole sessions, not snapshots: opening one
 * shows it as it was left, and Unarchive puts it straight back in the drawer.
 *
 * A folder archived as a whole keeps its shape here: its conversations sit under its name, and
 * the heading is the one place that brings all of them back at once.
 */
export function ArchivesScreen({
  sessions,
  folders,
  onBack,
  onOpenThread,
  onThreadMenu,
  onFolderMenu,
}: {
  sessions: SessionSummary[];
  /** Every folder, archived or not: only the archived ones draw a section here. */
  folders: FolderSummary[];
  onBack: () => void;
  onOpenThread: (threadId: string) => void;
  onThreadMenu: (thread: SessionSummary) => void;
  onFolderMenu: (folder: FolderSummary) => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  // the archived list is reached from the drawer, with the composer's keyboard still up.
  useDismissKeyboard();
  const { scrollProps, indicator } = useScrollIndicator();

  const entries = useMemo((): ArchiveEntry[] => {
    const out: ArchiveEntry[] = [];
    for (const section of archiveSections(sessions, folders)) {
      if (section.folder !== null) {
        out.push({ kind: 'header', key: `folder:${section.folder.id}`, folder: section.folder, count: section.rows.length });
      }
      for (const row of section.rows) out.push({ kind: 'row', key: row.threadId, session: row });
    }
    return out;
  }, [sessions, folders]);

  // The row hands back the whole session, so this needs neither a lookup over the archive nor a
  // dependency on it — the identity holds, and the memoized rows hold with it.
  const renderThread = useCallback(
    ({ item }: { item: ArchiveEntry }) => {
      if (item.kind === 'header') {
        return (
          <View style={styles.sectionRow}>
            <Text style={styles.sectionLabel} numberOfLines={1}>
              {item.folder.name}
            </Text>
            <Text style={styles.sectionCount}>{item.count}</Text>
            <Pressable
              onPress={() => onFolderMenu(item.folder)}
              hitSlop={6}
              style={styles.sectionMenu}
              accessibilityRole="button"
              accessibilityLabel={`Actions for the archived folder ${item.folder.name}`}>
              <MoreIcon size={16} tone="faint" />
            </Pressable>
          </View>
        );
      }
      return (
        <ThreadRow
          item={item.session}
          active={false}
          unread={false}
          onOpen={onOpenThread}
          onMenu={onThreadMenu}
        />
      );
    },
    [onFolderMenu, onOpenThread, onThreadMenu, styles],
  );

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel="Back to chat">
          <ChevronIcon direction="left" size={22} tone="text" />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.title}>Archived</Text>
          <Text style={styles.subtitle}>
            {sessions.length} conversation{sessions.length === 1 ? '' : 's'} · kept indefinitely
          </Text>
        </View>
      </View>

      <View style={styles.listArea}>
        <FlatList
          {...scrollProps}
          style={styles.list}
          data={entries}
          keyExtractor={item => item.key}
          contentContainerStyle={sessions.length === 0 ? styles.emptyContent : styles.listContent}
          ListEmptyComponent={<Text style={styles.empty}>no archived conversations</Text>}
          renderItem={renderThread}
          keyboardShouldPersistTaps="handled"
          // The archive is kept indefinitely, so this is the thread list that grows without end.
          initialNumToRender={14}
          maxToRenderPerBatch={14}
          updateCellsBatchingPeriod={50}
          windowSize={9}
          removeClippedSubviews={Platform.OS === 'android'}
        />
        {indicator}
      </View>
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  screen: { flex: 1 },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingBottom: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: palette.surfaceAlt,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  headerText: { flex: 1 },
  title: { fontSize: font.title, fontWeight: '600' as const, color: palette.text },
  subtitle: { fontSize: font.small, color: palette.textFaint },
  listArea: { flex: 1 },
  /** The heading an archived folder draws: the drawer's own shape, so the two lists read as one. */
  sectionRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingTop: space.md,
    paddingBottom: space.xxs,
  },
  sectionLabel: { flex: 1, fontSize: font.small, fontWeight: '500' as const, color: palette.textFaint, letterSpacing: 0.11 },
  sectionCount: { fontSize: font.micro, color: palette.textFaint, marginRight: space.xs },
  sectionMenu: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  list: {},
  listContent: { paddingTop: space.sm },
  emptyContent: { flexGrow: 1, justifyContent: 'center' as const },
  empty: {
    textAlign: 'center' as const,
    fontSize: font.meta,
    color: palette.textFaint,
    padding: space.md,
  },
});
