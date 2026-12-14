import type { FolderSummary, SessionSummary } from './protocol';

/** The label the conversations in no folder carry, once the list has folders to be in. */
const UNFILED_LABEL = 'No folder';

/**
 * The label the same section carries when it is the only one.
 *
 * A list with no folders in it is the drawer as it has always read, and naming that section "No
 * folder" would be answering a question nobody asked. The section is only named once it has
 * siblings to be told apart from.
 */
const SOLO_LABEL = 'conversations';

export interface SessionSection {
  /** null for the conversations nobody filed. */
  folder: FolderSummary | null;
  label: string;
  /** The rows to draw under the header, already narrowed by the search and the filter. */
  rows: SessionSummary[];
}

/** What a folder header says about the conversations inside it. */
export interface SectionBadge {
  kind: 'question' | 'activity';
  count: number;
}

/**
 * The badge a folder carries, counted from the rows under it.
 *
 * Two kinds, one at a time, in that order: a conversation blocked on a question outranks one that
 * merely moved, and showing both would put the one that is waiting on a person second. The rows
 * are the visible ones, so a folder wears what its own contents say on screen and nothing more.
 *
 * Activity is what a row marks too -- an unread conversation, and one a run is answering -- or the
 * badge would be a claim the list below cannot account for. A run is worth marking on the folder as
 * much as on the row: fold it and this count is the only sign left of it.
 */
export function sectionBadge(
  rows: SessionSummary[],
  waiting: (threadId: string) => boolean,
  active: (threadId: string) => boolean,
): SectionBadge | null {
  let questions = 0;
  let activity = 0;
  for (const row of rows) {
    if (waiting(row.threadId)) questions += 1;
    else if (active(row.threadId)) activity += 1;
  }
  if (questions > 0) return { kind: 'question', count: questions };
  if (activity > 0) return { kind: 'activity', count: activity };
  return null;
}

/**
 * The conversation list as sections: one per folder in rank order, the unfiled ones last.
 *
 * The rows are handed in already narrowed -- the search and the workspace filter have run -- and
 * this only groups them, so a section can never hold a row the owner asked not to see. The counts
 * the drawer draws come from the same rows, which is what makes a folded folder's count say "two
 * conversations match" rather than "two exist somewhere".
 *
 * Rules for what is drawn, in the order they matter:
 *
 * - a folder holding a visible row is drawn, with them;
 * - an archived folder is never drawn, even holding rows: it lives in the archive. A row that
 *   names one anyway is not swallowed -- it reads as unfiled, the same fallback a row naming a
 *   folder the listing does not carry takes, because a row no list shows is a lost conversation;
 * - an empty folder is drawn as long as nothing is filtered, because a folder the owner just made
 *   has to be somewhere he can see and file into;
 * - under a workspace filter, an empty folder is drawn only if it was born in that workspace: it is
 *   the one case where the owner expects to find it and there is nothing else to prove it exists;
 * - a conversation naming a folder the listing does not carry lands in the unfiled section. It is
 *   the only honest place for it, and it keeps a stale folder list from swallowing rows.
 */
export function drawerSections(
  rows: SessionSummary[],
  folders: FolderSummary[],
  filter: string | null,
): SessionSection[] {
  // Archived folders are not places a row can sit: they are not drawn, and the archive owns them.
  const known = new Set(folders.filter(folder => !folder.archivedAt).map(folder => folder.id));
  const byFolder = new Map<string, SessionSummary[]>();
  const unfiled: SessionSummary[] = [];
  for (const row of rows) {
    const folderId = row.folderId;
    if (folderId === undefined || !known.has(folderId)) {
      unfiled.push(row);
      continue;
    }
    const held = byFolder.get(folderId);
    if (held) held.push(row);
    else byFolder.set(folderId, [row]);
  }

  const sections: SessionSection[] = [];
  for (const folder of [...folders].sort((left, right) => left.rank - right.rank)) {
    if (folder.archivedAt) continue;
    const held = byFolder.get(folder.id) ?? [];
    if (held.length === 0 && filter !== null && folder.workspace !== filter) continue;
    sections.push({ folder, label: folder.name, rows: held });
  }

  sections.push({
    folder: null,
    label: sections.length === 0 ? SOLO_LABEL : UNFILED_LABEL,
    rows: unfiled,
  });
  return sections;
}

/**
 * The archived list as the archive screen draws it: one section per archived folder, in rank
 * order, and the conversations nobody filed away with a folder last.
 *
 * The folder null section is only drawn as a section when there is something to tell apart: an
 * archive of loose conversations and nothing else is the flat list the screen has always been.
 */
export function archiveSections(rows: SessionSummary[], folders: FolderSummary[]): SessionSection[] {
  const filed = folders
    .filter(folder => folder.archivedAt)
    .sort((left, right) => left.rank - right.rank);
  if (filed.length === 0) return [{ folder: null, label: '', rows }];

  const known = new Set(filed.map(folder => folder.id));
  const byFolder = new Map<string, SessionSummary[]>();
  const loose: SessionSummary[] = [];
  for (const row of rows) {
    if (row.folderId !== undefined && known.has(row.folderId)) {
      const held = byFolder.get(row.folderId);
      if (held) held.push(row);
      else byFolder.set(row.folderId, [row]);
    } else {
      loose.push(row);
    }
  }
  return [
    ...filed.map(folder => ({ folder, label: folder.name, rows: byFolder.get(folder.id) ?? [] })),
    { folder: null, label: UNFILED_LABEL, rows: loose },
  ];
}
