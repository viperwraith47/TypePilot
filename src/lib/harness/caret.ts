/**
 * Verified caret positioning for editable surfaces.
 *
 * The post-draft review pass backspaces-and-retypes spans that live in the
 * MIDDLE of already-typed text, so it must move the caret to an arbitrary
 * character offset and be SURE it landed there. If it is off by one, the wrong
 * characters are deleted and the text is corrupted — which is exactly the
 * failure the whole engine is built to prevent.
 *
 * So every positioning is VERIFIED by reading the caret back: `moveCaretToCharOffset`
 * resolves true only when the caret genuinely sits at `offset`, and false
 * otherwise. The review pass treats a false return as "skip this span" and never
 * guesses.
 *
 * Supported surfaces:
 *  - <input> / <textarea> via `setSelectionRange` (exact, always verified).
 *  - [contenteditable] via the Selection API + a text-node walk that maps a
 *    character offset to a (node, offset) pair (verified by reading back).
 *
 * Google Docs is NOT supported — its canvas renderer exposes neither a
 * selectable caret offset nor a readable caret position — and is gated off by
 * `DocsHarness.supportsInPlaceEditing = false`, so this module is never asked
 * to move its caret.
 */

const isFormField = (el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

/** Character length of an editable element's current content. */
export function editableTextLength(el: HTMLElement): number {
  if (isFormField(el)) {
    return el.value.length;
  }
  return el.textContent?.length ?? 0;
}

/**
 * Positions the caret at `offset` (a character index into the element's content)
 * and resolves true only if it landed there. Clamps to the content length.
 */
export function moveCaretToCharOffset(el: HTMLElement, offset: number): boolean {
  const clamped = Math.max(0, Math.min(offset, editableTextLength(el)));

  el.focus({ preventScroll: true });

  if (isFormField(el)) {
    el.setSelectionRange(clamped, clamped);
    return el.selectionStart === clamped && el.selectionEnd === clamped;
  }

  return moveContentEditableCaret(el, clamped);
}

/**
 * Positions the caret inside a contenteditable by mapping the character offset
 * to a (text node, offset-in-node) pair via a text-node walk, then verifies it.
 */
function moveContentEditableCaret(el: HTMLElement, offset: number): boolean {
  const win = el.ownerDocument.defaultView;
  const sel = win?.getSelection();
  if (!sel) {
    return false;
  }

  const position = nodeOffsetForCharOffset(el, offset);
  if (!position) {
    return false;
  }

  const range = el.ownerDocument.createRange();
  range.setStart(position.node, position.offset);
  range.collapse(true);

  sel.removeAllRanges();
  sel.addRange(range);

  return readCaretCharOffset(el) === offset;
}

/**
 * Reads the caret's character offset within `el`, or null when the selection is
 * not inside the element (or not readable).
 */
function readCaretCharOffset(el: HTMLElement): number | null {
  const win = el.ownerDocument.defaultView;
  const sel = win?.getSelection();
  if (!sel?.rangeCount) {
    return null;
  }

  const range = sel.getRangeAt(0);

  if (!el.contains(range.startContainer)) {
    return null;
  }

  const pre = el.ownerDocument.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.startContainer, range.startOffset);

  return pre.toString().length;
}

interface NodeOffset {
  node: Text;
  offset: number;
}

/**
 * Maps a character offset into `el`'s text content to the (text node, offset)
 * that, when passed to Range.setStart, places the caret at that offset.
 */
function nodeOffsetForCharOffset(el: HTMLElement, offset: number): NodeOffset | null {
  const walker = el.ownerDocument.createTreeWalker(
    el,
    NodeFilter.SHOW_TEXT,
    // Skip script/style/embedded nodes — they are not editable text here.
    {
      acceptNode(node) {
        return node.nodeName === "SCRIPT" || node.nodeName === "STYLE"
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  let remaining = offset;
  let current: Text | null = null;

  while ((current = walker.nextNode() as Text | null) !== null) {
    const len = current.textContent?.length ?? 0;
    if (remaining <= len) {
      return { node: current, offset: remaining };
    }
    remaining -= len;
  }

  // Offset walked past the end of the text content — clamp to the last node.
  if (current) {
    // `current` is null here because the loop exited on null; fall back below.
  }

  // If we consumed exactly the content (remaining === 0 after the last node),
  // place the caret at the end of the last text node. Re-derive it:
  const last = lastTextNode(el);
  if (last) {
    return { node: last, offset: last.textContent?.length ?? 0 };
  }

  return null;
}

function lastTextNode(el: HTMLElement): Text | null {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let current: Text | null = null;
  while ((current = walker.nextNode() as Text | null) !== null) {
    last = current;
  }
  return last;
}
