# Oil Can improvement checklist

Run `npm test`, `npm run typecheck` and `npm run build`. Use the compiled app for the browser checks.

## Verified locally

- [x] Keep file inspection independent of the bridge and provider configuration.
- [x] Use one set of metrics for the dashboard and map, including unknown severity and missing latency.
- [x] Retain 301 unique events after duplicate delivery and a slow reconnect.
- [x] Expose empty, partial, corrupted, rotated and truncated sources.
- [x] Exercise both viewer modes with external requests blocked and v1 and v2 feeds over loopback.
- [x] Clear stale evidence on a source change and test delayed imports, malformed files and a superseded connection.
- [x] Verify keyboard access to event details and return focus to the selected row or marker.

## Before release

- [ ] Test long-running rotation and backpressure beyond the bounded snapshot.
- [ ] Support validated cursor resume across reconnects or provide explicit archival navigation.
