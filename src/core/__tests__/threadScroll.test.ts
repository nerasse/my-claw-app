import { threadCells } from '../threadScroll';
import { buildRows, withDaySeparators } from '../runRows';
import { ask, answer, folded } from '../../../test-utils/scenario';

function project(items: Parameters<typeof buildRows>[0]) {
  return threadCells(withDaySeparators(buildRows(items)));
}

test('a prepend within one day does not give the oldest message the divider identity', () => {
  const kept = ask('kept', 'The paragraph being read');
  const newer = answer('newer', 'The most recent reply');
  const older = ask('older', 'A previous question');
  const before = project([kept, newer]);
  const after = project([older, kept, newer]);
  expect(before[0]).toMatchObject({ day: { kind: 'day' }, row: { item: { id: 'kept' } } });
  expect(after[0]).toMatchObject({ day: { kind: 'day' }, row: { item: { id: 'older' } } });
  expect(after[1]?.day).toBeUndefined();
  expect(after[1]?.row).toEqual(before[0]?.row);
});

test('a collapsed run is a single cell, between the question and the answer', () => {
  const rows = project([ask('q', 'Question'), folded('run-a', { itemCount: 300 }), answer('a', 'Answer')]);
  expect(rows.map(({ row }) => row.kind)).toEqual(['item', 'folded', 'item']);
  expect(rows[1]?.row).toMatchObject({ summaries: [{ itemCount: 300, hydration: 'idle' }] });
});

/**
 * The cell's index is not the row's (2026-11-28).
 *
 * A day divider is drawn on the cell that follows it, so the cell list is shorter than the rows
 * the moment a thread spans two days -- and passing the cell index to the screen's fold lookups
 * read the wrong row: the group a reader clicked never opened. Each cell carries the place its
 * row holds in `rows`, which is what every walk on the screen is keyed on.
 */
test('a cell carries the place its row holds in rows, divider or not', () => {
  const yesterday = { ...ask('q1', 'Yesterday'), ts: Date.now() - 30 * 60 * 60 * 1000 };
  const rows = withDaySeparators(buildRows([yesterday, ask('q2', 'Today'), folded('run-a', { itemCount: 3 })]));
  expect(rows.map(row => row.kind)).toEqual(['day', 'item', 'day', 'item', 'folded']);

  const cells = threadCells(rows);
  expect(cells.map(cell => cell.index)).toEqual([1, 3, 4]);
  cells.forEach(cell => expect(rows[cell.index]).toBe(cell.row));
});
