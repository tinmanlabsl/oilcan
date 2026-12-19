import React, { useRef, useState } from "react";
import { VisualizerDataset } from "../types";
import { readText, readRecords } from "../services/metrics";
import booking from "../fixtures/booking.json";
import { Upload, Wifi, Shield, WifiOff, AlertTriangle } from "lucide-react";

type LiveStatus = "DISCONNECTED" | "CONNECTING" | "LIVE" | "ERROR";

export default function DataSourceBar(props: {
  dataset: VisualizerDataset;
  onStartImport: () => void;
  onImportFailed: () => void;
  onDataset: (d: VisualizerDataset) => void;
  liveStatus: LiveStatus;
  onToggleLive: () => void;
}): React.ReactElement {
  const { dataset, onDataset, liveStatus, onToggleLive } = props;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const onPick = () => inputRef.current?.click();

  const ticket = useRef(0);
  const onFile = async (file: File | null) => {
    if (!file) return;
    const generation = ++ticket.current;
    props.onStartImport();
    try {
      setImportError(null);
      if (file.size > 8388608) throw Error("File exceeds 8 MiB");
      const text = await file.text();
      if (generation !== ticket.current) return;
      const imported = readText(text);
      onDataset({
        ...imported,
        sourceLabel: "File · " + imported.sourceLabel,
      });
    } catch (error) {
      if (generation !== ticket.current) return;
      props.onImportFailed();
      const message =
        error instanceof SyntaxError
          ? "Invalid local report."
          : error instanceof Error
            ? error.message
            : "Import failed. Please verify the report format and try again.";
      setImportError(message);
    }
  };

  return (
    <div className="glass-panel rounded-sm px-3 sm:px-4 py-2 flex flex-col gap-3">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 md:gap-4">
        <div className="flex items-center gap-3 min-w-0 w-full md:w-auto">
          <div className="p-1.5 rounded bg-white/5 border border-white/10">
            <Shield size={16} className="text-fps-accent" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] text-white/50 uppercase tracking-[0.22em]">
              Data Source
            </div>
            <div className="text-xs font-mono text-white truncate">
              {dataset.sourceLabel}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto md:justify-end">
          <button
            className={[
              "px-3 py-2 rounded-sm border transition-all text-xs font-bold tracking-widest uppercase flex items-center justify-center gap-2",
              "flex-1 sm:flex-none min-w-[120px]",
              liveStatus === "LIVE"
                ? "bg-fps-accent text-black border-fps-accent hover:bg-sky-300"
                : "bg-white/5 border-white/10 hover:bg-white/10",
            ].join(" ")}
            onClick={() => {
              ++ticket.current;
              setImportError(null);
              onToggleLive();
            }}
            title="Connect to the local oilcan-bridge SSE stream"
          >
            {liveStatus === "LIVE" ? (
              <>
                <Wifi size={14} className="opacity-80" />
                Live
              </>
            ) : liveStatus === "CONNECTING" ? (
              <>
                <Wifi size={14} className="opacity-80" />
                Connecting
              </>
            ) : liveStatus === "ERROR" ? (
              <>
                <WifiOff size={14} className="opacity-80" />
                Retry Live
              </>
            ) : (
              <>
                <Wifi size={14} className="opacity-80" />
                Live
              </>
            )}
          </button>

          <button
            className="px-3 py-2 rounded-sm bg-white/5 border border-white/10 hover:bg-white/10 transition-all text-xs font-bold tracking-widest uppercase flex items-center justify-center gap-2 flex-1 sm:flex-none min-w-[120px]"
            onClick={onPick}
          >
            <Upload size={14} className="opacity-80" />
            Import JSON
          </button>

          <button
            type="button"
            className="text-xs text-sky-200 px-2 py-2"
            onClick={() => {
              ++ticket.current;
              setImportError(null);
              props.onStartImport();
              const d = readRecords([booking]);
              onDataset({ ...d, sourceLabel: "Example · " + d.sourceLabel });
            }}
          >
            Booking example
          </button>

          <input
            ref={inputRef}
            type="file"
            accept=".json,.jsonl,application/json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              await onFile(file ?? null);
            }}
          />
        </div>
      </div>

      {importError && (
        <div className="w-full rounded-sm border border-red-400/35 bg-red-950/35 text-red-200 text-[11px] px-3 py-2 flex items-start gap-2">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{importError}</span>
        </div>
      )}
    </div>
  );
}
