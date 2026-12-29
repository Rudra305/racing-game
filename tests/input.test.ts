// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/input/InputManager';

function keyEvent(type: 'keydown' | 'keyup', code: string, key: string, target?: EventTarget) {
  const event = new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true });
  (target ?? window).dispatchEvent(event);
  return event;
}

function makeGamepad(overrides: Partial<{ axes: number[]; buttons: Array<Partial<GamepadButton> & { value?: number; pressed?: boolean }> }> = {}) {
  const buttons: GamepadButton[] = Array.from({ length: 17 }, (_, i) => {
    const custom = overrides.buttons?.[i];
    return {
      pressed: custom?.pressed ?? false,
      touched: custom?.pressed ?? false,
      value: custom?.value ?? (custom?.pressed ? 1 : 0)
    } as GamepadButton;
  });
  return {
    id: 'Test Pad (STANDARD GAMEPAD)',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: overrides.axes ?? [0, 0, 0, 0],
    buttons,
    timestamp: 0,
    vibrationActuator: null,
    hapticActuators: []
  } as unknown as Gamepad;
}

let manager: InputManager;

function dispatchGamepadEvent(type: 'gamepadconnected' | 'gamepaddisconnected', gamepad: Gamepad) {
  const event = new Event(type) as Event & { gamepad: Gamepad };
  Object.defineProperty(event, 'gamepad', { value: gamepad });
  window.dispatchEvent(event);
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.body.className = '';
  manager = new InputManager();
});

afterEach(() => {
  manager.destroy();
  vi.restoreAllMocks();
});

describe('InputManager — keyboard mapping', () => {
  it('maps WASD and arrow keys to driving axes', () => {
    manager.init();
    keyEvent('keydown', 'KeyW', 'w');
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(1);
    keyEvent('keyup', 'KeyW', 'w');
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(0);

    keyEvent('keydown', 'ArrowUp', 'ArrowUp');
    keyEvent('keydown', 'KeyA', 'a');
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(1);
    expect(manager.getDrivingInput().steer).toBe(1);
    expect(manager.getActions().steerLeft).toBe(true);

    keyEvent('keydown', 'ArrowRight', 'ArrowRight');
    manager.update();
    // Left and right cancel out
    expect(manager.getDrivingInput().steer).toBe(0);

    keyEvent('keyup', 'KeyA', 'a');
    manager.update();
    expect(manager.getDrivingInput().steer).toBe(-1);
  });

  it('maps S / down arrow to brake and Space to handbrake', () => {
    manager.init();
    keyEvent('keydown', 'KeyS', 's');
    keyEvent('keydown', 'Space', ' ');
    manager.update();
    expect(manager.getDrivingInput().brake).toBe(1);
    expect(manager.getDrivingInput().handbrake).toBe(true);
    expect(manager.getActions().handbrake).toBe(true);
  });

  it('fires one-shot requests once until consumed', () => {
    manager.init();
    keyEvent('keydown', 'KeyR', 'r');
    expect(manager.consumeReset()).toBe(true);
    expect(manager.consumeReset()).toBe(false);

    keyEvent('keydown', 'KeyO', 'o');
    expect(manager.consumeToggleSettings()).toBe(true);
    expect(manager.consumeToggleSettings()).toBe(false);

    keyEvent('keydown', 'KeyG', 'g');
    expect(manager.consumeToggleGarage()).toBe(true);
    keyEvent('keydown', 'KeyT', 't');
    expect(manager.consumeToggleTrackSelect()).toBe(true);
    keyEvent('keydown', 'KeyM', 'm');
    expect(manager.consumeToggleAudio()).toBe(true);
    keyEvent('keydown', 'KeyL', 'l');
    expect(manager.consumeToggleRacingLine()).toBe(true);
    keyEvent('keydown', 'KeyJ', 'j');
    expect(manager.consumeJump()).toBe(true);
    keyEvent('keydown', 'Escape', 'Escape');
    expect(manager.consumePause()).toBe(true);
  });

  it('ignores auto-repeat for one-shot requests', () => {
    manager.init();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO', key: 'o', repeat: true }));
    expect(manager.consumeToggleSettings()).toBe(false);
  });

  it('leaves typing and focused-button activation to form controls', () => {
    manager.init();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(0);

    // Escape still closes modals even from a form control
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
    expect(manager.consumePause()).toBe(true);

    const button = document.createElement('button');
    document.body.appendChild(button);
    const space = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
    button.dispatchEvent(space);
    // Space on a focused button is not swallowed so it can activate the button
    expect(space.defaultPrevented).toBe(false);
  });

  it('drops held keys when the window loses focus', () => {
    manager.init();
    keyEvent('keydown', 'KeyW', 'w');
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(1);
    window.dispatchEvent(new Event('blur'));
    expect(manager.getDrivingInput().throttle).toBe(0);
    expect(manager.getActions().accelerate).toBe(false);
  });

  it('cycles the camera on a C tap and looks back while C is held', () => {
    vi.useFakeTimers();
    try {
      manager.init();

      // Short tap: no look-back, camera cycle fires on release
      keyEvent('keydown', 'KeyC', 'c');
      vi.advanceTimersByTime(60);
      manager.update();
      expect(manager.isLookBackHeld).toBe(false);
      keyEvent('keyup', 'KeyC', 'c');
      expect(manager.consumeCameraCycle()).toBe(true);
      expect(manager.consumeCameraCycle()).toBe(false);
      expect(manager.isLookBackHeld).toBe(false);

      // Hold: look-back activates, releasing does not cycle the camera
      keyEvent('keydown', 'KeyC', 'c');
      vi.advanceTimersByTime(260);
      manager.update();
      expect(manager.isLookBackHeld).toBe(true);
      keyEvent('keyup', 'KeyC', 'c');
      expect(manager.isLookBackHeld).toBe(false);
      expect(manager.consumeCameraCycle()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('InputManager — gamepad mapping', () => {
  let pad: Gamepad | null;

  beforeEach(() => {
    pad = null;
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [pad]
    });
  });

  function connect(current: Gamepad) {
    pad = current;
    manager.init();
    dispatchGamepadEvent('gamepadconnected', current);
    manager.update();
  }

  it('reads analogue steering with a deadzone and stick-right = steer right', () => {
    connect(makeGamepad({ axes: [0.5, 0] }));
    const steerRight = manager.getDrivingInput().steer;
    expect(steerRight).toBeLessThan(0); // stick right → negative steer (turn right)

    // Inside the deadzone the stick is ignored
    pad = makeGamepad({ axes: [0.08, 0] });
    manager.update();
    expect(manager.getDrivingInput().steer).toBe(0);

    // Full lock mirrors the analogue magnitude
    pad = makeGamepad({ axes: [-1, 0] });
    manager.update();
    expect(manager.getDrivingInput().steer).toBeCloseTo(1, 5);
  });

  it('uses analogue triggers for throttle and brake and A/RB for handbrake', () => {
    connect(makeGamepad({ axes: [0], buttons: { 7: { value: 0.6 }, 6: { value: 0.3 } } }));
    expect(manager.getDrivingInput().throttle).toBeCloseTo(0.6, 5);
    expect(manager.getDrivingInput().brake).toBeCloseTo(0.3, 5);

    pad = makeGamepad({ axes: [0], buttons: { 0: { pressed: true } } });
    manager.update();
    expect(manager.getDrivingInput().handbrake).toBe(true);

    pad = makeGamepad({ axes: [0], buttons: { 5: { pressed: true } } });
    manager.update();
    expect(manager.getDrivingInput().handbrake).toBe(true);

    // Digital D-pad fallback for throttle / brake
    pad = makeGamepad({ axes: [0], buttons: { 12: { pressed: true }, 13: { pressed: true } } });
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(1);
    expect(manager.getDrivingInput().brake).toBe(1);
  });

  it('lets the D-pad override steering', () => {
    connect(makeGamepad({ axes: [0.9, 0], buttons: { 14: { pressed: true } } }));
    expect(manager.getDrivingInput().steer).toBe(1);

    pad = makeGamepad({ axes: [-0.9, 0], buttons: { 15: { pressed: true } } });
    manager.update();
    expect(manager.getDrivingInput().steer).toBe(-1);
  });

  it('fires pause, reset and mute on button edges only', () => {
    connect(makeGamepad());
    expect(manager.consumePause()).toBe(false);

    pad = makeGamepad({ buttons: { 9: { pressed: true } } });
    manager.update();
    expect(manager.consumePause()).toBe(true);
    manager.update();
    // Still held: no second pulse
    expect(manager.consumePause()).toBe(false);

    pad = makeGamepad({ buttons: { 2: { pressed: true }, 3: { pressed: true } } });
    manager.update();
    expect(manager.consumeReset()).toBe(true);
    expect(manager.consumeToggleAudio()).toBe(true);
    manager.update();
    expect(manager.consumeReset()).toBe(false);
    expect(manager.consumeToggleAudio()).toBe(false);
  });

  it('announces connection changes and clears inputs on disconnect', () => {
    const changes: Array<{ connected: boolean; id: string }> = [];
    manager.onGamepadConnectionChanged = (connected, id) => changes.push({ connected, id });

    connect(makeGamepad({ axes: [1], buttons: { 7: { value: 1 } } }));
    expect(changes).toEqual([{ connected: true, id: 'Test Pad (STANDARD GAMEPAD)' }]);
    expect(manager.getDrivingInput().throttle).toBe(1);

    const disconnected = pad!;
    pad = null;
    dispatchGamepadEvent('gamepaddisconnected', disconnected);
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(0);
    expect(manager.getDrivingInput().steer).toBe(0);
    expect(changes[1]).toEqual({ connected: false, id: 'Test Pad (STANDARD GAMEPAD)' });
  });

  it('merges keyboard and gamepad with the strongest source winning', () => {
    connect(makeGamepad({ axes: [0], buttons: { 7: { value: 0.45 } } }));
    expect(manager.getDrivingInput().throttle).toBeCloseTo(0.45, 5);

    keyEvent('keydown', 'KeyW', 'w');
    manager.update();
    expect(manager.getDrivingInput().throttle).toBe(1);

    keyEvent('keyup', 'KeyW', 'w');
    manager.update();
    expect(manager.getDrivingInput().throttle).toBeCloseTo(0.45, 5);
  });
});

describe('InputManager — touch controls', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] });
  });

  function addTouchButton(control: string) {
    const el = document.createElement('button');
    el.setAttribute('data-touch-control', control);
    document.body.appendChild(el);
    return el;
  }

  function pointerEvent(type: string, pointerId: number) {
    const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { pointerId: number };
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    return event;
  }

  it('supports multi-touch steering plus throttle simultaneously', () => {
    const left = addTouchButton('left');
    const gas = addTouchButton('throttle');
    const drift = addTouchButton('handbrake');
    manager.init();

    left.dispatchEvent(pointerEvent('pointerdown', 1));
    gas.dispatchEvent(pointerEvent('pointerdown', 2));
    drift.dispatchEvent(pointerEvent('pointerdown', 3));
    expect(manager.getDrivingInput().steer).toBe(1);
    expect(manager.getDrivingInput().throttle).toBe(1);
    expect(manager.getDrivingInput().handbrake).toBe(true);

    gas.dispatchEvent(pointerEvent('pointerup', 2));
    expect(manager.getDrivingInput().throttle).toBe(0);
    expect(manager.getDrivingInput().steer).toBe(1);

    left.dispatchEvent(pointerEvent('pointercancel', 1));
    drift.dispatchEvent(pointerEvent('lostpointercapture', 3));
    expect(manager.getDrivingInput().steer).toBe(0);
    expect(manager.getDrivingInput().handbrake).toBe(false);
  });

  it('ignores pointer ids that do not belong to the control', () => {
    const brake = addTouchButton('brake');
    manager.init();
    brake.dispatchEvent(pointerEvent('pointerdown', 5));
    expect(manager.getDrivingInput().brake).toBe(1);
    brake.dispatchEvent(pointerEvent('pointerup', 9));
    expect(manager.getDrivingInput().brake).toBe(1);
    brake.dispatchEvent(pointerEvent('pointerup', 5));
    expect(manager.getDrivingInput().brake).toBe(0);
  });

  it('reveals touch controls after the first touch', () => {
    manager.init();
    expect(document.body.classList.contains('touch-controls-active')).toBe(false);
    window.dispatchEvent(new Event('touchstart'));
    expect(document.body.classList.contains('touch-controls-active')).toBe(true);
  });

  it('clears held touch inputs when inputs are cleared', () => {
    const right = addTouchButton('right');
    manager.init();
    right.dispatchEvent(pointerEvent('pointerdown', 7));
    expect(manager.getDrivingInput().steer).toBe(-1);
    manager.clearInputs();
    expect(manager.getDrivingInput().steer).toBe(0);
  });
});
