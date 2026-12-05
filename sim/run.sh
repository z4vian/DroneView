#!/usr/bin/env bash
# Starts the ArduPilot SITL container with both MAVLink ports forwarded.
# 5760 = MAVProxy (SERIAL0), 5762 = backend (SERIAL1)
set -e                                   # stop if any command fails
docker rm -f sim 2>/dev/null || true     # remove a leftover "sim" container if one exists
docker run --rm -it --name sim -p 5760:5760 -p 5762:5762 droneview-sim