import { useCallback, useEffect, useState } from "react";
import { toLocal, toScene, type LatLon, type Vec3 } from "./geo";
import type { TelemetryFrame } from "./types";

const MAX_POINTS = 3000; // ~5 min of flight at our sampling; old points drop off
const MIN_STEP_M = 0.3; // skip near-duplicate points while hovering

// Tracks "home" (the first position we see) and the flight path in scene coordinates.
export function useFlightTrack(frame: TelemetryFrame | null) {
  const [home, setHome] = useState<LatLon | null>(null);
  const [track, setTrack] = useState<Vec3[]>([]);

  useEffect(() => {
    if (!frame?.connected || frame.lat === null || frame.lon === null || frame.alt_rel_m === null) {
      return;
    }
    const h = home ?? { lat: frame.lat, lon: frame.lon };
    if (!home) setHome(h);

    const { east, north } = toLocal(h, frame.lat, frame.lon);
    const p = toScene(east, north, Math.max(0, frame.alt_rel_m));

    setTrack((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < MIN_STEP_M) {
        return prev; // same array = React skips the re-render
      }
      const next = [...prev, p];
      return next.length > MAX_POINTS ? next.slice(-MAX_POINTS) : next;
    });
  }, [frame, home]);

  const clearTrack = useCallback(() => setTrack([]), []);
  // Undo support: put back a path that was just cleared, keeping anything flown since
  const restoreTrack = useCallback((saved: Vec3[]) => setTrack((now) => [...saved, ...now]), []);
  return { home, track, clearTrack, restoreTrack };
}
