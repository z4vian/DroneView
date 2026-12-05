
## 007: Two connection statuses in the UI
Browser↔backend (WebSocket state) and backend↔vehicle (frame.connected) fail
independently. Showing both tells the operator which link broke.

## 008: Client reconnect with exponential backoff (1s to 10s cap)
Handles backend restarts (close code 1006) without a page refresh, and avoids
hammering a server that's down.

## 009: Keep last known values when the vehicle link drops
The backend sends empty frames while disconnected. The UI holds the last good
frame, dims it, and shows an alert, because an operator needs to know where the
drone was last seen, not a screen of dashes.

## 010: Design direction, a sectional chart instead of a dark cockpit
Light chart-paper palette with navy ink and sectional magenta reserved for
attention states. Readable in daylight, distinct from typical dark GCS UIs.
Fonts are self-hosted (Fontsource) so the dashboard works offline in the field.
