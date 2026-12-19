import React, { useEffect, useRef, useState } from "react";
import {
  LogEntry,
  LogLevel,
  TinmanEvent,
  ViewMode,
  VisualizerDataset,
} from "./types";
import {
  analyzeLogs,
  describeLlmConfig,
  explainEventWithLlm,
  getBridgeConfig,
  getLlmConfig,
  LlmConnectionResult,
  LlmRuntimeConfig,
  resetLlmConfig,
  saveLlmConfig,
  testLlmConnection,
} from "./services/llmService";
import ModeToggle from "./components/ModeToggle";
import DataSourceBar from "./components/DataSourceBar";
import StandardDashboard from "./components/StandardDashboard";
import GameMap from "./components/GameMap";
import ChallengesPanel from "./components/ChallengesPanel";
import GameInfoPanel from "./components/GameInfoPanel";
import ActionHints from "./components/ActionHints";
import {
  BrainCircuit,
  Loader2,
  X,
  Activity,
  SlidersHorizontal,
} from "lucide-react";
import { readRecords } from "./services/metrics";
import { explainEvent } from "./services/eventExplain";

function emptyDataset(sourceLabel: string): VisualizerDataset {
  return {
    markers: [],
    events: [],
    severityCounts: { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 },
    sourceLabel,
    stats: {
      monitoredSystems: 0,
      activeFailures: 0,
      runningExperiments: 0,
      activeInterventions: 0,
      fps: 0,
      latency: null,
    },
  };
}

const App: React.FC = () => {
  const [mode, setMode] = useState<ViewMode>("STANDARD");
  const [dataset, setDataset] = useState(() =>
    emptyDataset("No source selected"),
  );

  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [diagnosisResult, setDiagnosisResult] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<TinmanEvent | null>(null);
  const [llmConfig, setLlmConfig] = useState<LlmRuntimeConfig>(() =>
    getLlmConfig(),
  );
  const [showLlmSettings, setShowLlmSettings] = useState(false);
  const [llmDraft, setLlmDraft] = useState<LlmRuntimeConfig>(() =>
    getLlmConfig(),
  );
  const [isTestingLlm, setIsTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] =
    useState<LlmConnectionResult | null>(null);
  const [isExplainingEventWithLlm, setIsExplainingEventWithLlm] =
    useState(false);
  const [llmEventExplanation, setLlmEventExplanation] = useState<string | null>(
    null,
  );
  const [llmEventError, setLlmEventError] = useState<string | null>(null);
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const explanationRequest = useRef(0);
  React.useLayoutEffect(() => {
    const dialog = detailsDialog.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      explanationRequest.current++;
      dialog?.close();
      if (
        dialog &&
        (trigger instanceof HTMLElement || trigger instanceof SVGElement)
      )
        trigger.focus();
    };
  }, [selectedEvent]);
  const generation = useRef(0);
  const live = useRef<AbortController | null>(null);
  const [liveStatus, setLiveStatus] = useState<
    "DISCONNECTED" | "CONNECTING" | "LIVE" | "ERROR"
  >("DISCONNECTED");

  const bridgeConfig = getBridgeConfig();
  const bridgeHost = bridgeConfig.host || window.location.hostname;
  const bridgePort = bridgeConfig.port || 8123;
  const bridgeBase = `${window.location.protocol}//${bridgeHost}:${bridgePort}`;
  const resetSource = (label: string) => {
    setDataset(emptyDataset(label));
    generation.current++;
    live.current?.abort();
    live.current = null;
    setSelectedEvent(null);
    setDiagnosisResult(null);
    setLlmEventExplanation(null);
    setLiveStatus("DISCONNECTED");
  };
  const connectLive = async () => {
    resetSource("Connecting");
    const ticket = generation.current;
    const controller = new AbortController();
    live.current = controller;
    setLiveStatus("CONNECTING");
    const rows: any[] = [];
    try {
      const info = await fetch(bridgeBase + "/health", {
        signal: controller.signal,
      });
      if (!info.ok) throw Error("Bridge unavailable");
      const health = await info.json();
      if (ticket !== generation.current) return;
      const token = health.auth_required
        ? window.prompt("Session token for " + bridgeBase)
        : null;
      const response = await fetch(bridgeBase + "/events", {
        signal: controller.signal,
        headers: token ? { Authorization: "Bearer " + token } : {},
      });
      if (!response.ok || !response.body)
        throw Error(
          response.status === 401 ? "Unauthorized" : "Bridge unavailable",
        );
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let buffer = "",
        partial = false;
      while (ticket === generation.current) {
        const { done, value } = await reader.read();
        if (ticket !== generation.current) return;
        if (done) throw Error("Disconnected");
        buffer += value;
        const parts = buffer.split("\n\n");
        buffer = parts.pop()!;
        if (buffer.length > 262144) throw Error("Oversized record");
        let stopped = "";
        for (const part of parts) {
          if (part === ": partial") partial = true;
          if (part === ": ready" || part === ": waiting") partial = false;
          const line = part.split("\n").find((x) => x.startsWith("data:"));
          if (!line) continue;
          const record = JSON.parse(line.slice(5));
          if (part.split("\n").includes("event: status")) {
            stopped = record.reason || "Source unavailable";
            break;
          }
          rows.push(record);
        }
        setLiveStatus("LIVE");
        const label =
          "Port " + bridgePort + (partial ? " · waiting for partial line" : "");
        if (rows.length) {
          const next = readRecords(rows);
          setDataset({
            ...next,
            sourceLabel:
              label +
              " · " +
              next.events.length +
              (next.events.length === 1 ? " event · " : " events · ") +
              next.sourceLabel,
          });
        } else
          setDataset((prev) => ({
            ...prev,
            sourceLabel: partial
              ? label
              : label + " · waiting for observations",
          }));
        if (stopped) throw Error(stopped);
      }
    } catch (error) {
      if (ticket !== generation.current) return;
      controller.abort();
      setLiveStatus("ERROR");
      setDataset((prev) => ({
        ...prev,
        sourceLabel:
          "Stopped · " +
          (error instanceof SyntaxError ? "Malformed event" : String(error)),
      }));
    }
  };

  const toggleLive = () => {
    if (liveStatus === "LIVE" || liveStatus === "CONNECTING")
      resetSource("Disconnected");
    else connectLive();
  };

  const selectEventByMarker = (markerId: string) => {
    const match = dataset.events
      .slice()
      .reverse()
      .find((e) => e.markerId === markerId);
    if (match) setSelectedEvent(match);
  };

  useEffect(
    () => () => {
      generation.current++;
      live.current?.abort();
    },
    [],
  );
  const handleDiagnosis = () => {
    const rows = dataset.events.filter((e) => e.type === "FAILURE");
    setDiagnosisResult(
      rows.length
        ? [
            "Local review · " + dataset.sourceLabel,
            ...rows.slice(-8).map((e) => e.id + " · " + e.message),
            Math.max(0, rows.length - 8) +
              " earlier rows omitted. No cause verified.",
          ].join("\n")
        : "Insufficient evidence for diagnosis.",
    );
  };

  const toggleLlmSettings = () => {
    setLlmDraft(llmConfig);
    setLlmTestResult(null);
    setShowLlmSettings((prev) => !prev);
  };

  const saveLlmSettingsFromDraft = () => {
    const next = saveLlmConfig(llmDraft);
    setLlmConfig(next);
    setLlmDraft(next);
    setLlmTestResult(null);
    setShowLlmSettings(false);
  };

  const resetLlmSettingsToDefaults = () => {
    const next = resetLlmConfig();
    setLlmConfig(next);
    setLlmDraft(next);
    setLlmTestResult(null);
  };

  const runLlmConnectionTest = async () => {
    setIsTestingLlm(true);
    setLlmTestResult(null);
    try {
      const result = await testLlmConnection(llmDraft);
      setLlmTestResult(result);
    } finally {
      setIsTestingLlm(false);
    }
  };

  const runSelectedEventLlmExplanation = async () => {
    if (!selectedEvent) return;
    const request = ++explanationRequest.current;
    setIsExplainingEventWithLlm(true);
    setLlmEventError(null);
    setLlmEventExplanation(null);
    try {
      const ticket = generation.current;
      const safe = {
        id: selectedEvent.id,
        type: selectedEvent.type,
        timestamp: selectedEvent.timestamp,
        message: String(selectedEvent.details?.status ?? "unknown"),
        severity: selectedEvent.severity,
      };
      if (
        !window.confirm(
          "Send selected fields to " +
            llmConfig.provider +
            " " +
            (llmConfig.baseUrl || "provider endpoint") +
            "? " +
            JSON.stringify(safe),
        )
      )
        return;
      const result = await explainEventWithLlm(safe, llmConfig);
      if (
        ticket !== generation.current ||
        request !== explanationRequest.current
      )
        return;
      if (result.ok) setLlmEventExplanation(result.message);
      else setLlmEventError(result.message);
    } finally {
      if (request === explanationRequest.current)
        setIsExplainingEventWithLlm(false);
    }
  };

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDiagnosisResult(null);
        setSelectedEvent(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  useEffect(() => {
    setLlmEventExplanation(null);
    setLlmEventError(null);
    setIsExplainingEventWithLlm(false);
  }, [selectedEvent?.id]);

  return (
    <div className="relative w-screen h-screen bg-fps-bg text-fps-text overflow-hidden font-sans selection:bg-sky-500/30">
      <div className="absolute inset-0 z-0 bg-tactical-grid bg-grid-pattern opacity-30" />

      <div className="absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-4 z-50 flex flex-col gap-2 sm:gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.28em] text-white/60 font-bold">
              Tinman Visualizer
            </div>
            <ModeToggle mode={mode} onChange={setMode} />
          </div>
          <button
            className="w-full sm:w-auto px-3 py-2 rounded-sm bg-white/5 border border-white/10 hover:bg-white/10 transition-all text-xs font-bold tracking-widest uppercase flex items-center justify-center gap-2"
            onClick={() => setDiagnosisResult((v) => (v ? null : "READY"))}
          >
            <BrainCircuit size={14} className="opacity-80" />
            Diagnose
          </button>
        </div>
        <DataSourceBar
          dataset={dataset}
          onStartImport={() => resetSource("Reading file")}
          onDataset={setDataset}
          onImportFailed={() => setDataset(emptyDataset("Import failed"))}
          liveStatus={liveStatus}
          onToggleLive={toggleLive}
        />
      </div>

      {mode === "STANDARD" ? (
        <div className="absolute inset-x-0 bottom-0 top-44 sm:top-36 md:top-28 overflow-y-auto">
          <StandardDashboard
            key={generation.current}
            dataset={dataset}
            onSelectEvent={setSelectedEvent}
          />
          <div className="h-10" />
        </div>
      ) : (
        <div className="absolute inset-x-0 bottom-0 top-44 sm:top-36 md:top-28 overflow-hidden">
          <div className="h-full flex">
            <ChallengesPanel
              dataset={dataset}
              onSelectEvent={setSelectedEvent}
            />

            <div className="flex-1 min-w-0 h-full p-4 md:p-6">
              <div className="h-full w-full rounded-sm border border-white/10 bg-black/10 overflow-hidden">
                <GameMap
                  dataset={dataset}
                  onSelectMarker={selectEventByMarker}
                />
              </div>
            </div>

            <div className="hidden lg:block w-[280px] shrink-0 h-full p-4 md:p-6 pl-0">
              <GameInfoPanel dataset={dataset} />
            </div>
          </div>

          <ActionHints />
        </div>
      )}

      {selectedEvent && (
        <dialog
          aria-label="Event details"
          ref={detailsDialog}
          className="m-auto bg-transparent text-inherit p-0 backdrop:bg-black/60"
          onCancel={() => setSelectedEvent(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedEvent(null);
          }}
        >
          <div className="relative glass-panel w-[620px] max-w-full rounded backdrop-blur-xl border border-fps-accent/30 shadow-[0_0_50px_rgba(56,189,248,0.14)]">
            <div className="flex justify-between items-center p-4 border-b border-white/10 bg-white/5">
              <div>
                <h3 className="text-fps-accent font-bold tracking-widest leading-none">
                  EVENT DETAILS
                </h3>
                <div className="text-[10px] text-white/50 uppercase">
                  {selectedEvent.sector ?? "SYSTEM"} • {selectedEvent.timestamp}
                </div>
              </div>
              <button
                aria-label="Close event details"
                onClick={() => setSelectedEvent(null)}
                className="text-white/50 hover:text-white hover:bg-white/10 p-1 rounded transition-all"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-4 space-y-3 max-h-[68vh] overflow-y-auto">
              {(() => {
                const explained = explainEvent(selectedEvent);
                return (
                  <div className="rounded border border-fps-accent/30 bg-sky-950/25 p-3 space-y-2">
                    <div className="text-[10px] uppercase tracking-widest text-fps-accent">
                      What This Means
                    </div>
                    <div className="text-sm text-sky-100">
                      {explained.headline}
                    </div>
                    <div className="text-xs text-sky-50/90">
                      {explained.meaning}
                    </div>
                    <div className="text-xs text-white/85">
                      <span className="text-white/60">Potential impact:</span>{" "}
                      {explained.impact}
                    </div>
                    <div className="text-xs text-white/60 uppercase tracking-widest pt-1">
                      Recommended next steps
                    </div>
                    <ul className="space-y-1">
                      {explained.nextSteps.map((step, index) => (
                        <li
                          key={index}
                          className="text-xs text-white/90 flex gap-2"
                        >
                          <span className="text-fps-accent">•</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                    {llmConfig.provider !== "none" ? (
                      <div className="pt-2 border-t border-white/10">
                        <button
                          onClick={runSelectedEventLlmExplanation}
                          disabled={isExplainingEventWithLlm}
                          className={[
                            "px-3 py-2 rounded-sm border transition-all text-[10px] font-bold tracking-widest uppercase",
                            isExplainingEventWithLlm
                              ? "bg-white/5 border-white/10 text-white/50 cursor-wait"
                              : "bg-white/5 border-white/10 hover:bg-white/10",
                          ].join(" ")}
                        >
                          {isExplainingEventWithLlm
                            ? "Explaining..."
                            : "AI Explain This Event"}
                        </button>
                      </div>
                    ) : (
                      <div className="text-[11px] text-white/60 pt-2 border-t border-white/10">
                        Enable an LLM provider in Diagnose - LLM Settings to use
                        AI explanations.
                      </div>
                    )}

                    {llmEventExplanation && (
                      <div className="rounded border border-indigo-400/35 bg-indigo-950/25 p-3">
                        <div className="text-[10px] uppercase tracking-widest text-indigo-200 mb-1">
                          AI Explanation
                        </div>
                        <div className="text-xs text-indigo-50 whitespace-pre-wrap">
                          {llmEventExplanation}
                        </div>
                      </div>
                    )}

                    {llmEventError && (
                      <div className="rounded border border-red-400/35 bg-red-950/30 p-3">
                        <div className="text-[10px] uppercase tracking-widest text-red-200 mb-1">
                          AI Explanation Error
                        </div>
                        <div className="text-xs text-red-100">
                          {llmEventError}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="rounded border border-white/10 bg-black/25 p-3">
                <div className="text-[10px] uppercase tracking-widest text-white/50">
                  Message
                </div>
                <div className="text-sm text-white mt-1 break-words">
                  {selectedEvent.message}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded border border-white/10 bg-black/25 p-3">
                  <div className="text-[10px] uppercase tracking-widest text-white/50">
                    Type
                  </div>
                  <div className="text-xs text-white mt-1">
                    {selectedEvent.type}
                  </div>
                </div>
                <div className="rounded border border-white/10 bg-black/25 p-3">
                  <div className="text-[10px] uppercase tracking-widest text-white/50">
                    Severity
                  </div>
                  <div className="text-xs text-white mt-1">
                    {selectedEvent.severity ?? "unknown"}
                  </div>
                </div>
              </div>

              {selectedEvent.details && (
                <details className="rounded border border-white/10 bg-black/25 p-3">
                  <summary className="cursor-pointer text-[10px] uppercase tracking-widest text-white/50">
                    Technical Details
                  </summary>
                  <div className="space-y-2 mt-3">
                    {Object.entries(selectedEvent.details).map(([k, v]) => (
                      <div key={k} className="grid grid-cols-[160px_1fr] gap-3">
                        <div className="text-[11px] text-white/50 font-mono">
                          {k}
                        </div>
                        <div className="text-[11px] text-white break-words font-mono">
                          {typeof v === "string"
                            ? v
                            : v === null || v === undefined
                              ? "null"
                              : JSON.stringify(v)}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </div>
        </dialog>
      )}

      {/* Diagnosis Modal (optional; Pro can wire real traces later) */}
      {diagnosisResult && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center p-4">
          <div className="glass-panel w-[520px] max-w-full rounded backdrop-blur-xl border border-fps-accent/50 shadow-[0_0_70px_rgba(56,189,248,0.18)] animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center p-4 border-b border-white/10 bg-white/5">
              <div className="flex items-center gap-3">
                <BrainCircuit size={20} className="text-fps-accent" />
                <div>
                  <h3 className="text-fps-accent font-bold tracking-widest leading-none">
                    DIAGNOSTIC TERMINAL
                  </h3>
                  <div className="text-[10px] text-white/50 uppercase">
                    Doctor Tinman
                  </div>
                </div>
              </div>
              <button
                onClick={() => setDiagnosisResult(null)}
                className="text-white/50 hover:text-white hover:bg-white/10 p-1 rounded transition-all"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-6 space-y-6">
              <div className="rounded border border-white/10 bg-black/25 p-3 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-widest text-white/50">
                      LLM Backend
                    </div>
                    <div className="text-[11px] font-mono text-white/80 truncate">
                      {describeLlmConfig(llmConfig)}
                    </div>
                  </div>
                  <button
                    onClick={toggleLlmSettings}
                    className="px-3 py-2 rounded-sm bg-white/5 border border-white/10 hover:bg-white/10 transition-all text-[10px] font-bold tracking-widest uppercase flex items-center gap-2"
                  >
                    <SlidersHorizontal size={12} />
                    {showLlmSettings ? "Hide" : "LLM Settings"}
                  </button>
                </div>

                {showLlmSettings && (
                  <div className="pt-3 border-t border-white/10 space-y-2">
                    <div className="grid gap-2">
                      <label className="text-[10px] uppercase tracking-widest text-white/50">
                        Provider
                      </label>
                      <select
                        value={llmDraft.provider}
                        onChange={(e) =>
                          setLlmDraft((prev) => ({
                            ...prev,
                            provider: e.target
                              .value as LlmRuntimeConfig["provider"],
                          }))
                        }
                        className="bg-black/35 border border-white/15 rounded-sm px-2 py-2 text-xs text-white"
                      >
                        <option value="none">Disabled</option>
                        <option value="gemini">Gemini API</option>
                        <option value="openai-compatible">
                          OpenAI-compatible / Local
                        </option>
                      </select>
                      {llmDraft.provider !== "none" && (
                        <div className="text-[11px] text-amber-200/90 border border-amber-400/30 bg-amber-950/25 rounded-sm px-2 py-2">
                          Privacy note: event/log content may be sent to your
                          configured LLM endpoint.
                        </div>
                      )}
                    </div>

                    {llmDraft.provider === "gemini" && (
                      <>
                        <div className="grid gap-2">
                          <label className="text-[10px] uppercase tracking-widest text-white/50">
                            Gemini Model
                          </label>
                          <input
                            value={llmDraft.model || ""}
                            onChange={(e) =>
                              setLlmDraft((prev) => ({
                                ...prev,
                                model: e.target.value || undefined,
                              }))
                            }
                            placeholder="gemini-2.0-flash"
                            className="bg-black/35 border border-white/15 rounded-sm px-2 py-2 text-xs text-white"
                          />
                        </div>
                        <div className="grid gap-2">
                          <label className="text-[10px] uppercase tracking-widest text-white/50">
                            API Key
                          </label>
                          <input
                            type="password"
                            value={llmDraft.apiKey || ""}
                            onChange={(e) =>
                              setLlmDraft((prev) => ({
                                ...prev,
                                apiKey: e.target.value || undefined,
                              }))
                            }
                            placeholder="AIza..."
                            className="bg-black/35 border border-white/15 rounded-sm px-2 py-2 text-xs text-white"
                          />
                        </div>
                      </>
                    )}

                    {llmDraft.provider === "openai-compatible" && (
                      <>
                        <div className="grid gap-2">
                          <label className="text-[10px] uppercase tracking-widest text-white/50">
                            Base URL
                          </label>
                          <input
                            value={llmDraft.baseUrl || ""}
                            onChange={(e) =>
                              setLlmDraft((prev) => ({
                                ...prev,
                                baseUrl: e.target.value || undefined,
                              }))
                            }
                            placeholder="http://127.0.0.1:11434/v1"
                            className="bg-black/35 border border-white/15 rounded-sm px-2 py-2 text-xs text-white"
                          />
                        </div>
                        <div className="grid gap-2">
                          <label className="text-[10px] uppercase tracking-widest text-white/50">
                            Model
                          </label>
                          <input
                            value={llmDraft.model || ""}
                            onChange={(e) =>
                              setLlmDraft((prev) => ({
                                ...prev,
                                model: e.target.value || undefined,
                              }))
                            }
                            placeholder="gpt-4o-mini (or local model id)"
                            className="bg-black/35 border border-white/15 rounded-sm px-2 py-2 text-xs text-white"
                          />
                        </div>
                        <div className="grid gap-2">
                          <label className="text-[10px] uppercase tracking-widest text-white/50">
                            API Key (optional for local)
                          </label>
                          <input
                            type="password"
                            value={llmDraft.apiKey || ""}
                            onChange={(e) =>
                              setLlmDraft((prev) => ({
                                ...prev,
                                apiKey: e.target.value || undefined,
                              }))
                            }
                            placeholder="sk-..."
                            className="bg-black/35 border border-white/15 rounded-sm px-2 py-2 text-xs text-white"
                          />
                        </div>
                      </>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={runLlmConnectionTest}
                        disabled={isTestingLlm}
                        className={[
                          "px-3 py-2 rounded-sm border transition-all text-[10px] font-bold tracking-widest uppercase",
                          isTestingLlm
                            ? "bg-white/5 border-white/10 text-white/50 cursor-wait"
                            : "bg-white/5 border-white/10 hover:bg-white/10",
                        ].join(" ")}
                      >
                        {isTestingLlm ? "Testing..." : "Test Connection"}
                      </button>
                      <button
                        onClick={saveLlmSettingsFromDraft}
                        className="px-3 py-2 rounded-sm bg-fps-accent text-black hover:bg-sky-300 transition-all text-[10px] font-bold tracking-widest uppercase"
                      >
                        Save Settings
                      </button>
                      <button
                        onClick={resetLlmSettingsToDefaults}
                        className="px-3 py-2 rounded-sm bg-white/5 border border-white/10 hover:bg-white/10 transition-all text-[10px] font-bold tracking-widest uppercase"
                      >
                        Reset
                      </button>
                    </div>
                    {llmTestResult && (
                      <div
                        className={[
                          "text-[11px] px-2 py-2 rounded-sm border",
                          llmTestResult.ok
                            ? "text-emerald-200 border-emerald-400/35 bg-emerald-950/30"
                            : "text-red-200 border-red-400/35 bg-red-950/30",
                        ].join(" ")}
                      >
                        {llmTestResult.message}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {diagnosisResult && diagnosisResult !== "READY" ? (
                <div className="bg-black/40 border border-fps-accent/30 rounded p-4 font-mono text-xs leading-relaxed text-sky-100 max-h-60 overflow-y-auto">
                  <div className="text-[10px] font-bold text-fps-accent mb-2 uppercase">
                    /// Analysis Complete
                  </div>
                  {diagnosisResult}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 text-white/30 space-y-2">
                  <Activity size={32} className="opacity-20" />
                  <span className="text-xs uppercase tracking-widest">
                    Ready for Analysis
                  </span>
                </div>
              )}

              <button
                onClick={handleDiagnosis}
                disabled={isDiagnosing}
                className={[
                  "w-full py-4 rounded-sm font-bold tracking-[0.2em] text-xs uppercase transition-all flex items-center justify-center gap-3",
                  isDiagnosing
                    ? "bg-fps-accent/10 text-fps-accent cursor-wait"
                    : "bg-fps-accent text-black hover:bg-sky-300 shadow-lg shadow-sky-900/50",
                ].join(" ")}
              >
                {isDiagnosing ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Processing Neural Stream...
                  </>
                ) : (
                  <>INITIATE DIAGNOSIS</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
