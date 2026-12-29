const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'select:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

/**
 * Keeps keyboard focus inside an open modal dialog, moves focus into it on open,
 * and returns focus to the previously focused element when the dialog closes.
 */
export class ModalFocusTrap {
  private container: HTMLElement | null = null;
  private previousFocus: HTMLElement | null = null;

  private readonly keydownHandler = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || !this.container) return;

    const focusable = this.getFocusable(this.container);
    if (focusable.length === 0) {
      event.preventDefault();
      this.container.focus({ preventScroll: true });
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const isInside = active instanceof Node && this.container.contains(active);

    if (event.shiftKey) {
      if (!isInside || active === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (!isInside || active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  public activate(container: HTMLElement | null, initialFocus?: HTMLElement | string | null): void {
    if (!container) return;
    if (this.container === container) return;

    this.deactivate();
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.container = container;

    document.addEventListener('keydown', this.keydownHandler, true);

    const requested = typeof initialFocus === 'string'
      ? container.querySelector<HTMLElement>(initialFocus)
      : initialFocus ?? null;
    const focusTarget = requested ?? this.getFocusable(container)[0] ?? container;

    if (!focusTarget.hasAttribute('tabindex') && focusTarget === container) {
      container.setAttribute('tabindex', '-1');
    }
    focusTarget.focus({ preventScroll: true });
  }

  public deactivate(): void {
    if (!this.container) return;
    document.removeEventListener('keydown', this.keydownHandler, true);
    this.container = null;

    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous && document.contains(previous)) {
      previous.focus({ preventScroll: true });
    }
  }

  private getFocusable(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter((el) => el.getClientRects().length > 0);
  }
}
