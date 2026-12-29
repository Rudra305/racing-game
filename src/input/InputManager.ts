export interface InputActions {
  accelerate: boolean;
  brake: boolean;
  steerLeft: boolean;
  steerRight: boolean;
  handbrake: boolean;
  resetRequested: boolean;
  togglePerfRequested: boolean;
  toggleCollisionsRequested: boolean;
  toggleCheckpointsRequested: boolean;
  toggleTrackDebugRequested: boolean;
  toggleSettingsRequested: boolean;
  toggleGarageRequested: boolean;
  toggleTrackSelectRequested: boolean;
  toggleAudioRequested: boolean;
  toggleRacingLineRequested: boolean;
  jumpRequested: boolean;
  pauseRequested: boolean;
  cameraCycleRequested: boolean;
}

export interface DrivingInput {
  /** 0..1 continuous throttle */
  throttle: number;
  /** 0..1 continuous brake / reverse */
  brake: number;
  /** -1 (full right) .. +1 (full left), matching the steering rack convention */
  steer: number;
  handbrake: boolean;
}

type TouchControl = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake';

const GAMEPAD_STICK_DEADZONE = 0.12;

export class InputManager {
  private keyState: Map<string, boolean> = new Map();
  private actions: InputActions = {
    accelerate: false,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
    resetRequested: false,
    togglePerfRequested: false,
    toggleCollisionsRequested: false,
    toggleCheckpointsRequested: false,
    toggleTrackDebugRequested: false,
    toggleSettingsRequested: false,
    toggleGarageRequested: false,
    toggleTrackSelectRequested: false,
    toggleAudioRequested: false,
    toggleRacingLineRequested: false,
    jumpRequested: false,
    pauseRequested: false,
    cameraCycleRequested: false
  };

  private drivingInput: DrivingInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

  // Camera key (C / gamepad LB): a tap cycles the camera, holding it looks back.
  private static readonly CAMERA_HOLD_MS = 220;
  private cameraKeyDownTime: number | null = null;
  private cameraHoldActive: boolean = false;
  private gamepadCameraDownTime: number | null = null;
  private gamepadLookBack: boolean = false;

  // Gamepad state
  private activeGamepadIndex: number | null = null;
  private activeGamepadId: string = '';
  private prevGamepadButtons: boolean[] = [];
  private gamepadSteer: number = 0;
  private gamepadThrottle: number = 0;
  private gamepadBrake: number = 0;
  private gamepadHandbrake: boolean = false;
  public onGamepadConnectionChanged?: (connected: boolean, id: string) => void;

  // Touch state: active pointer IDs per on-screen control so multi-touch works
  private touchPointers: Record<TouchControl, Set<number>> = {
    left: new Set(),
    right: new Set(),
    throttle: new Set(),
    brake: new Set(),
    handbrake: new Set()
  };

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundGamepadConnected: (e: GamepadEvent) => void;
  private boundGamepadDisconnected: (e: GamepadEvent) => void;
  private boundFirstTouch: () => void;

  constructor() {
    this.boundKeyDown = this.onKeyDown.bind(this);
    this.boundKeyUp = this.onKeyUp.bind(this);
    this.boundBlur = this.onBlur.bind(this);
    this.boundGamepadConnected = this.onGamepadConnected.bind(this);
    this.boundGamepadDisconnected = this.onGamepadDisconnected.bind(this);
    this.boundFirstTouch = () => this.setTouchControlsVisible(true);
  }

  public init(): void {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    window.addEventListener('gamepadconnected', this.boundGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.boundGamepadDisconnected);
    window.addEventListener('touchstart', this.boundFirstTouch, { once: true, passive: true });

    this.bindTouchControls();
    this.setTouchControlsVisible(this.detectTouchDevice());
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    window.removeEventListener('gamepadconnected', this.boundGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.boundGamepadDisconnected);
    window.removeEventListener('touchstart', this.boundFirstTouch);
  }

  /**
   * Clears all held driving inputs (used on blur and when the game pauses).
   * One-shot requests are left untouched so pending menu actions still fire.
   */
  public clearInputs(): void {
    this.keyState.clear();
    for (const control of Object.keys(this.touchPointers) as TouchControl[]) {
      this.touchPointers[control].clear();
    }
    this.gamepadSteer = 0;
    this.gamepadThrottle = 0;
    this.gamepadBrake = 0;
    this.gamepadHandbrake = false;
    this.cameraKeyDownTime = null;
    this.cameraHoldActive = false;
    this.gamepadCameraDownTime = null;
    this.gamepadLookBack = false;
    this.update();
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  private onBlur(): void {
    this.clearInputs();
  }

  /**
   * Drops every queued one-shot request. Called while a menu or pause state owns
   * input so stale key presses cannot fire the moment gameplay resumes.
   */
  public clearOneShotRequests(): void {
    this.actions.resetRequested = false;
    this.actions.togglePerfRequested = false;
    this.actions.toggleCollisionsRequested = false;
    this.actions.toggleCheckpointsRequested = false;
    this.actions.toggleTrackDebugRequested = false;
    this.actions.toggleSettingsRequested = false;
    this.actions.toggleGarageRequested = false;
    this.actions.toggleTrackSelectRequested = false;
    this.actions.toggleAudioRequested = false;
    this.actions.toggleRacingLineRequested = false;
    this.actions.jumpRequested = false;
    this.actions.pauseRequested = false;
    this.actions.cameraCycleRequested = false;
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private onKeyDown(event: KeyboardEvent): void {
    const code = event.code;
    const key = event.key ? event.key.toLowerCase() : '';

    // Escape is always handled, even while a form control is focused, so modals
    // and the pause menu can be closed from the keyboard.
    if (code === 'Escape' || key === 'escape') {
      event.preventDefault();
      if (!event.repeat) {
        this.actions.pauseRequested = true;
      }
      return;
    }

    // Let focused dropdowns / text fields receive their own typing and arrow keys.
    if (this.isEditableTarget(event.target)) return;

    // Keep Space/Enter/arrows working natively on focused buttons and links
    // (screen-reader and keyboard-only users activate controls with them).
    const interactiveTarget = event.target instanceof Element &&
      !!event.target.closest('button, a, [role="button"], [role="tab"]');

    if (!interactiveTarget &&
      (code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Space')) {
      event.preventDefault();
    }

    this.keyState.set(code, true);
    if (key) this.keyState.set(key, true);

    if (!event.repeat) {
      // One-shot pulses
      if (code === 'KeyR' || key === 'r') {
        this.actions.resetRequested = true;
      }
      // Performance stats toggle: P, ~, or F1
      if (code === 'KeyP' || key === 'p' || code === 'Backquote' || key === '`' || code === 'F1' || key === 'f1') {
        event.preventDefault();
        this.actions.togglePerfRequested = true;
      }
      // Camera key: tap C cycles camera modes, holding C looks back (handled in update/onKeyUp)
      if (code === 'KeyC' || key === 'c') {
        if (this.cameraKeyDownTime === null) {
          this.cameraKeyDownTime = this.nowMs();
          this.cameraHoldActive = false;
        }
      }
      // Collision visualization toggle: F2
      if (code === 'F2' || key === 'f2') {
        event.preventDefault();
        this.actions.toggleCollisionsRequested = true;
      }
      // Track & Spline debug toggle: K or F3
      if (code === 'KeyK' || key === 'k' || code === 'F3' || key === 'f3') {
        event.preventDefault();
        this.actions.toggleTrackDebugRequested = true;
      }
      // Checkpoint arches toggle: F4
      if (code === 'F4' || key === 'f4') {
        event.preventDefault();
        this.actions.toggleCheckpointsRequested = true;
      }
      // Settings modal toggle: O
      if (code === 'KeyO' || key === 'o') {
        event.preventDefault();
        this.actions.toggleSettingsRequested = true;
      }
      // Garage toggle: G
      if (code === 'KeyG' || key === 'g') {
        event.preventDefault();
        this.actions.toggleGarageRequested = true;
      }
      // Track selection directory toggle: T
      if (code === 'KeyT' || key === 't') {
        event.preventDefault();
        this.actions.toggleTrackSelectRequested = true;
      }
      // Audio Mute toggle: M
      if (code === 'KeyM' || key === 'm') {
        this.actions.toggleAudioRequested = true;
      }
      // Racing line overlay toggle: L
      if (code === 'KeyL' || key === 'l') {
        this.actions.toggleRacingLineRequested = true;
      }
      // Developer Jump test: J
      if (code === 'KeyJ' || key === 'j') {
        this.actions.jumpRequested = true;
      }
    }

    // Immediately recalculate active action states
    this.update();
  }

  private onKeyUp(event: KeyboardEvent): void {
    const code = event.code;
    const key = event.key ? event.key.toLowerCase() : '';

    this.keyState.set(code, false);
    if (key) this.keyState.set(key, false);

    if (code === 'KeyC' || key === 'c') {
      if (this.cameraKeyDownTime !== null) {
        if (!this.cameraHoldActive) {
          this.actions.cameraCycleRequested = true;
        }
        this.cameraKeyDownTime = null;
        this.cameraHoldActive = false;
      }
    }

    this.update();
  }

  private onGamepadConnected(event: GamepadEvent): void {
    this.activeGamepadIndex = event.gamepad.index;
    this.activeGamepadId = event.gamepad.id;
    this.onGamepadConnectionChanged?.(true, event.gamepad.id);
  }

  private onGamepadDisconnected(event: GamepadEvent): void {
    if (this.activeGamepadIndex === event.gamepad.index) {
      this.activeGamepadIndex = null;
      this.activeGamepadId = '';
      this.prevGamepadButtons = [];
      this.gamepadSteer = 0;
      this.gamepadThrottle = 0;
      this.gamepadBrake = 0;
      this.gamepadHandbrake = false;
    }
    this.onGamepadConnectionChanged?.(false, event.gamepad.id);
    this.update();
  }

  private isGamepadButtonPressed(buttons: readonly GamepadButton[], index: number): boolean {
    const button = buttons[index];
    return !!button && (button.pressed || button.value > 0.5);
  }

  private pollGamepad(): void {
    this.gamepadSteer = 0;
    this.gamepadThrottle = 0;
    this.gamepadBrake = 0;
    this.gamepadHandbrake = false;

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;

    let pad: Gamepad | null = null;
    try {
      const pads = navigator.getGamepads();
      if (this.activeGamepadIndex !== null) {
        pad = pads[this.activeGamepadIndex] || null;
      }
      if (!pad) {
        pad = Array.from(pads).find((candidate): candidate is Gamepad => !!candidate && candidate.connected) || null;
      }
    } catch {
      return;
    }
    if (!pad) return;

    if (this.activeGamepadIndex !== pad.index) {
      this.activeGamepadIndex = pad.index;
      this.activeGamepadId = pad.id;
      this.prevGamepadButtons = [];
    }

    const axisX = pad.axes[0] ?? 0;
    // Dedicated handbrake / reset buttons (standard mapping)
    const handbrakePressed = this.isGamepadButtonPressed(pad.buttons, 0) || this.isGamepadButtonPressed(pad.buttons, 5);
    const resetPressed = this.isGamepadButtonPressed(pad.buttons, 2);
    const audioPressed = this.isGamepadButtonPressed(pad.buttons, 3);
    const pausePressed = this.isGamepadButtonPressed(pad.buttons, 9);

    const edgePressed = (index: number, current: boolean): boolean => {
      const wasPressed = this.prevGamepadButtons[index] ?? false;
      return current && !wasPressed;
    };

    if (edgePressed(2, resetPressed)) this.actions.resetRequested = true;
    if (edgePressed(3, audioPressed)) this.actions.toggleAudioRequested = true;
    if (edgePressed(9, pausePressed)) this.actions.pauseRequested = true;
    this.prevGamepadButtons[2] = resetPressed;
    this.prevGamepadButtons[3] = audioPressed;
    this.prevGamepadButtons[9] = pausePressed;

    // Steering: left stick with deadzone + gentle curve for fine control on centre.
    // Stick right is positive, steering convention here is positive = left.
    const absX = Math.abs(axisX);
    let steer = 0;
    if (absX > GAMEPAD_STICK_DEADZONE) {
      const normalized = (absX - GAMEPAD_STICK_DEADZONE) / (1 - GAMEPAD_STICK_DEADZONE);
      steer = -Math.sign(axisX) * Math.pow(normalized, 1.35);
    }
    if (this.isGamepadButtonPressed(pad.buttons, 14)) steer = 1;
    if (this.isGamepadButtonPressed(pad.buttons, 15)) steer = -1;
    this.gamepadSteer = Math.max(-1, Math.min(1, steer));

    // Analog triggers (LT = brake, RT = throttle); fall back to digital buttons
    const leftTrigger = pad.buttons[6]?.value ?? 0;
    const rightTrigger = pad.buttons[7]?.value ?? 0;
    let throttle = rightTrigger > 0.04 ? rightTrigger : 0;
    let brake = leftTrigger > 0.04 ? leftTrigger : 0;
    if (this.isGamepadButtonPressed(pad.buttons, 12)) throttle = 1;
    if (this.isGamepadButtonPressed(pad.buttons, 13)) brake = 1;
    this.gamepadThrottle = throttle;
    this.gamepadBrake = brake;
    this.gamepadHandbrake = handbrakePressed;

    // Left bumper: tap to cycle the camera, hold to look back
    const cameraPressed = this.isGamepadButtonPressed(pad.buttons, 4);
    if (cameraPressed) {
      if (this.gamepadCameraDownTime === null) {
        this.gamepadCameraDownTime = this.nowMs();
      } else if (!this.gamepadLookBack && this.nowMs() - this.gamepadCameraDownTime >= InputManager.CAMERA_HOLD_MS) {
        this.gamepadLookBack = true;
      }
    } else if (this.gamepadCameraDownTime !== null) {
      if (!this.gamepadLookBack) {
        this.actions.cameraCycleRequested = true;
      }
      this.gamepadCameraDownTime = null;
      this.gamepadLookBack = false;
    }
  }

  private bindTouchControls(): void {
    const elements = document.querySelectorAll<HTMLElement>('[data-touch-control]');
    elements.forEach((el) => {
      const control = el.getAttribute('data-touch-control') as TouchControl | null;
      if (!control || !(control in this.touchPointers)) return;

      const press = (event: PointerEvent) => {
        event.preventDefault();
        el.setPointerCapture?.(event.pointerId);
        this.touchPointers[control].add(event.pointerId);
        el.classList.add('active');
        this.setTouchControlsVisible(true);
        this.update();
      };

      const release = (event: PointerEvent) => {
        if (!this.touchPointers[control].delete(event.pointerId)) return;
        if (this.touchPointers[control].size === 0) {
          el.classList.remove('active');
        }
        this.update();
      };

      el.addEventListener('pointerdown', press);
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', release);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  private detectTouchDevice(): boolean {
    try {
      const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
      const noHover = window.matchMedia('(hover: none)').matches;
      return coarsePointer || (noHover && (navigator.maxTouchPoints ?? 0) > 0);
    } catch {
      return false;
    }
  }

  private setTouchControlsVisible(visible: boolean): void {
    // Touch controls stay available once a touch device is detected; they
    // never turn off for desktop users who have not touched the screen.
    if (visible) {
      document.body.classList.add('touch-controls-active');
    }
  }

  private isTouchActive(control: TouchControl): boolean {
    return this.touchPointers[control].size > 0;
  }

  public update(): void {
    // 1. Re-poll connected gamepads every fixed step so analogue values stay fresh
    this.pollGamepad();

    // A held camera key switches from "tap" (cycle on release) to "look back"
    if (this.cameraKeyDownTime !== null && !this.cameraHoldActive && this.nowMs() - this.cameraKeyDownTime >= InputManager.CAMERA_HOLD_MS) {
      this.cameraHoldActive = true;
    }

    // 2. Keyboard digital states
    const keyAccelerate = !!(
      this.keyState.get('KeyW') ||
      this.keyState.get('ArrowUp') ||
      this.keyState.get('w') ||
      this.keyState.get('arrowup')
    );

    const keyBrake = !!(
      this.keyState.get('KeyS') ||
      this.keyState.get('ArrowDown') ||
      this.keyState.get('s') ||
      this.keyState.get('arrowdown')
    );

    const keySteerLeft = !!(
      this.keyState.get('KeyA') ||
      this.keyState.get('ArrowLeft') ||
      this.keyState.get('a') ||
      this.keyState.get('arrowleft')
    );

    const keySteerRight = !!(
      this.keyState.get('KeyD') ||
      this.keyState.get('ArrowRight') ||
      this.keyState.get('d') ||
      this.keyState.get('arrowright')
    );

    const keyHandbrake = !!(this.keyState.get('Space') || this.keyState.get(' '));

    // 3. Touch digital states
    const touchThrottle = this.isTouchActive('throttle');
    const touchBrake = this.isTouchActive('brake');
    const touchLeft = this.isTouchActive('left');
    const touchRight = this.isTouchActive('right');
    const touchHandbrake = this.isTouchActive('handbrake');

    // 4. Merge into analogue driving input (largest source wins, steering sums)
    const steerRaw = (keySteerLeft || touchLeft ? 1 : 0) - (keySteerRight || touchRight ? 1 : 0) + this.gamepadSteer;
    this.drivingInput.steer = Math.max(-1, Math.min(1, steerRaw));
    this.drivingInput.throttle = Math.max(
      keyAccelerate || touchThrottle ? 1 : 0,
      this.gamepadThrottle
    );
    this.drivingInput.brake = Math.max(
      keyBrake || touchBrake ? 1 : 0,
      this.gamepadBrake
    );
    this.drivingInput.handbrake = keyHandbrake || touchHandbrake || this.gamepadHandbrake;

    // 5. Keep legacy boolean actions in sync for HUD and any digital consumers
    this.actions.accelerate = this.drivingInput.throttle > 0.05;
    this.actions.brake = this.drivingInput.brake > 0.05;
    this.actions.steerLeft = this.drivingInput.steer > 0.08;
    this.actions.steerRight = this.drivingInput.steer < -0.08;
    this.actions.handbrake = this.drivingInput.handbrake;
  }

  public getActions(): Readonly<InputActions> {
    return this.actions;
  }

  /** Continuous driving input merged from keyboard, touch and gamepad. */
  public getDrivingInput(): Readonly<DrivingInput> {
    return this.drivingInput;
  }

  public consumeReset(): boolean {
    const res = this.actions.resetRequested;
    this.actions.resetRequested = false;
    return res;
  }

  public consumeTogglePerf(): boolean {
    const res = this.actions.togglePerfRequested;
    this.actions.togglePerfRequested = false;
    return res;
  }

  public consumeToggleCollisions(): boolean {
    const res = this.actions.toggleCollisionsRequested;
    this.actions.toggleCollisionsRequested = false;
    return res;
  }

  public consumeToggleCheckpoints(): boolean {
    const res = this.actions.toggleCheckpointsRequested;
    this.actions.toggleCheckpointsRequested = false;
    return res;
  }

  public consumeToggleTrackDebug(): boolean {
    const res = this.actions.toggleTrackDebugRequested;
    this.actions.toggleTrackDebugRequested = false;
    return res;
  }

  public consumeToggleSettings(): boolean {
    const res = this.actions.toggleSettingsRequested;
    this.actions.toggleSettingsRequested = false;
    return res;
  }

  public consumeToggleGarage(): boolean {
    const res = this.actions.toggleGarageRequested;
    this.actions.toggleGarageRequested = false;
    return res;
  }

  public consumeToggleTrackSelect(): boolean {
    const res = this.actions.toggleTrackSelectRequested;
    this.actions.toggleTrackSelectRequested = false;
    return res;
  }

  public consumeJump(): boolean {
    const res = this.actions.jumpRequested;
    this.actions.jumpRequested = false;
    return res;
  }

  public consumeToggleAudio(): boolean {
    const res = this.actions.toggleAudioRequested;
    this.actions.toggleAudioRequested = false;
    return res;
  }

  public consumeToggleRacingLine(): boolean {
    const res = this.actions.toggleRacingLineRequested;
    this.actions.toggleRacingLineRequested = false;
    return res;
  }

  public consumePause(): boolean {
    const res = this.actions.pauseRequested;
    this.actions.pauseRequested = false;
    return res;
  }

  public consumeCameraCycle(): boolean {
    const res = this.actions.cameraCycleRequested;
    this.actions.cameraCycleRequested = false;
    return res;
  }

  /** True while the camera key / bumper is being held for a look-back view. */
  public get isLookBackHeld(): boolean {
    return this.cameraHoldActive || this.gamepadLookBack;
  }

  public get connectedGamepadId(): string {
    return this.activeGamepadId;
  }
}
