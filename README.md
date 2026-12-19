# Tinman Visualizer (Free)

Inspect local agent reports and event files in Standard or Game view. The viewer works without OpenClaw, a model provider or an account.

Maintained by [@cantshutup_](https://x.com/cantshutup_).

[Improvement checklist](IMPROVEMENTS.md)

The booking and delegation examples match [Tinman Spec](https://github.com/tinmanlabsl/tinman-spec/tree/d874c2433ed2322df6868e00611a6b5638ad3dba/fixtures/valid). The file `fixtures/SPEC` records the exact revision.

## Follow a recorded investigation

Import `fixtures/review.jsonl`. Select the failed booking, then follow the proposal and its two verification results. The unchanged candidate repeats the error and the corrected candidate withholds a false confirmation. Switch views to inspect the same attempt. Load `fixtures/handoff-report.json` to see a missing parent in a separate two-agent recording.

A live connection describes how records arrived. Each record retains its own evidence origin. The viewer has no authority to approve or apply changes.

## Start offline

Use Node.js 24 and run `npm ci`, then `npm run dev`. Choose **Booking example** or import `fixtures/review.jsonl`. Standard shows the most recent 200 matching events. Game shows up to 300 markers. Both views calculate totals over the same retained records. Search in Standard for prior evidence.

Selecting a file clears the previous evidence and stops any live stream immediately. A failed import leaves the viewer empty. Late responses from earlier selections are ignored. In Standard, use Enter on an event. In Game, focus a marker and press Enter or Space. Escape closes the details and restores keyboard focus.

The file reader accepts JSON and JSONL up to 8 MiB and 10,000 distinct records. Provider calls and the live bridge are optional. To check a production build, run `npm test`, `npm run typecheck` and `npm run build`. Run `CHROMIUM=/path/to/chromium python tests/browser.py` with Python Playwright installed for both views.

## Connect a local event file

Set `OILCAN_EVENTS_PATH` to an absolute path for a disposable JSONL feed and run `npm run bridge`. The legacy default is `~/.openclaw/workspace/tinman-events.jsonl`. Set the path explicitly for portable events or other workspaces. Choose **Live** to connect. The viewer starts disconnected and retries only on request.

The bridge reports an incomplete final line and waits for its newline. The snapshot endpoint returns the most recent complete lines with total, partial and truncated fields. It reports unreadable, malformed or oversized files separately. The stream starts at the beginning of the current file, with an 8 MiB limit. Reconnect after rotation or truncation. Preserve the previous file separately for historical review.

### Bridge Security Defaults

`oilcan-bridge` is now secure-by-default:

- Binds to loopback only (`127.0.0.1`) unless LAN is explicitly enabled.
- If preferred port is busy, it auto-selects the next free port (by default up to `+20`).
- Requires a token when LAN mode is enabled.
- Uses restrictive CORS in LAN mode unless allowed origins are configured.

Environment options:

- `OILCAN_ALLOW_LAN=1` to allow LAN binding (`0.0.0.0`)
- `OILCAN_BRIDGE_HOST` override host (non-loopback requires `OILCAN_ALLOW_LAN=1`)
- `OILCAN_BRIDGE_PORT` override port (default `8123`)
- `OILCAN_BRIDGE_AUTOPORT=0` disable automatic fallback to next free port
- `OILCAN_BRIDGE_PORT_SCAN_LIMIT` max fallback range above preferred port (default `20`)
- `OILCAN_BRIDGE_TOKEN` set the required session token when authentication is enabled
- `OILCAN_ALLOWED_ORIGIN` comma-separated browser origins for CORS in LAN mode
- `OILCAN_REQUIRE_TOKEN=1` force token auth even on loopback

Live connects explicitly to the host and port in public/oilcan.config.js. Check /health and set the resolved port if fallback selected a different one. Supply the session token when prompted. Tokens never belong in the URL or public configuration. To rotate a token, stop the bridge and restart with a new environment value. Rotation or truncation stops the viewer visibly. Reconnect for a new snapshot. The bridge reads complete lines only, with a 128 KiB line limit. Prior SSE cursors require reset.

## Network scope

The development server and bridge use loopback by default. Keep the viewer local for sensitive reports. A separate device requires deliberate configuration of the UI host, bridge address, allowed origin and transport security. A browser on another device resolves loopback to that device.

## Optional: Doctor Tinman (Any LLM API, Including Local)

Diagnose summarizes local evidence. Optional connection tests and selected event explanations support these providers.

- `Gemini` (`@google/genai`)
- `OpenAI-compatible` chat APIs (OpenAI, local proxies, Ollama/OpenAI shim, LM Studio, vLLM, etc.)
- `Disabled` (no LLM calls)

How to configure:

1. Open `Diagnose` in Oilcan.
2. Click `LLM Settings`.
3. Choose provider and set model/base URL/API key.
4. Save. Only non-secret preferences persist. Clear site data to remove preferences and reload to discard session keys.

Optional bootstrap config (no rebuild required):

- Edit `public/oilcan.config.js`
- Set `window.__OILCAN_CONFIG__.llm` defaults

Local endpoint example:

- Provider: `openai-compatible`
- Base URL: `http://127.0.0.1:11434/v1`
- Model: your local model id
- API key: optional (depends on your local server)

Event details use built-in plain-language explanations by default.
With a provider configured, review the destination and selected event fields in the confirmation dialog before sending. Identifiers and timestamps can themselves be sensitive.
