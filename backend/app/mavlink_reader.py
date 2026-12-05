import logging
import math
import threading
import time
from typing import Callable

from pymavlink import mavutil

from .models import TelemetryFrame

log = logging.getLogger(__name__)

MESSAGE_RATES_HZ = {
    mavutil.mavlink.MAVLINK_MSG_ID_GLOBAL_POSITION_INT: 10,
    mavutil.mavlink.MAVLINK_MSG_ID_ATTITUDE: 10,
    mavutil.mavlink.MAVLINK_MSG_ID_VFR_HUD: 5,
    mavutil.mavlink.MAVLINK_MSG_ID_SYS_STATUS: 2,
    mavutil.mavlink.MAVLINK_MSG_ID_GPS_RAW_INT: 2,
}
WATCHED_TYPES = ["HEARTBEAT", "GLOBAL_POSITION_INT", "ATTITUDE",
                 "VFR_HUD", "SYS_STATUS", "GPS_RAW_INT"]

HEARTBEAT_TIMEOUT_S = 3.0   # heartbeat is 1 Hz, so 3 missed in a row = link lost
EMIT_INTERVAL_S = 0.1       # send frames to clients at 10 Hz
RECONNECT_DELAY_S = 2.0     # wait between reconnect attempts
OUR_SYSTEM_ID = 254         # unique MAVLink ID (MAVProxy uses 255)


def _is_vehicle_heartbeat(msg) -> bool:
    """True if this heartbeat came from the autopilot, not a ground station or peripheral."""
    return (msg.autopilot != mavutil.mavlink.MAV_AUTOPILOT_INVALID
            and msg.type != mavutil.mavlink.MAV_TYPE_GCS)


def _apply_message(state: dict, msg) -> None:
    """Convert one MAVLink message into normal units and update the state dict."""
    t = msg.get_type()
    if t == "HEARTBEAT":
        state["mode"] = mavutil.mode_string_v10(msg)
        state["armed"] = bool(msg.base_mode & mavutil.mavlink.MAV_MODE_FLAG_SAFETY_ARMED)
    elif t == "GLOBAL_POSITION_INT":
        state["lat"] = msg.lat / 1e7                    # degE7 -> degrees
        state["lon"] = msg.lon / 1e7
        state["alt_rel_m"] = msg.relative_alt / 1000    # mm -> m
        state["heading_deg"] = None if msg.hdg == 65535 else msg.hdg / 100  # cdeg -> deg
    elif t == "ATTITUDE":
        state["roll_deg"] = math.degrees(msg.roll)      # rad -> deg
        state["pitch_deg"] = math.degrees(msg.pitch)
        state["yaw_deg"] = math.degrees(msg.yaw)
    elif t == "VFR_HUD":
        state["groundspeed_ms"] = msg.groundspeed
        state["climb_ms"] = msg.climb
    elif t == "SYS_STATUS":
        state["battery_v"] = msg.voltage_battery / 1000  # mV -> V
        state["battery_pct"] = None if msg.battery_remaining == -1 else msg.battery_remaining
    elif t == "GPS_RAW_INT":
        state["gps_fix"] = msg.fix_type
        state["satellites"] = msg.satellites_visible


class MavlinkReader:
    """Runs in its own thread because pymavlink's reads are blocking.
    Connects, streams frames via `publish`, and reconnects forever until stop() is called."""

    def __init__(self, url: str, publish: Callable[[TelemetryFrame], None]):
        self._url = url
        self._publish = publish   # must be thread-safe (main.py wraps it)
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        # daemon=True: this thread won't keep Python alive if the main program exits
        self._thread = threading.Thread(target=self._run, name="mavlink-reader", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)

    # ---------- internals (all run on the reader thread) ----------

    def _run(self) -> None:
        """Outer loop: (re)connect, read until the link dies, repeat."""
        while not self._stop.is_set():
            master = None
            try:
                log.info("Connecting to %s", self._url)
                master = mavutil.mavlink_connection(self._url, source_system=OUR_SYSTEM_ID)
                hb = self._wait_vehicle_heartbeat(master, timeout=5)
                if hb is None:
                    raise ConnectionError("no vehicle heartbeat")
                target_sys, target_comp = hb.get_srcSystem(), hb.get_srcComponent()
                log.info("Connected to vehicle sys=%s comp=%s", target_sys, target_comp)
                self._request_rates(master, target_sys, target_comp)
                self._read_loop(master, target_sys)
            except Exception as e:
                # Any failure (refused connection, socket error, timeout) lands here
                log.warning("MAVLink link down: %s", e)
            finally:
                if master is not None:
                    try:
                        master.close()
                    except Exception:
                        pass
            # Tell clients the link is down, then wait before retrying.
            # Event.wait sleeps but wakes immediately if stop() is called.
            self._publish(TelemetryFrame(connected=False, ts=time.time()))
            self._stop.wait(RECONNECT_DELAY_S)

    def _wait_vehicle_heartbeat(self, master, timeout: float):
        """Like wait_heartbeat(), but ignores heartbeats from MAVProxy/other GCSs."""
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline and not self._stop.is_set():
            msg = master.recv_match(type="HEARTBEAT", blocking=True, timeout=1)
            if msg is not None and _is_vehicle_heartbeat(msg):
                return msg
        return None

    def _request_rates(self, master, target_sys: int, target_comp: int) -> None:
        for msg_id, hz in MESSAGE_RATES_HZ.items():
            master.mav.command_long_send(
                target_sys, target_comp,
                mavutil.mavlink.MAV_CMD_SET_MESSAGE_INTERVAL,
                0, msg_id, int(1_000_000 / hz), 0, 0, 0, 0, 0,
            )

    def _read_loop(self, master, target_sys: int) -> None:
        """Inner loop: read messages, publish at a fixed rate, detect a dead link."""
        state: dict = {}
        last_heartbeat = time.monotonic()
        last_emit = 0.0

        while not self._stop.is_set():
            msg = master.recv_match(type=WATCHED_TYPES, blocking=True, timeout=0.5)
            now = time.monotonic()

            # Only accept data from the vehicle (ArduPilot forwards MAVProxy's messages too)
            if msg is not None and msg.get_srcSystem() == target_sys:
                if msg.get_type() == "HEARTBEAT":
                    if _is_vehicle_heartbeat(msg):
                        last_heartbeat = now
                        _apply_message(state, msg)
                else:
                    _apply_message(state, msg)

            # No heartbeat for too long = link lost. Raise so _run() reconnects.
            if now - last_heartbeat > HEARTBEAT_TIMEOUT_S:
                raise ConnectionError("heartbeat timeout")

            # Publish on a fixed schedule, not per message. Clients get a steady 10 Hz.
            if now - last_emit >= EMIT_INTERVAL_S:
                last_emit = now
                self._publish(TelemetryFrame(connected=True, ts=time.time(), **state))