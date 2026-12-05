import { useRef, useState } from "react";
import { AttitudeIndicator } from "./AttitudeIndicator";
import { FlightScene, MODEL_SCALE, type CameraMode } from "./FlightScene";
import { fmt, gpsFixLabel } from "./format";
import { toLocal } from "./geo";
import type { TelemetryFrame } from "./types";
import { useFlightTrack } from "./useFlightTrack";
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

const LOW_BATTERY_PCT = 25;

export default function App() {
  const { frame, status } = useTelemetry();
  const { home, track, clearTrack } = useFlightTrack(frame);
  const [cameraMode, setCameraMode] = useState<CameraMode>("follow");
  const [resetToken, setResetToken] = useState(0);

  // Keep the last frame with real vehicle data so a lost link shows
  // "last known" values instead of a screen of dashes.
  const lastGood = useRef<TelemetryFrame | null>(null);
  if (frame?.connected) lastGood.current = frame;

  const vehicleLost = frame !== null && !frame.connected;
  const shown = frame?.connected ? frame : lastGood.current;
  const stale = vehicleLost || status !== "open";

  // Horizontal distance from home, computed client-side from GPS
  let distanceHome: number | null = null;
  if (home && shown?.lat != null && shown.lon != null) {
    const { east, north } = toLocal(home, shown.lat, shown.lon);
    distanceHome = Math.hypot(east, north);
  }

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

        <div className="flight-state" aria-live="polite">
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
          <li className={`link link--${frame === null ? "idle" : frame.connected ? "ok" : "bad"}`}>
            <span className="dot" aria-hidden="true" />
            Vehicle <strong>{frame === null ? "Unknown" : frame.connected ? "Linked" : "Lost"}</strong>
          </li>
        </ul>
      </header>

      {vehicleLost && (
        <div className="alert" role="status">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M10 2 19 18H1Z" />
            <path d="M10 8v4M10 14.5v.5" className="alert-glyph" />
          </svg>
          Vehicle link lost. Showing the last known position while the server reconnects.
        </div>
      )}

      <div className="workspace">
        <section className={`viewport ${stale ? "is-stale" : ""}`} aria-label="Flight view">
          {shown === null ? (
            <Empty status={status} />
          ) : (
            <>
              <FlightScene
                frame={shown}
                home={home}
                track={track}
                cameraMode={cameraMode}
                resetToken={resetToken}
              />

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
                <button type="button" className="btn" onClick={clearTrack} disabled={track.length === 0}>
                  Clear path
                </button>
              </div>

              <p className="viewport-hint">
                Drag to orbit, scroll to zoom, right-drag to pan. Drone drawn {MODEL_SCALE}× actual size.
              </p>
            </>
          )}
        </section>

        <aside className={`rail ${stale ? "is-stale" : ""}`} aria-label="Telemetry">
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
