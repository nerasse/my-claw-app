import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { ChatRow } from '../core/runRows';
import { NEAR_NEWEST_PX } from '../core/threadScroll';
import { useChatFontScale } from '../theme';
import { drawsNothingYet } from './Bubble';
import { useScrollIndicator } from './ScrollIndicator';
import { spine } from './spine';
import type { ThreadListProps } from './threadListTypes';

// The native anchor compares against an offset it has already corrected, not the reader's intent.
const FOLLOW_THRESHOLD = 2_147_483_647;
// The web list hides its surface until the last row is mounted at the real end; the native list
// mounts visible with estimated heights, and every first measure moved the rows (and the custom
// scrollbar thumb) under the reader on reload. Same rule here: invisible until the initial rows
// have measured.
const HIDDEN = { opacity: 0 } as const;
const INITIAL_ROWS = 12;

export function ThreadList({
  ref, rows, rowKey, renderRow, contentStyle, olderEnd, newestEnd, page, chase = true, onLoadOlder, onAtNewest,
}: ThreadListProps): React.JSX.Element {
  const list = useRef<FlatList<ChatRow>>(null);
  const offset = useRef(0);
  const lastViewport = useRef<number | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  // The fold hold, see `holdAnchor`. Two things answer an open on an inverted list, and both had
  // to be dealt with (measured on the emulator, 2026-11-28: the header escaped upward by exactly
  // the group's growth while the region below the fold stayed put):
  //
  // - `autoscrollToTopThreshold` pinned the end outright; suspended for the beat of the toggle.
  // - `maintainVisibleContentPosition` anchors the *offset-0 side* of a cell -- the edge facing
  //   the newer content. A fold grows away from that edge (up the screen), so anchoring alone
  //   reads the growth as the header escaping upward. The hold also compensates the scroll by
  //   the measured growth: the group opens downward under the reader's finger, the content below
  //   gives way, and closing retracts it back with the bottom returning to them.
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [held, setHeld] = useState(false);
  const trackEnd = following && !held && chase;
  /** Each row's last measured height, by data index -- the "before" of the hold's comparison. */
  const rowHeights = useRef(new Map<number, number>());
  /** The fold being held open or closed: its data index and the height it had when it was clicked. */
  const heldFold = useRef<{ index: number; height: number } | null>(null);
  const [measure, setMeasure] = useState<{ viewport: number; content: number }>();
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const data = useMemo(() => [...rows].reverse(), [rows]);
  // The list hands its own (reversed) index; the row's reading-order index is the other end.
  const count = data.length;
  const onRowLayout = useCallback((index: number) => (event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    rowHeights.current.set(index, height);
    if (!readyRef.current && rowHeights.current.size >= Math.min(count, INITIAL_ROWS)) {
      readyRef.current = true;
      setReady(true);
    }
    // The held fold just changed size: keep its far edge -- the header the reader clicked --
    // where it is on screen by moving the scroll with the growth. The content below gives way
    // (the end drifts, which is the point: the space has to come from somewhere) and everything
    // above holds still. On a close the delta is negative and the same line pulls the end back.
    const heldRow = heldFold.current;
    if (heldRow !== null && heldRow.index === index) {
      const delta = height - heldRow.height;
      // Re-baseline instead of letting go: the fold changes height more than once (the toggle's
      // own layout animation, then the hydration swap), and every step moves the scroll or the
      // header drifts up by the uncompensated steps. The hold timer is what lets go.
      heldRow.height = height;
      if (delta !== 0) list.current?.scrollToOffset({ offset: offset.current + delta, animated: false });
    }
  }, [count]);
  const head = spine(useChatFontScale()).head;
  const renderItem = useCallback(
    ({ item, index }: { item: ChatRow; index: number }) => (
      // Same head line as the web cell: a waiting bubble draws nothing until its reveal or first
      // token, and the row must not jump from 0 px to full height when the text lands.
      <View
        onLayout={onRowLayout(index)}
        style={item.kind === 'item' && item.item.kind === 'text' && drawsNothingYet(item.item) ? { minHeight: head } : undefined}>
        {renderRow(item, count - 1 - index)}
      </View>
    ),
    [count, head, onRowLayout, renderRow],
  );
  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
    onAtNewest(offset.current <= NEAR_NEWEST_PX);
  }, [onAtNewest]);
  const endGesture = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setFollowing(event.nativeEvent.contentOffset.y <= NEAR_NEWEST_PX);
  }, []);
  const { indicator, scrollProps } = useScrollIndicator({
    inverted: true,
    onScroll: handleScroll,
    onScrollEndDrag: endGesture,
    onMomentumScrollEnd: endGesture,
    onMeasure: setMeasure,
  });
  // The follow ends the moment the finger lands, not when the gesture ends. `following` only
  // flipped at drag end, so with autoscroll armed every content change mid-gesture (a run
  // streaming) yanked the list back to offset 0 while the reader was still holding it.
  const beginGesture = useCallback(() => {
    setFollowing(false);
    scrollProps.onScrollBeginDrag();
  }, [scrollProps]);

  useImperativeHandle(ref, () => ({
    getOffset: () => offset.current,
    scrollTo: position => list.current?.scrollToOffset({ offset: position, animated: true }),
    scrollToNewest: () => {
      setFollowing(true);
      onAtNewest(true);
      list.current?.scrollToOffset({ offset: 0, animated: false });
    },
    holdAnchor: index => {
      // The reading-order index the screen hands over becomes the data index of the fold's cell.
      const dataIndex = Math.max(0, (rowsRef.current?.length ?? 0) - 1 - (index ?? 0));
      heldFold.current = { index: dataIndex, height: rowHeights.current.get(dataIndex) ?? 0 };
      setHeld(true);
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => {
        setHeld(false);
        heldFold.current = null;
      }, 350);
    },
  }), [onAtNewest]);
  // The handle reads the rows' length at call time, and the rows change with every store
  // update: a ref is the one way to keep the conversion honest without re-minting the handle.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const viewport = measure?.viewport;
  useLayoutEffect(() => {
    if (viewport !== undefined && lastViewport.current !== undefined && viewport < lastViewport.current && trackEnd) {
      list.current?.scrollToOffset({ offset: 0, animated: false });
    }
    lastViewport.current = viewport;
  }, [trackEnd, viewport]);

  useEffect(() => {
    if (count === 0) setReady(true);
  }, [count]);

  useEffect(() => {
    if (!page.hasMore || page.loading || page.failed || !measure) return;
    const overflow = measure.content - measure.viewport;
    if (overflow <= 1 || (page.countOnly && overflow - offset.current <= 1)) onLoadOlder();
  }, [measure, onLoadOlder, page]);

  return (
    <>
      <FlatList
        ref={list}
        {...scrollProps}
        onScrollBeginDrag={beginGesture}
        style={ready ? undefined : HIDDEN}
        inverted
        scrollsChildToFocus={false}
        maintainVisibleContentPosition={{
          minIndexForVisible: 0,
          ...(trackEnd ? { autoscrollToTopThreshold: FOLLOW_THRESHOLD } : {}),
        }}
        data={data}
        keyExtractor={rowKey}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        renderItem={renderItem}
        ListHeaderComponent={newestEnd}
        ListFooterComponent={olderEnd}
        onEndReached={onLoadOlder}
        onEndReachedThreshold={0.4}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
        windowSize={11}
      />
      {indicator}
    </>
  );
}
