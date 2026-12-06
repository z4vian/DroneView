import logging
import math
import queue
import threading
import time
from collections import deque
from concurrent.futures import Future
from typing import Callable

from pymavlink import mavutil

from .commands import COPTER_MODES, CommandRequest, CommandResult
from .models import StatusText, TelemetryFrame

log = logging.getLogger(__name__)

MESSAGE_RATES_HZ = {
    mavutil.mavlink.MAVLINK_MSG_ID_GLOBAL_POSITION_INT: 10,
    mavutil.mavlink.MAVLINK_MSG_ID_ATTITUDE: 10,
    mavutil.mavlink.MAVLINK_MSG_ID_VFR_HUD: 5,
    mavutil.mavlink.MAVLINK_MSG_ID_SYS_STATUS: 2,
    mavutil.mavlink.MAVLINK_MSG_ID_GPS_RAW_INT: 2,
}
WATCHED_TYPES = ["HEARTBEAT", "GLOBAL_POSITION_INT", "ATTITUDE",
                 "VFR_HUD", "SYS_STATUS", "GPS_RAW_INT",
                 "COMMAND_ACK", "STATUSTEXT"]

HEARTBEAT_TIMEOUT_S = 3.0   # heartbeat is 1 Hz, so 3 missed in a row = link lost
EMIT_INTERVAL_S = 0.1       # send frames to clients at 10 Hz
RECONNECT_DELAY_S = 2.0     # wait between reconnect attempts
OUR_SYSTEM_ID = 254         # unique MAVLink ID (MAVProxy uses 255)
ACK_TIMEOUT_S = 3.0         # give up on a command if the vehicle doesn't answer
STATUS_TEXT_KEEP = 10       # how many recent autopilot messages to include in frames

# Friendlier wording when the vehicle refuses a command. The exact reason usually
# arrives separately as a STATUSTEXT ("PreArm: ..."), shown in the UI's message log.
REFUSED_HINTS = {
    "arm": "Arming refused. Check the vehicle messages for the reason.",
    "disarm": "Disarm refused. The drone must be on the ground.",
    "takeoff": "Takeoff refused. The drone must be armed, on the ground and in Guided mode.",
    "mode": "Mode change refused.",
    "goto": "Fly-to refused. Switch to Guided mode first.",
}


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
        # Commands from the web API wait here until the reader thread sends them.
        # Only the reader thread ever writes to the MAVLink socket, so two threads
        # can never interleave bytes in the middle of a message.
        self._commands: queue.Queue[tuple[CommandRequest, Future]] = queue.Queue()
        # Sent commands waiting for COMMAND_ACK: MAV_CMD id -> (future, deadline, action)
        self._pending: dict[int, tuple[Future, float, str]] = {}
        self._connected = threading.Event()
        self._status_texts: deque[StatusText] = deque(maxlen=STATUS_TEXT_KEEP)
        self._status_seq = 0

    def start(self) -> None:
        # daemon=True: this thread won't keep Python alive if the main program exits
        self._thread = threading.Thread(target=self._run, name="mavlink-reader", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)

    def submit(self, req: CommandRequest) -> Future:
        """Queue a command for the vehicle. Safe to call from any thread.
        Returns a Future that resolves to a CommandResult."""
        fut: Future = Future()
        if not self._connected.is_set():
            fut.set_result(CommandResult(ok=False, message="Vehicle not connected."))
        else:
            self._commands.put((req, fut))
        return fut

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
                self._connected.set()
                self._read_loop(master, target_sys, target_comp)
            except Exception as e:
                # Any failure (refused connection, socket error, timeout) lands here
                log.warning("MAVLink link down: %s", e)
            finally:
                self._connected.clear()
                self._fail_outstanding("Vehicle link lost before the command finished.")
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

    def _read_loop(self, master, target_sys: int, target_comp: int) -> None:
        """Inner loop: read messages, publish at a fixed rate, detect a dead link."""
        state: dict = {}
        last_heartbeat = time.monotonic()
        last_emit = 0.0

        while not self._stop.is_set():
            msg = master.recv_match(type=WATCHED_TYPES, blocking=True, timeout=0.5)
            now = time.monotonic()

            # Only accept data from the vehicle (ArduPilot forwards MAVProxy's messages too)
            if msg is not None and msg.get_srcSystem() == target_sys:
                t = msg.get_type()
                if t == "HEARTBEAT":
                    if _is_vehicle_heartbeat(msg):
                        last_heartbeat = now
                        _apply_message(state, msg)
                elif t == "COMMAND_ACK":
                    self._handle_ack(msg)
                elif t == "STATUSTEXT":
                    self._status_seq += 1
                    self._status_texts.append(
                        StatusText(id=self._status_seq, severity=msg.severity, text=msg.text)
                    )
                else:
                    _apply_message(state, msg)

            # Send any queued commands, and time out ones the vehicle never answered
            self._send_queued(master, target_sys, target_comp)
            self._expire_pending(now)

            # No heartbeat for too long = link lost. Raise so _run() reconnects.
            if now - last_heartbeat > HEARTBEAT_TIMEOUT_S:
                raise ConnectionError("heartbeat timeout")

            # Publish on a fixed schedule, not per message. Clients get a steady 10 Hz.
            if now - last_emit >= EMIT_INTERVAL_S:
                last_emit = now
                self._publish(TelemetryFrame(
                    connected=True, ts=time.time(),
                    status_texts=list(self._status_texts), **state,
                ))

    # ---------- commands (reader thread only) ----------

    def _send_queued(self, master, target_sys: int, target_comp: int) -> None:
        while True:
            try:
                req, fut = self._commands.get_nowait()
            except queue.Empty:
                return
            try:
                cmd_id = self._send(master, target_sys, target_comp, req)
            except Exception as e:
                fut.set_result(CommandResult(ok=False, message=f"Could not send command: {e}"))
                continue
            # A newer command of the same type replaces an older one still waiting
            old = self._pending.pop(cmd_id, None)
            if old and not old[0].done():
                old[0].set_result(CommandResult(ok=False, message="Replaced by a newer command."))
            self._pending[cmd_id] = (fut, time.monotonic() + ACK_TIMEOUT_S, req.action)

    def _send(self, master, sys_id: int, comp_id: int, req: CommandRequest) -> int:
        """Encode one command as MAVLink. Returns the MAV_CMD id we expect an ACK for."""
        m = mavutil.mavlink
        if req.action in ("arm", "disarm"):
            cmd = m.MAV_CMD_COMPONENT_ARM_DISARM
            # param1: 1 = arm, 0 = disarm
            master.mav.command_long_send(sys_id, comp_id, cmd, 0,
                                         1 if req.action == "arm" else 0, 0, 0, 0, 0, 0, 0)
        elif req.action == "takeoff":
            cmd = m.MAV_CMD_NAV_TAKEOFF
            # param7: target altitude in meters (relative to home)
            master.mav.command_long_send(sys_id, comp_id, cmd, 0,
                                         0, 0, 0, 0, 0, 0, req.altitude_m)
        elif req.action == "mode":
            cmd = m.MAV_CMD_DO_SET_MODE
            # param1 says "use the autopilot's own mode numbers", param2 is that number
            master.mav.command_long_send(sys_id, comp_id, cmd, 0,
                                         m.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
                                         COPTER_MODES[req.mode], 0, 0, 0, 0, 0)
        elif req.action == "goto":
            cmd = m.MAV_CMD_DO_REPOSITION
            # COMMAND_INT carries lat/lon as integers (degE7) for full precision.
            # param1 -1 = default speed, param2 0 = don't change mode (must already be
            # in Guided), param4 NaN = keep current yaw behavior.
            master.mav.command_int_send(
                sys_id, comp_id, m.MAV_FRAME_GLOBAL_RELATIVE_ALT_INT, cmd, 0, 0,
                -1, 0, 0, float("nan"),
                int(req.lat * 1e7), int(req.lon * 1e7), req.altitude_m,
            )
        else:
            raise ValueError(f"unknown action {req.action}")
        return cmd

    def _handle_ack(self, msg) -> None:
        entry = self._pending.pop(msg.command, None)
        if entry is None:
            return  # an ACK for something MAVProxy sent, not us
        fut, _, action = entry
        if fut.done():
            return
        if msg.result == mavutil.mavlink.MAV_RESULT_ACCEPTED:
            fut.set_result(CommandResult(ok=True, message="Accepted."))
        else:
            name = mavutil.mavlink.enums["MAV_RESULT"][msg.result].name.removeprefix("MAV_RESULT_")
            fut.set_result(CommandResult(ok=False, message=f"{REFUSED_HINTS[action]} ({name})"))

    def _expire_pending(self, now: float) -> None:
        for cmd_id, (fut, deadline, _) in list(self._pending.items()):
            if now > deadline:
                del self._pending[cmd_id]
                if not fut.done():
                    fut.set_result(CommandResult(ok=False, message="No response from the vehicle."))

    def _fail_outstanding(self, message: str) -> None:
        for fut, _, _ in self._pending.values():
            if not fut.done():
                fut.set_result(CommandResult(ok=False, message=message))
        self._pending.clear()
        while True:
            try:
                _, fut = self._commands.get_nowait()
            except queue.Empty:
                break
            if not fut.done():
                fut.set_result(CommandResult(ok=False, message=message))