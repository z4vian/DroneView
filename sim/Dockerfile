# Ubuntu base image is published for both amd64 (your PC) and arm64 (Apple Silicon),
# so Docker picks the right one automatically. No emulation needed.
FROM ubuntu:22.04

# Stop apt from asking interactive questions during the build
ENV DEBIAN_FRONTEND=noninteractive

# Build tools ArduPilot needs: compiler, git, python for its build system (waf)
RUN apt-get update && apt-get install -y --no-install-recommends \
    git g++ make python3 python3-pip python3-dev ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Python packages ArduPilot's build uses. empy is pinned because 4.x breaks the build.
# MAVProxy is a ground station we'll use to fly the drone from a terminal.
RUN pip3 install --no-cache-dir future pymavlink empy==3.3.4 pexpect MAVProxy

# Pin a stable Copter release so the build is reproducible (same code every time)
WORKDIR /ardupilot
RUN git clone --depth 1 --branch Copter-4.5 --recurse-submodules --shallow-submodules \
    https://github.com/ArduPilot/ardupilot.git .

# Configure for the SITL "board" (your computer) and compile the copter firmware.
# This is the slow step. Docker caches it, so later builds skip it.
RUN ./waf configure --board sitl && ./waf copter

# MAVLink ports the simulator listens on:
# 5760 = SERIAL0 (we'll use it for MAVProxy)
# 5762 = SERIAL1 (our Python code / backend will use this one)
EXPOSE 5760 5762

# Start the simulated quadcopter ("+" frame) at a San Diego home location.
# --home is lat,lon,altitude(m),heading(deg)
CMD ["./build/sitl/bin/arducopter", \
     "--model", "+", \
     "--speedup", "1", \
     "--defaults", "Tools/autotest/default_params/copter.parm", \
     "-I0", \
     "--home", "32.7157,-117.1611,20,0"]