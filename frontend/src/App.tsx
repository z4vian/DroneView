import { useEffect, useRef, useState, type ReactNode } from "react";
import { sendCommand } from "./api";
import { AttitudeIndicator } from "./AttitudeIndicator";
import { ControlPanel } from "./ControlPanel";
import { FlightScene, MODEL_SCALE, type CameraMode } from "./FlightScene";
import { fmt, gpsFixLabel } from "./format";
import { fromLocal, toLocal, toScene, type Vec3 } from "./geo";
import { MessageLog } from "./MessageLog";
import type { TelemetryFrame } from "./types";
import { useFlightTrack } from "./useFlightTrack";
import { useNow } from "./useNow";
import { useTelemetry, type SocketStatus } from "./useTelemetry";

const SOCKET_WORDS: Record<SocketStatus, string> = {
  connecting: "Connecting",
  open: "Live",
  closed: "Reconnecting",
};

const CAMERA_MODES: { id: CameraMode; label: string }[] = [
  { id: "follow", label: "Follow" },
  { id: "top", label: "Top-down" },
  { id: "free", label: "Free" },
];

const SOURCE_WORDS: Record<TelemetryFrame["source"], { label: string; title: string }> = {
  sitl: { label: "Simulated (SITL)", title: "Data from the ArduPilot simulator, not a real aircraft" },
  replay: { label: "Replay", title: "A recorded flight being played back, not live" },
  vehicle: { label: "Live vehicle", title: "Data from a real aircraft" },
};

const LOW_BATTERY_PCT = 25;
const STALL_AFTER_S = 2; // no new message for this long = stream stalled
const UNDO_MS = 5000;

// "0.4 s", "12 s", "3 min"
function formatAge(seconds: number): string {
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  if (seconds < 120) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} min`;
}

export default function App() {
  const { frame, status, receivedAt } = useTelemetry();
  const { home, track, clearTrack, restoreTrack } = useFlightTrack(frame);
  const [cameraMode, setCameraMode] = useState<CameraMode>("follow");
  const [resetToken, setResetToken] = useState(0);
  const now = useNow(500); // ticks so data age keeps counting with no new data

  // Keep the last frame with real vehicle data (and when it arrived) so a lost
  // link shows "last known" values instead of a screen of dashes.
  const lastGood = useRef<TelemetryFrame | null>(null);
  const lastGoodAt = useRef<number | null>(null);
  if (frame?.connected) {
    lastGood.current = frame;
    lastGoodAt.current = receivedAt;
  }

  // Clamp at 0: the 500 ms clock tick can lag slightly behind a just-arrived frame
  const ageS = receivedAt === null ? null : Math.max(0, (now - receivedAt) / 1000);
  const goodAgeS = lastGoodAt.current === null ? null : Math.max(0, (now - lastGoodAt.current) / 1000);

  // Three different failures, each with its own message (one at a time, worst first)
  const serverDown = status !== "open" && lastGood.current !== null;
  const vehicleLost = status === "open" && frame !== null && !frame.connected;
  const stalled = status === "open" && !vehicleLost && ageS !== null && ageS > STALL_AFTER_S;

  const shown = frame?.connected && !stalled ? frame : lastGood.current;
  const stale = serverDown || vehicleLost || stalled || status !== "open";
  const source = (frame ?? lastGood.current)?.source ?? null;

  // Undo for "Clear path": keep the cleared points for a few seconds
  const [undoPoints, setUndoPoints] = useState<Vec3[] | null>(null);
  const undoTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(undoTimer.current), []);
  const onClearPath = () => {
    setUndoPoints(track);
    clearTrack();
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndoPoints(null), UNDO_MS);
  };
  const onUndo = () => {
    if (undoPoints) restoreTrack(undoPoints);
    setUndoPoints(null);
    window.clearTimeout(undoTimer.current);
  };

  // ---- Fly to a point ----
  const linked = status === "open" && !vehicleLost && !stalled && Boolean(frame?.connected);
  const [picking, setPicking] = useState(false);
  const [destination, setDestination] = useState<Vec3 | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const showNotice = (ok: boolean, text: string) => {
    setNotice({ ok, text });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
  };

  // Escape cancels picking
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPicking(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking]);

  // Stop picking if the conditions for it go away (left Guided, landed, link lost)
  const canPick = linked && frame?.mode === "GUIDED" && (frame?.alt_rel_m ?? 0) > 0.5;
  if (picking && !canPick) setPicking(false);
  // Drop the destination marker once the drone leaves Guided
  if (destination && frame?.connected && frame.mode !== "GUIDED") setDestination(null);

  const onPick = async (east: number, north: number) => {
    if (!home || !frame?.connected) return;
    setPicking(false);
    const { lat, lon } = fromLocal(home, east, north);
    // Keep the current altitude (at least 5 m so it never skims the ground)
    const alt = Math.max(5, Math.round(frame.alt_rel_m ?? 20));
    const res = await sendCommand({ action: "goto", lat, lon, altitude_m: alt });
    if (res.ok) {
      setDestination(toScene(east, north, alt));
      showNotice(true, `Flying to a point ${Math.round(Math.hypot(east, north))} m from home at ${alt} m.`);
    } else {
      showNotice(false, res.message);
    }
  };

  // Horizontal distance from home, computed client-side from GPS
  let distanceHome: number | null = null;
  if (home && shown?.lat != null && shown.lon != null) {
    const { east, north } = toLocal(home, shown.lat, shown.lon);
    distanceHome = Math.hypot(east, north);
  }

  const lastSeen = goodAgeS === null ? "" : ` Values shown are from ${formatAge(goodAgeS)} ago.`;

  return (
    <div className="app">
      <header className="shell-bar">
        <h1 className="wordmark">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="wordmark-mark">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 9V3M12 21v-6M9 12H3M21 12h-6" />
            <circle cx="12" cy="3" r="2.2" className="front" />
            <circle cx="12" cy="21" r="2.2" />
            <circle cx="3" cy="12" r="2.2" />
            <circle cx="21" cy="12" r="2.2" />
          </svg>
          DroneView
        </h1>

        {source && (
          <span className="chip chip--source" title={SOURCE_WORDS[source].title}>
            {SOURCE_WORDS[source].label}
          </span>
        )}

        <div className="flight-state">
          <span className="mode">{shown?.mode ?? "No mode"}</span>
          {shown?.armed != null && (
            <span className={`chip ${shown.armed ? "chip--armed" : ""}`}>
              {shown.armed ? "Armed" : "Disarmed"}
            </span>
          )}
        </div>

        <ul className="links" aria-label="Connection status">
          <li className={`link link--${status === "open" ? "ok" : "warn"}`}>
            <span className="dot" aria-hidden="true" />
            Server <strong>{SOCKET_WORDS[status]}</strong>
          </li>
          <li className={`link link--${frame === null ? "idle" : vehicleLost ? "bad" : stalled ? "warn" : "ok"}`}>
            <span className="dot" aria-hidden="true" />
            Vehicle <strong>{frame === null ? "Unknown" : vehicleLost ? "Lost" : stalled ? "Stalled" : "Linked"}</strong>
          </li>
          {ageS !== null && (
            <li className={`link link--age ${ageS > STALL_AFTER_S ? "link--late" : ""}`}>
              Updated {formatAge(ageS)} ago
            </li>
          )}
        </ul>
      </header>

      {/* One message per failure, so the operator knows which link broke.
          role="alert" interrupts screen readers; these are the moments that warrant it. */}
      {serverDown ? (
        <Alert>Server connection lost. Reconnecting automatically.{lastSeen}</Alert>
      ) : vehicleLost ? (
        <Alert>Vehicle link lost. The server is connected and waiting for the drone.{lastSeen}</Alert>
      ) : stalled ? (
        <Alert>
          No new data for {formatAge(ageS ?? 0)}. The server is connected but the stream has stopped updating.
        </Alert>
      ) : null}

      <div className="workspace">
        <section className={`viewport ${stale ? "is-stale" : ""} ${picking ? "is-picking" : ""}`} aria-label="Flight view">
          {shown === null ? (
            <Empty status={status} />
          ) : (
            <>
              <div
                className="scene"
                role="img"
                aria-label={
                  shown.alt_rel_m === null
                    ? "3D view of the drone and its flight path"
                    : `3D view: drone at ${shown.alt_rel_m.toFixed(0)} meters, ${
                        distanceHome === null ? "" : `${distanceHome.toFixed(0)} meters from home, `
                      }flight path of ${track.length} points`
                }
              >
                <FlightScene
                  frame={shown}
                  home={home}
                  track={track}
                  cameraMode={cameraMode}
                  resetToken={resetToken}
                  picking={picking}
                  onPick={onPick}
                  destination={destination}
                />
              </div>

              <div className="toolbar" role="toolbar" aria-label="Camera">
                <div className="segmented" role="radiogroup" aria-label="Camera mode">
                  {CAMERA_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={cameraMode === m.id}
                      onClick={() => setCameraMode(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn" onClick={() => setResetToken((n) => n + 1)}>
                  Reset view
                </button>
              </div>

              {/* Destructive, so it lives apart from the camera controls and can be undone */}
              <div className="toolbar toolbar--end">
                <button type="button" className="btn" onClick={onClearPath} disabled={track.length === 0}>
                  Clear path
                </button>
              </div>

              {notice && !undoPoints && (
                <div className={`toast ${notice.ok ? "" : "toast--bad"}`} role="status">
                  {notice.text}
                </div>
              )}

              {undoPoints && (
                <div className="toast" role="status">
                  Flight path cleared.
                  <button type="button" className="toast-action" onClick={onUndo}>
                    Undo
                  </button>
                </div>
              )}

              <p className="viewport-hint">
                Drag to orbit, scroll to zoom, right-drag to pan. Drone drawn {MODEL_SCALE}× actual size.
              </p>
            </>
          )}
        </section>

        <aside className={`rail ${stale ? "is-stale" : ""}`} aria-label="Telemetry and controls">
          <ControlPanel frame={linked ? frame : null} enabled={linked} picking={picking} onPickingChange={setPicking} />

          <section className="panel" aria-labelledby="p-flight">
            <h2 id="p-flight">Flight</h2>
            <p className="altitude">
              <span className="altitude-value">{fmt(shown?.alt_rel_m, 1)}</span>
              <span className="unit">m above home</span>
            </p>
            <p className="climb">{climbWords(shown?.climb_ms ?? null)}</p>
            <dl className="grid-2">
              <Item label="Ground speed" value={fmt(shown?.groundspeed_ms, 1)} unit="m/s" />
              <Item label="Heading" value={fmt(shown?.heading_deg, 0)} unit="°" />
              <Item label="From home" value={fmt(distanceHome, 0)} unit="m" />
              <Item label="Path points" value={track.length.toString()} />
            </dl>
          </section>

          <section className="panel" aria-labelledby="p-attitude">
            <h2 id="p-attitude">Attitude</h2>
            <div className="attitude-row">
              <AttitudeIndicator roll={shown?.roll_deg ?? null} pitch={shown?.pitch_deg ?? null} stale={stale} />
              <dl>
                <Item label="Roll" value={fmt(shown?.roll_deg, 1)} unit="°" />
                <Item label="Pitch" value={fmt(shown?.pitch_deg, 1)} unit="°" />
                <Item label="Yaw" value={fmt(shown?.yaw_deg, 1)} unit="°" />
              </dl>
            </div>
          </section>

          <section className="panel" aria-labelledby="p-power">
            <h2 id="p-power">Power</h2>
            <Battery volts={shown?.battery_v ?? null} pct={shown?.battery_pct ?? null} />
          </section>

          <MessageLog incoming={frame?.status_texts} />

          <section className="panel" aria-labelledby="p-gps">
            <h2 id="p-gps">Position</h2>
            <dl className="grid-2">
              <Item label="Latitude" value={fmt(shown?.lat, 6)} unit="°" />
              <Item label="Longitude" value={fmt(shown?.lon, 6)} unit="°" />
              <Item label="GPS" value={gpsFixLabel(shown?.gps_fix ?? null)} />
              <Item label="Satellites" value={shown?.satellites?.toString() ?? "--"} />
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div className="alert" role="alert">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 2 19 18H1Z" />
        <path d="M10 8v4M10 14.5v.5" className="alert-glyph" />
      </svg>
      <span>{children}</span>
    </div>
  );
}

function Item({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="item">
      <dt>{label}</dt>
      <dd>
        {value}
        {unit && value !== "--" && <span className="unit">{unit}</span>}
      </dd>
    </div>
  );
}

function Battery({ volts, pct }: { volts: number | null; pct: number | null }) {
  const low = pct !== null && pct < LOW_BATTERY_PCT;
  return (
    <div className={`battery ${low ? "battery--low" : ""}`}>
      <p className="battery-readout">
        <span className="battery-pct">{pct ?? "--"}</span>
        {pct !== null && <span className="unit">%</span>}
        <span className="battery-volts">{fmt(volts, 2)} V</span>
      </p>
      <meter min={0} max={100} low={LOW_BATTERY_PCT} optimum={100} value={pct ?? 0} aria-label="Battery remaining" />
      {low && <p className="battery-warn">Battery low. Land soon.</p>}
    </div>
  );
}

function climbWords(climb: number | null): string {
  if (climb === null) return "Vertical speed unknown";
  if (Math.abs(climb) < 0.2) return "Holding altitude";
  return climb > 0 ? `Climbing ${climb.toFixed(1)} m/s` : `Descending ${Math.abs(climb).toFixed(1)} m/s`;
}

function Empty({ status }: { status: SocketStatus }) {
  return (
    <div className="empty">
      <h2>No telemetry yet</h2>
      {status === "open" ? (
        <p>The server is running but hasn't heard from the vehicle. Start the simulator and connect MAVProxy.</p>
      ) : (
        <p>
          Can't reach the server. Start the backend with <code>uvicorn app.main:app --host 0.0.0.0</code> and this
          page connects on its own.
        </p>
      )}
    </div>
  );
}
