/**
 * Configurable post-draft "review pass" editing for TypePilot.
 *
 * WHY: the cadence engine already simulates a typist who hesitates and corrects —
 * neighbor-key typos that get backspaced, and false-start words that get deleted.
 * That is editing that happens *as the text is being typed for the first time*.
 * A real person also edits *after* the draft is down: they re-read a phrase,
 * backspace a sentence, pause to "think", and re-type a clause. That is the
 * feature this module provides, and it is the one that makes longer pastes look
 * genuine to someone watching the keystrokes rather than the text.
 *
 * DESIGN CONSTRAINTS (shape it carefully):
 *
 *  - Text-driven & auditable. WHAT gets edited is derived deterministically from
 *    the pasted text — a stable hash of each review unit gates whether it is
 *    selected. The same input text always yields the same edit pattern, so a
 *    reviewer can reason about it. Only the *timing* (the "thinking" pause before
 *    each edit) is left to an injectable RNG; selection never is.
 *
 *  - Never content synthesis. The engine never rewrites text to mean something
 *    different. Every edit is a delete-and-retype (or local word-by-word
 *    retype) of the EXACT original characters. `simulateReviewPass` proves the
 *    final text is byte-for-byte identical to the input, for every mode and
 *    granularity, which is what keeps this inside the existing verification
 *    model and out of "AI rewriting" territory.
 *
 *  - Bounded. Edits are capped (`MAX_REVIEW_EDITS`) so a 10 000-word paste does
 *    not spend an hour being "reviewed", and density is a probability per unit
 *    so short pastes still get a natural, sparse pass.
 *
 * This module is deliberately DOM- and Chrome-free so it is fully unit testable.
 */

export type EditGranularity = "word" | "phrase" | "line";
export type EditMode = "delete-and-retype" | "local-retype";

/**
 * The review-pass knobs, assembled from `TypePilotSettings` by the content
 * script. Carried separately from the base settings so the planning logic has a
 * single, stable, dependency-free contract.
 */
export interface ReviewPassSettings {
  /** Run the review pass at all. */
  enabled: boolean;
  /** 0-100: probability each eligible review unit is selected for an edit. */
  density: number;
  /** Unit of text an edit operates on. */
  granularity: EditGranularity;
  /** How a selected edit is realized. */
  mode: EditMode;
}

/** A slice of the text selected for a single post-draft edit. */
export interface EditSpan {
  /** Inclusive start index into the LF-normalized text. */
  start: number;
  /** Exclusive end index into the LF-normalized text. */
  end: number;
  /** Exactly `text.slice(start, end)` — never anything else. */
  text: string;
  /** "Thinking" pause (ms) before retyping the span. Timing only. */
  thinkMs: number;
}

/** Highest number of edits the review pass will ever plan for one run. */
export const MAX_REVIEW_EDITS = 24;

/** Shortest span (in characters) eligible for a review edit. */
export const MIN_EDIT_UNIT = 2;

/** Default review-pass configuration: off, so existing behavior is unchanged. */
export const DEFAULT_REVIEW_PASS: ReviewPassSettings = {
  enabled: false,
  density: 0,
  granularity: "phrase",
  mode: "delete-and-retype"
};

const MIN_THINK_MS = 180;
const MAX_THINK_MS = 620;

/**
 * Normalizes raw edit knobs (they arrive from storage / the side panel and may
 * be absent, mistyped, or out of range). Mirrors `normalizeSettings` in
 * content.ts for the editing subset.
 */
export function normalizeReviewSettings(partial: {
  reviewPass?: unknown;
  editDensity?: unknown;
  editGranularity?: unknown;
  editMode?: unknown;
}): ReviewPassSettings {
  const enabled = partial.reviewPass === true;
  const density = clamp(roundNumber(partial.editDensity), 0, 100);
  const granularity = isValidEditGranularity(partial.editGranularity)
    ? (partial.editGranularity as EditGranularity)
    : DEFAULT_REVIEW_PASS.granularity;
  const mode = isValidEditMode(partial.editMode)
    ? (partial.editMode as EditMode)
    : DEFAULT_REVIEW_PASS.mode;

  return { enabled, density, granularity, mode };
}

export function isValidEditGranularity(value: unknown): value is EditGranularity {
  return value === "word" || value === "phrase" || value === "line";
}

export function isValidEditMode(value: unknown): value is EditMode {
  return value === "delete-and-retype" || value === "local-retype";
}

/**
 * Splits `text` into contiguous review units according to `granularity`.
 *
 * - "word"    → each maximal `[A-Za-z0-9]+(['-][A-Za-z0-9]+)*` run.
 * - "phrase"  → 2-4 consecutive word runs, joined with the interstitial text
 *   between them (so re-typing a phrase re-types the spaces too).
 * - "line"    → each `\n`-delimited segment, including its trailing newline
 *   (so re-typing a line re-presses Enter); the final segment with no trailing
 *   newline is still a unit.
 *
 * Every character belongs to at most one unit; nothing overlaps. The split is
 * pure and deterministic for a given (text, granularity). Units carry
 * `thinkMs: 0` — timing is assigned later by `planReviewEdits`.
 */
export function splitUnits(text: string, granularity: EditGranularity): EditSpan[] {
  if (granularity === "line") {
    return splitLines(text);
  }

  const words = wordRuns(text);
  if (granularity === "word") {
    return words;
  }

  return chunkPhrases(text, words);
}

/** Every maximal word run in `text` (letters/digits, internal - '). */
export function wordRuns(text: string): EditSpan[] {
  const re = /[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g;
  const runs: EditSpan[] = [];
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    runs.push({
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
      thinkMs: 0
    });
  }

  return runs;
}

function splitLines(text: string): EditSpan[] {
  const units: EditSpan[] = [];
  let start = 0;

  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1; // include the newline
    units.push({ start, end, text: text.slice(start, end), thinkMs: 0 });
    if (newline === -1) {
      break;
    }
    start = newline + 1;
  }

  return units;
}

function chunkPhrases(text: string, words: EditSpan[]): EditSpan[] {
  const units: EditSpan[] = [];
  let index = 0;

  while (index < words.length) {
    const first = words[index];
    // 2..4 words per phrase, deterministic from the phrase's starting position.
    const size = 2 + (hashText("phrase:" + first.start) % 3);
    const chunk = words.slice(index, index + size);
    const last = chunk[chunk.length - 1];

    units.push({
      start: first.start,
      end: last.end,
      text: text.slice(first.start, last.end),
      thinkMs: 0
    });

    index += chunk.length;
  }

  return units;
}

/**
 * Plans the review pass for `text`.
 *
 * Selection is deterministic from the input text (stable hash per unit gated by
 * `density`) — never from `rng` — so the same paste reproduces the same edit
 * pattern. Only the "thinking" pause before each edit uses `rng` (default
 * `Math.random`), keeping the timing human and the structure auditable.
 */
export function planReviewEdits(
  text: string,
  settings: ReviewPassSettings,
  rng: () => number = Math.random
): EditSpan[] {
  if (!settings.enabled || settings.density <= 0) {
    return [];
  }

  const eligible = splitUnits(text, settings.granularity).filter(
    (unit) => unit.text.length >= MIN_EDIT_UNIT
  );

  const threshold = settings.density; // 0..100
  const selected = eligible.filter(
    (unit) => (hashText(unit.text + ":" + unit.start) % 100) < threshold
  );

  const capped = spreadToMax(selected, MAX_REVIEW_EDITS);

  return capped.map((unit) => ({
    ...unit,
    thinkMs: MIN_THINK_MS + rng() * (MAX_THINK_MS - MIN_THINK_MS)
  }));
}

/**
 * Applies a single planned edit to a plain-string model of the document and
 * returns the resulting text.
 *
 * This is the audibility proof: for a valid span (one whose `text` matches
 * `text.slice(span.start, span.end)`), the result is ALWAYS the input — no mode
 * or granularity can change the final text. The DOM realization in content.ts
 * mirrors these exact steps.
 */
export function simulateEdit(text: string, span: EditSpan, mode: EditMode): string {
  if (span.text !== text.slice(span.start, span.end)) {
    throw new RangeError("Edit span does not match the text it was planned against.");
  }

  if (mode === "delete-and-retype") {
    // Backspace the whole span, then re-type it verbatim at the same spot.
    return text.slice(0, span.start) + span.text + text.slice(span.end);
  }

  // local-retype: re-type the span word by word in place. Each word is
  // backspaced and re-typed identically; the inter-word spaces stay put, so the
  // whole span is never absent at once — the "local correction" look.
  let out = text;

  for (const word of wordRuns(span.text)) {
    const absStart = span.start + word.start;
    const absEnd = span.start + word.end;
    out = out.slice(0, absStart) + word.text + out.slice(absEnd);
  }

  return out;
}

/**
 * Folds every planned span through `simulateEdit` and returns the final text.
 *
 * Because each edit is an identity on the string, the final text is guaranteed
 * to equal the input — the invariant the review pass must never violate.
 */
export function simulateReviewPass(
  text: string,
  spans: EditSpan[],
  mode: EditMode
): string {
  return spans.reduce((current, span) => simulateEdit(current, span, mode), text);
}

/** Spreads a list to at most `max` entries, picking evenly across the text. */
function spreadToMax<T>(items: T[], max: number): T[] {
  if (items.length <= max) {
    return items;
  }

  const out: T[] = [];
  const step = items.length / max;

  for (let i = 0; i < max; i += 1) {
    out.push(items[Math.floor(i * step)]);
  }

  return out;
}

/**
 * FNV-1a — a fast, dependency-free 32-bit hash with good bit-avalanche. Used to
 * turn each review unit into a stable 0..99 selection roll, so "what gets
 * edited" is a function of the pasted text, not of runtime randomness.
 */
function hashText(str: string): number {
  let hash = 2166136261 >>> 0;

  for (let i = 0; i < str.length; i += 1) {
    hash = Math.imul(hash ^ str.charCodeAt(i), 16777619) >>> 0;
  }

  return hash;
}

function roundNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.round(value), min), max);
}
