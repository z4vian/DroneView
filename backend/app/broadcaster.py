import asyncio

from .models import TelemetryFrame


class Broadcaster:
    """Fan-out: one producer (the MAVLink reader), many consumers (WebSocket clients).
    Only touch this from the event loop thread. asyncio.Queue is not thread-safe."""

    def __init__(self, queue_size: int = 10):
        self._subscribers: set[asyncio.Queue[TelemetryFrame]] = set()
        self._queue_size = queue_size
        self.latest: TelemetryFrame | None = None

    def subscribe(self) -> asyncio.Queue[TelemetryFrame]:
        q: asyncio.Queue[TelemetryFrame] = asyncio.Queue(maxsize=self._queue_size)
        # New clients get the most recent frame right away instead of a blank screen
        if self.latest is not None:
            q.put_nowait(self.latest)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[TelemetryFrame]) -> None:
        self._subscribers.discard(q)

    def publish(self, frame: TelemetryFrame) -> None:
        self.latest = frame
        for q in self._subscribers:
            if q.full():
                # Slow client: throw away its oldest frame. Stale telemetry is worthless,
                # and we never let one slow client block or bloat the server.
                q.get_nowait()
            q.put_nowait(frame)