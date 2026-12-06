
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

## 011: 3D flight view with react-three-fiber
three.js via react-three-fiber keeps the scene declarative and in React. GPS is
converted to local east/north meters around home (equirectangular approximation,
accurate to well under a meter at this range). Telemetry arrives at 10 Hz; the
model glides toward each new pose every render frame, so motion looks smooth
without faking data. The drone is drawn 5x real size and the UI says so.

## 012: Second design pass (Impeccable, Operate mode)
Replaced the sectional-chart look with an airfield flight-line world: slate shell,
cool white surfaces, international orange reserved for the vehicle. Fixed rem
type scale (product UI), standard controls, no side-stripe alert. See DESIGN.md.

## 013: Fixes from the first Impeccable critique (P1s)
- Data age: the browser records when each frame arrived (its own clock, avoiding
  backend clock skew) and shows "Updated X s ago". No message for 2 s = "Stalled".
- One alert per failure: server down, vehicle link lost, or stream stalled, each
  saying which link broke and how old the shown values are.
- `source` field on every frame ("sitl", "replay", "vehicle"), shown as a header
  badge so a simulator or replay is never mistaken for a real aircraft.
- Clear path moved away from the camera controls and made undoable for 5 s.

## 014: Low-poly terrain and forest
Decorative scenery built procedurally (no downloaded models): a sine-wave
heightmap made non-indexed for flat-shaded faces, and ~400 pine trees drawn with
two InstancedMeshes (one draw call each). A seeded random generator places the
same forest every load. The area within 70 m of home stays flat and tree-free so
"altitude above home" still matches what you see.

## 015: Dashboard controls over a REST endpoint
`POST /api/commands` (arm, disarm, takeoff, mode, goto). Commands are
request/response (did the vehicle accept it?), so REST fits better than pushing
them through the telemetry WebSocket. The handler hands the command to the reader
thread through a queue and awaits a `concurrent.futures.Future` with
`asyncio.wrap_future`. Only the reader thread writes to the MAVLink socket, so
bytes from two threads can never interleave. Each command resolves on its
COMMAND_ACK (3 s timeout), and refusals carry a plain-language hint.

Only stick-free modes are offered (Guided, Brake, RTL, Land). ArduPilot accepts RC
overrides only from its primary GCS (`SYSID_MYGCS`, MAVProxy), so modes like
Circle and Loiter, which read the throttle stick, stay in MAVProxy for now.

Fly-to uses MAV_CMD_DO_REPOSITION as COMMAND_INT (lat/lon as degE7 integers) so
it gets an ACK, unlike a raw position target. Autopilot STATUSTEXT messages
(prearm failures and so on) are included in every frame and shown in a log.
Tested end to end against ArduPilot Copter 4.5 SITL.
No authentication: local simulator use only.
