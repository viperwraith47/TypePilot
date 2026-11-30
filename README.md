# TypePilot

**v3.2.0** — A cross-browser extension (Chrome, Edge, Brave, Firefox) that types pasted text into any website with believable human cadence.

TypePilot simulates a real person typing into Google Docs, Canvas, the Packback editor, and virtually any `<textarea>`, `<input>`, or `[contenteditable]` field — complete with realistic speed, neighbor-key typos that get auto-corrected, occasional false-start words that get deleted, and natural pauses at sentence boundaries.

| Chrome / Edge / Brave | Firefox |
|---|---|
| Manifest V3 | Manifest V3 |
| Packaged as `build/chrome-mv3-prod.zip` | Packaged as `build/firefox-mv3-prod.zip` |

Built with [Plasmo](https://docs.plasmo.com/) + React + TypeScript.

## What it does

- **Adjustable cadence** — type from 20 to 150 WPM with a configurable variance band so the rhythm never feels mechanical.
- **Neighbor-key typos** — slips on adjacent keys at a rate you set, then visibly backspaces and corrects them like a tired writer.
- **False starts** — occasionally types a wrong nearby word, pauses, and deletes it (the kind of micro-detour real drafting produces).
- **Natural breaks** — configurable short pauses at sentence boundaries keep long pastes from looking like one uninterrupted burst.
- **Post-draft review** — after the text is typed, re-read and re-type selected spans (backspace + retype the *same* characters) so longer pastes look like a person editing their work rather than a firehose. Edit density, granularity (word/phrase/line), and edit mode (delete-and-retype vs. local retype) are all configurable, and the final text never changes — the engine only ever re-types characters that already landed. (Skipped on Google Docs: its `<canvas>` renderer can't reposition the caret mid-document.)
- **Diagnostics mode** — a one-shot probe that confirms the extension can reach the text box you're in, showing the editor-type detection result for your current field.
- **Local & private** — all settings live in your browser's local storage. No accounts, no telemetry, no servers.

### Editor support

TypePilot v3 uses a pluggable **harness architecture** to match each editor's quirks:

| Harness | Used on | How it verifies a write |
|---|---|---|
| **DocsHarness** | Google Docs | Verifies against the local caret — Docs paints text to `<canvas>`, so inserted text never appears in the DOM and synthetic events can't be trusted. |
| **WordHarness** | Word Online | Verifies by reading the element's `textContent` (`execCommand` reliably mutates Word Online's DOM). |
| **DefaultHarness** | Every other editable | Types into any standard `<textarea>`, `<input>`, or `[contenteditable]` (including rich editors like TinyMCE, Quill, ProseMirror, and the cross-origin **Packback** editor embedded inside a Canvas iframe). Verified by reading the element's content. |

### Cross-origin frame targeting

Because the content script is injected into every frame (`all_frames`), TypePilot can type into **cross-origin iframes** — for example, the Packback editor when it's embedded inside a Canvas assignment. A background service worker tracks which frame last focused an editable and routes the typing command to the right one.

### Stop & Resume

Press **Stop** mid-run and pick up later with **Resume** — TypePilot remembers the last verified commit position (plus any stray typo/detour characters still in the editor, which it deletes first before continuing). Resume is **side-panel only** and continues with your current typing knobs; only a change to the text itself invalidates the saved position.

> **Limitation:** Resume prefix verification reads `textContent`, which works on the Default and Word Online harnesses but **not** on Google Docs (its `<canvas>` renderer exposes no readable content). On Docs, Resume assumes the document wasn't manually edited since you stopped.
>
> **Limitation:** the post-draft **Review pass** (Edit tab) needs to reposition the caret mid-document, which requires a selectable, readable caret. Standard `<textarea>`/`<input>`/`[contenteditable]` surfaces support it; Google Docs does not, so the review pass is silently skipped there.

## Brand Name Clarification

**TypePilot** is an independent, noncommercial open-source project created and maintained by Tanush Kulkarni. It is **not affiliated with, endorsed by, or connected to** Dripwriter, LLC or the commercial service at dripwriter.com.

The name is intentionally distinct — it shares no letters, no syllables, and no phonetic similarity with the commercial product's name, so a free, open-source extension can't be confused with a paid SaaS product. Any reference to "Dripwriter" in this project's documentation describes that separate product solely for the purpose of identification and comparison.

A paid, Google-Docs-only tool sent a cease-and-desist over the name. TypePilot is free, open-source, and works on every site — see the [public response](https://typepilot.org/mogged).

## Usage

1. Open any page with a text box — a Google Doc, a Canvas assignment, the Packback editor, or any standard textarea / contenteditable field.
2. Click where the typing should begin.
3. Open the TypePilot sidebar — click the extension icon in Chrome/Edge/Brave, or the browser sidebar button in Firefox.
4. Paste your text, tune the cadence, and press **Start**.
5. Press **Stop** at any time, **Run Test** to verify which typing event paths work, or **Resume** to continue a stopped run. The sidebar stays open, so paste the next chunk and keep typing without reopening anything.

## Develop

```bash
pnpm install
pnpm dev            # Chrome / Edge / Brave MV3 dev (HMR) → build/chrome-mv3-dev
pnpm dev:firefox    # Firefox MV3 dev                    → build/firefox-mv3-dev
```

The extension lives in the browser **sidebar**, not a toolbar popup — so the panel stays open while you work (paste text, press Start, keep typing, paste more, no reopening).

Load the development build as an **unpacked extension**:

- **Chrome / Edge / Brave:** `chrome://extensions` → enable *Developer mode* → *Load unpacked* → `build/chrome-mv3-dev`
  - Click the TypePilot **toolbar icon** to open/close the sidebar (no popup is configured).
- **Firefox:** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → `build/firefox-mv3-dev/manifest.json`
  - Open the browser sidebar (sidebar button or `Ctrl+Shift+B` / `Cmd+Shift+B`) and pick TypePilot.

The panel targets the currently active tab, so click into the field you want typed before pressing **Start**.

## Build & package

```bash
pnpm build          # Chrome / Edge / Brave MV3 production → build/chrome-mv3-prod
pnpm build:firefox  # Firefox MV3 production               → build/firefox-mv3-prod
pnpm package        # Zips both into build/*.zip
```

The packaged `*.zip` files in `build/` are tracked in git; the unpacked `build/<target>/` directories are not (see `.gitignore`).

## Tests

Two suites live in `tests/`:

```bash
pnpm test                # Unit tests (Node.js native runner) — pure logic
pnpm test:integration    # Integration tests against a real browser + real Google Doc
pnpm test:all            # Both, in order
```

The **unit tests** cover logic that doesn't touch the DOM or Chrome APIs: frame selection, content-script insertion verification (caret signatures, verified cascade), and resume text/settings compatibility.

The **integration tests** drive a real extension in a real Chromium browser against a real Google Doc via Chrome DevTools Protocol. They reproduce Docs builds that reject editing events — the kind of bug that only exists at the seam between the extension, Docs' canvas renderer, and isolated content-script worlds. They **skip** (never fail) when no debuggable browser or Docs tab is available, so the suite is safe in CI. See [`tests/integration/README.md`](./tests/integration/README.md) for setup.

## Marketing site

A Next.js 16 marketing site lives in [`website/`](./website) (App Router + Tailwind CSS 4 + Framer Motion) and deploys to [typepilot.org](https://typepilot.org) on Vercel.

```bash
cd website
pnpm install
pnpm dev               # http://localhost:3000 with HMR
```

Routes: `/` (home) · `/get` (install links) · `/v3` (v3 launch) · `/mogged` (the Dripwriter cease-and-desist, answered) · `/privacy` · `/license`.

## Project layout

```
.
├── src/                     # Extension source
│   ├── sidepanel.tsx        # Browser sidebar entry (wraps PanelView)
│   ├── PanelView.tsx        # Sidebar React UI (settings, start/stop/resume, diagnostics)
│   ├── panel.css            # All sidebar styles
│   ├── content.ts           # Content script — all typing simulation logic
│   ├── background.ts        # Service worker — frame targeting + sidebar toggle
│   ├── types.ts             # Shared types, message protocol, DEFAULT_SETTINGS
│   └── lib/
│       ├── insertion.ts     # Verified-mutation core (caret signatures, cascade)
│       ├── frame-select.ts  # Pure most-recently-focused-frame selection
│       ├── resume.ts        # Stop/Resume text + settings compatibility
│       ├── version.ts       # VERSION constant shown in the panel footer
│       └── harness/         # Editor harnesses: docs.ts, word.ts, default.ts, registry.ts
├── website/                 # Next.js 16 marketing site (typepilot.org)
├── tests/                   # Unit tests (tests/*.test.ts) + integration tests
├── build/                   # Generated builds (unpacked dirs ignored, zips tracked)
├── meta/                    # Store-listing copy (Chrome / Edge / Firefox)
├── .github/workflows/       # CI (typecheck + test + build) and release on version tags
└── bump-version.sh          # Syncs the version across package.json + version.ts files
```

## Inspirations

This project was originally conceived and created by **Alexey Fedorov**, whose vision for a privacy-first, human-like typing simulator laid the foundation for what TypePilot is today. His pioneering work on the Dripwriter Origin concept — and the early prototype that evolved into this extension — continues to inspire the project's direction.

We're grateful for his contributions and the thoughtful decisions that shaped TypePilot's core architecture.

## License

[TypePilot License](./LICENSE) — noncommercial use is permitted; commercial use requires a separate license. The full source is open on GitHub.
