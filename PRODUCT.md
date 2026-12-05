# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Primary: a drone operator monitoring a live flight from a ground station
(laptop or desktop), who needs to read vehicle state at a glance and know
immediately when a link fails.

Secondary: recruiters and engineers opening the public demo cold, with no
drone background. The interface must make sense to them without a tour,
but it is designed as a working tool first, not as a marketing page.

## Product Purpose
DroneView is a real-time telemetry dashboard for MAVLink vehicles. It streams
data from an ArduPilot SITL simulator through a FastAPI WebSocket backend into
a React/TypeScript dashboard with a 3D flight view, live metrics, and (planned)
a map, charts, stored flights, and replay.

It is also a portfolio project for a new-grad software engineering job search
aimed at aerospace and UAV software. Success means a viewer comes away
convinced of four things:
- real-time systems skill (reliable streaming, reconnects, link-loss handling)
- aerospace/UAV fluency (MAVLink, SITL, attitude, flight modes used correctly)
- product and UI craft (it looks and works like a polished tool)
- full-stack range (simulator, backend, frontend, storage, CI end to end)

## Positioning
Built on real flight-controller software (ArduPilot SITL), not faked data:
the telemetry has the same format and behavior as a real vehicle. Every
architectural choice is recorded in docs/decisions.md so it can be explained.

## Operating Context
- Local development: SITL in Docker, MAVProxy, FastAPI backend, Vite frontend,
  on Windows (WSL Ubuntu) and macOS.
- Public demo: hosted on Vercel, playing back a recorded flight, because the
  simulator cannot run there.

## Capabilities and Constraints
- Built: live telemetry over WebSocket, backend and client reconnect, two link
  statuses (server and vehicle), last-known values on link loss, 3D flight view
  with flight path, attitude indicator.
- Planned: live map, charts, battery panel, Postgres storage, replay mode,
  tests, Docker Compose, CI.
- $0 budget, simulator only. No hardware, no paid services.
- The public demo is replay-only and must say so; never imply a live drone.

## Evidence on Hand
No real flight logs, users, or testimonials. Do not fabricate any. Demo data
comes from SITL flights recorded by the project itself.

## Product Principles
1. Truth over theater: show real telemetry, label anything exaggerated or simulated.
2. Link state is data: always say which link is healthy and which failed.
3. Glanceable first, explainable second: an operator reads it in a second,
   a newcomer understands it in a minute.
4. Every choice is defensible: if it can't be explained in an interview, rethink it.
