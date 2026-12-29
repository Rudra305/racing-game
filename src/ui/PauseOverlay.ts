import { ModalFocusTrap } from './ModalFocus';

export type PauseReason = 'manual' | 'hidden' | 'blur';

export interface PauseOverlayCallbacks {
  onResume: () => void;
  onRestart: () => void;
  onGarage: () => void;
  onSettings: () => void;
}

const REASON_COPY: Record<PauseReason, string> = {
  manual: 'The clock is frozen. Take a breather.',
  hidden: 'Paused automatically when the tab was hidden. Your race is waiting.',
  blur: 'Paused automatically when the window lost focus. Your race is waiting.'
};

export class PauseOverlay {
  private overlay: HTMLElement | null;
  private reasonEl: HTMLElement | null;
  private trap = new ModalFocusTrap();
  private isOpen: boolean = false;

  constructor(callbacks: PauseOverlayCallbacks) {
    this.overlay = document.getElementById('pause-overlay');
    this.reasonEl = document.getElementById('pause-reason');

    this.bindButton('#btn-pause-resume', callbacks.onResume);
    this.bindButton('#btn-pause-restart', callbacks.onRestart);
    this.bindButton('#btn-pause-garage', callbacks.onGarage);
    this.bindButton('#btn-pause-settings', callbacks.onSettings);
  }

  private bindButton(selector: string, handler: () => void): void {
    const btn = this.overlay?.querySelector<HTMLButtonElement>(selector);
    btn?.addEventListener('click', (event) => {
      event.stopPropagation();
      handler();
    });
  }

  public show(reason: PauseReason): void {
    if (!this.overlay || this.isOpen) return;
    this.isOpen = true;
    if (this.reasonEl) {
      this.reasonEl.textContent = REASON_COPY[reason];
    }
    this.overlay.style.display = 'flex';
    this.trap.activate(this.overlay, '#btn-pause-resume');
  }

  public hide(): void {
    if (!this.overlay || !this.isOpen) return;
    this.isOpen = false;
    this.overlay.style.display = 'none';
    this.trap.deactivate();
  }

  public get visible(): boolean {
    return this.isOpen;
  }
}
