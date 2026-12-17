import { AUTORICKSHAW_SPEC, createAutorickshawRig } from './autorickshaw';
import { CAR_SPEC, createCarRig } from './car';
import { createJcbRig, JCB_SPEC } from './jcb';
import { createKsrtcBusRig, KSRTC_BUS_SPEC } from './ksrtcBus';
import { createLocalBusRig, LOCAL_BUS_SPEC } from './localBus';
import { createLorryRig, LORRY_SPEC } from './lorry';
import { createSuvJeepRig, SUV_JEEP_SPEC } from './suvJeep';
import { VehicleId, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const VEHICLE_LIST: VehicleSpec[] = [
  CAR_SPEC,
  SUV_JEEP_SPEC,
  AUTORICKSHAW_SPEC,
  KSRTC_BUS_SPEC,
  LOCAL_BUS_SPEC,
  LORRY_SPEC,
  JCB_SPEC,
];

export const VEHICLE_SPECS: Record<VehicleId, VehicleSpec> = {
  car: CAR_SPEC,
  'suv-jeep': SUV_JEEP_SPEC,
  autorickshaw: AUTORICKSHAW_SPEC,
  'ksrtc-bus': KSRTC_BUS_SPEC,
  'local-bus': LOCAL_BUS_SPEC,
  lorry: LORRY_SPEC,
  jcb: JCB_SPEC,
};

export function getVehicleSpec(id: VehicleId): VehicleSpec {
  return VEHICLE_SPECS[id] ?? CAR_SPEC;
}

export function createVehicleRig(id: VehicleId): VehicleModelRig {
  switch (id) {
    case 'suv-jeep':
      return createSuvJeepRig();
    case 'autorickshaw':
      return createAutorickshawRig();
    case 'ksrtc-bus':
      return createKsrtcBusRig();
    case 'local-bus':
      return createLocalBusRig();
    case 'lorry':
      return createLorryRig();
    case 'jcb':
      return createJcbRig();
    case 'car':
    default:
      return createCarRig();
  }
}

export type { HornKind, VehicleId, VehicleModelRig, VehicleSpec } from './vehicleTypes';
