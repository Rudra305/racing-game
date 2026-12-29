import { InputManager } from '../input/InputManager';
import { VehiclePhysics } from '../physics/VehiclePhysics';

export class VehicleController {
  private inputManager: InputManager;
  private vehiclePhysics: VehiclePhysics;
  private isEnabled: boolean = true;

  constructor(inputManager: InputManager, vehiclePhysics: VehiclePhysics) {
    this.inputManager = inputManager;
    this.vehiclePhysics = vehiclePhysics;
  }

  public setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
    if (!enabled) {
      this.vehiclePhysics.setInputs(0, 0, 0, false);
    }
  }

  public update(): void {
    if (!this.isEnabled) {
      this.vehiclePhysics.setInputs(0, 0, 0, false);
      return;
    }

    const input = this.inputManager.getDrivingInput();
    this.vehiclePhysics.setInputs(input.throttle, input.brake, input.steer, input.handbrake);
  }
}
