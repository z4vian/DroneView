import { useState } from "react";
import { sendCommand, type CommandRequest, type CommandResult, type CopterMode } from "./api";
import type { TelemetryFrame } from "./types";

const MODES: { id: CopterMode; label: string; title: string }[] = [
  { id: "GUIDED", label: "Guided", title: "Follows commands from this dashboard" },
  { id: "BRAKE", label: "Hold", title: "Stop and hold position (Brake mode)" },
  { id: "RTL", label: "Return home", title: "Climb to a safe height, fly home, land" },
  { id: "LAND", label: "Land", title: "Land where it is now" },
];

const AIRBORNE_M = 0.5; // above this, treat the drone as flying

interface Props {
  frame: TelemetryFrame | null; // live frame (null or stale = controls disabled)
  enabled: boolean; // server and vehicle links both healthy
  picking: boolean; // "click the map to fly there" is active
  onPickingChange: (on: boolean) => void;
}

export function ControlPanel({ frame, enabled, picking, onPickingChange }: Props) {
  const [altitude, setAltitude] = useState(20);
  const [busy, setBusy] = useState<string | null>(null); // label of the command in flight
  const [result, setResult] = useState<(CommandResult & { label: string }) | null>(null);

  const armed = Boolean(frame?.armed);
  const airborne = armed && (frame?.alt_rel_m ?? 0) > AIRBORNE_M;
  const mode = frame?.mode ?? null;

  // Run one or more commands in order; stop at the first refusal
  async function run(label: string, steps: CommandRequest[]) {
    setBusy(label);
    setResult(null);
    let last: CommandResult = { ok: true, message: "Accepted." };
    for (const step of steps) {
      last = await sendCommand(step);
      if (!last.ok) break;
    }
    setResult({ ...last, label });
    setBusy(null);
  }

  const disabled = !enabled || busy !== null;
  const altValid = Number.isFinite(altitude) && altitude >= 2 && altitude <= 120;

  return (
    <section className="panel controls" aria-labelledby="p-control">
      <h2 id="p-control">Control</h2>

      {/* Ground actions: arm, take off, disarm */}
      {!airborne && (
        <div className="control-row">
          {!armed ? (
            <button
              type="button"
              className="btn btn--primary"
              disabled={disabled}
              // Arming works best in Guided (the mode that accepts takeoff), so switch first
              onClick={() =>
                run("Arm", [...(mode !== "GUIDED" ? [{ action: "mode", mode: "GUIDED" } as const] : []), { action: "arm" }])
              }
            >
              {busy === "Arm" ? "Arming..." : "Arm"}
            </button>
          ) : (
            <>
              <label className="alt-field">
                <span>Altitude</span>
                <input
                  type="number"
                  min={2}
                  max={120}
                  step={1}
                  value={altitude}
                  onChange={(e) => setAltitude(e.target.valueAsNumber)}
                />
                <span className="unit">m</span>
              </label>
              <button
                type="button"
                className="btn btn--primary"
                disabled={disabled || !altValid}
                onClick={() => run("Take off", [{ action: "takeoff", altitude_m: altitude }])}
              >
                {busy === "Take off" ? "Taking off..." : "Take off"}
              </button>
              <button type="button" className="btn" disabled={disabled} onClick={() => run("Disarm", [{ action: "disarm" }])}>
                Disarm
              </button>
            </>
          )}
        </div>
      )}
      {armed && !airborne && (
        <p className="control-note">Take off within about 10 seconds, or ArduPilot disarms automatically.</p>
      )}

      {/* Flight modes */}
      <div className="mode-buttons" role="group" aria-label="Flight mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className="btn"
            title={m.title}
            aria-pressed={mode === m.id}
            disabled={disabled}
            onClick={() => run(m.label, [{ action: "mode", mode: m.id }])}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Fly to a point picked in the 3D view */}
      <button
        type="button"
        className="btn btn--wide"
        aria-pressed={picking}
        disabled={!enabled || mode !== "GUIDED" || !airborne}
        onClick={() => onPickingChange(!picking)}
      >
        {picking ? "Cancel: pick a destination" : "Fly to a point"}
      </button>
      {mode !== "GUIDED" || !airborne ? (
        <p className="control-note">Fly to a point works in Guided mode, once airborne.</p>
      ) : picking ? (
        <p className="control-note">Click the ground in the 3D view.</p>
      ) : null}

      {/* Result of the last command, announced to screen readers */}
      <p className={`control-result ${result ? (result.ok ? "is-ok" : "is-bad") : ""}`} role="status">
        {result ? `${result.label}: ${result.message}` : enabled ? "" : "Controls are off while a link is down."}
      </p>
    </section>
  );
}
