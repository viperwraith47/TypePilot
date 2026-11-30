import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  splitUnits,
  wordRuns,
  planReviewEdits,
  simulateEdit,
  simulateReviewPass,
  normalizeReviewSettings,
  type EditGranularity,
  type EditMode,
  type EditSpan,
  type ReviewPassSettings,
  DEFAULT_REVIEW_PASS,
  MAX_REVIEW_EDITS,
  MIN_EDIT_UNIT
} from "../src/lib/editing.ts";

// A plan with editing fully enabled at a given density/granularity/mode.
const plan = (
  overrides: Partial<ReviewPassSettings> = {}
): ReviewPassSettings => ({ ...DEFAULT_REVIEW_PASS, ...overrides });

// Selection only — ignores thinkMs, which is the only rng-driven field.
const selectionOf = (spans: EditSpan[]) =>
  spans.map((s) => ({ start: s.start, end: s.end, text: s.text }));

describe("wordRuns", () => {
  it("splits into maximal alphanumeric runs, keeping internal apostrophes/hyphens", () => {
    assert.deepEqual(
      wordRuns("don't state-of-the-art I 2fast").map((w) => w.text),
      ["don't", "state-of-the-art", "I", "2fast"]
    );
  });

  it("returns start/end offsets that slice back to the word", () => {
    const text = "hello  world";
    const runs = wordRuns(text);
    for (const w of runs) {
      assert.equal(text.slice(w.start, w.end), w.text);
    }
  });

  it("returns nothing for texts with no alphanumeric runs", () => {
    assert.deepEqual(wordRuns("... !!! \n"), []);
    assert.deepEqual(wordRuns("(((_)))"), []);
  });
});

describe("splitUnits", () => {
  const text = "The quick brown fox.\nSecond line here.";

  it("word granularity yields one unit per word, with offsets", () => {
    const units = splitUnits(text, "word");
    assert.deepEqual(units.map((u) => u.text), ["The", "quick", "brown", "fox", "Second", "line", "here"]);
    for (const u of units) {
      assert.equal(text.slice(u.start, u.end), u.text);
    }
  });

  it("phrase granularity groups 2-4 consecutive words including interstitial spaces", () => {
    const units = splitUnits(text, "phrase");
    // Every unit must be a real, contiguous slice of the text.
    for (const u of units) {
      assert.equal(text.slice(u.start, u.end), u.text);
      const words = wordRuns(u.text);
      assert.ok(words.length >= 1, "phrase unit should contain at least one word");
    }
    // The first unit starts at 0 and groups at least 2 words (deterministic 2..4).
    assert.equal(units[0].start, 0);
    assert.ok(wordRuns(units[0].text).length >= 2);
  });

  it("line granularity splits on newlines, keeping the trailing \\n in each unit", () => {
    const units = splitUnits(text, "line");
    assert.equal(units.length, 2);
    assert.equal(units[0].text, "The quick brown fox.\n");
    assert.equal(units[1].text, "Second line here.");
    // Units tile the text with no gaps or overlaps.
    assert.equal(units[0].end, units[1].start);
    assert.equal(units[0].start + units.map((u) => u.text).join("").length, text.length);
  });

  it("handles a leading newline and empty trailing content", () => {
    const units = splitUnits("\nhello\n", "line");
    assert.equal(units.map((u) => u.text).join(""), "\nhello\n");
    assert.equal(units[0].text, "\n");
    assert.equal(units[1].text, "hello\n");
  });

  it("returns nothing for empty text", () => {
    assert.deepEqual(splitUnits("", "word"), []);
    assert.deepEqual(splitUnits("", "phrase"), []);
    assert.deepEqual(splitUnits("", "line"), []);
  });
});

describe("planReviewEdits", () => {
  const text =
    "The quick brown fox jumps over the lazy dog. The dog was not amused, so it sighed and walked away.";

  it("returns nothing when the review pass is disabled or density is 0", () => {
    assert.deepEqual(planReviewEdits(text, plan({ enabled: false })), []);
    assert.deepEqual(planReviewEdits(text, plan({ enabled: true, density: 0 })), []);
  });

  it("never selects single-character units (MIN_EDIT_UNIT floor)", () => {
    const oneCharWords = "a I am here";
    const spans = planReviewEdits(oneCharWords, plan({ enabled: true, density: 100, granularity: "word" }));
    for (const span of spans) {
      assert.ok(span.text.length >= MIN_EDIT_UNIT, `unit '${span.text}' is too short`);
    }
  });

  it("selects every eligible unit at density 100 (up to the cap)", () => {
    // Long text: many word units, density 100 -> all eligible, then capped.
    const longText = Array.from({ length: 60 }, () => "review").join(" ");
    const spans = planReviewEdits(longText, plan({ enabled: true, density: 100, granularity: "word" }));
    const eligible = splitUnits(longText, "word").filter((u) => u.text.length >= MIN_EDIT_UNIT);
    assert.equal(spans.length, Math.min(eligible.length, MAX_REVIEW_EDITS));
  });

  it("caps selections to MAX_REVIEW_EDITS and spreads them across the text", () => {
    const longText = Array.from({ length: 200 }, () => "edit").join(" ");
    const spans = planReviewEdits(longText, plan({ enabled: true, density: 100, granularity: "word" }));
    assert.equal(spans.length, MAX_REVIEW_EDITS);
    // Spread: first selected near the start, last selected near the end.
    assert.ok(spans[0].start < 50, "first edit should be near the start");
    const last = spans[spans.length - 1];
    assert.ok(last.start > longText.length - 200, "last edit should be near the end");
  });

  it("selects a strict subset below density 100", () => {
    const spans = planReviewEdits(text, plan({ enabled: true, density: 30, granularity: "word" }));
    const eligible = splitUnits(text, "word").filter((u) => u.text.length >= MIN_EDIT_UNIT);
    assert.ok(spans.length > 0, "some units should be edited");
    assert.ok(spans.length < eligible.length, "not every unit should be edited");
  });

  it("is monotonic: edits chosen at a lower density are never dropped at a higher density", () => {
    const low = selectionOf(planReviewEdits(text, plan({ enabled: true, density: 25, granularity: "word" })));
    const high = selectionOf(planReviewEdits(text, plan({ enabled: true, density: 75, granularity: "word" })));
    const highSet = new Set(high.map((s) => `${s.start}-${s.end}`));
    for (const s of low) {
      assert.ok(highSet.has(`${s.start}-${s.end}`), "higher density dropped an edit chosen at lower density");
    }
  });

  it("selects the same units regardless of the timing RNG (deterministic from input)", () => {
    const a = selectionOf(planReviewEdits(text, plan({ enabled: true, density: 60, granularity: "phrase" }), () => 0));
    const b = selectionOf(planReviewEdits(text, plan({ enabled: true, density: 60, granularity: "phrase" }), Math.random));
    assert.deepEqual(a, b, "selection must not depend on the RNG");
  });

  it("only varies the thinkMs from the RNG, keeping spans within a sane band", () => {
    const spans = planReviewEdits(text, plan({ enabled: true, density: 100, granularity: "line" }), () => 0.5);
    assert.ok(spans.length > 0);
    for (const span of spans) {
      // thinkMs must be in [180, 620]; at rng=0.5 it is exactly the midpoint.
      assert.equal(span.thinkMs, 400);
    }
  });

  it("keeps span.text equal to text.slice(start, end) for every selected span", () => {
    for (const granularity of ["word", "phrase", "line"] as EditGranularity[]) {
      for (const density of [10, 50, 100]) {
        const spans = planReviewEdits(text, plan({ enabled: true, density, granularity }), () => 0.5);
        for (const span of spans) {
          assert.equal(span.text, text.slice(span.start, span.end));
        }
      }
    }
  });
});

describe("simulateEdit / simulateReviewPass (audibility invariant)", () => {
  const samples: Array<{ label: string; text: string }> = [
    { label: "short sentence", text: "The quick brown fox." },
    { label: "multi-sentence with newlines", text: "First line one.\nSecond line two words.\nThird." },
    { label: "punctuation and numbers", text: "Call 911 — not now, thanks (555-9328)." },
    { label: "apostrophes and hyphens", text: "Don't can't won't it's state-of-the-art" },
    { label: "single line", text: "one two three four five six seven eight nine ten" }
  ];

  for (const { label, text } of samples) {
    for (const granularity of ["word", "phrase", "line"] as EditGranularity[]) {
      for (const mode of ["delete-and-retype", "local-retype"] as EditMode[]) {
        for (const density of [0, 15, 40, 100]) {
          const key = `${label} / ${granularity} / ${mode} / density=${density}`;

          it(`preserves the text exactly: ${key}`, () => {
            const settings = plan({ enabled: density > 0 ? true : true, density, granularity, mode });
            const spans = planReviewEdits(text, settings, () => 0.5);
            assert.equal(
              simulateReviewPass(text, spans, mode),
              text,
              "review pass must never alter the final text"
            );
          });
        }
      }
    }
  }

  it("simulateEdit throws when a span does not match the text (corruption guard)", () => {
    const text = "hello world";
    const badSpan: EditSpan = { start: 0, end: 3, text: "xyz", thinkMs: 0 };
    assert.throws(() => simulateEdit(text, badSpan, "delete-and-retype"), RangeError);
  });

  it("single-word edits round-trip exactly for both modes", () => {
    const text = "retype me please";
    const spans = planReviewEdits(text, plan({ enabled: true, density: 100, granularity: "word" }), () => 0.5);
    for (const mode of ["delete-and-retype", "local-retype"] as EditMode[]) {
      assert.equal(simulateReviewPass(text, spans, mode), text);
    }
  });
});

describe("normalizeReviewSettings", () => {
  it("defaults to the off state", () => {
    assert.deepEqual(normalizeReviewSettings({}), DEFAULT_REVIEW_PASS);
  });

  it("clamps density to [0, 100] and rounds", () => {
    assert.equal(normalizeReviewSettings({ editDensity: 150 }).density, 100);
    assert.equal(normalizeReviewSettings({ editDensity: -10 }).density, 0);
    assert.equal(normalizeReviewSettings({ editDensity: 33.4 }).density, 33);
  });

  it("keeps a real boolean and rejects non-booleans for enabled", () => {
    assert.equal(normalizeReviewSettings({ reviewPass: true }).enabled, true);
    assert.equal(normalizeReviewSettings({ reviewPass: false }).enabled, false);
    // A stale/missing value is treated as disabled.
    assert.equal(normalizeReviewSettings({ reviewPass: undefined }).enabled, false);
    assert.equal(normalizeReviewSettings({ reviewPass: "yes" as unknown }).enabled, false);
  });

  it("falls back to defaults for invalid granularity/mode", () => {
    const bad = normalizeReviewSettings({ editGranularity: "bogus", editMode: "rewrite" });
    assert.equal(bad.granularity, DEFAULT_REVIEW_PASS.granularity);
    assert.equal(bad.mode, DEFAULT_REVIEW_PASS.mode);
  });

  it("accepts every valid combination", () => {
    for (const granularity of ["word", "phrase", "line"] as EditGranularity[]) {
      for (const mode of ["delete-and-retype", "local-retype"] as EditMode[]) {
        const n = normalizeReviewSettings({ editDensity: 50, editGranularity: granularity, editMode: mode });
        assert.equal(n.density, 50);
        assert.equal(n.granularity, granularity);
        assert.equal(n.mode, mode);
      }
    }
  });
});
