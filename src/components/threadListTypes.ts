import type { ReactElement, Ref } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { HistoryPage } from '../core/chat';
import type { ChatRow } from '../core/runRows';

export interface ThreadListHandle {
  scrollToNewest(): void;
  scrollTo(offset: number): void;
  getOffset(): number;
  /**
   * Pins the reader where they are through the fold they are about to open or close.
   *
   * A fold's body changes the height of one row, and a list anchored to its end answers that by
   * pinning the *end*: the group the reader just opened flows up out from under the click, and
   * closing it left them to find their way back down (owner, 2026-11-28). Held, the end drifts
   * while the fold stands open -- and closing retracts the work back down to exactly where the
   * reader sits, follow and all. The hold is short: a beat covers the mount and the measure, and
   * the next scroll or jump re-anchors the end as if nothing happened.
   */
  /**
   * @param index The reading-order index of the row being toggled. The web list ignores it (its
   * hold flips the anchor mode); the native list needs it: the cell that grows is the one whose
   * height the hold compensates.
   */
  holdAnchor(index?: number): void;
}

export interface ThreadListProps {
  ref?: Ref<ThreadListHandle>;
  rows: ChatRow[];
  rowKey: (row: ChatRow) => string;
  renderRow: (row: ChatRow, index: number) => ReactElement;
  contentStyle: StyleProp<ViewStyle>;
  opening: ReactElement;
  olderEnd: ReactElement;
  newestEnd: ReactElement | null;
  page: HistoryPage;
  /**
   * Whether the end may chase a row change. False while the reader has a fold open: the group they
   * opened holds their place, and re-seating them at the bottom would flow it up out from under
   * their click -- the very thing the fold hold exists to prevent.
   */
  chase?: boolean;
  onLoadOlder: () => void;
  onAtNewest: (atNewest: boolean) => void;
}
