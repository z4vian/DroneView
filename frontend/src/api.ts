// Sends commands to the backend's POST /api/commands endpoint.

export type CopterMode = "GUIDED" | "RTL" | "LAND" | "BRAKE";

export type CommandRequest =
  | { action: "arm" }
  | { action: "disarm" }
  | { action: "takeoff"; altitude_m: number }
  | { action: "mode"; mode: CopterMode }
  | { action: "goto"; lat: number; lon: number; altitude_m: number };

export interface CommandResult {
  ok: boolean;
  message: string;
}

// Same host as the WebSocket by default, over HTTP
const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export async function sendCommand(req: CommandRequest): Promise<CommandResult> {
  try {
    const res = await fetch(`${API_URL}/api/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      // 422 = the backend rejected the request shape (e.g. altitude out of range)
      return { ok: false, message: `Server rejected the command (HTTP ${res.status}).` };
    }
    return (await res.json()) as CommandResult;
  } catch {
    return { ok: false, message: "Can't reach the server." };
  }
}
