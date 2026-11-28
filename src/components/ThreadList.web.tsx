/// <reference lib="dom" />
import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import { View } from 'react-native';
import { space, useChatFontScale } from '../theme';
import { HISTORY_GUTTER, NEAR_NEWEST_PX, threadCells } from '../core/threadScroll';
import { drawsNothingYet } from './Bubble';
import { spine } from './spine';
import type { ThreadListProps } from './threadListTypes';

const AT_END_PX = 2;
const FOOTER_KEY = 'thread:footer';
const estimateSize = () => 96;
// A flex column, like the content box of a ScrollView: the reading column centres itself with
// `alignSelf`, which a block parent ignores.
const surface: React.CSSProperties = {
  position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
  overflowY: 'auto', overflowX: 'hidden', overflowAnchor: 'none', overscrollBehaviorY: 'contain',
};
const hiddenSurface: React.CSSProperties = { ...surface, visibility: 'hidden' };
const unpaddedColumn = { paddingTop: 0, paddingBottom: 0 };
const sizer: React.CSSProperties = { position: 'relative', width: '100%' };
const cell: React.CSSProperties = { position: 'absolute', top: 0, left: 0, width: '100%' };

function atEnd(element: HTMLElement): boolean {
  return element.scrollHeight - element.clientHeight - element.scrollTop <= AT_END_PX;
}
// The jump arrow reads a wider threshold than the follow: at 2 px it would light on the
// sub-pixel wobble of a re-render, and 120 px is what the native list already uses.
function nearEnd(element: HTMLElement): boolean {
  return element.scrollHeight - element.clientHeight - element.scrollTop <= NEAR_NEWEST_PX;
}

export function ThreadList({
  ref, rows, rowKey, renderRow, contentStyle, olderEnd, newestEnd, opening, page, chase = true, onLoadOlder, onAtNewest,
}: ThreadListProps): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null);
  const lastTop = useRef(0);
  const atNewest = useRef(true);
  const nearNewest = useRef(true);
  const [ready, setReady] = useState(false);
  // The fold hold, see `holdAnchor`. A ref keeps the timer across renders; the state is what the
  // virtualizer's options read, so the re-render that flips `anchorTo` happens the moment the
  // reader clicks.
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [anchored, setAnchored] = useState(true);
  const head = spine(useChatFontScale()).head;
  const cells = useMemo(() => threadCells(rows), [rows]);
  const count = cells.length + (newestEnd ? 1 : 0);
  const getScrollElement = useCallback(() => scroller.current, []);
  const getItemKey = useCallback((index: number) => {
    const item = cells[index];
    return item ? rowKey(item.row) : FOOTER_KEY;
  }, [cells, rowKey]);

  const virtualizer = useVirtualizer({
    count,
    getScrollElement,
    getItemKey,
    estimateSize,
    overscan: 8,
    paddingStart: space.sm + HISTORY_GUTTER,
    paddingEnd: space.md,
    // `start` while a fold holds the anchor: the end's pin is what answered an open by flowing
    // the group up out from under the reader's click. The rest of the time the list hangs off its
    // newest message, which is what following a streaming run is.
    anchorTo: anchored ? 'end' : 'start',
    followOnAppend: true,
    scrollEndThreshold: AT_END_PX,
    directDomUpdates: true,
    directDomUpdatesMode: 'position',
    observeElementRect: (instance, update) => {
      let height: number | undefined;
      return observeElementRect(instance, rect => {
        const shrank = height !== undefined && rect.height < height;
        height = rect.height;
        update(rect);
        if (shrank && atNewest.current) instance.scrollToEnd();
      });
    },
  });
  const visibleRows = virtualizer.getVirtualItems();

  useImperativeHandle(ref, () => ({
    getOffset: () => scroller.current?.scrollTop ?? 0,
    scrollTo: offset => virtualizer.scrollToOffset(offset),
    scrollToNewest: () => {
      // The state follows the intent, not only the scroll event that lands a frame later: a send
      // that jumps here must keep following the run it just started even if the browser coalesces
      // the event (owner, 2026-11-22).
      atNewest.current = true;
      onAtNewest(true);
      // Instant, and a frame late, both on purpose.
      //
      // A jump answers the same tick the store took the message: the rows it appends are not
      // committed yet, and a scroll issued now targets the bottom as it was -- the reader
      // landed one message short of their own send, and the follow (which only holds within
      // `scrollEndThreshold` of the end) never engaged (owner, 2026-11-28). One rAF later the
      // commit and the sizer have landed, and the write goes to the true end.
      //
      // Smooth, meanwhile, was the crawl the owner watched "slower and slower and never at the
      // bottom": the fork retargets a smooth scroll on every frame while the run appends, and
      // each retarget restarts the browser's own animation from wherever it stands -- 60
      // restarts a second against a target that keeps moving, until the 5 s reconcile valve
      // gives up and strands it mid-thread. A jump is what the arrow says it is.
      requestAnimationFrame(() => {
        virtualizer.scrollToEnd({ behavior: 'auto' });
      });
    },
    holdAnchor: () => {
      setAnchored(false);
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => setAnchored(true), 350);
    },
  }), [onAtNewest, virtualizer]);

  useLayoutEffect(() => { virtualizer.scrollToEnd(); }, [virtualizer]);

  // An estimated range is not a landing. Reveal only after the last row is mounted and the
  // actual scroll element is at its end. ResizeObserver keeps the same anchor on later growth.
  const reveal = useCallback(() => {
    const element = scroller.current;
    if (ready || !element || element.clientHeight === 0 || !atEnd(element)) return;
    if (count > 0 && !virtualizer.elementsCache.has(getItemKey(count - 1))) return;
    lastTop.current = element.scrollTop;
    setReady(true);
  }, [count, getItemKey, ready, virtualizer]);
  useLayoutEffect(reveal, [reveal, visibleRows]);

  // A running turn appends on every delta, so the list can keep failing `atEnd` on the frame the
  // reveal happens and stay hidden for ever: the page was there, the spinner never left, and only
  // switching threads (a quieter run) revealed it (owner, 2026-11-22, on a deep link to an active
  // conversation). The first version still required the last row to be mounted, which a hidden
  // virtualizer does not guarantee -- the owner reloaded and watched the same spinner. Now the
  // presence of rows is enough: show them and snap to the end after a beat. The hidden state is an
  // anti-flash, not a gate.
  useEffect(() => {
    if (ready || count === 0) return;
    const timer = setTimeout(() => {
      const element = scroller.current;
      if (!element) return;
      virtualizer.scrollToEnd();
      lastTop.current = element.scrollTop;
      setReady(true);
    }, 1200);
    return () => clearTimeout(timer);
  }, [ready, count, virtualizer]);

  // The page that answers a gesture is one page. A trackpad flick fires dozens of wheel events
  // against the top, and a page per event prepended thousands of entries a second, each one
  // re-anchoring the scroll under the reader: the thread "jumped around" while they scrolled
  // up (owner, 2026-11-28). The arm is the reader's own motion -- a wheel tick, a key, a drag
  // that moves -- and the answer spends it. The `fits` and `countOnly` asks below never needed
  // one: a thread that does not overflow must page until it does.
  const armed = useRef(false);
  const askOlder = useCallback(() => {
    if (ready && page.hasMore && !page.loading && !page.failed && armed.current) {
      armed.current = false;
      onLoadOlder();
    }
  }, [onLoadOlder, page, ready]);
  const arm = useCallback((): void => {
    armed.current = true;
    // A page already in flight: the arm waits for the one after it.
    askOlder();
  }, [askOlder]);

  // The bottom is a place, not a snapshot: rows shrink when a run settles (a spinner leaves a
  // header, a live duration becomes a fixed one), and the follow does not answer a thread getting
  // shorter -- the reader who was at the bottom ended 39 px above it, with the newest line under
  // the fold, until they clicked the arrow (measured, 2026-11-28). Anything that changes the rows
  // while the reader is at the newest re-seats them at the end.
  useEffect(() => {
    if (!ready || !chase) return;
    const frame = requestAnimationFrame(() => {
      const element = scroller.current;
      if (!element || !atNewest.current || !anchored) return;
      if (!atEnd(element)) virtualizer.scrollToEnd({ behavior: 'auto' });
    });
    return () => cancelAnimationFrame(frame);
  }, [anchored, cells, chase, ready, virtualizer]);

  // "At the newest" is also a place, not only a scroll event: content can grow under a
  // stationary scroller (a fold opened at the bottom of a live run) and no scroll event fires
  // to say the end moved away, leaving the jump arrow hidden while the newest line is under the
  // fold. Re-read both thresholds whenever the rows change.
  useEffect(() => {
    const element = scroller.current;
    if (!ready || !element) return;
    const newest = atEnd(element);
    if (atNewest.current !== newest) atNewest.current = newest;
    const near = nearEnd(element);
    if (near !== nearNewest.current) {
      nearNewest.current = near;
      onAtNewest(near);
    }
  }, [cells, ready, onAtNewest]);

  useEffect(() => {
    const element = scroller.current;
    if (!element || element.clientHeight === 0) return;
    const fits = element.scrollHeight <= element.clientHeight + AT_END_PX;
    // The `fits` and `countOnly` paths ask without a gesture: a short thread pages until it
    // overflows, and a page of journal-only entries has nothing for the reader to trip over.
    if (fits || (page.countOnly && element.scrollTop <= AT_END_PX)) {
      armed.current = true;
      askOlder();
    }
  }, [askOlder, page.countOnly, visibleRows]);

  return (
    <>
      <div
        ref={scroller}
        data-testid="thread-scroll"
        role="region"
        aria-label="Conversation messages"
        aria-hidden={!ready || undefined}
        tabIndex={ready ? 0 : -1}
        style={ready ? surface : hiddenSurface}
        onScroll={event => {
          if (!ready) {
            reveal();
            return;
          }
          const element = event.currentTarget;
          const offset = element.scrollTop;
          const movingUp = offset < lastTop.current;
          lastTop.current = offset;
          const newest = atEnd(element);
          if (atNewest.current !== newest) atNewest.current = newest;
          const near = nearEnd(element);
          if (near !== nearNewest.current) {
            nearNewest.current = near;
            onAtNewest(near);
          }
          // One screen ahead: the page lands above the reader while they are still reading.
          if (movingUp && offset <= element.clientHeight) arm();
        }}
        onWheel={event => {
          if (event.deltaY < 0 && event.currentTarget.scrollTop <= AT_END_PX) arm();
        }}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || event.currentTarget.scrollTop > AT_END_PX) return;
          if (event.key === 'Home' || event.key === 'PageUp' || event.key === 'ArrowUp') arm();
        }}
      >
        <View style={[contentStyle, unpaddedColumn]}>
          <div ref={virtualizer.containerRef} style={sizer}>
            <div style={{ ...cell, top: space.sm }}>{olderEnd}</div>
            {visibleRows.map(item => {
              const entry = cells[item.index];
              const row = entry?.row;
              // A waiting bubble draws nothing until its reveal or first token (Bubble returns
              // null), so the cell keeps one head line: the row must not jump from 0 px to full
              // height when the text lands.
              const minHeight = row?.kind === 'item' && row.item.kind === 'text' && drawsNothingYet(row.item) ? head : undefined;
              return (
                <div key={item.key} data-index={item.index} ref={virtualizer.measureElement} style={{ ...cell, minHeight }}>
                  {entry?.day ? renderRow(entry.day, entry.index) : null}
                  {entry ? renderRow(entry.row, entry.index) : newestEnd}
                </div>
              );
            })}
          </div>
        </View>
      </div>
      {ready ? null : opening}
    </>
  );
}
