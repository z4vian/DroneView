// Mirrors backend/app/models.py TelemetryFrame exactly.
// If the backend adds or renames a field, update this too.
// (Later we can generate this from FastAPI's OpenAPI schema so it never drifts.)
export interface TelemetryFrame {
  connected: boolean; // backend is receiving vehicle heartbeats
  ts: number; // unix seconds when the backend built the frame
  source: "sitl" | "replay" | "vehicle"; // where the data comes from

  mode: string | null;
  armed: boolean | null;

  lat: number | null; // degrees
  lon: number | null;
  alt_rel_m: number | null; // meters above home
  heading_deg: number | null;

  roll_deg: number | null;
  pitch_deg: number | null;
  yaw_deg: number | null;

  groundspeed_ms: number | null;
  climb_ms: number | null;

  battery_v: number | null;
  battery_pct: number | null;

  gps_fix: number | null; // 3 = 3D fix
  satellites: number | null;
}
