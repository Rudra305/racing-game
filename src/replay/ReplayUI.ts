import { ReplayPlayer } from './ReplayPlayer';
import { ReplayCameraMode } from './ReplayTypes';
import { RaceTimer } from '../game/race/RaceTimer';

export interface ReplayUIEvents {
  onExit: () => void;
}

export class ReplayUI {
  private container: HTMLElement | null = null;
  private player: ReplayPlayer | null = null;
  private events: ReplayUIEvents;
  private isVisible: boolean = false;
  private isDraggingScrubber: boolean = false;

  // Cached DOM elements
  private playBtn!: HTMLButtonElement;
  private restartBtn!: HTMLButtonElement;
  private scrubber!: HTMLInputElement;
  private timeDisplay!: HTMLElement;
  private cameraBtn!: HTMLButtonElement;
  private speedBtns: HTMLButtonElement[] = [];

  constructor(events: ReplayUIEvents) {
    this.events = events;
    this.createDOM();
  }

  private createDOM(): void {
    const existing = document.getElementById('replay-ui-container');
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.id = 'replay-ui-container';
    root.style.cssText = `
      position: absolute;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%);
      width: 780px;
      max-width: 94vw;
      background: rgba(13, 17, 23, 0.88);
      backdrop-filter: blur(16px);
      border: 1px solid rgba(88, 166, 255, 0.35);
      border-radius: 12px;
      padding: 14px 20px;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.75);
      z-index: 180;
      display: none;
      flex-direction: column;
      gap: 10px;
      color: #f0f6fc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
      user-select: none;
    `;

    root.innerHTML = `
      <!-- Top Row: Scrubber & Time -->
      <div style="display: flex; align-items: center; gap: 14px; width: 100%;">
        <span style="font-size: 11px; font-weight: 800; color: #58a6ff; letter-spacing: 0.1em;">REPLAY</span>
        <input type="range" id="replay-scrubber" min="0" max="100" step="0.1" value="0" style="
          flex: 1;
          accent-color: #58a6ff;
          cursor: pointer;
          height: 6px;
        " />
        <span id="replay-time-display" style="font-size: 12px; font-family: monospace; color: #c9d1d9; min-width: 90px; text-align: right;">
          00:00.0 / 00:00.0
        </span>
      </div>

      <!-- Bottom Row: Controls & Cameras -->
      <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
        <!-- Left: Playback controls -->
        <div style="display: flex; align-items: center; gap: 8px;">
          <button id="btn-replay-play" style="
            background: #1f6feb;
            border: none;
            color: #fff;
            padding: 6px 14px;
            border-radius: 6px;
            font-size: 13px;
            font-weight: 800;
            cursor: pointer;
            transition: background 0.15s;
          ">
            ⏸ PAUSE
          </button>
          <button id="btn-replay-restart" style="
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.15);
            color: #c9d1d9;
            padding: 6px 10px;
            border-radius: 6px;
            font-size: 12px;
            cursor: pointer;
          " title="Restart Replay">
            ⏮
          </button>

          <!-- Speed options -->
          <div style="display: flex; border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 6px; overflow: hidden; margin-left: 6px;">
            <button class="replay-speed-btn" data-speed="0.5" style="background: none; border: none; color: #8b949e; padding: 5px 8px; font-size: 11px; cursor: pointer;">0.5x</button>
            <button class="replay-speed-btn active" data-speed="1.0" style="background: rgba(88, 166, 255, 0.2); border: none; color: #58a6ff; padding: 5px 8px; font-size: 11px; font-weight: 700; cursor: pointer;">1.0x</button>
            <button class="replay-speed-btn" data-speed="2.0" style="background: none; border: none; color: #8b949e; padding: 5px 8px; font-size: 11px; cursor: pointer;">2.0x</button>
          </div>
        </div>

        <!-- Center: Camera Mode -->
        <div>
          <button id="btn-replay-camera" style="
            background: rgba(88, 166, 255, 0.12);
            border: 1px solid rgba(88, 166, 255, 0.4);
            color: #58a6ff;
            padding: 6px 14px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 700;
            cursor: pointer;
            letter-spacing: 0.04em;
          ">
            🎥 TV BROADCAST (C)
          </button>
        </div>

        <!-- Right: Exit -->
        <div>
          <button id="btn-replay-exit" style="
            background: rgba(248, 81, 73, 0.15);
            border: 1px solid rgba(248, 81, 73, 0.4);
            color: #f85149;
            padding: 6px 14px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 700;
            cursor: pointer;
          ">
            ✕ EXIT REPLAY
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(root);
    this.container = root;

    // Cache
    this.playBtn = root.querySelector('#btn-replay-play') as HTMLButtonElement;
    this.restartBtn = root.querySelector('#btn-replay-restart') as HTMLButtonElement;
    this.scrubber = root.querySelector('#replay-scrubber') as HTMLInputElement;
    this.timeDisplay = root.querySelector('#replay-time-display') as HTMLElement;
    this.cameraBtn = root.querySelector('#btn-replay-camera') as HTMLButtonElement;
    this.speedBtns = Array.from(root.querySelectorAll('.replay-speed-btn')) as HTMLButtonElement[];

    this.bindEvents();
  }

  private bindEvents(): void {
    if (!this.container) return;

    this.playBtn.addEventListener('click', () => {
      if (this.player) {
        const isPlaying = this.player.togglePlay();
        this.playBtn.textContent = isPlaying ? '⏸ PAUSE' : '▶ PLAY';
      }
    });

    this.restartBtn.addEventListener('click', () => {
      if (this.player) {
        this.player.restart();
        this.playBtn.textContent = '⏸ PAUSE';
      }
    });

    this.scrubber.addEventListener('input', () => {
      this.isDraggingScrubber = true;
      if (this.player && this.player.duration > 0) {
        const ratio = parseFloat(this.scrubber.value) / 100.0;
        this.player.seek(ratio * this.player.duration);
      }
    });

    this.scrubber.addEventListener('change', () => {
      this.isDraggingScrubber = false;
    });

    this.cameraBtn.addEventListener('click', () => {
      this.cycleCamera();
    });

    this.speedBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const spd = parseFloat(btn.dataset.speed || '1.0');
        if (this.player) {
          this.player.setSpeed(spd);
        }
        this.speedBtns.forEach(b => {
          b.style.background = 'none';
          b.style.color = '#8b949e';
          b.classList.remove('active');
        });
        btn.style.background = 'rgba(88, 166, 255, 0.2)';
        btn.style.color = '#58a6ff';
        btn.classList.add('active');
      });
    });

    this.container.querySelector('#btn-replay-exit')?.addEventListener('click', () => {
      this.events.onExit();
    });
  }

  public cycleCamera(): void {
    if (!this.player) return;
    const modes: ReplayCameraMode[] = ['TV', 'CHASE', 'HOOD'];
    const curIdx = modes.indexOf(this.player.cameraMode);
    const nextMode = modes[(curIdx + 1) % modes.length];
    this.player.setCameraMode(nextMode);

    if (this.cameraBtn) {
      if (nextMode === 'TV') this.cameraBtn.textContent = '🎥 TV BROADCAST (C)';
      else if (nextMode === 'CHASE') this.cameraBtn.textContent = '🎥 CHASE CAM (C)';
      else this.cameraBtn.textContent = '🎥 HOOD CAM (C)';
    }
  }

  public show(player: ReplayPlayer): void {
    this.player = player;
    this.isVisible = true;
    if (this.container) {
      this.container.style.display = 'flex';
      this.playBtn.textContent = '⏸ PAUSE';
      if (this.player.cameraMode === 'TV') this.cameraBtn.textContent = '🎥 TV BROADCAST (C)';
      else if (this.player.cameraMode === 'CHASE') this.cameraBtn.textContent = '🎥 CHASE CAM (C)';
      else this.cameraBtn.textContent = '🎥 HOOD CAM (C)';
    }
  }

  public hide(): void {
    this.isVisible = false;
    if (this.container) {
      this.container.style.display = 'none';
    }
    this.player = null;
  }

  public get visible(): boolean {
    return this.isVisible;
  }

  public update(): void {
    if (!this.isVisible || !this.player) return;

    if (!this.isDraggingScrubber && this.scrubber) {
      this.scrubber.value = (this.player.progress * 100).toFixed(1);
    }

    if (this.timeDisplay) {
      const curStr = RaceTimer.formatTime(this.player.currentTime);
      const totStr = RaceTimer.formatTime(this.player.duration);
      this.timeDisplay.textContent = `${curStr} / ${totStr}`;
    }

    if (this.playBtn && !this.player.isPlaying && this.player.progress >= 1.0) {
      this.playBtn.textContent = '▶ PLAY';
    }
  }
}
