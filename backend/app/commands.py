"""Commands the dashboard can send to the vehicle, and their results.

Only modes that don't need RC sticks are offered. Stick-assisted modes
(LOITER, CIRCLE, ALT_HOLD) read the pilot's throttle, and ArduPilot only accepts
RC overrides from its primary ground station (SYSID_MYGCS, which is MAVProxy).
"""
from typing import Literal

from pydantic import BaseModel, Field, model_validator

# ArduCopter custom mode numbers (from ArduPilot's Copter mode enum)
COPTER_MODES: dict[str, int] = {
    "GUIDED": 4,
    "RTL": 6,
    "LAND": 9,
    "BRAKE": 17,
}

MAX_ALTITUDE_M = 120  # ~400 ft, the usual legal ceiling for small drones


class CommandRequest(BaseModel):
    action: Literal["arm", "disarm", "takeoff", "mode", "goto"]
    altitude_m: float | None = Field(default=None, gt=0, le=MAX_ALTITUDE_M)
    mode: Literal["GUIDED", "RTL", "LAND", "BRAKE"] | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def check_required_fields(self):
        # Each action needs different fields. Reject bad requests with a clear 422.
        if self.action == "takeoff" and self.altitude_m is None:
            raise ValueError("takeoff needs altitude_m")
        if self.action == "mode" and self.mode is None:
            raise ValueError("mode needs mode")
        if self.action == "goto" and (self.lat is None or self.lon is None or self.altitude_m is None):
            raise ValueError("goto needs lat, lon and altitude_m")
        return self


class CommandResult(BaseModel):
    ok: bool
    message: str
