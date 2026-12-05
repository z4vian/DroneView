# DroneView design

## Mode
Operate. The person watching is monitoring a flight. Scanability and trust beat expression.

## World: an airfield flight line
- **Shell:** slate bar `#22313f` holds the product name, flight mode, armed state and link status.
- **Surfaces:** cool white `#f2f4f5` ground, `#e8ecef` rail, white panels, `#d3dadf` lines.
- **International orange `#e2571e`** belongs to the vehicle only: the drone's front arm,
  its flight path, the attitude indicator's aircraft symbol, and the Armed chip.
  It is never used for decoration or generic accents.
- **States:** ok `#2f8f6b`, warning `#b7791f`, critical `#c62828` (lost link, low battery).
- **Light theme** because the use scene is a laptop at a field or desk in daylight.

## Type
Public Sans (US government sans, self-hosted via Fontsource) for everything.
Fixed rem scale, ratio 1.2. Tabular numerals globally so live numbers don't jitter.

## Layout
Header bar, then a 3D viewport as the main work area and a 22rem telemetry rail
(Flight, Attitude, Power, Position). Stacks vertically under 860px.

## Signature move
The flight path is drawn as an orange track with faint plumb lines dropped to the
ground, like a surveyed route. Height reads correctly from any camera angle.

## Rules
- Two link statuses, always: Server (browser to backend) and Vehicle (backend to drone).
- When the vehicle link drops, keep the last known values, desaturate them, show the alert.
- Standard controls only (segmented buttons, buttons). No instrument costumes.
- Motion only for state: 100 ms horizon glide, 150 to 200 ms hover and stale transitions.
