import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .broadcaster import Broadcaster
from .commands import CommandRequest, CommandResult
from .mavlink_reader import MavlinkReader
from .models import TelemetryFrame

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

# Read from an environment variable so Docker Compose can point it elsewhere later
MAVLINK_URL = os.getenv("MAVLINK_URL", "tcp:127.0.0.1:5762")

# The dashboard runs on a different port (Vite, 5173), so the browser needs CORS
# permission to POST commands here. Comma-separated list, overridable by env var.
ALLOWED_ORIGINS = os.getenv(
    "ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
).split(",")

broadcaster = Broadcaster()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Runs once at startup (before yield) and once at shutdown (after yield)."""
    loop = asyncio.get_running_loop()

    def publish_threadsafe(frame: TelemetryFrame) -> None:
        # Called from the reader THREAD. call_soon_threadsafe schedules
        # broadcaster.publish to run on the event loop, where asyncio queues live.
        try:
            loop.call_soon_threadsafe(broadcaster.publish, frame)
        except RuntimeError:
            pass  # event loop already closed during shutdown

    reader = MavlinkReader(MAVLINK_URL, publish_threadsafe)
    reader.start()
    app.state.reader = reader  # so request handlers can reach it
    yield
    # stop() joins the thread (blocking), so run it off the event loop
    await asyncio.to_thread(reader.stop)


app = FastAPI(title="DroneView", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.get("/health")
async def health():
    """Quick check for humans and, later, Docker health checks."""
    latest = broadcaster.latest
    return {"status": "ok", "vehicle_connected": bool(latest and latest.connected)}


@app.websocket("/ws/telemetry")
async def telemetry_ws(websocket: WebSocket):
    await websocket.accept()
    queue = broadcaster.subscribe()
    try:
        while True:
            frame = await queue.get()   # waits without blocking other clients
            await websocket.send_text(frame.model_dump_json())
    except WebSocketDisconnect:
        pass  # client closed the tab; normal
    finally:
        broadcaster.unsubscribe(queue)  # always clean up, or we'd leak queues


@app.post("/api/commands", response_model=CommandResult)
async def send_command(req: CommandRequest) -> CommandResult:
    """Send one command to the vehicle and wait for its answer (COMMAND_ACK).

    The reader thread owns the MAVLink connection, so we hand the command over
    and await a concurrent.futures.Future it resolves. asyncio.wrap_future lets
    us await that thread-side Future without blocking the event loop.
    No authentication: this is meant for a local simulator, not a real aircraft.
    """
    fut = app.state.reader.submit(req)
    try:
        return await asyncio.wait_for(asyncio.wrap_future(fut), timeout=5)
    except asyncio.TimeoutError:
        return CommandResult(ok=False, message="No response from the vehicle.")
