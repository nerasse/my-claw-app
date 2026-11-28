import type { ChatRow } from './runRows';

export const NEAR_NEWEST_PX = 120;
export const HISTORY_GUTTER = 44;

// Prepending within the same day moves its divider to the new first message. Anchoring to the
// divider itself leaves the reader at offset zero instead of preserving their first message.
export function threadCells(rows: readonly ChatRow[]): { row: ChatRow; day?: ChatRow; index: number }[] {
  const cells: { row: ChatRow; day?: ChatRow; index: number }[] = [];
  let day: ChatRow | undefined;
  rows.forEach((row, index) => {
    if (row.kind === 'day') day = row;
    else {
      // `index` is the row's place in `rows`, which is what the screen's walks are keyed on. The
      // cell's own index is not it: a day divider merges into the cell after it and shifts every
      // position, so passing the cell index read the wrong row (a fold that never opened, 2026-11-28).
      cells.push({ row, day, index });
      day = undefined;
    }
  });
  return cells;
}
