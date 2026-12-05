import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from .broadcaster import Broadcaster
from .mavlink_reader import MavlinkReader
from .models import TelemetryFrame

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

# Read from an environment variable so Docker Compose can point it elsewhere later
MAVLINK_URL = os.getenv("MAVLINK_URL", "tcp:127.0.0.1:5762")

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
    yield
    # stop() joins the thread (blocking), so run it off the event loop
    await asyncio.to_thread(reader.stop)


app = FastAPI(title="DroneView", lifespan=lifespan)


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