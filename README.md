# 🏎️ Apex Racer — 3D Browser Racing Engine

A high-performance, production-quality browser-based 3D racing game built from scratch with **Three.js**, **TypeScript**, and **Vite**.

![Apex Racer](docs/screenshots/race_grid_true_scale.png)

> Screenshots live in `docs/screenshots/` so the development captures are never bundled into the deployed site.

---

## 🌟 Highlights & Features

* **Physics & Drivetrain (`Drivetrain.ts`)**:
  * Simulated engine RPM (1,000–8,200 RPM) with powerband torque curves and rev limiter dropoff.
  * 6-speed automatic transmission with realistic gear-speed thresholds and clutch slip during launches.
  * Smooth automatic downshifts and reverse gear engagement.
* **Speed-Sensitive Steering (`SteeringSystem.ts`)**:
  * Input deadzone, progressive response curve, and high-speed authority tapering (0–160+ km/h) tuned for quick keyboard turn-in (most steering lock arrives within ~0.2 s) without twitchiness at speed.
  * Counter-steer drift assist (`OFF`, `LOW`, `MEDIUM`, `HIGH`).
* **Brake Priority & Responsive Pedals (`VehiclePhysics.ts`)**:
  * The brake pedal overrides throttle while driving forward, so digital-key players who overlap accelerate and brake in a braking zone still get full braking force instead of a partial, sluggish stop.
  * Braking is grip-limited (≈1.3 g on the starter cars) and immediate once the pedal is pressed.
* **4-Wheel Suspension & Weight Transfer (`SuspensionSystem.ts`)**:
  * Independent spring-damper nodes (FL, FR, RL, RR) with longitudinal pitch (dive/squat) and lateral body roll.
  * High-frequency rumble when riding kerbs.
* **Slip-Angle Tire Model & Yaw Dynamics (`TireSystem.ts`, `VehiclePhysics.ts`)**:
  * Per-axle slip angles (front and rear) feed a Pacejka-style lateral force curve: grip builds to a peak at ~9.5° of slip and then falls off gently, so slides stay catchable.
  * Load sensitivity: grip drops slightly as weight transfer or downforce presses an axle into the road, and the dynamic axle loads come straight from the 4-wheel suspension.
  * Combined slip: drive and brake force share each axle's friction circle, so threshold braking washes the car wide (understeer) and full throttle loosens the rear, while drive force costs less grip than brakes (ABS/ESC-like).
  * 2-DOF bicycle dynamics: yaw rate and lateral velocity are integrated from the front/rear tire force split (yaw moment = `Lf·Fyf·cos δ − Lr·Fyr`) about the car's yaw inertia, so understeer and oversteer arise from real grip balance.
  * Stability control: once body slip passes ~6°, the yaw rate is steered back toward the rate the tires can support, preventing spins from trail-braking weight transfer. It is disabled while the handbrake is held, so handbrake (`Space`) drifts still rotate freely and recover when released.
  * Tire forces fade to zero at a crawl, so the car can never rotate or slide on the spot.
* **Optimal Racing Line (`AIRacingLine.ts`, `RacingLineVisual.ts`)**:
  * A constrained minimum-curvature line is solved across the whole circuit (biharmonic relaxation clamped to the road corridor).
  * Drawn on the road as a translucent chevron ribbon so the player can see and follow the optimal path (toggle with `L`, shown by default).
  * Every AI driver follows the same standard line, offset by their personality (line bias, pace, aggression, consistency).
* **Physics-Based AI (`AIController.ts`, `AISpeedProfile.ts`)**:
  * Per-car cornering envelopes derived from the car's own mass, grip, downforce, braking traction and steering geometry, with a backward braking pass around the full lap.
  * Envelopes leave headroom for the slip-angle tire model (corners planned at 85% of the friction ceiling) and the speed controller brakes hard on small overspeeds, so AI settle onto the corner-entry speed instead of running wide.
  * Difficulty tiers (Easy → Expert) differ in pace, braking anticipation, look-ahead and mistake rate; all AI still complete clean laps.
  * AI drivers command steering angles directly (no player steering curve) and recover from wrong-way spins.
* **Career Ladder & Difficulty Ramp (`CareerLadder.ts`, `ProgressionManager.ts`)**:
  * Four-stage career order: Alpine Test Circuit → Canyon Diablo Speedway → Coastal Speedway → Grand Prix Technical.
  * AI difficulty rises one tier for every circuit you complete (Easy → Normal → Hard → Expert); once all four circuits are finished, every circuit races on Expert.
  * Each stage's AI grid drives cars from the tier unlocked for that stage (starters on Alpine, rally/sports on Canyon, supercars on Coastal and Grand Prix) and is balanced around the best car you own at that point, so a clean lap is always enough to fight for the win while each stage gets tighter.
  * Finishing a circuit for the first time awards a flat circuit-completion bonus (XP and credits) so a completed circuit always advances a driver level and unlocks the next circuit plus its cars. Unlock milestones use the real showroom vehicle IDs.
  * The Settings modal defaults to **Career (rises each circuit)**; a manual Easy–Expert override can still be selected. The circuit directory shows each track's current AI tier and completion state.
* **Collision Physics (`CollisionResolver.ts`, `PhysicsWorld.ts`)**:
  * Velocity-based barrier response: normal restitution, angle-dependent scrape friction, nose alignment and spin damping.
  * Vehicle-to-vehicle collisions use two oriented collision circles per car (front/rear axle), mass-weighted impulses, tangential friction and yaw torque from off-centre contacts.
  * Impact severity drives camera shake and audio; contact events are debounced.
* **Surface Classification (`SurfaceSystem.ts`)**:
  * Dynamic surface properties for `ASPHALT`, `KERB`, and `GRASS` with custom grip, rolling resistance, drive-traction and braking modifiers.
* **Camera Suite (`CameraManager.ts`)**:
  * Four modes cycled with `C` (or gamepad `LB`): Chase Far, Chase Close, Hood, and Bumper. Holding `C` looks back 180° around the car.
  * Acceleration setback, braking push, speed-adaptive FOV ($60^\circ \to 78^\circ$), curb rumble, and ground collision prevention on chase cams; rigid car-mounted view on hood/bumper cams. The chosen mode is remembered between sessions.
* **Tire Feedback Layer (`TireEffectsSystem.ts`)**:
  * Ring-buffered skid-mark ribbons laid down by tires sliding past their grip peak or locked by the handbrake, with a long fade-out.
  * Pooled tire smoke on tarmac and dust plumes on grass, driven by the tire model's slip angles and drift state.
* **Time Attack**:
  * Pick **Time Attack** in the circuit directory (`T`) to run solo laps against a translucent ghost of your best lap, with a live delta readout (green faster / red slower), Bronze / Silver / Gold targets based on circuit length, and a dedicated results screen.
  * Best-lap traces are stored per circuit so the ghost, delta and target return on the next session; Time Attack records personal best laps without affecting career progression.
* **Modern Telemetry HUD & Settings Modal**:
  * Digital KM/H speedometer, gear badge, RPM bar with redline, surface indicator, and lap/checkpoint tracking.
  * In-game settings modal (`O` or button) for sensitivity, return speed, assist, and vehicle chassis presets (`Sports`, `Supercar`, `Rally`, `Formula`).
* **Gamepad, Touch & Pause**:
  * Analogue gamepad support (left stick steering, RT/LT throttle/brake, A handbrake, Start pause) with deadzone and response curve.
  * On-screen touch controls that appear automatically on touch devices (multi-touch steering, GAS/BRAKE, DRIFT).
  * Real pause state: `Esc` / gamepad Start or automatically when the tab is hidden or the window loses focus. Simulation, timers, and audio freeze behind a Resume / Restart / Garage / Settings menu.
* **Accessible UI**:
  * Modal dialogs use `role="dialog"`, `aria-modal`, labelled headings, a focus trap, and focus return.
  * Screen-reader live regions announce countdowns, pause/resume, mute, and gamepad connection changes.
  * `prefers-reduced-motion` is honoured automatically until the player explicitly overrides it in Settings.
* **Zero-Allocation Architecture**:
  * Pre-allocated scratch vectors and matrices running at a steady **100 FPS** with only **22 draw calls**.

---

## 🎮 Controls

| Action | Primary Key | Secondary Key |
| :--- | :--- | :--- |
| **Accelerate** | `W` | `↑` (Up Arrow) |
| **Brake / Reverse** | `S` | `↓` (Down Arrow) |
| **Steer Left / Right** | `A` / `D` | `←` / `→` (Arrows) |
| **Handbrake / Drift** | `Space` | Gamepad `A` / `RB` |
| **Reset to Checkpoint** | `R` | Gamepad `X` |
| **Cycle Camera** | `C` (tap) | Gamepad `LB` (tap) |
| **Look Back** | Hold `C` | Hold gamepad `LB` |
| **Toggle Optimal Racing Line** | `L` | HUD announcement |
| **Toggle Collision Debug** | `F2` | — |
| **Pause / Resume Menu** | `Escape` | Gamepad `Start` |
| **Open Settings Modal** | `O` | Click `⚙️ SETTINGS` button, or from the pause menu |
| **Toggle Mute** | `M` | Click `AUDIO` button, or gamepad `Y` |
| **Open Garage / Circuit Directory** | `G` / `T` | HUD buttons |
| **Toggle Performance Telemetry** | `P` / `F1` / `~` | Click `P / F1` badge |
| **Jump Test (Developer)** | `J` | — |

### 🎮 Gamepad

Connect any standard-mapping controller and press a button to activate it. The left stick steers with a built-in deadzone, `RT`/`LT` give analogue throttle and brake, the D-pad works as a digital fallback, `A` is the handbrake, `X` resets to the last checkpoint, `Y` toggles mute, `LB` taps to cycle the camera and holds to look back, and `Start` pauses or resumes.

### 📱 Touch

On phones and tablets (or after the first touch on a hybrid device), on-screen controls appear automatically: steering buttons on the left, `DRIFT` / `BRAKE` / `GAS` on the right. Multi-touch is supported so you can steer and accelerate at the same time.

### ⏸️ Pause

The race pauses on `Esc` (or gamepad `Start`), when the browser tab becomes hidden, and when the window loses focus. While paused the simulation, race clock, and engine audio stop, and stale key presses are discarded so the car never jumps back to life with held throttle.

---

## 🛠️ Getting Started

### Prerequisites
* Node.js (v18+)
* npm (v9+)

### Installation
```bash
npm install
```

### Run Locally (Dev Server)
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

### Production Build
```bash
npm run build
npm run preview
```

### Quality Checks
```bash
npm run typecheck   # TypeScript, no emit
npm run lint        # ESLint (flat config, TypeScript rules)
npm run test        # Vitest unit tests
npm run build       # Type check + Vite production bundle
```

Tests cover both unit-level systems and full-circuit simulation:

* **Unit tests** — drivetrain shifting and rev limiting, speed-sensitive steering (including turn-in responsiveness and presets), brake-priority under held throttle, surface classification and wet grip blending, race/lap timing, sequential checkpoint validation, progression rewards and the career difficulty/level ramp.
* **Tire dynamics tests** — the Pacejka slip curve (rising to a peak near 9.5°, gentle post-peak falloff, friction ceiling), combined slip and load sensitivity, per-axle slip forces (steering yaw moment, yaw damping, reverse steering, handbrake oversteer, zero forces in the air or at rest) and full-vehicle checks for stable cornering, recovery from slides, no rotation at standstill and brake/steer friction-circle interference.
* **Input mapping tests** — keyboard driving axes and one-shot requests, analogue gamepad sticks/triggers with deadzone, D-pad override, edge-triggered gamepad buttons, connection announcements and multi-touch touch controls (run headlessly in happy-dom).
* **Career ladder tests** — each completed circuit raises the AI tier, unlock IDs all resolve to real vehicles, and every stage's AI field laps slower than a perfect reference lap in the tier car yet within a tight, monotonically shrinking margin (Easy → Expert).
* **Complete-circuit driving tests** — headless 60 Hz physics runs over two full laps of all four circuits with every vehicle preset (Sports, Supercar, Rally, Formula). They assert the car stays on the road, never contacts a barrier, never teleports or stalls, posts realistic lap times, and follows the racing line; vehicle classes are checked for competitive performance ordering.
* **Racing line tests** — the optimized line stays fully on the asphalt, is continuous, reduces RMS/peak curvature and theoretical lap time versus the centerline, and its corner speeds are slow in corners, fast on straights, and brake-feasible.
* **AI tests** — difficulty tiers are ordered by lap time, every difficulty completes clean laps, the eight-driver roster yields distinct but competitive lap times, and awareness/recovery behaviors are verified.
* **Collision tests** — rear-end momentum transfer, mass weighting, side-swipe separation, T-bone yaw, barrier bounce/scrape response and energy conservation.

### Browser E2E smoke tests

```bash
npm run test:e2e    # builds, serves `dist/` on :4173 and drives it with headless Chromium
```

Playwright boots the production build in headless Chromium (SwiftShader software WebGL when no GPU is present) and checks the real player journey: the workshop showroom loads with a live WebGL renderer, **Start Race** enters the countdown and HUD, `Esc` opens the pause dialog with focus on Resume and closes it again, the settings dialog opens from the HUD and closes with `Esc`, the workshop re-opens from the HUD, and holding `W` accelerates the car once the race is under way. Because software rendering runs in slow motion, the spec waits on game state instead of wall-clock timing.

The four unit checks (`typecheck`, `lint`, `test`, `build`) run in GitHub Actions on every push to `main` and on pull requests, together with the Playwright E2E job (`.github/workflows/ci.yml`).

---

## 🏛️ Project Structure

```text
src/
├── assets/          # Asset caching and lifecycle management
├── audio/           # Procedural Web Audio engine, tires, weather, workshop music
├── config/          # Central GameConfig and presets
├── core/            # Game coordinator, GameState, GameLoop, Time
├── input/           # Keyboard, gamepad, and touch input merged into analogue driving input
├── performance/     # 60fps/100fps performance & telemetry overlay
├── physics/         # VehiclePhysics, PhysicsWorld, SurfaceSystem
├── progression/     # Career ladder, XP/level progression, unlock milestones
├── rendering/       # Three.js WebGL Renderer, SceneManager, CameraManager
├── tracks/          # CatmullRom procedural spline track, barriers, kerbs, checkpoints
├── ui/              # HUD, PauseOverlay, SettingsModal, TrackSelectionModal, ResultsModal, ModalFocus
└── vehicles/        # Drivetrain, SteeringSystem, SuspensionSystem, TireSystem, Vehicle
tests/               # Vitest unit tests for pure gameplay systems
docs/screenshots/    # Development captures (not part of the deployed bundle)
```

---

## 📄 License
MIT License.
