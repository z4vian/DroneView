import { useRef } from "react";
import { AttitudeIndicator } from "./AttitudeIndicator";
import { fmt, gpsFixLabel } from "./format";
import type { TelemetryFrame } from "./types";
import { useTelemetry, type SocketStatus } from "./useTelemetry";

const SOCKET_WORDS: Record<SocketStatus, string> = {
  connecting: "Connecting",
  open: "Live",
  closed: "Reconnecting",
};

const LOW_BATTERY_PCT = 25;

export default function App() {
  const { frame, status } = useTelemetry();

  // Remember the last frame that had real vehicle data. When the link drops,
  // the backend sends frames with connected=false and empty fields; showing the
  // last known values (dimmed) is more useful to an operator than blank dashes.
  const lastGood = useRef<TelemetryFrame | null>(null);
  if (frame?.connected) lastGood.current = frame;

  const vehicleLost = frame !== null && !frame.connected;
  const shown = frame?.connected ? frame : lastGood.current;
  const stale = vehicleLost || status !== "open";

  return (
    <div className="shell">
      <header className="topbar">
        <h1 className="wordmark">DroneView</h1>
        <ul className="links" aria-label="Connection status">
          <li className={`link link--${status === "open" ? "ok" : "warn"}`}>
            <span className="link-dot" aria-hidden="true" />
            Server <strong>{SOCKET_WORDS[status]}</strong>
          </li>
          <li
            className={`link link--${frame === null ? "idle" : frame.connected ? "ok" : "bad"}`}
          >
            <span className="link-dot" aria-hidden="true" />
            Vehicle <strong>{frame === null ? "Unknown" : frame.connected ? "Linked" : "Lost"}</strong>
          </li>
        </ul>
      </header>

      {vehicleLost && (
        <p className="alert" role="status">
          Vehicle link lost. Showing last known values while the server reconnects.
        </p>
      )}

      {shown === null ? (
        <Empty status={status} />
      ) : (
        <main className={`readout ${stale ? "is-stale" : ""}`}>
          <section className="primary" aria-label="Flight state">
            <AttitudeIndicator roll={shown.roll_deg} pitch={shown.pitch_deg} stale={stale} />

            <div className="state">
              <p className="mode">
                {shown.mode ?? "--"}
                <span className={`armed ${shown.armed ? "armed--on" : ""}`}>
                  {shown.armed === null ? "" : shown.armed ? "Armed" : "Disarmed"}
                </span>
              </p>

              <p className="altitude">
                <span className="altitude-value">{fmt(shown.alt_rel_m, 1)}</span>
                <span className="altitude-unit">m above home</span>
              </p>

              <p className="climb">
                {climbWords(shown.climb_ms)}
              </p>

              <dl className="attitude-values">
                <Item label="Roll" value={fmt(shown.roll_deg, 1)} unit="°" />
                <Item label="Pitch" value={fmt(shown.pitch_deg, 1)} unit="°" />
                <Item label="Heading" value={fmt(shown.heading_deg, 0)} unit="°" />
              </dl>
            </div>
          </section>

          <div className="groups">
            <section aria-labelledby="g-position">
              <h2 id="g-position">Position</h2>
              <dl>
                <Item label="Latitude" value={fmt(shown.lat, 6)} unit="°" />
                <Item label="Longitude" value={fmt(shown.lon, 6)} unit="°" />
              </dl>
            </section>

            <section aria-labelledby="g-motion">
              <h2 id="g-motion">Motion</h2>
              <dl>
                <Item label="Ground speed" value={fmt(shown.groundspeed_ms, 1)} unit="m/s" />
                <Item label="Yaw" value={fmt(shown.yaw_deg, 1)} unit="°" />
              </dl>
            </section>

            <section aria-labelledby="g-power">
              <h2 id="g-power">Power and GPS</h2>
              <dl>
                <Item label="Battery" value={fmt(shown.battery_v, 2)} unit="V" />
                <BatteryItem pct={shown.battery_pct} />
                <Item label="GPS" value={gpsFixLabel(shown.gps_fix)} />
                <Item label="Satellites" value={shown.satellites?.toString() ?? "--"} />
              </dl>
            </section>
          </div>
        </main>
      )}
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

function BatteryItem({ pct }: { pct: number | null }) {
  const low = pct !== null && pct < LOW_BATTERY_PCT;
  return (
    <div className={`item battery ${low ? "battery--low" : ""}`}>
      <dt>Remaining</dt>
      <dd>
        {pct ?? "--"}
        {pct !== null && <span className="unit">%</span>}
        {/* A meter element gives screen readers the value for free */}
        <meter min={0} max={100} low={LOW_BATTERY_PCT} optimum={100} value={pct ?? 0} />
      </dd>
    </div>
  );
}

function climbWords(climb: number | null): string {
  if (climb === null) return "Vertical speed unknown";
  if (Math.abs(climb) < 0.2) return "Holding altitude";
  return climb > 0
    ? `Climbing ${climb.toFixed(1)} m/s`
    : `Descending ${Math.abs(climb).toFixed(1)} m/s`;
}

function Empty({ status }: { status: SocketStatus }) {
  return (
    <main className="empty">
      <h2>No telemetry yet</h2>
      {status === "open" ? (
        <p>The server is connected but hasn't heard from the vehicle. Start the simulator and connect MAVProxy.</p>
      ) : (
        <p>
          Can't reach the server. Start the backend with{" "}
          <code>uvicorn app.main:app --host 0.0.0.0</code> and this page connects on its own.
        </p>
      )}
    </main>
  );
}
