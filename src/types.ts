import {
  type EditGranularity,
  type EditMode,
  DEFAULT_REVIEW_PASS
} from "./lib/editing.ts";

export interface TypePilotSettings {
  text: string;
  wpm: number;
  speedVariance: number;
  typoRate: number;
  detourRate: number;
  breakFrequencySeconds: number;
  breakFrequencyVariance: number;
  breakMinSeconds: number;
  breakMaxSeconds: number;
  /**
   * Post-draft review pass: after the text is fully typed, re-read and re-type
   * selected spans (backspace + retype the SAME characters) so longer pastes
   * sound like a person editing their work. See `src/lib/editing.ts`.
   *
   * WHAT is edited is derived deterministically from the pasted text; the edit
   * knobs below only control its shape. The final text is always identical to
   * the input — the review pass never rewrites content.
   */
  reviewPass: boolean;
  /** 0-100: probability each eligible review unit is selected for an edit. */
  editDensity: number;
  /** Unit of text a review edit operates on. */
  editGranularity: EditGranularity;
  /** How a selected review edit is realized. */
  editMode: EditMode;
}

export interface TypingStatus {
  running: boolean;
  detail: string;
  /** Set when a run ended because Google Docs rejected the text we tried to insert. */
  failed?: boolean;
  /**
   * Set when a stopped run kept enough state to continue later: a Resume
   * request will continue from the last successfully typed character.
   */
  resumable?: boolean;
}

export type TypePilotMessage =
  | { type: "START_DRIP"; payload: TypePilotSettings }
  | {
      /**
       * Echoes the side panel's current settings. The content script refuses Resume
       * when the text changed, and otherwise continues with these knobs.
       */
      type: "RESUME_DRIP";
      payload: { text: string } & Partial<TypePilotSettings>;
    }
  | { type: "RUN_DIAGNOSTICS" }
  | { type: "STOP_DRIP" }
  | { type: "GET_STATUS" };

export interface TypePilotResponse {
  ok: boolean;
  status: TypingStatus;
  error?: string;
}

export const DEFAULT_SETTINGS: TypePilotSettings = {
  text: "",
  wpm: 60,
  speedVariance: 30,
  typoRate: 3,
  detourRate: 3,
  breakFrequencySeconds: 55,
  breakFrequencyVariance: 30,
  breakMinSeconds: 3,
  breakMaxSeconds: 15,
  reviewPass: DEFAULT_REVIEW_PASS.enabled,
  editDensity: DEFAULT_REVIEW_PASS.density,
  editGranularity: DEFAULT_REVIEW_PASS.granularity,
  editMode: DEFAULT_REVIEW_PASS.mode
};

// ---- Frame targeting (background service worker) ----

/**
 * With `all_frames` injection every frame runs a content script. The background
 * service worker tracks which frame last focused an editable so the side panel can
 * send typing commands to the right one (e.g. the cross-origin Packback iframe).
 */
export type FrameMessage =
  | { type: "EDITABLE_FOCUSED" }
  | { type: "GET_TARGET_FRAME"; tabId: number };

export interface TargetFrameResponse {
  frameId: number | null;
}
