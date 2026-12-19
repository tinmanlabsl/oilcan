# Oil Can improvement checklist

Run `npm test`, `npm run typecheck` and `npm run build`. Use the compiled app for the browser checks.

## Verified locally

- [x] Keep file inspection independent of the bridge and provider configuration.
- [x] Use one set of metrics for the dashboard and map, including unknown severity and missing latency.
- [x] Retain 301 unique events after duplicate delivery and a slow reconnect.
- [x] Expose empty, partial, corrupted, rotated and truncated sources.
- [x] Exercise both viewer modes with external requests blocked and v1 and v2 feeds over loopback.

## Before release

- [ ] Prevent data from a previous file or connection appearing after rapid source changes.
- [ ] Test long-running rotation and backpressure beyond the bounded snapshot.
- [ ] Support validated cursor resume across reconnects or provide explicit archival navigation.
- [ ] Verify keyboard navigation and matching focus between the map and event details.
