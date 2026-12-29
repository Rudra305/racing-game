import { RaceResults } from '../game/race/RaceResults';
import { ProgressionManager } from '../progression/ProgressionManager';
import { RaceRewardResult } from '../progression/ProgressionTypes';
import { AIDifficultyLevel } from '../game/race/RaceConfig';
import { VehicleRegistry } from '../vehicles/VehicleRegistry';
import { TrackManager } from '../tracks/TrackManager';
import { ModalFocusTrap } from './ModalFocus';

export interface ResultsModalCallbacks {
  onRaceAgain: () => void;
  onWatchReplay: () => void;
  onSelectTrack: () => void;
  onOpenGarage: () => void;
}

export class ResultsModal {
  private overlay: HTMLElement;
  private callbacks: ResultsModalCallbacks;
  private isVisible: boolean = false;
  private focusTrap = new ModalFocusTrap();

  constructor(overlay: HTMLElement, callbacks: ResultsModalCallbacks) {
    this.overlay = overlay;
    this.callbacks = callbacks;
  }

  public show(params: {
    results: RaceResults;
    trackId: string;
    vehicleId: string;
    difficulty: AIDifficultyLevel;
    weather: string;
    totalLaps: number;
    wallCollisions?: number;
    trackDistanceMeters?: number;
    hasReplay: boolean;
  }): void {
    const {
      results,
      trackId,
      vehicleId,
      difficulty,
      weather,
      totalLaps,
      wallCollisions = 0,
      trackDistanceMeters = 3000,
      hasReplay
    } = params;

    const progression = ProgressionManager.getInstance();
    const playerResult = results.results.find(r => r.isPlayer);
    const playerPos = playerResult ? playerResult.position : 1;
    const playerTotalTime = playerResult ? playerResult.totalTime : 0;
    const playerBestLap = playerResult ? playerResult.bestLapTime : 0;

    // Evaluate progression rewards & statistics
    const reward: RaceRewardResult = progression.evaluateRaceRewards({
      finishingPosition: playerPos,
      totalLaps,
      totalTime: playerTotalTime,
      bestLapTime: playerBestLap,
      trackId,
      vehicleId,
      difficulty,
      wallCollisions,
      trackDistanceMeters
    });

    const progData = progression.getData();
    const nextXp = progression.getRequiredXpForNextLevel(progData.playerLevel);
    const xpPercent = Math.min(100, Math.round((progData.xp / nextXp) * 100));

    const vehicleDef = VehicleRegistry.get(vehicleId);
    const vehicleName = vehicleDef ? vehicleDef.name : 'Apex GT-R';

    const trackDef = TrackManager.getAvailableTracks().find(t => t.id === trackId);
    const trackName = trackDef ? trackDef.name : 'Alpine Test Circuit';

    // Headline styling
    let medalEmoji = '🏁';
    let headlineColor = '#c9d1d9';
    let headlineText = `FINISHED — POSITION P${playerPos}`;
    if (playerPos === 1) {
      medalEmoji = '🏆';
      headlineColor = '#7ee787';
      headlineText = 'VICTORY! — 1ST PLACE';
    } else if (playerPos === 2) {
      medalEmoji = '🥈';
      headlineColor = '#58a6ff';
      headlineText = '2ND PLACE PODIUM';
    } else if (playerPos === 3) {
      medalEmoji = '🥉';
      headlineColor = '#f0883e';
      headlineText = '3RD PLACE PODIUM';
    }

    // Build Results Rows
    let rowsHtml = '';
    for (const res of results.results) {
      const isPlayer = res.isPlayer;
      const rowStyle = isPlayer
        ? 'background: rgba(31, 111, 235, 0.22); font-weight: bold; color: #58a6ff;'
        : 'color: #c9d1d9;';
      const posBadge = res.position === 1 ? '🥇' : res.position === 2 ? '🥈' : res.position === 3 ? '🥉' : `P${res.position}`;

      rowsHtml += `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.06); ${rowStyle}">
          <td style="padding: 9px 8px;">${posBadge}</td>
          <td style="padding: 9px 8px;">${res.name} ${isPlayer ? '<span style="font-size: 10px; background: #1f6feb; color: #fff; padding: 1px 5px; border-radius: 3px; margin-left: 4px;">YOU</span>' : ''}</td>
          <td style="padding: 9px 8px; text-align: right;">${res.formattedBestLap}</td>
          <td style="padding: 9px 8px; text-align: right;">${res.formattedTotalTime}</td>
          <td style="padding: 9px 8px; text-align: right;">${res.gap}</td>
        </tr>
      `;
    }

    // Milestone Unlock Badges
    let unlockNotifsHtml = '';
    if (reward.completedCircuit) {
      unlockNotifsHtml += `
        <div style="background: rgba(46, 160, 67, 0.2); border: 1px solid #2ea043; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; align-items: center; justify-content: center; gap: 8px; color: #7ee787; font-weight: 800; font-size: 13px;">
          <span>CIRCUIT COMPLETED — AI DIFFICULTY RISES FOR THE NEXT RACE</span>
        </div>
      `;
    }
    if (reward.leveledUp) {
      unlockNotifsHtml += `
        <div style="background: rgba(210, 153, 34, 0.2); border: 1px solid #d29922; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; align-items: center; justify-content: center; gap: 8px; color: #f1e05a; font-weight: 800; font-size: 14px;">
          <span>⭐ LEVEL UP! REACHED LEVEL ${reward.newLevel}!</span>
        </div>
      `;
    }

    if (reward.newUnlockedVehicles.length > 0) {
      const names = reward.newUnlockedVehicles.map(id => VehicleRegistry.get(id)?.name || id).join(', ');
      unlockNotifsHtml += `
        <div style="background: rgba(56, 139, 253, 0.18); border: 1px solid #388bfd; border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; font-size: 12px; color: #79c0ff; font-weight: 700;">
          🔓 NEW VEHICLE UNLOCKED: ${names}
        </div>
      `;
    }

    if (reward.newUnlockedTracks.length > 0) {
      unlockNotifsHtml += `
        <div style="background: rgba(46, 160, 67, 0.18); border: 1px solid #2ea043; border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; font-size: 12px; color: #7ee787; font-weight: 700;">
          🏁 NEW CIRCUIT UNLOCKED: Ready in Track Directory!
        </div>
      `;
    }

    // Personal best banners
    let pbBannerHtml = '';
    if (reward.isNewPersonalBestRace) {
      pbBannerHtml += `
        <span style="background: rgba(240, 136, 62, 0.2); border: 1px solid #f0883e; color: #ffab70; font-size: 11px; padding: 3px 8px; border-radius: 4px; font-weight: 800; letter-spacing: 0.05em;">
          ★ NEW TRACK RECORD!
        </span>
      `;
    }
    if (reward.isNewPersonalBestLap) {
      pbBannerHtml += `
        <span style="background: rgba(163, 113, 247, 0.2); border: 1px solid #a371f7; color: #d2a8ff; font-size: 11px; padding: 3px 8px; border-radius: 4px; font-weight: 800; letter-spacing: 0.05em;">
          ★ NEW BEST LAP!
        </span>
      `;
    }

    this.overlay.innerHTML = `
      <div role="dialog" aria-modal="true" aria-labelledby="results-title" style="
        background: #0f141c;
        border: 1px solid rgba(88, 166, 255, 0.35);
        border-radius: 14px;
        width: 680px;
        max-width: 94vw;
        max-height: 92vh;
        overflow-y: auto;
        padding: 28px 32px;
        box-shadow: 0 24px 72px rgba(0,0,0,0.85);
        color: #f0f6fc;
        text-align: center;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, monospace;
      ">
        <!-- Subheader Meta Info -->
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #8b949e;">
          <span>${trackName} • ${totalLaps} LAPS</span>
          <span>${difficulty} AI • ${weather}</span>
        </div>

        <h1 id="results-title" style="font-size: 28px; font-weight: 900; letter-spacing: -0.02em; margin-bottom: 12px; color: ${headlineColor}; display: flex; align-items: center; justify-content: center; gap: 10px;">
          <span>${medalEmoji}</span> ${headlineText}
        </h1>

        <!-- Personal best alerts -->
        ${pbBannerHtml ? `<div style="display: flex; justify-content: center; gap: 8px; margin-bottom: 16px;">${pbBannerHtml}</div>` : ''}

        <!-- Unlock / Level Up Alerts -->
        ${unlockNotifsHtml}

        <!-- Classification Table -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 13px; font-family: monospace;">
          <thead>
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.12); color: #8b949e; text-align: left;">
              <th style="padding: 7px 6px;">POS</th>
              <th style="padding: 7px 6px;">DRIVER</th>
              <th style="padding: 7px 6px; text-align: right;">BEST LAP</th>
              <th style="padding: 7px 6px; text-align: right;">TIME</th>
              <th style="padding: 7px 6px; text-align: right;">GAP</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        <!-- Progression & Rewards Card -->
        <div style="background: rgba(22, 27, 34, 0.7); border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; padding: 14px 18px; margin-bottom: 22px; text-align: left;">
          <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px;">
            <span style="font-size: 12px; font-weight: 800; color: #58a6ff; letter-spacing: 0.08em; text-transform: uppercase;">
              CAREER DRIVER REWARDS
            </span>
            <span style="font-size: 12px; color: #8b949e;">
              Vehicle: <strong style="color: #fff;">${vehicleName}</strong>
            </span>
          </div>

          <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 10px;">
            <div style="flex: 1; background: rgba(31, 111, 235, 0.12); border: 1px solid rgba(31, 111, 235, 0.3); border-radius: 6px; padding: 8px 12px;">
              <div style="font-size: 10px; color: #8b949e; text-transform: uppercase;">Experience Points</div>
              <div style="font-size: 18px; font-weight: 800; color: #79c0ff;">+${reward.xpEarned} XP</div>
            </div>
            <div style="flex: 1; background: rgba(210, 153, 34, 0.12); border: 1px solid rgba(210, 153, 34, 0.3); border-radius: 6px; padding: 8px 12px;">
              <div style="font-size: 10px; color: #8b949e; text-transform: uppercase;">Prize Credits</div>
              <div style="font-size: 18px; font-weight: 800; color: #f1e05a;">+${reward.creditsEarned} CR</div>
            </div>
            ${reward.cleanRaceBonus ? `
              <div style="background: rgba(46, 160, 67, 0.12); border: 1px solid rgba(46, 160, 67, 0.3); border-radius: 6px; padding: 8px 12px;">
                <div style="font-size: 10px; color: #8b949e; text-transform: uppercase;">Clean Driving</div>
                <div style="font-size: 13px; font-weight: 800; color: #7ee787;">✓ CLEAN BONUS</div>
              </div>
            ` : ''}
          </div>

          <!-- Level Progress Bar -->
          <div>
            <div style="display: flex; justify-content: space-between; font-size: 11px; color: #8b949e; margin-bottom: 4px;">
              <span>DRIVER LEVEL <strong>${progData.playerLevel}</strong></span>
              <span>${progData.xp} / ${nextXp} XP (${xpPercent}%)</span>
            </div>
            <div style="width: 100%; height: 6px; background: rgba(255,255,255,0.08); border-radius: 3px; overflow: hidden;">
              <div style="width: ${xpPercent}%; height: 100%; background: linear-gradient(90deg, #1f6feb, #58a6ff); border-radius: 3px;"></div>
            </div>
          </div>
        </div>

        <!-- Action Navigation Buttons -->
        <div style="display: flex; justify-content: center; gap: 10px; flex-wrap: wrap;">
          <button id="btn-results-restart" style="
            background: #1f6feb;
            border: none;
            color: #ffffff;
            padding: 10px 20px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 800;
            cursor: pointer;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            transition: background 0.15s;
          ">
            🔄 Race Again
          </button>

          ${hasReplay ? `
            <button id="btn-results-replay" style="
              background: rgba(163, 113, 247, 0.2);
              border: 1px solid rgba(163, 113, 247, 0.5);
              color: #d2a8ff;
              padding: 10px 20px;
              border-radius: 6px;
              font-size: 12px;
              font-weight: 800;
              cursor: pointer;
              text-transform: uppercase;
              letter-spacing: 0.06em;
              transition: all 0.15s;
            ">
              🎬 Watch Replay
            </button>
          ` : ''}

          <button id="btn-results-track" style="
            background: rgba(88, 166, 255, 0.15);
            border: 1px solid rgba(88, 166, 255, 0.4);
            color: #58a6ff;
            padding: 10px 18px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 800;
            cursor: pointer;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            transition: all 0.15s;
          ">
            🏁 Select Circuit
          </button>

          <button id="btn-results-garage" style="
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.16);
            color: #c9d1d9;
            padding: 10px 18px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 800;
            cursor: pointer;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            transition: all 0.15s;
          ">
            🏎️ Garage
          </button>
        </div>
      </div>
    `;

    this.overlay.style.display = 'flex';
    this.isVisible = true;
    const dialog = this.overlay.querySelector<HTMLElement>('[role="dialog"]');
    this.focusTrap.activate(dialog ?? this.overlay, '#btn-results-restart');

    // Bind Button Click Handlers
    this.overlay.querySelector('#btn-results-restart')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      this.callbacks.onRaceAgain();
    });

    this.overlay.querySelector('#btn-results-replay')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      this.callbacks.onWatchReplay();
    });

    this.overlay.querySelector('#btn-results-track')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      this.callbacks.onSelectTrack();
    });

    this.overlay.querySelector('#btn-results-garage')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
      this.callbacks.onOpenGarage();
    });
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.focusTrap.deactivate();
    this.overlay.style.display = 'none';
    this.overlay.innerHTML = '';
  }

  public get visible(): boolean {
    return this.isVisible;
  }
}
