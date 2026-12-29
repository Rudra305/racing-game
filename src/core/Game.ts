import { GAME_CONFIG } from '../config/GameConfig';
import { Time } from './Time';
import { GameLoop } from './GameLoop';
import { Renderer } from '../rendering/Renderer';
import { SceneManager } from '../rendering/SceneManager';
import { CameraManager, CAMERA_MODE_LABELS, isCameraMode } from '../rendering/CameraManager';
import { InputManager } from '../input/InputManager';
import { Track } from '../tracks/Track';
import { TrackManager } from '../tracks/TrackManager';
import { TrackDebugRenderer } from '../debug/TrackDebugRenderer';
import { RacingLineVisual } from '../rendering/RacingLineVisual';
import { Vehicle } from '../vehicles/Vehicle';
import { VehicleController } from '../vehicles/VehicleController';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { HUD } from '../ui/HUD';
import { PerformanceMonitor } from '../performance/PerformanceMonitor';
import { SettingsModal } from '../ui/SettingsModal';
import { AssetManager } from '../assets/AssetManager';
import { EnvironmentManager } from '../environment/EnvironmentManager';
import { BiomeType } from '../environment/EnvironmentTypes';
import { RaceManager } from '../game/race/RaceManager';
import { RaceState } from '../game/race/RaceState';
import { RaceEventType } from '../game/race/RaceEvents';
import { AISystem } from '../game/ai/AISystem';
import { AIDifficultyLevel, AIDifficultyPreference, DEFAULT_RACE_CONFIG, RaceMode } from '../game/race/RaceConfig';
import { GarageManager } from '../ui/garage/GarageManager';
import { VehicleDefinition } from '../vehicles/VehicleDefinition';
import { VehicleCustomization } from '../vehicles/VehicleCustomization';
import { VehicleRegistry } from '../vehicles/VehicleRegistry';
import { AudioManager } from '../audio/AudioManager';
import { WeatherManager } from '../environment/WeatherManager';
import { WeatherType, WeatherProfile } from '../environment/WeatherTypes';
import { RainSystem } from '../rendering/RainSystem';
import { TireSpraySystem } from '../rendering/TireSpraySystem';
import { TireEffectsSystem } from '../rendering/TireEffectsSystem';
import { TimeAttackSystem } from '../game/timeattack/TimeAttackSystem';
import { TrackSelectionModal } from '../ui/TrackSelectionModal';
import { QualityManager, QualityProfile } from '../performance/QualityManager';
import { ResultsModal } from '../ui/ResultsModal';
import { PauseOverlay, PauseReason } from '../ui/PauseOverlay';
import { ReplayRecorder } from '../replay/ReplayRecorder';
import { ReplayPlayer } from '../replay/ReplayPlayer';
import { ReplayUI } from '../replay/ReplayUI';
import { ProgressionManager } from '../progression/ProgressionManager';
import { getCareerCircuit } from '../progression/CareerLadder';

export class Game {
  // Systems
  private time!: Time;
  private raceManager!: RaceManager;
  private aiSystem!: AISystem;
  private inputManager!: InputManager;
  private renderer!: Renderer;
  private sceneManager!: SceneManager;
  private cameraManager!: CameraManager;
  private audioManager!: AudioManager;
  private weatherManager!: WeatherManager;
  private rainSystem!: RainSystem;
  private tireSpraySystem!: TireSpraySystem;
  private tireEffects!: TireEffectsSystem;
  private timeAttack!: TimeAttackSystem;
  private trackManager!: TrackManager;
  private track!: Track;
  private trackDebugRenderer!: TrackDebugRenderer;
  private racingLineVisual: RacingLineVisual | null = null;
  private showRacingLine: boolean = true;
  private environmentManager!: EnvironmentManager;
  private vehicle!: Vehicle;
  private vehiclePhysics!: VehiclePhysics;
  private vehicleController!: VehicleController;
  private physicsWorld!: PhysicsWorld;
  private hud!: HUD;
  private perfMonitor!: PerformanceMonitor;
  private settingsModal!: SettingsModal;
  private garageManager!: GarageManager;
  private trackSelectionModal!: TrackSelectionModal;
  private resultsModal!: ResultsModal;
  private pauseOverlay!: PauseOverlay;
  private replayRecorder!: ReplayRecorder;
  private replayPlayer!: ReplayPlayer;
  private replayUI!: ReplayUI;
  private assetManager!: AssetManager;
  private gameLoop!: GameLoop;
  public qualityManager!: QualityManager;

  private isReplayMode: boolean = false;
  private isPaused: boolean = false;
  private pauseReason: PauseReason = 'manual';
  private loadingOverlayEl: HTMLElement | null = null;
  private wallCollisionsThisRace: number = 0;
  private reducedMotionMediaQuery: MediaQueryList | null = null;
  private difficultyPreference: AIDifficultyPreference = 'AUTO';
  private raceMode: RaceMode = 'RACE';
  private raceAiCount: number = DEFAULT_RACE_CONFIG.aiCount;
  private trackSelectorReturnToGarage: boolean = false;
  // Reused per-step buffers so the physics/render hot paths do not allocate
  private readonly replayAiPhysics: VehiclePhysics[] = [];
  private readonly activeVehicles: VehiclePhysics[] = [];

  private boundResize: () => void;
  private boundVisibilityChange: () => void;
  private boundWindowBlur: () => void;
  private boundReducedMotionChange: (event: MediaQueryListEvent) => void;

  constructor() {
    this.boundResize = this.onWindowResize.bind(this);
    this.boundVisibilityChange = this.onVisibilityChange.bind(this);
    this.boundWindowBlur = this.onWindowBlur.bind(this);
    this.boundReducedMotionChange = this.onReducedMotionPreferenceChange.bind(this);
  }

  public init(): void {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    if (!canvas) {
      throw new Error('Canvas element #game-canvas not found.');
    }
    this.loadingOverlayEl = document.getElementById('loading-overlay');

    // 1. Core Timing & Inputs
    this.time = new Time();
    this.inputManager = new InputManager();
    this.inputManager.init();

    // 2. Rendering Subsystems
    this.renderer = new Renderer({
      canvas,
      maxPixelRatio: GAME_CONFIG.graphics.maxPixelRatio
    });
    this.sceneManager = new SceneManager();
    this.cameraManager = new CameraManager(GAME_CONFIG.camera);
    try {
      const savedCam = localStorage.getItem('racingGame.cameraMode');
      if (isCameraMode(savedCam)) {
        this.cameraManager.setMode(savedCam);
      }
    } catch {
      // Storage unavailable: keep the default chase camera
    }
    this.audioManager = new AudioManager();

    // 2a. Adaptive Quality System
    this.qualityManager = new QualityManager();
    this.qualityManager.onQualityChanged((profile) => {
      this.applyQualityProfile(profile);
    });

    // 2b. Weather, Rain & Spray Particle Subsystems
    let savedWeather = WeatherType.CLEAR;
    let isWeatherCycle = false;
    try {
      const savedW = localStorage.getItem('racingGame.weather');
      if (savedW === 'CYCLE') {
        isWeatherCycle = true;
      } else if (savedW && Object.values(WeatherType).includes(savedW as WeatherType)) {
        savedWeather = savedW as WeatherType;
      }
    } catch {}

    this.weatherManager = new WeatherManager(savedWeather);
    this.weatherManager.isCycleEnabled = isWeatherCycle;

    this.rainSystem = new RainSystem(3500);
    this.sceneManager.add(this.rainSystem.points);

    this.tireSpraySystem = new TireSpraySystem(400);
    this.sceneManager.add(this.tireSpraySystem.points);

    this.tireEffects = new TireEffectsSystem();
    this.sceneManager.add(this.tireEffects.group);

    // 3. Track Generation & Insertion via TrackManager
    this.trackManager = new TrackManager();
    this.track = this.trackManager.loadTrack('alpine-circuit');
    this.sceneManager.add(this.track.group);

    // Bind weather listener now that track and scene are ready
    this.weatherManager.onUpdate((profile) => {
      this.applyWeatherProfile(profile);
    });

    // Track Debug Visualizer (F3 / K to toggle)
    this.trackDebugRenderer = new TrackDebugRenderer(this.track);
    this.sceneManager.add(this.trackDebugRenderer.group);

    // 3b. Environment Manager (Vegetation, Props, Distant Scenery, Biomes)
    const initialBiome = this.track.definition.environmentPreset === 'desert' ? BiomeType.DESERT_CANYON :
                         this.track.definition.environmentPreset === 'coastal' ? BiomeType.COASTAL :
                         BiomeType.ALPINE_FOREST;
    this.environmentManager = new EnvironmentManager(
      this.track.sampler,
      this.track.terrain,
      initialBiome,
      this.track.definition.seed
    );
    this.sceneManager.add(this.environmentManager.group);

    // Initialize VehicleRegistry
    VehicleRegistry.initialize();

    // Initialize Garage Subsystem (Phase 6)
    const garageOverlay = document.getElementById('garage-overlay') as HTMLElement;
    this.garageManager = new GarageManager(garageOverlay, {
      onStartRace: (def, cust) => {
        this.audioManager.stopWorkshopMusic();
        this.applyPlayerVehicle(def, cust);
        this.restartRace();
      },
      onSelectTrack: () => {
        this.openTrackSelector();
      },
      onClose: () => {
        this.audioManager.stopWorkshopMusic();
        this.handleModalClosed();
      }
    });

    // 4. Player Vehicle & Physics Setup (Spawned on Grid Slot 0 with persisted vehicle selection)
    const playerSlot = this.track.startGrid.getPlayerSlot();
    const savedCar = this.garageManager.getSelectedVehicle();
    this.vehiclePhysics = new VehiclePhysics(savedCar.definition.config);
    this.vehiclePhysics.setSpawn(playerSlot.position, playerSlot.heading);
    this.vehiclePhysics.drivetrain.onShift = (_fromGear, _toGear, isUpshift) => {
      this.audioManager.triggerGearShift(isUpshift);
    };
    this.audioManager.setVehicleProfile(savedCar.definition.id);

    this.vehicle = new Vehicle(savedCar.definition, savedCar.customization);
    this.vehicle.syncWithPhysics(this.vehiclePhysics);
    this.sceneManager.add(this.vehicle.group);

    this.vehicleController = new VehicleController(this.inputManager, this.vehiclePhysics);

    // 5. Physics World with Camera Impact Callback & Audio Feedback
    this.physicsWorld = new PhysicsWorld(
      this.track,
      this.vehiclePhysics,
      (severity: number) => {
        this.cameraManager.addShake(Math.min(0.85, severity * 0.75));
        this.audioManager.triggerImpact(severity);
        this.wallCollisionsThisRace++;
      },
      (severity: number) => {
        this.audioManager.triggerImpact(severity);
      }
    );

    // 6. Camera Initial Alignment
    this.cameraManager.resetToVehicle(this.vehiclePhysics.position, this.vehiclePhysics.heading);

    // 7. Race System & AI Opponents (Phase 5 & 7)
    this.difficultyPreference = this.loadDifficultyPreference();
    const initialDifficulty = this.getEffectiveDifficulty(this.track.definition.id);
    let initialAICount = DEFAULT_RACE_CONFIG.aiCount;
    try {
      const savedCount = localStorage.getItem('racingGame.aiCount');
      if (savedCount) {
        const parsedCount = parseInt(savedCount, 10);
        if (!isNaN(parsedCount) && parsedCount >= 1 && parsedCount <= 7) {
          initialAICount = parsedCount;
        }
      }
    } catch {}

    this.raceAiCount = initialAICount;
    try {
      const savedMode = localStorage.getItem('racingGame.raceMode');
      if (savedMode === 'RACE' || savedMode === 'TIME_ATTACK') {
        this.raceMode = savedMode;
      }
    } catch {
      // Storage unavailable: default to the standard race
    }

    this.raceManager = new RaceManager(this.track, {
      mode: this.raceMode,
      laps: GAME_CONFIG.race.totalLaps,
      aiCount: this.desiredAiCount,
      countdownDuration: 3.0,
      difficulty: initialDifficulty,
      allowRestart: true,
      rubberBanding: { enabled: false, strength: 0 }
    });

    // Connect Race Event Audio Cues
    this.raceManager.events.on(RaceEventType.COUNTDOWN_TICK, (data: { text: string; isGo: boolean }) => {
      this.audioManager.triggerCountdownBeep(data.isGo);
    });

    this.raceManager.events.on(RaceEventType.LAP_COMPLETED, (data: { isPlayer: boolean; lapTime: number }) => {
      if (data.isPlayer) {
        this.audioManager.triggerLapChime();
        if (this.raceMode === 'TIME_ATTACK') {
          this.timeAttack.onLapCompleted(data.lapTime, this.vehiclePhysics);
        }
      }
    });

    this.raceManager.events.on(RaceEventType.RACE_FINISHED, () => {
      this.handleRaceFinished();
    });

    this.aiSystem = new AISystem(
      this.track,
      this.desiredAiCount,
      initialDifficulty,
      GAME_CONFIG.race.totalLaps,
      getCareerCircuit(this.track.definition.id)?.aiVehicles
    );
    this.aiSystem.spawnOnGrid(this.track.startGrid);
    this.aiSystem.registerWithPositionManager(this.raceManager.positionManager);

    // Add AI visual models to scene and physics to physicsWorld
    for (const opp of this.aiSystem.opponents) {
      this.sceneManager.add(opp.vehicle.group);
      this.physicsWorld.addAIVehicle(opp.physics);
    }
    this.aiSystem.syncVisuals();

    // On-road optimal path overlay (toggle with L, shown by default, persisted)
    try {
      const savedLine = localStorage.getItem('racingGame.racingLine');
      if (savedLine !== null) this.showRacingLine = savedLine !== '0';
    } catch {
      // Storage unavailable: keep default
    }
    this.rebuildRacingLineVisual();

    // 7b. Time Attack ghost, live delta and medal system
    this.timeAttack = new TimeAttackSystem();
    this.sceneManager.add(this.timeAttack.container);
    this.timeAttack.createGhost(this.vehicle.definition, this.vehicle.customization);
    this.timeAttack.setTrack(
      this.track.definition.id,
      this.track.sampler.totalLength,
      ProgressionManager.getInstance().getPersonalBest(this.track.definition.id)?.bestLap ?? 0
    );

    // 8. UI, Settings & Telemetry
    this.hud = new HUD();
    this.perfMonitor = new PerformanceMonitor();
    this.assetManager = new AssetManager();

    // In-game Settings Modal (Esc / O / Button)
    this.settingsModal = new SettingsModal(this.vehiclePhysics.steeringSystem, {
      onVehiclePresetChanged: (newConfig) => {
        this.vehiclePhysics.setConfig(newConfig);
        this.vehicle.setConfig(newConfig);
        this.cameraManager.resetToVehicle(this.vehiclePhysics.position, this.vehiclePhysics.heading);
      },
      onTrackChanged: (trackId) => {
        this.switchTrack(trackId);
      },
      onOpenTrackModal: () => {
        this.openTrackSelector();
      },
      onQualityChanged: (level) => {
        this.qualityManager.setQualityLevel(level);
      },
      onAIDifficultyChanged: (preference) => {
        this.difficultyPreference = preference;
        this.applyAIDifficulty();
      },
      onAICountChanged: (count) => {
        this.changeAICount(count);
      },
      onWeatherChanged: (weatherKey) => {
        if (weatherKey === 'CYCLE') {
          this.weatherManager.isCycleEnabled = true;
        } else {
          this.weatherManager.isCycleEnabled = false;
          this.weatherManager.setWeather(weatherKey as WeatherType, false);
        }
      },
      onMasterVolumeChanged: (vol) => {
        this.audioManager.setMasterVolume(vol);
      },
      onReducedMotionChanged: (enabled) => {
        this.cameraManager.reducedMotion = enabled;
      },
      onClosed: () => {
        this.handleModalClosed();
      }
    });
    this.settingsModal.setAIDifficulty(this.difficultyPreference);
    this.settingsModal.setAICount(initialAICount);
    this.settingsModal.setWeather(isWeatherCycle ? 'CYCLE' : savedWeather);
    this.settingsModal.setGraphicsQuality(this.qualityManager.level);

    // Apply initial quality configuration
    this.applyQualityProfile(this.qualityManager.currentProfile);

    // Apply initial accessibility & audio settings from ProgressionManager.
    // Reduced motion honours the OS preference until the player explicitly toggles it.
    this.reducedMotionMediaQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    this.reducedMotionMediaQuery?.addEventListener?.('change', this.boundReducedMotionChange);

    const progSettings = ProgressionManager.getInstance().getData().settings;
    if (progSettings) {
      this.audioManager.setMasterVolume(progSettings.masterVolume);
      const prefersReduced = this.reducedMotionMediaQuery?.matches ?? false;
      this.cameraManager.reducedMotion = progSettings.reducedMotionExplicit
        ? progSettings.reducedMotion
        : prefersReduced;
    }

    // Phase 9 Multi-Track Selection Modal
    const trackOverlay = document.getElementById('track-selection-overlay') as HTMLElement;
    this.trackSelectionModal = new TrackSelectionModal(trackOverlay, {
      onSelectTrack: (trackId, mode) => {
        this.trackSelectorReturnToGarage = false;
        const modeChanged = mode !== this.raceMode;
        if (modeChanged) {
          this.applyRaceModePreference(mode);
        }
        if (modeChanged && trackId === this.track.definition.id) {
          // Same circuit: just swap the field (or clear it) and restart the countdown
          this.changeAICount(this.desiredAiCount, true);
          canvas.focus();
          return;
        }
        this.switchTrack(trackId);
        this.settingsModal.setTrack(trackId);
        canvas.focus();
      },
      onClose: () => {
        // Closing the directory returns to the garage if that is where it was opened from
        if (this.trackSelectorReturnToGarage) {
          this.trackSelectorReturnToGarage = false;
          this.openGarage();
          return;
        }
        canvas.focus();
      }
    });

    // Phase 11 Replay Subsystem
    this.replayRecorder = new ReplayRecorder();
    this.replayRecorder.startRecording(this.track.definition.id, this.vehicle.definition.id);
    this.replayPlayer = new ReplayPlayer();
    this.replayUI = new ReplayUI({
      onExit: () => this.exitReplay()
    });

    // Phase 11 Results Modal
    const resultsOverlay = document.getElementById('race-results-overlay') as HTMLElement;
    this.resultsModal = new ResultsModal(resultsOverlay, {
      onRaceAgain: () => this.restartRace(),
      onWatchReplay: () => this.startReplay(),
      onSelectTrack: () => this.openTrackSelector(),
      onOpenGarage: () => this.openGarage()
    });

    // In-race Pause Menu (Esc / gamepad Start / auto-pause on tab or window blur)
    this.pauseOverlay = new PauseOverlay({
      onResume: () => this.resumeRace(),
      onRestart: () => this.restartRace(),
      onGarage: () => this.openGarage(),
      onSettings: () => {
        this.pauseOverlay.hide();
        this.settingsModal.show();
      }
    });

    this.inputManager.onGamepadConnectionChanged = (connected, id) => {
      if (!connected) {
        this.hud.announce('Gamepad disconnected');
        return;
      }
      const label = id.split('(')[0].trim() || 'Gamepad';
      this.hud.announce(`${label} connected`);
    };

    this.hud.onGarageButtonClick(() => {
      this.openGarage();
    });

    this.hud.onSettingsButtonClick(() => {
      this.toggleSettingsModal();
    });

    this.hud.onAudioButtonClick(() => {
      const isMuted = this.audioManager.toggleMute();
      this.hud.updateAudioButton(isMuted);
      this.hud.announce(isMuted ? 'Audio muted' : 'Audio on');
    });

    this.hud.updateAudioButton(this.audioManager.muted);

    this.hud.onRestartButtonClick(() => {
      this.restartRace();
    });

    // 9. Start Race Countdown
    this.timeAttack.reset(this.raceMode === 'TIME_ATTACK');
    this.raceManager.reset();

    // 10. Game Loop with Fixed Timestep
    this.gameLoop = new GameLoop(
      this.time,
      this.onFixedUpdate.bind(this),
      this.onRenderUpdate.bind(this)
    );

    // 11. Event Listeners
    window.addEventListener('resize', this.boundResize);
    document.addEventListener('visibilitychange', this.boundVisibilityChange);
    window.addEventListener('blur', this.boundWindowBlur);
    canvas.setAttribute('tabindex', '0');
    canvas.focus();
    window.addEventListener('click', () => {
      const modalVisible = this.settingsModal.visible ||
        this.trackSelectionModal.visible ||
        this.garageManager.isOpen ||
        this.resultsModal.visible ||
        this.pauseOverlay.visible;
      if (!modalVisible) {
        canvas.focus();
      }
    });

    // 12. Start Game Loop
    this.gameLoop.start();

    // 13. Open Garage Showroom as First Screen on Game Load
    this.openGarage();
  }

  private onFixedUpdate(dt: number): void {
    // 0. Poll active input states (keyboard, touch, gamepad)
    this.inputManager.update();

    // 0b. If replay mode is active, handle exit input and skip physics simulation
    if (this.isReplayMode) {
      if (this.inputManager.consumePause() || this.inputManager.consumeToggleSettings()) {
        this.exitReplay();
      }
      return;
    }

    // 1. Context-aware Escape: close the top-most UI, resume if paused, else pause
    if (this.inputManager.consumePause()) {
      this.handleEscape();
    }

    // 2. Menu toggles. The pause overlay owns navigation while paused.
    if (this.inputManager.consumeToggleGarage()) {
      if (!this.isPaused) this.toggleGarage();
    }

    if (this.inputManager.consumeToggleTrackSelect()) {
      const otherUiOpen = this.garageManager.isOpen ||
        this.settingsModal.visible ||
        this.resultsModal.visible ||
        this.trackSelectionModal.visible;
      if (!this.isPaused && !otherUiOpen) {
        this.openTrackSelector();
      }
    }

    if (this.inputManager.consumeToggleSettings()) {
      if (this.isPaused) {
        if (this.settingsModal.visible) this.settingsModal.hide();
      } else if (this.garageManager.isOpen) {
        this.audioManager.stopWorkshopMusic();
        this.garageManager.close();
      } else if (this.trackSelectionModal.visible) {
        this.closeTrackSelector();
      } else if (!this.resultsModal.visible) {
        this.toggleSettingsModal();
      }
    }

    // 3. UI gate: freeze simulation and swallow every gameplay one-shot while a
    // menu, overlay, or the pause state is active so inputs never leak through.
    if (this.isSimulationBlocked()) {
      this.vehicleController.setEnabled(false);
      this.aiSystem.setEnabled(false);
      // Discard stale one-shot presses so they cannot fire as soon as gameplay resumes
      this.inputManager.clearOneShotRequests();
      this.cameraManager.lookBack = false;
      return;
    }

    // 4. In-race one-shot actions (only reachable during an unobstructed race)
    if (this.inputManager.consumeCameraCycle()) {
      const nextMode = this.cameraManager.cycleMode();
      try {
        localStorage.setItem('racingGame.cameraMode', nextMode);
      } catch {
        // Storage unavailable: the camera still switches for this session
      }
      this.hud.announce(`Camera: ${CAMERA_MODE_LABELS[nextMode]}`);
    }
    this.cameraManager.lookBack = this.inputManager.isLookBackHeld;

    if (this.inputManager.consumeToggleAudio()) {
      const isMuted = this.audioManager.toggleMute();
      this.hud.updateAudioButton(isMuted);
      this.hud.announce(isMuted ? 'Audio muted' : 'Audio on');
    }

    if (this.inputManager.consumeToggleRacingLine()) {
      this.showRacingLine = !this.showRacingLine;
      this.racingLineVisual?.setVisible(this.showRacingLine);
      try {
        localStorage.setItem('racingGame.racingLine', this.showRacingLine ? '1' : '0');
      } catch {
        // Storage unavailable: toggle still works for this session
      }
      this.hud.announce(this.showRacingLine ? 'Racing line on' : 'Racing line off');
    }

    if (this.inputManager.consumeJump()) {
      this.vehiclePhysics.triggerJump(5.2);
      this.cameraManager.addShake(0.3);
    }

    if (this.inputManager.consumeReset()) {
      this.resetVehicle();
    }

    // 5. Update Controller & AI based on Race / UI State

    // Advance Race Countdown & Timers
    this.raceManager.update(dt);

    if (this.raceManager.state === RaceState.COUNTDOWN || this.raceManager.state === RaceState.GRID) {
      // Inputs locked during countdown
      this.vehicleController.setEnabled(false);
      this.aiSystem.setEnabled(false);
      this.physicsWorld.step(dt);
    } else if (this.raceManager.state === RaceState.RACING) {
      this.vehicleController.setEnabled(true);
      this.aiSystem.setEnabled(true);

      // AI Decision Step (~16.6 Hz decision throttled internally, controls fed continuously)
      this.aiSystem.update(
        dt,
        this.vehiclePhysics.position,
        this.vehiclePhysics.forwardSpeed,
        this.vehiclePhysics.trackDistance,
        this.vehiclePhysics.trackLateralDist,
        this.raceManager.timer.raceTime,
        this.raceManager.positionManager
      );

      // Player Control Step
      this.vehicleController.update();

      // Physics Step (Player + AI + Inter-vehicle 2D Collisions at 60 Hz)
      this.physicsWorld.step(dt);

      // Time Attack: trace the current lap, replay the ghost, refresh the live delta
      this.timeAttack.update(dt, this.raceManager.timer.currentLapTime, this.vehiclePhysics);

      // Checkpoint & Lap Progression
      this.raceManager.updatePlayerProgression(this.vehiclePhysics.position, this.vehiclePhysics.trackDistance);

      // Replay recording step (sampled at 15 Hz internally)
      const opponents = this.aiSystem.opponents;
      this.replayAiPhysics.length = opponents.length;
      for (let i = 0; i < opponents.length; i++) {
        this.replayAiPhysics[i] = opponents[i].physics;
      }
      this.replayRecorder.update(dt, this.raceManager.timer.raceTime, this.vehiclePhysics, this.replayAiPhysics);
    } else if (this.raceManager.state === RaceState.FINISHED || this.raceManager.state === RaceState.RESULTS) {
      // Player coasts smoothly to halt after finish
      this.vehicleController.setEnabled(false);

      // AI continues until finished
      this.aiSystem.update(
        dt,
        this.vehiclePhysics.position,
        this.vehiclePhysics.forwardSpeed,
        this.vehiclePhysics.trackDistance,
        this.vehiclePhysics.trackLateralDist,
        this.raceManager.timer.raceTime,
        this.raceManager.positionManager
      );

      this.physicsWorld.step(dt);
    }
  }

  private onRenderUpdate(dt: number, alpha: number): void {
    // Replay mode playback path
    if (this.isReplayMode) {
      this.replayPlayer.update(
        dt,
        this.cameraManager.camera,
        this.vehicle,
        this.aiSystem
      );
      this.replayUI.update();
      this.weatherManager.update(dt);
      this.sceneManager.updateLightTarget(this.vehicle.group.position);
      this.renderer.render(this.sceneManager.scene, this.cameraManager.camera);
      return;
    }

    // Paused: silence active race audio, keep the frozen frame rendered, skip simulation
    if (this.isPaused) {
      this.audioManager.update(
        this.vehiclePhysics.telemetry,
        false,
        dt,
        false,
        this.weatherManager.activeProfile.type,
        0,
        0
      );
      this.renderer.render(this.sceneManager.scene, this.cameraManager.camera);
      return;
    }

    // 1. Synchronize Visual Vehicle Meshes with Interpolated Physics States
    this.vehicle.syncWithPhysics(this.vehiclePhysics, alpha);
    this.aiSystem.syncVisuals(alpha);
    this.racingLineVisual?.update(dt);

    // 2. Update Camera Follow using Smooth Visual Interpolated Position & Heading
    const groundInfo = this.track.queryGroundElevation(this.cameraManager.camera.position, true);
    const visualHeading = this.vehiclePhysics.getInterpolatedHeading(alpha);
    this.cameraManager.update(
      dt,
      this.vehicle.group.position,
      visualHeading,
      this.vehiclePhysics.normalizedSpeed,
      this.vehiclePhysics.acceleration,
      this.vehiclePhysics.suspensionSystem.curbVibration,
      groundInfo.height
    );

    // 2b. Update Weather Engine & Particle Dynamics
    this.weatherManager.update(dt);
    this.rainSystem.update(dt, this.cameraManager.camera.position, this.vehiclePhysics.forwardSpeed);

    this.activeVehicles.length = 0;
    this.activeVehicles.push(this.vehiclePhysics);
    if (this.aiSystem && this.aiSystem.opponents) {
      for (const opp of this.aiSystem.opponents) {
        this.activeVehicles.push(opp.physics);
      }
    }
    this.tireSpraySystem.update(dt, this.activeVehicles, this.weatherManager.activeProfile.roadWetness);
    this.tireEffects.update(dt, this.activeVehicles);

    // 2c. Update Reactive Web Audio Engine (including procedural rain, tire spray & thunder)
    const isRaceActive = !this.isPaused &&
                         !this.garageManager.isOpen &&
                         !this.settingsModal.visible &&
                         !this.trackSelectionModal.visible &&
                         !this.resultsModal.visible &&
                         (this.raceManager.state === RaceState.RACING || this.raceManager.state === RaceState.COUNTDOWN);
    this.audioManager.update(
      this.vehiclePhysics.telemetry,
      this.vehiclePhysics.drivetrain.isShifting,
      dt,
      isRaceActive,
      this.weatherManager.activeProfile.type,
      this.weatherManager.activeProfile.rainAudioGain,
      this.weatherManager.activeProfile.roadWetness
    );

    // 3. Update Shadow Camera Target
    this.sceneManager.updateLightTarget(this.vehicle.group.position);

    // 4. Update Environment LOD & Distance Culling
    this.environmentManager.update(this.vehicle.group.position);

    // 4b. Update Adaptive Quality Controller
    this.qualityManager.update(dt);

    // 5. Update HUD Telemetry (Throttled internally for text, per-frame for speed/RPM)
    this.hud.update(dt, this.raceManager, this.vehiclePhysics, this.track.checkpoints.length, {
      delta: this.timeAttack.currentDelta,
      referenceBest: this.timeAttack.referenceBest
    });

    // 6. Handle Developer Debug Key Toggles (disabled while any UI is open)
    const uiOpen = this.isPaused ||
      this.garageManager.isOpen ||
      this.settingsModal.visible ||
      this.trackSelectionModal.visible ||
      this.resultsModal.visible;
    if (!uiOpen) {
      if (this.inputManager.consumeTogglePerf()) {
        this.perfMonitor.toggle();
      }
      if (this.inputManager.consumeToggleCollisions()) {
        this.physicsWorld.toggleCollisionDebug(this.sceneManager.scene);
      }
      if (this.inputManager.consumeToggleCheckpoints()) {
        this.track.toggleCheckpointDebug();
      }
      if (this.inputManager.consumeToggleTrackDebug()) {
        this.trackDebugRenderer.toggle();
      }
    }

    // 7. Update Performance, Environment & Vehicle Telemetry
    this.perfMonitor.update(
      dt,
      this.renderer.instance,
      this.vehiclePhysics.telemetry,
      this.environmentManager.getMetrics()
    );

    // 8. Render Frame
    this.renderer.render(this.sceneManager.scene, this.cameraManager.camera);
  }

  /** True whenever simulation, driving inputs, and in-race actions must stay frozen. */
  private isSimulationBlocked(): boolean {
    return this.isPaused ||
      this.garageManager.isOpen ||
      this.settingsModal.visible ||
      this.trackSelectionModal.visible ||
      this.resultsModal.visible;
  }

  /** Escape closes the top-most open UI, resumes a pause, or pauses an active race. */
  private handleEscape(): void {
    // Modals opened on top of the pause menu (settings, garage) take priority
    // so Escape closes them first and returns to the pause menu.
    if (this.settingsModal.visible) {
      this.settingsModal.hide();
      return;
    }
    if (this.garageManager.isOpen) {
      this.audioManager.stopWorkshopMusic();
      this.garageManager.close();
      return;
    }
    if (this.trackSelectionModal.visible) {
      this.closeTrackSelector();
      return;
    }
    if (this.isPaused) {
      this.resumeRace();
      return;
    }
    if (this.resultsModal.visible) return;
    this.pauseRace('manual');
  }

  private canPauseActiveRace(): boolean {
    if (this.isReplayMode || this.isPaused) return false;
    if (this.garageManager.isOpen || this.settingsModal.visible ||
        this.trackSelectionModal.visible || this.resultsModal.visible) {
      return false;
    }
    return this.raceManager.state === RaceState.RACING || this.raceManager.state === RaceState.COUNTDOWN;
  }

  private pauseRace(reason: PauseReason): void {
    if (!this.canPauseActiveRace()) return;
    this.setPaused(true, reason);
    this.inputManager.clearInputs();
    this.vehicleController.setEnabled(false);
    this.aiSystem.setEnabled(false);
    this.hud.announce(reason === 'manual' ? 'Game paused' : 'Game paused because the window lost focus');
  }

  private resumeRace(): void {
    if (!this.isPaused) return;
    this.setPaused(false);
    this.inputManager.clearInputs();
    document.getElementById('game-canvas')?.focus();
    this.hud.announce('Race resumed');
  }

  private setPaused(paused: boolean, reason: PauseReason = this.pauseReason): void {
    this.isPaused = paused;
    this.pauseReason = reason;
    if (paused) {
      this.pauseOverlay.show(reason);
    } else {
      this.pauseOverlay.hide();
    }
  }

  /** Restores focus after a modal closes, or re-surfaces the pause menu if the race is still paused. */
  private handleModalClosed(): void {
    if (this.isPaused) {
      this.pauseOverlay.show(this.pauseReason);
      return;
    }
    document.getElementById('game-canvas')?.focus();
  }

  private toggleSettingsModal(): void {
    if (this.settingsModal.visible) {
      this.settingsModal.hide();
      return;
    }
    if (this.isPaused) {
      this.pauseOverlay.hide();
    }
    this.settingsModal.show();
  }

  private onVisibilityChange(): void {
    if (document.hidden) {
      this.pauseRace('hidden');
    }
  }

  private onWindowBlur(): void {
    if (!document.hasFocus()) {
      this.pauseRace('blur');
    }
  }

  private onReducedMotionPreferenceChange(event: MediaQueryListEvent): void {
    const settings = ProgressionManager.getInstance().getData().settings;
    if (!settings.reducedMotionExplicit) {
      this.cameraManager.reducedMotion = event.matches;
    }
  }

  private loadDifficultyPreference(): AIDifficultyPreference {
    try {
      const saved = localStorage.getItem('racingGame.aiDifficultyMode');
      if (saved === 'AUTO' || (saved && Object.values(AIDifficultyLevel).includes(saved as AIDifficultyLevel))) {
        return saved as AIDifficultyPreference;
      }
    } catch {
      // Storage unavailable: fall back to the career ramp
    }
    return 'AUTO';
  }

  /** Difficulty the AI field should run at for a circuit, honouring a manual override. */
  private getEffectiveDifficulty(trackId: string): AIDifficultyLevel {
    if (this.difficultyPreference !== 'AUTO') {
      return this.difficultyPreference as AIDifficultyLevel;
    }
    return ProgressionManager.getInstance().getCareerDifficulty(trackId);
  }

  /** Re-applies the career/manual difficulty to the current circuit's AI field. */
  private applyAIDifficulty(): AIDifficultyLevel {
    const difficulty = this.getEffectiveDifficulty(this.track.definition.id);
    if (this.raceManager) this.raceManager.config.difficulty = difficulty;
    if (this.aiSystem) this.aiSystem.setDifficulty(difficulty);
    return difficulty;
  }

  /** AI count on the grid for the active mode: Time Attack runs solo. */
  private get desiredAiCount(): number {
    return this.raceMode === 'TIME_ATTACK' ? 0 : this.raceAiCount;
  }

  /** Stores the player's mode choice and updates the race configuration. */
  private applyRaceModePreference(mode: RaceMode): void {
    this.raceMode = mode;
    try {
      localStorage.setItem('racingGame.raceMode', mode);
    } catch {
      // Storage unavailable: the mode still applies for this session
    }
    this.raceManager.config.mode = mode;
    this.raceManager.config.aiCount = this.desiredAiCount;
    this.hud.announce(mode === 'TIME_ATTACK' ? 'Time Attack: solo laps with ghost' : 'Race mode: AI field restored');
  }

  private handleRaceFinished(): void {
    this.audioManager.triggerRaceFinish();
    this.replayRecorder.stopRecording(this.raceManager.timer.raceTime);
    this.timeAttack.finishRun();
    this.showCurrentResults();
  }

  private showCurrentResults(): void {
    if (this.raceMode === 'TIME_ATTACK') {
      this.showTimeAttackResults();
      return;
    }
    this.resultsModal.show({
      results: this.raceManager.finishSystem.getResults(this.raceManager.positionManager),
      trackId: this.track.definition.id,
      vehicleId: this.vehicle.definition.id,
      difficulty: this.raceManager.config.difficulty,
      weather: this.weatherManager.activeProfile.type,
      totalLaps: this.raceManager.config.laps,
      wallCollisions: this.wallCollisionsThisRace,
      trackDistanceMeters: this.track.sampler.totalLength * this.raceManager.config.laps,
      hasReplay: this.replayRecorder.hasReplay
    });
  }

  private showTimeAttackResults(): void {
    const lapManager = this.raceManager.playerLapManager;
    const result = this.timeAttack.buildResult(
      this.raceManager.timer.raceTime,
      lapManager.lapTimes,
      lapManager.bestLapTime
    );
    if (result.isNewBest && result.bestLap > 0) {
      ProgressionManager.getInstance().recordPersonalBestLap(this.track.definition.id, result.bestLap);
    }
    this.resultsModal.showTimeAttack({
      result,
      trackId: this.track.definition.id,
      vehicleId: this.vehicle.definition.id,
      weather: this.weatherManager.activeProfile.type,
      totalLaps: this.raceManager.config.laps,
      hasReplay: this.replayRecorder.hasReplay
    });
  }

  /**
   * Restarts the current race with full grid respawn and countdown.
   */
  public restartRace(): void {
    if (this.isReplayMode) {
      this.exitReplay();
    }
    // Results of the previous race may have completed a circuit and raised the AI tier
    this.applyAIDifficulty();
    this.setPaused(false);
    this.inputManager.clearInputs();
    this.resultsModal.hide();
    this.wallCollisionsThisRace = 0;
    this.replayRecorder.startRecording(this.track.definition.id, this.vehicle.definition.id);

    const playerSlot = this.track.startGrid.getPlayerSlot();
    this.vehiclePhysics.setSpawn(playerSlot.position, playerSlot.heading);
    this.vehicle.syncWithPhysics(this.vehiclePhysics);

    this.aiSystem.spawnOnGrid(this.track.startGrid);
    this.aiSystem.syncVisuals();

    this.cameraManager.resetToVehicle(this.vehiclePhysics.position, this.vehiclePhysics.heading);
    this.tireEffects.clear();
    this.timeAttack.reset(this.raceMode === 'TIME_ATTACK');
    this.hud.reset();
    this.raceManager.reset();
  }

  /**
   * Resets vehicle to last valid passed checkpoint or restarts race if at start.
   */
  private resetVehicle(): void {
    if (this.raceManager.state === RaceState.FINISHED || this.raceManager.state === RaceState.RESULTS) {
      this.restartRace();
      return;
    }

    let spawnPos = this.track.spawnPosition;
    let spawnHeading = this.track.spawnHeading;

    const cpIdx = this.raceManager.playerCheckpointManager.currentCheckpoint;
    if (cpIdx > 0 && cpIdx < this.track.checkpoints.length) {
      const cp = this.track.checkpoints[cpIdx];
      spawnPos = cp.position.clone().add(cp.tangent.clone().multiplyScalar(2.0));
      spawnHeading = Math.atan2(cp.tangent.x, cp.tangent.z);
    } else {
      this.restartRace();
      return;
    }

    this.vehiclePhysics.setSpawn(spawnPos, spawnHeading);
    this.vehicle.syncWithPhysics(this.vehiclePhysics);
    this.cameraManager.resetToVehicle(this.vehiclePhysics.position, this.vehiclePhysics.heading);
  }

  /**
   * Changes the number of AI opponents on the grid.
   */
  private changeAICount(count: number, force: boolean = false): void {
    // While in Time Attack the field stays empty; remember the preference for Race mode
    if (this.raceMode === 'TIME_ATTACK' && !force) {
      this.raceAiCount = count;
      return;
    }
    if (this.raceMode === 'RACE') {
      this.raceAiCount = count;
    }
    const fieldCount = this.raceMode === 'TIME_ATTACK' ? 0 : count;

    // 1. Remove current AI from scene and physicsWorld
    for (const opp of this.aiSystem.opponents) {
      this.sceneManager.scene.remove(opp.vehicle.group);
    }
    this.physicsWorld.clearAIVehicles();
    this.aiSystem.dispose();

    // 2. Clear old AI participants from PositionManager so total and standings are strictly accurate
    this.raceManager.positionManager.clearAIParticipants();

    // 3. Create new AI roster
    this.raceManager.config.aiCount = fieldCount;
    this.aiSystem = new AISystem(
      this.track,
      fieldCount,
      this.raceManager.config.difficulty,
      this.raceManager.config.laps,
      getCareerCircuit(this.track.definition.id)?.aiVehicles
    );
    this.aiSystem.spawnOnGrid(this.track.startGrid);
    this.aiSystem.registerWithPositionManager(this.raceManager.positionManager);

    for (const opp of this.aiSystem.opponents) {
      opp.physics.surfaceSystem.wetGripModifier = this.weatherManager.activeProfile.wetGripModifier;
      this.sceneManager.add(opp.vehicle.group);
      this.physicsWorld.addAIVehicle(opp.physics);
    }
    this.aiSystem.syncVisuals();
    this.rebuildRacingLineVisual();
    this.restartRace();
  }

  /**
   * Builds (or rebuilds) the on-road racing line overlay for the current AI racing line.
   */
  private rebuildRacingLineVisual(): void {
    if (this.racingLineVisual) {
      this.sceneManager.scene.remove(this.racingLineVisual.mesh);
      this.racingLineVisual.dispose();
      this.racingLineVisual = null;
    }
    const visual = new RacingLineVisual(this.aiSystem.racingLine);
    visual.setVisible(this.showRacingLine);
    this.racingLineVisual = visual;
    this.sceneManager.add(visual.mesh);
  }

  /**
   * Dynamically switch circuit preset, regenerate terrain/road, and respawn cars on grid.
   */
  private switchTrack(trackId: string): void {
    this.showLoading(`LOADING CIRCUIT: ${trackId.toUpperCase()}...`);

    // 1. Remove old track, debug renderer & environment from scene
    this.sceneManager.scene.remove(this.track.group);
    this.sceneManager.scene.remove(this.trackDebugRenderer.group);
    this.sceneManager.scene.remove(this.environmentManager.group);
    this.environmentManager.dispose();

    // 2. Remove AI from scene and physics
    for (const opp of this.aiSystem.opponents) {
      this.sceneManager.scene.remove(opp.vehicle.group);
    }
    this.physicsWorld.clearAIVehicles();
    this.aiSystem.dispose();

    // 3. Load new track
    this.track = this.trackManager.loadTrack(trackId);
    this.track.setWetness(this.weatherManager.activeProfile.roadWetness);
    this.sceneManager.add(this.track.group);

    // 4. Rebind debug renderer
    this.trackDebugRenderer.dispose();
    this.trackDebugRenderer = new TrackDebugRenderer(this.track);
    this.sceneManager.add(this.trackDebugRenderer.group);

    // 5. Recreate environment manager for new track
    const newBiome = this.track.definition.environmentPreset === 'desert' ? BiomeType.DESERT_CANYON :
                     this.track.definition.environmentPreset === 'coastal' ? BiomeType.COASTAL :
                     BiomeType.ALPINE_FOREST;
    this.environmentManager = new EnvironmentManager(
      this.track.sampler,
      this.track.terrain,
      newBiome,
      this.track.definition.seed
    );
    this.sceneManager.add(this.environmentManager.group);

    // 6. Update PhysicsWorld with new track
    this.physicsWorld.setTrack(this.track);

    // 7. Reset player vehicle to new track grid slot
    const playerSlot = this.track.startGrid.getPlayerSlot();
    this.vehiclePhysics.setSpawn(playerSlot.position, playerSlot.heading);
    this.vehicle.syncWithPhysics(this.vehiclePhysics);
    this.cameraManager.resetToVehicle(this.vehiclePhysics.position, this.vehiclePhysics.heading);

    // 8. Rebind RaceManager to new track & clear stale AI participants
    this.raceManager.setTrack(this.track);
    this.timeAttack.setTrack(
      this.track.definition.id,
      this.track.sampler.totalLength,
      ProgressionManager.getInstance().getPersonalBest(this.track.definition.id)?.bestLap ?? 0
    );

    // 9. Rebuild AI System for new track (career tier + stage-matched AI grid)
    const aiCount = this.desiredAiCount;
    this.raceManager.config.aiCount = aiCount;
    const trackDifficulty = this.getEffectiveDifficulty(trackId);
    this.raceManager.config.difficulty = trackDifficulty;
    this.aiSystem = new AISystem(
      this.track,
      aiCount,
      trackDifficulty,
      this.raceManager.config.laps,
      getCareerCircuit(trackId)?.aiVehicles
    );
    this.aiSystem.spawnOnGrid(this.track.startGrid);
    this.aiSystem.registerWithPositionManager(this.raceManager.positionManager);

    for (const opp of this.aiSystem.opponents) {
      opp.physics.surfaceSystem.wetGripModifier = this.weatherManager.activeProfile.wetGripModifier;
      this.sceneManager.add(opp.vehicle.group);
      this.physicsWorld.addAIVehicle(opp.physics);
    }
    this.aiSystem.syncVisuals();
    this.rebuildRacingLineVisual();

    // 10. Reset race state & start countdown
    this.applyQualityProfile(this.qualityManager.currentProfile);
    this.tireEffects.clear();
    this.hud.reset();
    this.restartRace();

    requestAnimationFrame(() => {
      this.hideLoading();
    });
  }

  /**
   * Applies graphics fidelity parameters from QualityManager across rendering subsystems.
   */
  private applyQualityProfile(profile: QualityProfile): void {
    if (this.renderer) {
      this.renderer.setMaxPixelRatio(profile.maxPixelRatio);
      this.renderer.setShadowsEnabled(profile.shadowsEnabled);
    }

    if (this.sceneManager?.lighting) {
      this.sceneManager.lighting.applyQualityProfile(
        profile.shadowsEnabled,
        profile.shadowMapResolution,
        profile.shadowDistance
      );
    }

    if (this.environmentManager) {
      this.environmentManager.setLODScale(profile.lodScale);
    }

    if (this.rainSystem && this.weatherManager) {
      const activeIntensity = this.weatherManager.activeProfile.rainIntensity;
      this.rainSystem.setIntensity(
        activeIntensity,
        Math.round(activeIntensity * profile.rainParticles)
      );
    }
  }

  /**
   * Applies interpolated atmospheric, lighting, and surface properties from WeatherManager.
   */
  private applyWeatherProfile(profile: WeatherProfile): void {
    if (!this.sceneManager || !this.track) return;

    this.sceneManager.sky.setSkyColors(
      profile.skyTopColor,
      profile.skyMidColor,
      profile.skyBottomColor,
      profile.cloudiness,
      profile.sunColor
    );
    this.sceneManager.atmosphere.setAtmosphere(
      profile.fogColor,
      profile.fogNear,
      profile.fogFar
    );
    this.sceneManager.lighting.setLighting(
      profile.sunColor,
      profile.sunIntensity,
      profile.skyColor,
      profile.groundColor,
      profile.ambientIntensity
    );
    this.track.setWetness(profile.roadWetness);

    if (this.vehiclePhysics) {
      this.vehiclePhysics.surfaceSystem.wetGripModifier = profile.wetGripModifier;
    }
    if (this.aiSystem && this.aiSystem.opponents) {
      for (const opp of this.aiSystem.opponents) {
        opp.physics.surfaceSystem.wetGripModifier = profile.wetGripModifier;
      }
    }

    this.rainSystem.setIntensity(profile.rainIntensity, profile.rainParticleCount);
  }

  private onWindowResize(): void {
    this.renderer.resize();
    this.cameraManager.resize();
  }

  public destroy(): void {
    window.removeEventListener('resize', this.boundResize);
    document.removeEventListener('visibilitychange', this.boundVisibilityChange);
    window.removeEventListener('blur', this.boundWindowBlur);
    this.reducedMotionMediaQuery?.removeEventListener?.('change', this.boundReducedMotionChange);
    this.pauseOverlay?.hide();
    this.gameLoop.stop();
    this.inputManager.destroy();
    this.renderer.destroy();
    this.rainSystem.dispose();
    this.tireSpraySystem.dispose();
    this.tireEffects.dispose();
    this.sceneManager.scene.remove(this.timeAttack.container);
    this.timeAttack.dispose();
    this.environmentManager.dispose();
    this.assetManager.dispose();
    if (this.racingLineVisual) {
      this.sceneManager.scene.remove(this.racingLineVisual.mesh);
      this.racingLineVisual.dispose();
      this.racingLineVisual = null;
    }
    this.aiSystem.dispose();
    this.garageManager.dispose();
    this.trackSelectionModal.close();
    this.resultsModal.hide();
    this.replayUI.hide();
    this.audioManager.dispose();
  }

  public startReplay(): void {
    const replayData = this.replayRecorder.getRecordedData();
    if (!replayData) return;
    this.resultsModal.hide();
    this.hud.setVisible(false);
    this.isReplayMode = true;
    this.replayPlayer.load(replayData);
    this.replayUI.show(this.replayPlayer);
  }

  public exitReplay(): void {
    this.isReplayMode = false;
    this.replayPlayer.stop();
    this.replayUI.hide();
    this.hud.setVisible(true);
    if (this.raceManager.state === RaceState.FINISHED || this.raceManager.state === RaceState.RESULTS) {
      this.showCurrentResults();
    }
  }

  private showLoading(text?: string): void {
    if (this.loadingOverlayEl) {
      const textEl = document.getElementById('loading-text');
      if (textEl && text) textEl.textContent = text;
      this.loadingOverlayEl.style.display = 'flex';
    }
  }

  private hideLoading(): void {
    if (this.loadingOverlayEl) {
      this.loadingOverlayEl.style.display = 'none';
    }
  }

  public openGarage(): void {
    if (this.settingsModal.visible) {
      this.settingsModal.hide();
    }
    if (this.pauseOverlay.visible) {
      this.pauseOverlay.hide();
    }
    this.audioManager.playWorkshopMusic();
    this.garageManager.open();
  }

  public toggleGarage(): void {
    if (this.garageManager.isOpen) {
      this.audioManager.stopWorkshopMusic();
      this.garageManager.close();
    } else {
      this.openGarage();
    }
  }

  public openTrackSelector(): void {
    this.trackSelectorReturnToGarage = this.garageManager.isOpen;
    if (this.garageManager.isOpen) {
      this.audioManager.stopWorkshopMusic();
      this.garageManager.close();
    }
    if (this.settingsModal.visible) {
      this.settingsModal.hide();
    }
    if (this.pauseOverlay.visible) {
      this.pauseOverlay.hide();
    }
    this.trackSelectionModal.open(this.track.definition.id, this.raceMode);
  }

  public closeTrackSelector(): void {
    this.trackSelectionModal.close();
  }

  public toggleTrackSelector(): void {
    if (this.trackSelectionModal.visible) {
      this.closeTrackSelector();
    } else {
      this.openTrackSelector();
    }
  }

  public applyPlayerVehicle(def: VehicleDefinition, cust: VehicleCustomization): void {
    this.vehiclePhysics.setConfig(def.config);
    this.vehiclePhysics.drivetrain.onShift = (_fromGear, _toGear, isUpshift) => {
      this.audioManager.triggerGearShift(isUpshift);
    };
    this.vehicle.setDefinition(def, cust);
    this.timeAttack?.createGhost(def, cust);
    this.cameraManager.resetToVehicle(this.vehiclePhysics.position, this.vehiclePhysics.heading);
    this.audioManager.setVehicleProfile(def.id);
  }
}
