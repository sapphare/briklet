import { createElement, Fragment, type ReactNode } from 'react';

/** Private-use markers swapped for isolated <bdi dir="auto"> runs after
 *  translation, so a document title or chapter name keeps its bidi ordering
 *  inside an LTR sentence without flipping the sentence itself. */
export const TITLE_MARK = '\uE000';
export const CHAPTER_MARK = '\uE001';

/** Split a translated sentence on the private-use title/chapter markers and
 *  wrap each mapped value in <bdi dir="auto">. A marker whose value is
 *  undefined or empty is dropped, never emitted raw (no missing-glyph box).
 *  Values are inserted as React text children, so titles containing markers,
 *  regex metacharacters or markup are never re-scanned or interpreted. */
export function isolateDocumentRuns(
  sentence: string,
  values: { title?: string; chapter?: string },
): ReactNode[] {
  const run = (value: string | undefined, key: number) =>
    value ? createElement('bdi', { key, dir: 'auto' }, value) : null;
  return sentence.split(/(\uE000|\uE001)/g).map((part, index) => {
    if (part === TITLE_MARK) return run(values.title, index);
    if (part === CHAPTER_MARK) return run(values.chapter, index);
    return part;
  });
}

/** Render a translated sentence whose {{title}} placeholder carries a book
 *  title, isolating only the title run with <bdi dir="auto">. The sentence
 *  keeps the app UI direction; RTL titles still keep correct bidi ordering
 *  and mixed Persian/Latin runs without flipping the surrounding copy.
 *  If the translation lost the placeholder, a non-empty title is appended
 *  after the sentence instead of being silently dropped; an empty title
 *  leaves the sentence (marker removed) without an empty <bdi>. */
export function withIsolatedTitle(sentence: string, title: string): ReactNode {
  const [head, ...tail] = sentence.split(TITLE_MARK);
  if (tail.length === 0) {
    if (!title) return sentence;
    return createElement(Fragment, null, sentence, ' ', createElement('bdi', { dir: 'auto' }, title));
  }
  if (!title) return head + tail.join('');
  return createElement(
    Fragment,
    null,
    head,
    tail.map((part, index) =>
      createElement(
        Fragment,
        { key: index },
        createElement('bdi', { dir: 'auto' }, title),
        part,
      ),
    ),
  );
}
