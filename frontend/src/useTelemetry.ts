import { useEffect, useState } from "react";
import type { TelemetryFrame } from "./types";

// Status of the browser <-> backend socket (separate from frame.connected,
// which is backend <-> drone). Two links, two statuses.
export type SocketStatus = "connecting" | "open" | "closed";

// Configurable via frontend/.env (VITE_ prefix makes it visible to browser code)
const WS_URL =
  import.meta.env.VITE_WS_URL ?? "ws://localhost:8000/ws/telemetry";

const MAX_BACKOFF_MS = 10_000;

export function useTelemetry() {
  const [frame, setFrame] = useState<TelemetryFrame | null>(null);
  const [status, setStatus] = useState<SocketStatus>("connecting");
  // When the last message arrived, by the browser's clock. Used for "data age".
  // (Not frame.ts: the backend's clock may differ from the browser's.)
  const [receivedAt, setReceivedAt] = useState<number | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retryTimer: number | undefined;
    let attempt = 0; // failed tries in a row
    let cancelled = false; // set when the component unmounts

    const connect = () => {
      setStatus("connecting");
      ws = new WebSocket(WS_URL);

      ws.onopen = () => {
        attempt = 0; // success resets the backoff
        setStatus("open");
      };

      ws.onmessage = (event) => {
        // Every message is one TelemetryFrame as JSON
        setFrame(JSON.parse(event.data) as TelemetryFrame);
        setReceivedAt(Date.now());
      };

      // Fires on normal close AND on 1006 (backend crashed/restarted).
      // onerror is always followed by onclose, so retry logic lives here only.
      ws.onclose = () => {
        setStatus("closed");
        if (cancelled) return; // closed on purpose (unmount), don't retry
        // Exponential backoff: 1s, 2s, 4s, 8s, then cap at 10s
        const delay = Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
        attempt++;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    // Cleanup on unmount: stop retrying and close the socket.
    // (React StrictMode mounts effects twice in dev, so this matters.)
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  return { frame, status, receivedAt };
}
