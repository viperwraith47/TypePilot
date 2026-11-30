import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  DEFAULT_SETTINGS,
  type TypePilotMessage,
  type TypePilotResponse,
  type TypePilotSettings,
  type TargetFrameResponse,
  type TypingStatus
} from "./types";
import { VERSION_TAG } from "~/lib/version";
import type { EditGranularity, EditMode } from "~/lib/editing";

type StatusState = "idle" | "running" | "error" | "done";

function stateForStatus(status: TypingStatus, settled: StatusState): StatusState {
  if (status.failed) return "error";
  return status.running ? "running" : settled;
}

const TITLE = "TypePilot";
const STORAGE_KEY = "typepilotSettings";

type SettingsTab = "speed" | "breaks" | "mistakes" | "editing";

function MixRow({ id, label, unit, min, max, step = 1, value, onChange }: {
  id: string; label: string; unit: string;
  min: number; max: number; step?: number;
  value: number; onChange: (v: number) => void;
}) {
  return (
    <div className="mix-row">
      {/* A real label element gives the slider its accessible name. */}
      <label className="mix-row__name" htmlFor={id}>{label}</label>
      <div className="mix-row__track">
        <input
          type="range" min={min} max={max} step={step} value={value}
          onChange={e => {
            const v = Number(e.target.value);
            onChange(v);
            const pct = (v - min) / (max - min) * 100;
            e.target.style.setProperty("--pct", `${pct}%`);
          }}
          ref={el => {
            if (el) {
              const pct = (value - min) / (max - min) * 100;
              el.style.setProperty("--pct", `${pct}%`);
            }
          }}
          id={id}
        />
      </div>
      <span className="mix-row__value"><span>{value}</span><em>{unit}</em></span>
    </div>
  );
}

/** A labeled on/off switch for boolean knobs. */
function ToggleRow({
  id,
  label,
  value,
  onChange
}: {
  id: string;
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="field-row">
      <label className="field-row__label" htmlFor={id}>{label}</label>
      <div className="field-row__control">
        <button
          id={id}
          type="button"
          className={`switch ${value ? "switch--on" : ""}`}
          role="switch"
          aria-checked={value}
          aria-label={label}
          onClick={() => onChange(!value)}
        >
          <span className="switch__knob" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** A labeled inline radio group for single-choice knobs. */
function RadioGroup({
  id,
  label,
  value,
  options,
  onChange
}: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="field-row">
      <span className="field-row__label">{label}</span>
      <div className="radio-group" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <label key={option.value} className="radio-option">
            <input
              type="radio"
              name={id}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className="radio-option__label">{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export default function PanelView() {
  const [settings, setSettings] = useState<TypePilotSettings>(DEFAULT_SETTINGS);
  const [statusDetail, setStatusDetail] = useState<string>(
    "Idle. Click into any text box, then press Start."
  );
  const [statusState, setStatusState] = useState<StatusState>("idle");
  const [resumable, setResumable] = useState(false);
  const loaded = useRef(false);
  const [activeTab, setActiveTab] = useState<SettingsTab>("speed");
  const [textExpanded, setTextExpanded] = useState(true);

  /* Appearance follows the system preference — no in-app theme switch. */
  useLayoutEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.body.dataset.theme = query.matches ? "dark" : "light";
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const stored = (await chrome.storage.local.get({ typepilotSettings: DEFAULT_SETTINGS })) as {
        typepilotSettings?: Partial<TypePilotSettings>;
      };

      const merged: TypePilotSettings = {
        ...DEFAULT_SETTINGS,
        ...stored.typepilotSettings
      };

      if (merged.breakMaxSeconds < merged.breakMinSeconds) {
        merged.breakMaxSeconds = merged.breakMinSeconds;
      }

      if (cancelled) return;
      setSettings(merged);
      loaded.current = true;

      void refreshStatus();
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    void chrome.storage.local.set({ [STORAGE_KEY]: settings });
  }, [settings]);

  const sendToActiveTab = useCallback(
    async (
      message: TypePilotMessage,
      reportErrors = true
    ): Promise<TypePilotResponse | null> => {
      const fail = (detail: string) => {
        if (!reportErrors) return;
        setStatusDetail(detail);
        setStatusState("error");
      };

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      if (!tab?.id) {
        fail("No active tab to type into.");
        return null;
      }

      const isDocs = tab.url?.startsWith("https://docs.google.com/document/");
      let frameId: number | undefined = isDocs ? 0 : undefined;

      if (!isDocs) {
        const res = (await chrome.runtime.sendMessage({
          type: "GET_TARGET_FRAME",
          tabId: tab.id
        })) as TargetFrameResponse | undefined;

        if (res?.frameId == null) {
          fail("Click into a text box on the page, then press Start.");
          return null;
        }
        frameId = res.frameId;
      }

      try {
        return (await chrome.tabs.sendMessage(
          tab.id,
          message,
          frameId != null ? { frameId } : undefined
        )) as TypePilotResponse;
      } catch {
        fail("Reload the page so the extension can attach, then try again.");
        return null;
      }
    },
    []
  );

  const refreshStatus = useCallback(async () => {
    const response = await sendToActiveTab({ type: "GET_STATUS" }, false);
    if (!response) return;
    setStatusDetail(response.status.detail);
    setStatusState(stateForStatus(response.status, "idle"));
    setResumable(Boolean(response.status.resumable) && !response.status.running);
  }, [sendToActiveTab]);

  useEffect(() => {
    if (statusState !== "running") return;
    const id = setInterval(() => void refreshStatus(), 500);
    return () => clearInterval(id);
  }, [statusState, refreshStatus]);

  const onStart = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();

      if (!settings.text.trim()) {
        setStatusDetail("Paste some text into the extension first.");
        setStatusState("error");
        return;
      }

      let payload = settings;
      if (settings.breakMaxSeconds < settings.breakMinSeconds) {
        payload = { ...settings, breakMaxSeconds: settings.breakMinSeconds };
        setSettings(payload);
      }

      setResumable(false);

      const response = await sendToActiveTab({ type: "START_DRIP", payload });
      if (!response) return;

      setStatusDetail(response.status.detail);
      setStatusState(stateForStatus(response.status, "done"));
    },
    [settings, sendToActiveTab]
  );

  const onStop = useCallback(async () => {
    const response = await sendToActiveTab({ type: "STOP_DRIP" });
    if (!response) {
      setStatusDetail("Stopped locally.");
      setStatusState("idle");
      setResumable(false);
      return;
    }
    setStatusDetail(response.status.detail);
    setStatusState("idle");
    setResumable(Boolean(response.status.resumable) && !response.status.running);
  }, [sendToActiveTab]);

  const onResume = useCallback(async () => {
    const response = await sendToActiveTab({ type: "RESUME_DRIP", payload: { ...settings } });
    if (!response) return;

    setStatusDetail(response.status.detail);
    setStatusState(stateForStatus(response.status, "done"));

    if (!response.status.resumable) {
      setResumable(false);
    }
  }, [settings, sendToActiveTab]);

  const onDiagnostics = useCallback(async () => {
    const response = await sendToActiveTab({ type: "RUN_DIAGNOSTICS" });
    if (!response) return;
    setResumable(false);
    setStatusDetail(response.status.detail);
    setStatusState(stateForStatus(response.status, "done"));
  }, [sendToActiveTab]);

  const update = <K extends keyof TypePilotSettings>(key: K, value: TypePilotSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: "speed", label: "Speed" },
    { id: "breaks", label: "Breaks" },
    { id: "mistakes", label: "Mistakes" },
    { id: "editing", label: "Editing" }
  ];

  return (
    <main className="shell">
      {/* Header */}
      <header className="header">
        <h1 className="header__title">{TITLE}</h1>
        <p className="header__subtitle">Human-like typing engine</p>
      </header>

      {/* Status: one surface for feedback; the caret is color + shape,
          the text carries the state on its own. */}
      <div
        className={`status status--${statusState}`}
        role="status"
        aria-live="polite"
      >
        <span className="status__caret" aria-hidden="true" />
        <span className="status__text">{statusDetail}</span>
      </div>

      {/* Main form */}
      <form className="form" onSubmit={onStart}>
        {/* Text input — collapsible */}
        <section
          className={`card text-card ${textExpanded ? "text-card--open" : "text-card--collapsed"}`}
        >
          <button
            type="button"
            className="text-card__toggle"
            onClick={() => setTextExpanded(!textExpanded)}
            aria-expanded={textExpanded}
            aria-controls="text-card-body"
          >
            <span className="text-card__label">Text to type</span>
            <svg
              className={`chevron ${textExpanded ? "chevron--open" : ""}`}
              width="14"
              height="14"
              viewBox="0 0 16 16"
              aria-hidden="true"
            >
              <path
                d="M4 6l4 4 4-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <div className="text-card__body" id="text-card-body">
            <textarea
              id="text"
              placeholder="Paste the text you want typed into any text box..."
              value={settings.text}
              onChange={(e) => update("text", e.target.value)}
            />
          </div>
        </section>

        {/* Settings: segmented control */}
        <section className="card settings-card">
          <nav className="segment" aria-label="Typing settings">
            {tabs.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className="segment__option"
                aria-pressed={activeTab === id}
                onClick={() => setActiveTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="settings-body">
            {activeTab === "speed" && (
              <>
                <MixRow id="wpm" label="Typing speed" unit="wpm" min={20} max={150}
                  value={settings.wpm} onChange={v => update("wpm", v)} />
                <MixRow id="sv" label="Speed variance" unit="%" min={0} max={80}
                  value={settings.speedVariance} onChange={v => update("speedVariance", v)} />
              </>
            )}
            {activeTab === "breaks" && (
              <>
                <MixRow id="bf" label="Break frequency" unit="s" min={15} max={180} step={5}
                  value={settings.breakFrequencySeconds} onChange={v => update("breakFrequencySeconds", v)} />
                <MixRow id="bfv" label="Frequency vary" unit="%" min={0} max={100} step={5}
                  value={settings.breakFrequencyVariance} onChange={v => update("breakFrequencyVariance", v)} />
                <MixRow id="bmin" label="Shortest break" unit="s" min={3} max={20}
                  value={settings.breakMinSeconds} onChange={v => update("breakMinSeconds", v)} />
                <MixRow id="bmax" label="Longest break" unit="s" min={4} max={25}
                  value={settings.breakMaxSeconds} onChange={v => update("breakMaxSeconds", v)} />
              </>
            )}
            {activeTab === "mistakes" && (
              <>
                <MixRow id="typo" label="Typos" unit="%" min={0} max={25}
                  value={settings.typoRate} onChange={v => update("typoRate", v)} />
                <MixRow id="fs" label="False starts" unit="%" min={0} max={20}
                  value={settings.detourRate} onChange={v => update("detourRate", v)} />
              </>
            )}
            {activeTab === "editing" && (
              <>
                <ToggleRow
                  id="reviewPass"
                  label="Review pass"
                  value={settings.reviewPass}
                  onChange={v => update("reviewPass", v)}
                />
                <MixRow
                  id="ed"
                  label="Edit density"
                  unit="%"
                  min={0}
                  max={100}
                  value={settings.editDensity}
                  onChange={v => update("editDensity", v)}
                />
                <RadioGroup
                  id="editGranularity"
                  label="Edit granularity"
                  value={settings.editGranularity}
                  options={[
                    { value: "word", label: "Word" },
                    { value: "phrase", label: "Phrase" },
                    { value: "line", label: "Line" }
                  ]}
                  onChange={v => update("editGranularity", v as EditGranularity)}
                />
                <RadioGroup
                  id="editMode"
                  label="Edit mode"
                  value={settings.editMode}
                  options={[
                    { value: "delete-and-retype", label: "Delete & retype" },
                    { value: "local-retype", label: "Local retype" }
                  ]}
                  onChange={v => update("editMode", v as EditMode)}
                />
              </>
            )}
          </div>
        </section>

        {/* Actions: Start while idle, Stop while running — the likely
            action always gets the strong style. */}
        <div className="actions">
          {statusState === "running" ? (
            <button
              type="button"
              className="btn btn--stop"
              onClick={() => void onStop()}
            >
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn--primary">
              Start
            </button>
          )}
          {resumable && statusState !== "running" && (
            <button
              type="button"
              className="btn"
              onClick={() => void onResume()}
            >
              Resume
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => void onDiagnostics()}
          >
            Run Test
          </button>
        </div>
      </form>

      {/* Footer: version + credit, one quiet line */}
      <footer className="footer">
        <span className="footer__version">{VERSION_TAG}</span>
        <span className="footer__credit">
          Made by{" "}
          <a
            href="https://github.com/viperwraith47"
            target="_blank"
            rel="noopener noreferrer"
          >
            ViperWaith_47
          </a>
        </span>
      </footer>
    </main>
  );
}
