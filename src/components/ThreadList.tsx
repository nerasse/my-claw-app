import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { ChatRow } from '../core/runRows';
import { NEAR_NEWEST_PX } from '../core/threadScroll';
import { useScrollIndicator } from './ScrollIndicator';
import type { ThreadListProps } from './threadListTypes';

// The native anchor compares against an offset it has already corrected, not the reader's intent.
const FOLLOW_THRESHOLD = 2_147_483_647;

export function ThreadList({
  ref, rows, rowKey, renderRow, contentStyle, olderEnd, newestEnd, page, chase = true, onLoadOlder, onAtNewest,
}: ThreadListProps): React.JSX.Element {
  const list = useRef<FlatList<ChatRow>>(null);
  const offset = useRef(0);
  const lastViewport = useRef<number | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  // The fold hold, see `holdAnchor`: `autoscrollToTopThreshold` is the native form of the end's
  // pin, and it answered an open by flowing the group up out from under the click. Off for a
  // beat around the toggle, the list anchors the row the reader is looking at instead.
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [held, setHeld] = useState(false);
  const trackEnd = following && !held && chase;
  const [measure, setMeasure] = useState<{ viewport: number; content: number }>();
  const data = useMemo(() => [...rows].reverse(), [rows]);
  // The list hands its own (reversed) index; the row's reading-order index is the other end.
  const count = data.length;
  const renderItem = useCallback(
    ({ item, index }: { item: ChatRow; index: number }) => renderRow(item, count - 1 - index),
    [count, renderRow],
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

  useImperativeHandle(ref, () => ({
    getOffset: () => offset.current,
    scrollTo: position => list.current?.scrollToOffset({ offset: position, animated: true }),
    scrollToNewest: () => {
      setFollowing(true);
      onAtNewest(true);
      list.current?.scrollToOffset({ offset: 0, animated: false });
    },
    holdAnchor: () => {
      setHeld(true);
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => setHeld(false), 350);
    },
  }), [onAtNewest]);

  const viewport = measure?.viewport;
  useLayoutEffect(() => {
    if (viewport !== undefined && lastViewport.current !== undefined && viewport < lastViewport.current && trackEnd) {
      list.current?.scrollToOffset({ offset: 0, animated: false });
    }
    lastViewport.current = viewport;
  }, [trackEnd, viewport]);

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
