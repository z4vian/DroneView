import os
from typing import Literal

from pydantic import BaseModel 

# Where the data comes from. The UI shows this so a viewer never mistakes a
# simulator or a recorded replay for a real drone (PRODUCT.md: truth over theater).
# Set TELEMETRY_SOURCE=replay when serving a recorded flight.
DATA_SOURCE = os.getenv("TELEMETRY_SOURCE", "sitl")

class TelemetryFrame(BaseModel): 
    """The contract between backend and frontend. Every WebSocket mesage is one of these. All values are convcerted to normal units on the backend, so the frontend doesn't have to deal with MavLink raw integer formats.""" 

    connected: bool #is backend receiving heartbeats from vic? 
    ts: float #unix time in seconds when backend builds this frame 
    source: Literal["sitl", "replay", "vehicle"] = DATA_SOURCE  # type: ignore[assignment]

    mode: str | None = None #flight mode 
    armed: bool | None = None 

    lat: float | None = None #degrees 
    lon: float | None = None # degrees 
    alt_rel_m: float | None = None #meters above home location 
    heading_deg: float | None = None 

    roll_deg: float | None = None
    pitch_deg: float | None = None 
    yaw_deg: float | None = None 

    groundspeed_ms: float | None = None 
    climb_ms: float | None = None 

    battery_v: float | None = None 
    battery_pct: int | None = None 

    gps_fix: int | None = None 
    satellites: int | None = None 