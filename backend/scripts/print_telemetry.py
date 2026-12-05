"""
Connects to ArduPilot SITL over MAVLink and prints live telemetry.
Run with the sim running: python scripts/print_telemetry.py
"""
import math
import time

from pymavlink import mavutil

# SERIAL1 on the sim. 5760 is reserved for MAVProxy (one client per port).
CONNECTION = "tcp:127.0.0.1:5762"

# How often we want each message, in Hz. Message IDs come from the MAVLink spec.
MESSAGE_RATES_HZ = {
    mavutil.mavlink.MAVLINK_MSG_ID_GLOBAL_POSITION_INT: 10,  # lat/lon/altitude
    mavutil.mavlink.MAVLINK_MSG_ID_ATTITUDE: 10,             # roll/pitch/yaw
    mavutil.mavlink.MAVLINK_MSG_ID_VFR_HUD: 5,               # speed, climb rate
    mavutil.mavlink.MAVLINK_MSG_ID_SYS_STATUS: 2,            # battery
    mavutil.mavlink.MAVLINK_MSG_ID_GPS_RAW_INT: 2,           # GPS fix quality
}

PRINT_EVERY_S = 0.5  # print twice a second so the terminal stays readable


def request_message_rates(master):
    """Ask the autopilot to stream each message at our chosen rate."""
    for msg_id, hz in MESSAGE_RATES_HZ.items():
        master.mav.command_long_send(
            master.target_system,
            master.target_component,
            mavutil.mavlink.MAV_CMD_SET_MESSAGE_INTERVAL,
            0,                    # confirmation (0 = first attempt)
            msg_id,               # param1: which message
            int(1_000_000 / hz),  # param2: interval in MICROseconds
            0, 0, 0, 0, 0,        # params 3-7 unused
        )


def main():
    print(f"Connecting to {CONNECTION} ...")
    # source_system=254 gives our script its own MAVLink ID.
    # MAVProxy uses 255, and two clients with the same ID confuse the autopilot.
    master = mavutil.mavlink_connection(CONNECTION, source_system=254)

    # Block until the drone's first HEARTBEAT (its 1 Hz "I'm alive" message)
    master.wait_heartbeat(timeout=30)
    print(f"Connected: system {master.target_system}, component {master.target_component}")

    request_message_rates(master)

    # Latest known values. Each message type updates its own fields.
    state = {
        "mode": "?", "armed": False,
        "lat": None, "lon": None, "alt_rel_m": None, "heading_deg": None,
        "roll_deg": None, "pitch_deg": None, "yaw_deg": None,
        "groundspeed_ms": None, "climb_ms": None,
        "battery_v": None, "battery_pct": None,
        "gps_fix": None, "satellites": None,
    }
    last_print = 0.0

    while True:
        # Wait up to 1 second for the next message of any type we care about
        msg = master.recv_match(
            type=["HEARTBEAT", "GLOBAL_POSITION_INT", "ATTITUDE",
                  "VFR_HUD", "SYS_STATUS", "GPS_RAW_INT"],
            blocking=True,
            timeout=1,
        )
        if msg is None:
            print("No data for 1s (is the sim running?)")
            continue

        # ArduPilot forwards messages between its ports, so we can also see
        # MAVProxy's heartbeats here. Only trust messages from the vehicle itself.
        if msg.get_srcSystem() != master.target_system:
            continue

        t = msg.get_type()

        if t == "HEARTBEAT":
            # Ignore heartbeats from non-autopilot components (cameras, gimbals, etc.)
            if msg.autopilot == mavutil.mavlink.MAV_AUTOPILOT_INVALID:
                continue
            state["mode"] = mavutil.mode_string_v10(msg)  # e.g. "GUIDED", "LAND"
            # base_mode is a bit field; this bit means "motors armed"
            state["armed"] = bool(msg.base_mode & mavutil.mavlink.MAV_MODE_FLAG_SAFETY_ARMED)

        elif t == "GLOBAL_POSITION_INT":
            state["lat"] = msg.lat / 1e7                # degrees * 10^7 -> degrees
            state["lon"] = msg.lon / 1e7
            state["alt_rel_m"] = msg.relative_alt / 1000  # millimeters -> meters (above home)
            # hdg is centidegrees; 65535 means "unknown"
            state["heading_deg"] = None if msg.hdg == 65535 else msg.hdg / 100

        elif t == "ATTITUDE":
            state["roll_deg"] = math.degrees(msg.roll)  # radians -> degrees
            state["pitch_deg"] = math.degrees(msg.pitch)
            state["yaw_deg"] = math.degrees(msg.yaw)

        elif t == "VFR_HUD":
            state["groundspeed_ms"] = msg.groundspeed  # already m/s
            state["climb_ms"] = msg.climb

        elif t == "SYS_STATUS":
            state["battery_v"] = msg.voltage_battery / 1000  # millivolts -> volts
            # -1 means the autopilot doesn't know the remaining percentage
            state["battery_pct"] = None if msg.battery_remaining == -1 else msg.battery_remaining

        elif t == "GPS_RAW_INT":
            state["gps_fix"] = msg.fix_type             # 0-1 no fix, 2 = 2D, 3 = 3D, higher = better
            state["satellites"] = msg.satellites_visible

        # Throttle printing so we don't spam the terminal at 30+ lines/sec
        now = time.monotonic()
        if now - last_print >= PRINT_EVERY_S and state["lat"] is not None:
            last_print = now
            s = state
            print(
                f"{s['mode']:>8} {'ARMED' if s['armed'] else 'disarmed':>8} | "
                f"lat {s['lat']:.6f} lon {s['lon']:.6f} alt {s['alt_rel_m']:6.1f} m | "
                f"roll {s['roll_deg']:5.1f} pitch {s['pitch_deg']:5.1f} yaw {s['yaw_deg']:6.1f} | "
                f"gs {s['groundspeed_ms'] or 0:4.1f} m/s climb {s['climb_ms'] or 0:5.1f} | "
                f"batt {s['battery_v'] or 0:4.1f} V {s['battery_pct']}% | "
                f"gps fix {s['gps_fix']} sats {s['satellites']}"
            )


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped.")