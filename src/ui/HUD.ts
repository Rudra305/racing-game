import { VehiclePhysics, VehicleTelemetry } from '../physics/VehiclePhysics';
import { SurfaceType } from '../physics/SurfaceSystem';
import { RaceManager } from '../game/race/RaceManager';
import { RaceState } from '../game/race/RaceState';
import { RaceTimer } from '../game/race/RaceTimer';

export class HUD {
  // DOM Elements - Gauges
  private speedEl: HTMLElement | null;
  private gearEl: HTMLElement | null;
  private rpmBarEl: HTMLElement | null;
  private rpmTextEl: HTMLElement | null;
  private surfaceEl: HTMLElement | null;
  private driftIndicatorEl: HTMLElement | null;
  private driftDegEl: HTMLElement | null;

  // DOM Elements - Race & Position
  private positionEl: HTMLElement | null;
  private posStatusEl: HTMLElement | null;
  private lapEl: HTMLElement | null;
  private lapStatusEl: HTMLElement | null;
  private currentTimeEl: HTMLElement | null;
  private bestTimeEl: HTMLElement | null;
  private deltaEl: HTMLElement | null;
  private positionLabelEl: HTMLElement | null;
  private lapLabelEl: HTMLElement | null;
  private announcementEl: HTMLElement | null;

  // Time Attack live delta input (set by Game each frame)
  private prevDeltaKey: string = '';
  private prevModeKey: string = '';

  // Cache values to avoid layout thrashing
  private prevSpeed: number = -1;
  private prevGear: string = '';
  private prevRpmBarWidth: string = '';
  private prevSurface: SurfaceType | '' = '';
  private prevDrifting: boolean = false;
  private prevDriftDeg: number = -1;

  private prevPosText: string = '';
  private prevPosStatusText: string = '';
  private prevLapText: string = '';
  private prevLapStatusText: string = '';
  private prevCurrentTimeText: string = '';
  private prevBestTimeText: string = '';
  private prevAnnouncementText: string = '';

  // Throttling timer for 12.5 Hz DOM updates on text telemetry
  private textUpdateTimer: number = 0;
  private readonly textUpdateInterval: number = 0.08;

  constructor() {
    this.speedEl = document.getElementById('hud-speed');
    this.gearEl = document.getElementById('hud-gear');
    this.rpmBarEl = document.getElementById('hud-rpm-bar');
    this.rpmTextEl = document.getElementById('hud-rpm-text');
    this.surfaceEl = document.getElementById('hud-surface');
    this.driftIndicatorEl = document.getElementById('drift-indicator');
    this.driftDegEl = document.getElementById('hud-drift-deg');

    this.positionEl = document.getElementById('hud-position');
    this.posStatusEl = document.getElementById('hud-pos-status');
    this.lapEl = document.getElementById('hud-lap');
    this.lapStatusEl = document.getElementById('hud-lap-status');
    this.currentTimeEl = document.getElementById('hud-current-time');
    this.bestTimeEl = document.getElementById('hud-best-time');
    this.deltaEl = document.getElementById('hud-delta');
    this.positionLabelEl = document.getElementById('hud-position-label');
    this.lapLabelEl = document.getElementById('hud-lap-label');
    this.announcementEl = document.getElementById('announcement-text');
  }

  public setVisible(visible: boolean): void {
    const el = document.getElementById('hud');
    if (el) {
      el.style.display = visible ? 'flex' : 'none';
    }
  }

  public onGarageButtonClick(callback: () => void): void {
    const btn = document.getElementById('btn-open-garage');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        callback();
      });
    }
  }

  public onSettingsButtonClick(callback: () => void): void {
    const btn = document.getElementById('btn-open-settings');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        callback();
      });
    }
  }

  public onAudioButtonClick(callback: () => void): void {
    const btn = document.getElementById('btn-toggle-audio');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        callback();
      });
    }
  }

  public updateAudioButton(isMuted: boolean): void {
    const btn = document.getElementById('btn-toggle-audio');
    if (btn) {
      btn.textContent = isMuted ? '🔇 MUTED (M)' : '🔊 AUDIO (M)';
      btn.style.color = isMuted ? '#f85149' : '#58a6ff';
      btn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
    }
  }

  /** Announces short status messages to assistive technology via the dedicated live region. */
  public announce(message: string): void {
    const el = document.getElementById('sr-announcer');
    if (!el) return;
    el.textContent = '';
    // A microtask lets repeated identical announcements be re-announced reliably.
    queueMicrotask(() => {
      el.textContent = message;
    });
  }

  public onRestartButtonClick(callback: () => void): void {
    const btn = document.getElementById('btn-restart-race');
    if (btn) {
      btn.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        this.hideResults();
        callback();
      });
    }
  }

  public hideResults(): void {
    const el = document.getElementById('race-results-overlay');
    if (el) {
      el.style.display = 'none';
    }
  }

  public reset(): void {
    this.hideResults();
    this.prevPosText = '';
    this.prevPosStatusText = '';
    this.prevLapText = '';
    this.prevLapStatusText = '';
    this.prevCurrentTimeText = '';
    this.prevBestTimeText = '';
    this.prevAnnouncementText = '';
    this.prevDeltaKey = '';
    this.prevModeKey = '';
    this.textUpdateTimer = this.textUpdateInterval;
  }

  /**
   * Updates HUD telemetry without forcing DOM layout reflows.
   * High-frequency gauges (speed, rpm, drift) update per frame.
   * Lower-frequency text (position, lap, times) throttled to ~12.5 Hz.
   */
  public update(
    dt: number,
    raceManager: RaceManager,
    vehiclePhysics: VehiclePhysics,
    totalCheckpoints: number,
    timeAttack?: { delta: number | null; referenceBest: number }
  ): void {
    const telem: VehicleTelemetry = vehiclePhysics.telemetry;

    // 1. Digital Speedometer (Per Frame)
    const speed = telem.speedKmH;
    if (speed !== this.prevSpeed && this.speedEl) {
      this.speedEl.textContent = speed.toString().padStart(3, '0');
      this.prevSpeed = speed;
    }

    // 2. Gear Display
    if (telem.gear !== this.prevGear && this.gearEl) {
      this.gearEl.textContent = telem.gear;
      this.prevGear = telem.gear;
    }

    // 3. Tachometer / RPM Bar
    const rpmRatio = Math.max(0, Math.min(1.0, telem.rpmRatio));
    const barWidth = `${Math.round(rpmRatio * 100)}%`;
    if (barWidth !== this.prevRpmBarWidth && this.rpmBarEl) {
      this.rpmBarEl.style.width = barWidth;
      this.prevRpmBarWidth = barWidth;
    }
    if (this.rpmTextEl) {
      this.rpmTextEl.textContent = `${telem.rpm.toLocaleString()} RPM`;
    }

    // 4. Surface Badge
    if (telem.surface !== this.prevSurface && this.surfaceEl) {
      this.surfaceEl.textContent = telem.surface;
      if (telem.surface === SurfaceType.ASPHALT) {
        this.surfaceEl.style.color = '#8b949e';
        this.surfaceEl.style.borderColor = 'rgba(255, 255, 255, 0.2)';
      } else if (telem.surface === SurfaceType.KERB) {
        this.surfaceEl.style.color = '#f0883e';
        this.surfaceEl.style.borderColor = '#f0883e';
      } else if (telem.surface === SurfaceType.GRASS) {
        this.surfaceEl.style.color = '#7ee787';
        this.surfaceEl.style.borderColor = '#2ea043';
      }
      this.prevSurface = telem.surface;
    }

    // 5. Drift Indicator
    if (telem.isDrifting !== this.prevDrifting && this.driftIndicatorEl) {
      this.driftIndicatorEl.style.display = telem.isDrifting ? 'block' : 'none';
      this.prevDrifting = telem.isDrifting;
    }
    if (telem.isDrifting && this.driftDegEl) {
      const roundedAngle = Math.round(telem.driftAngle);
      if (roundedAngle !== this.prevDriftDeg) {
        this.driftDegEl.textContent = roundedAngle.toString();
        this.prevDriftDeg = roundedAngle;
      }
    }

    // 6. Announcement Overlay (3... 2... 1... GO! / FINISH)
    const announcementText = raceManager.countdownText;
    if (announcementText !== this.prevAnnouncementText && this.announcementEl) {
      this.announcementEl.textContent = announcementText;
      this.prevAnnouncementText = announcementText;

      if (announcementText) {
        this.announcementEl.style.display = 'block';
        this.announcementEl.style.transform = 'scale(1.25)';
        setTimeout(() => {
          if (this.announcementEl) this.announcementEl.style.transform = 'scale(1.0)';
        }, 80);
      } else {
        this.announcementEl.style.display = 'none';
      }
    }

    // 7. Throttled Text Updates (Positions, Lap, Timers, Gap) ~12.5 Hz
    this.textUpdateTimer += dt;
    if (this.textUpdateTimer >= this.textUpdateInterval) {
      this.textUpdateTimer = 0;
      this.updateThrottledText(raceManager, totalCheckpoints, timeAttack);
    }
  }

  private updateThrottledText(
    raceManager: RaceManager,
    totalCheckpoints: number,
    timeAttack?: { delta: number | null; referenceBest: number }
  ): void {
    const isTimeAttack = raceManager.config.mode === 'TIME_ATTACK';

    // Swap the top-left panel between race position and Time Attack mode
    const modeKey = isTimeAttack ? 'TA' : 'RACE';
    if (modeKey !== this.prevModeKey) {
      this.prevModeKey = modeKey;
      if (this.positionLabelEl) this.positionLabelEl.textContent = isTimeAttack ? 'Mode' : 'Position';
      if (this.lapLabelEl) this.lapLabelEl.textContent = 'Lap';
      this.prevPosText = '';
      this.prevPosStatusText = '';
      this.prevDeltaKey = '';
    }

    const totalParticipants = raceManager.positionManager.standings.length || 1;
    const playerStanding = raceManager.positionManager.getParticipant('player');
    const playerPos = playerStanding ? playerStanding.position : 1;

    // Position (or Time Attack mode) Display
    let posText: string;
    let statusText: string;
    if (isTimeAttack) {
      posText = '<span style="font-size: 18px; letter-spacing: 0.04em;">TIME ATTACK</span>';
      const refBest = timeAttack?.referenceBest ?? 0;
      statusText = refBest > 0 ? `TARGET ${RaceTimer.formatTime(refBest)}` : 'SET A BASELINE LAP';
    } else {
      posText = `P${playerPos} <span style="font-size: 16px; color: #8b949e;">/ ${totalParticipants}</span>`;
      statusText = 'LEADER';
      if (playerPos > 1) {
        const leader = raceManager.positionManager.standings[0];
        if (leader && playerStanding) {
          const distDiff = Math.max(0, leader.totalProgress - playerStanding.totalProgress);
          statusText = `-${distDiff.toFixed(0)}m`;
        }
      }
    }
    if (posText !== this.prevPosText && this.positionEl) {
      this.positionEl.innerHTML = posText;
      this.prevPosText = posText;
    }
    if (statusText !== this.prevPosStatusText && this.posStatusEl) {
      this.posStatusEl.textContent = statusText;
      this.prevPosStatusText = statusText;
    }

    // Live delta to the ghost lap (green = faster, red = slower)
    if (this.deltaEl) {
      let deltaText = '';
      let deltaColor = '#c9d1d9';
      const delta = isTimeAttack ? (timeAttack?.delta ?? null) : null;
      if (delta !== null) {
        const absText = Math.abs(delta).toFixed(3);
        deltaText = delta < -0.0005 ? `−${absText}` : `+${absText}`;
        deltaColor = delta < -0.0005 ? '#3fb950' : delta > 0.0005 ? '#f85149' : '#c9d1d9';
      }
      const deltaKey = `${deltaText}|${deltaColor}`;
      if (deltaKey !== this.prevDeltaKey) {
        this.prevDeltaKey = deltaKey;
        this.deltaEl.textContent = deltaText;
        this.deltaEl.style.color = deltaColor;
        this.deltaEl.style.display = deltaText ? 'block' : 'none';
      }
    }

    // Lap Display
    const lapNum = Math.min(raceManager.config.laps, raceManager.playerLapManager.currentLap);
    const lapText = `${lapNum} / ${raceManager.config.laps}`;
    if (lapText !== this.prevLapText && this.lapEl) {
      this.lapEl.textContent = lapText;
      this.prevLapText = lapText;
    }

    // Checkpoint Status
    const cpText = `CHECKPOINT ${raceManager.playerCheckpointManager.currentCheckpoint} / ${totalCheckpoints}`;
    if (cpText !== this.prevLapStatusText && this.lapStatusEl) {
      this.lapStatusEl.textContent = cpText;
      this.prevLapStatusText = cpText;
    }

    // Current Lap / Race Time
    let currentFormatted = RaceTimer.formatTime(raceManager.timer.currentLapTime);
    if (raceManager.state === RaceState.COUNTDOWN || raceManager.state === RaceState.GRID) {
      currentFormatted = '00:00.000';
    }
    if (currentFormatted !== this.prevCurrentTimeText && this.currentTimeEl) {
      this.currentTimeEl.textContent = currentFormatted;
      this.prevCurrentTimeText = currentFormatted;
    }

    // Best Lap
    const bestTime = raceManager.playerLapManager.bestLapTime;
    const bestFormatted = bestTime > 0
      ? `BEST: ${RaceTimer.formatTime(bestTime)}`
      : 'BEST: --:--.---';
    if (bestFormatted !== this.prevBestTimeText && this.bestTimeEl) {
      this.bestTimeEl.textContent = bestFormatted;
      this.prevBestTimeText = bestFormatted;
    }
  }
}
