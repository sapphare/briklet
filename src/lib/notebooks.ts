/**
 * Notebook / note / study-set lifecycle rules.
 *
 * These live in `src/lib` (pure, no React, no storage) so both `AppContext`
 * and the restore pipeline apply exactly the same invariants, and so the
 * relationships can be unit-tested without a browser.
 *
 * Relationship rules (the authoritative documentation):
 * - A note belongs to exactly one notebook (`note.notebookId`). A note whose
 *   notebook does not exist is invalid and is dropped.
 * - A study set references notes by id (`studySet.notes`). References to
 *   missing notes are dropped; a study set may legitimately be empty.
 * - Deleting a notebook deletes its notes (they cannot exist without it) and
 *   unlinks those notes from every study set.
 * - Deleting a note unlinks it from every study set. Study sets themselves are
 *   never deleted implicitly.
 * - There is no implicit merge between two collections; a repair only drops
 *   references that cannot be resolved, and reports how many it dropped.
 */

import type { AppState, Note, Notebook, StudySet } from '../types';

export type NotebookCollections = Pick<AppState, 'notebooks' | 'notes' | 'studySets'>;

export interface CollectionRepair {
  /** Notes dropped because their notebook did not exist (or was unreadable). */
  notes: number;
  /** Study-set → note references dropped because the note did not exist. */
  studySetLinks: number;
}

export const emptyCollections = (): NotebookCollections => ({
  notebooks: {},
  notes: {},
  studySets: {},
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const asTimestamp = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const asString = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;

const sameId = (key: string, value: unknown): string =>
  typeof value === 'string' && value ? value : key;

/**
 * Coerce a stored/imported collection set into valid records. Never throws,
 * never invents content: unreadable entries are dropped and counted.
 */
export const repairCollections = (
  raw: Partial<NotebookCollections> | undefined,
  now = Date.now(),
): { collections: NotebookCollections; repaired: CollectionRepair } => {
  const repaired: CollectionRepair = { notes: 0, studySetLinks: 0 };
  const source = isRecord(raw) ? raw : {};

  const notebooks: Record<string, Notebook> = {};
  for (const [key, value] of Object.entries(isRecord(source.notebooks) ? source.notebooks : {})) {
    if (!isRecord(value)) continue;
    const id = sameId(key, value.id);
    if (!id || notebooks[id]) continue;
    notebooks[id] = {
      id,
      name: asString(value.name, 'Untitled notebook'),
      description: typeof value.description === 'string' ? value.description : undefined,
      createdAt: asTimestamp(value.createdAt, now),
      updatedAt: asTimestamp(value.updatedAt, now),
    };
  }

  const notes: Record<string, Note> = {};
  for (const [key, value] of Object.entries(isRecord(source.notes) ? source.notes : {})) {
    if (!isRecord(value)) {
      repaired.notes += 1;
      continue;
    }
    const id = sameId(key, value.id);
    const notebookId = asString(value.notebookId, '');
    if (!id || !notebookId || !notebooks[notebookId] || notes[id]) {
      repaired.notes += 1;
      continue;
    }
    notes[id] = {
      id,
      title: asString(value.title, ''),
      content: asString(value.content, ''),
      notebookId,
      createdAt: asTimestamp(value.createdAt, now),
      updatedAt: asTimestamp(value.updatedAt, now),
    };
  }

  const studySets: Record<string, StudySet> = {};
  for (const [key, value] of Object.entries(isRecord(source.studySets) ? source.studySets : {})) {
    if (!isRecord(value)) continue;
    const id = sameId(key, value.id);
    if (!id || studySets[id]) continue;
    const noteIds = Array.isArray(value.notes) ? value.notes : [];
    const valid: string[] = [];
    for (const noteId of noteIds) {
      if (typeof noteId === 'string' && notes[noteId] && !valid.includes(noteId)) valid.push(noteId);
      else repaired.studySetLinks += 1;
    }
    studySets[id] = {
      id,
      name: asString(value.name, 'Untitled set'),
      notes: valid,
      createdAt: asTimestamp(value.createdAt, now),
      updatedAt: asTimestamp(value.updatedAt, now),
    };
  }

  return { collections: { notebooks, notes, studySets }, repaired };
};

/** Apply a repair in place for callers that only need the invariant guarantee. */
export const normalizeCollections = (
  raw: Partial<NotebookCollections> | undefined,
  now = Date.now(),
): NotebookCollections => repairCollections(raw, now).collections;

const unlinkNotesFromStudySets = (
  studySets: Record<string, StudySet>,
  removedNoteIds: Set<string>,
  now: number,
): Record<string, StudySet> => {
  if (removedNoteIds.size === 0) return studySets;
  const next: Record<string, StudySet> = {};
  for (const [id, set] of Object.entries(studySets)) {
    const filtered = set.notes.filter(noteId => !removedNoteIds.has(noteId));
    next[id] = filtered.length === set.notes.length ? set : { ...set, notes: filtered, updatedAt: now };
  }
  return next;
};

export const addNotebook = (
  collections: NotebookCollections,
  notebook: Notebook,
): NotebookCollections => ({
  ...collections,
  notebooks: { ...collections.notebooks, [notebook.id]: notebook },
});

export const updateNotebook = (
  collections: NotebookCollections,
  id: string,
  patch: { name?: string; description?: string },
  now = Date.now(),
): NotebookCollections => {
  const current = collections.notebooks[id];
  if (!current) return collections;
  const name = patch.name?.trim();
  return {
    ...collections,
    notebooks: {
      ...collections.notebooks,
      [id]: {
        ...current,
        name: name ? name : current.name,
        description: patch.description ?? current.description,
        updatedAt: now,
      },
    },
  };
};

/** Deleting a notebook deletes its notes and unlinks them from study sets. */
export const deleteNotebook = (
  collections: NotebookCollections,
  id: string,
  now = Date.now(),
): NotebookCollections => {
  if (!collections.notebooks[id]) return collections;
  const notebooks = { ...collections.notebooks };
  delete notebooks[id];
  const removedNoteIds = new Set(
    Object.values(collections.notes).filter(note => note.notebookId === id).map(note => note.id),
  );
  const notes = { ...collections.notes };
  for (const noteId of removedNoteIds) delete notes[noteId];
  return {
    notebooks,
    notes,
    studySets: unlinkNotesFromStudySets(collections.studySets, removedNoteIds, now),
  };
};

/** A note can only be created inside an existing notebook. */
export const addNote = (collections: NotebookCollections, note: Note): NotebookCollections => {
  if (!collections.notebooks[note.notebookId]) return collections;
  return {
    ...collections,
    notes: { ...collections.notes, [note.id]: note },
    notebooks: {
      ...collections.notebooks,
      [note.notebookId]: { ...collections.notebooks[note.notebookId], updatedAt: note.updatedAt },
    },
  };
};

export const updateNote = (
  collections: NotebookCollections,
  id: string,
  patch: Partial<Pick<Note, 'title' | 'content' | 'notebookId'>>,
  now = Date.now(),
): NotebookCollections => {
  const current = collections.notes[id];
  if (!current) return collections;
  if (patch.notebookId !== undefined && !collections.notebooks[patch.notebookId]) return collections;
  return {
    ...collections,
    notes: { ...collections.notes, [id]: { ...current, ...patch, updatedAt: now } },
  };
};

export const deleteNote = (
  collections: NotebookCollections,
  id: string,
  now = Date.now(),
): NotebookCollections => {
  if (!collections.notes[id]) return collections;
  const notes = { ...collections.notes };
  delete notes[id];
  return {
    ...collections,
    notes,
    studySets: unlinkNotesFromStudySets(collections.studySets, new Set([id]), now),
  };
};

/** Study-set references are filtered to notes that actually exist. */
export const addStudySet = (
  collections: NotebookCollections,
  set: StudySet,
): NotebookCollections => {
  const notes = (set.notes ?? []).filter(noteId => !!collections.notes[noteId]);
  return {
    ...collections,
    studySets: { ...collections.studySets, [set.id]: { ...set, notes } },
  };
};

export const updateStudySet = (
  collections: NotebookCollections,
  id: string,
  patch: { name?: string; notes?: string[] },
  now = Date.now(),
): NotebookCollections => {
  const current = collections.studySets[id];
  if (!current) return collections;
  const name = patch.name?.trim();
  const notes = patch.notes
    ? Array.from(new Set(patch.notes.filter(noteId => !!collections.notes[noteId])))
    : current.notes;
  return {
    ...collections,
    studySets: {
      ...collections.studySets,
      [id]: { ...current, name: name ? name : current.name, notes, updatedAt: now },
    },
  };
};

export const deleteStudySet = (
  collections: NotebookCollections,
  id: string,
): NotebookCollections => {
  if (!collections.studySets[id]) return collections;
  const studySets = { ...collections.studySets };
  delete studySets[id];
  return { ...collections, studySets };
};
