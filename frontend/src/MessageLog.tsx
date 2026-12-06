import { useEffect, useState } from "react";
import type { StatusText } from "./types";

const KEEP = 30;

function severityClass(sev: number) {
  if (sev <= 3) return "msg--critical"; // emergency, alert, critical, error
  if (sev === 4) return "msg--warning";
  return "msg--info";
}

// Collects autopilot messages across frames. Each frame carries the last ~10;
// we merge them by id so nothing repeats and older ones stay visible.
export function MessageLog({ incoming }: { incoming: StatusText[] | undefined }) {
  const [log, setLog] = useState<StatusText[]>([]);

  useEffect(() => {
    if (!incoming?.length) return;
    setLog((prev) => {
      const newestId = prev.length ? prev[0].id : -1;
      // A backend restart resets ids to 1. If ids went backwards, start a fresh log.
      if (incoming[incoming.length - 1].id < newestId) {
        return [...incoming].reverse().slice(0, KEEP);
      }
      const fresh = incoming.filter((m) => m.id > newestId);
      if (!fresh.length) return prev; // same array = no re-render
      return [...[...fresh].reverse(), ...prev].slice(0, KEEP);
    });
  }, [incoming]);

  return (
    <section className="panel" aria-labelledby="p-messages">
      <h2 id="p-messages">Vehicle messages</h2>
      {log.length === 0 ? (
        <p className="control-note">Messages from the autopilot, like arming checks, appear here.</p>
      ) : (
        <ol className="messages" aria-live="polite">
          {log.map((m) => (
            <li key={m.id} className={severityClass(m.severity)}>
              {m.text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
