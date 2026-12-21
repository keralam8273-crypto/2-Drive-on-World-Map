import { classifyCountryZone, CountryVehicleZone } from '../regionProfile';
import { AIRPLANE_SPEC, createAirplaneRig } from './airplane';
import { AUTORICKSHAW_SPEC, createAutorickshawRig } from './autorickshaw';
import { createCarRig, CAR_SPEC } from './car';
import { createFighterJetRig, FIGHTER_JET_SPEC } from './fighterJet';
import { createHelicopterRig, HELICOPTER_SPEC } from './helicopter';
import { createJcbRig, JCB_SPEC } from './jcb';
import { createRocketRig, ROCKET_SPEC } from './rocket';
import { createSupersonicJetRig, SUPERSONIC_JET_SPEC } from './supersonicJet';
import { createTankerRig, TANKER_SPEC } from './tanker';
import { createTractorRig, TRACTOR_SPEC } from './tractor';
import { createKsrtcBusRig, KSRTC_BUS_SPEC } from './ksrtcBus';
import { createLocalBusRig, LOCAL_BUS_SPEC } from './localBus';
import { createLorryRig, LORRY_SPEC } from './lorry';
import { createMotorbikeRig, MOTORBIKE_SPEC } from './motorbike';
import { createPickupRig, PICKUP_SPEC } from './pickup';
import {
  createDoubleDeckerRig,
  createJdmTaxiRig,
  createKeiVanRig,
  createLondonCabRig,
  createNycTaxiRig,
  createSupercarRig,
  createTukTukRig,
  DOUBLE_DECKER_SPEC,
  JDM_TAXI_SPEC,
  KEI_VAN_SPEC,
  LONDON_CAB_SPEC,
  NYC_TAXI_SPEC,
  SUPERCAR_SPEC,
  TUK_TUK_SPEC,
} from './regionalVehicles';
import { createShipRig, SHIP_SPEC } from './ship';
import { createSuvJeepRig, SUV_JEEP_SPEC } from './suvJeep';
import { createTrainRig, TRAIN_SPEC } from './train';
import { VehicleId, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const VEHICLE_LIST: VehicleSpec[] = [
  HELICOPTER_SPEC,
  AIRPLANE_SPEC,
  FIGHTER_JET_SPEC,
  SUPERSONIC_JET_SPEC,
  ROCKET_SPEC,
  SHIP_SPEC,
  TRAIN_SPEC,
  CAR_SPEC,
  SUV_JEEP_SPEC,
  MOTORBIKE_SPEC,
  AUTORICKSHAW_SPEC,
  KSRTC_BUS_SPEC,
  LOCAL_BUS_SPEC,
  LONDON_CAB_SPEC,
  DOUBLE_DECKER_SPEC,
  NYC_TAXI_SPEC,
  PICKUP_SPEC,
  JDM_TAXI_SPEC,
  KEI_VAN_SPEC,
  SUPERCAR_SPEC,
  TUK_TUK_SPEC,
  LORRY_SPEC,
  TANKER_SPEC,
  TRACTOR_SPEC,
  JCB_SPEC,
];

export const VEHICLE_SPECS: Record<VehicleId, VehicleSpec> = {
  car: CAR_SPEC,
  'suv-jeep': SUV_JEEP_SPEC,
  motorbike: MOTORBIKE_SPEC,
  helicopter: HELICOPTER_SPEC,
  airplane: AIRPLANE_SPEC,
  'fighter-jet': FIGHTER_JET_SPEC,
  'supersonic-jet': SUPERSONIC_JET_SPEC,
  rocket: ROCKET_SPEC,
  ship: SHIP_SPEC,
  train: TRAIN_SPEC,
  autorickshaw: AUTORICKSHAW_SPEC,
  'ksrtc-bus': KSRTC_BUS_SPEC,
  'local-bus': LOCAL_BUS_SPEC,
  'london-cab': LONDON_CAB_SPEC,
  'double-decker': DOUBLE_DECKER_SPEC,
  'nyc-taxi': NYC_TAXI_SPEC,
  pickup: PICKUP_SPEC,
  'jdm-taxi': JDM_TAXI_SPEC,
  'kei-van': KEI_VAN_SPEC,
  supercar: SUPERCAR_SPEC,
  'tuk-tuk': TUK_TUK_SPEC,
  lorry: LORRY_SPEC,
  tanker: TANKER_SPEC,
  tractor: TRACTOR_SPEC,
  jcb: JCB_SPEC,
};

export function getVehicleSpec(id: VehicleId): VehicleSpec {
  return VEHICLE_SPECS[id] ?? CAR_SPEC;
}

export function isVehicleAvailableInZone(spec: VehicleSpec, zone: CountryVehicleZone): boolean {
  if (!spec.strictRegions || !spec.regions) return true;
  return spec.regions.includes(zone);
}

/**
 * Returns ALL playable vehicles sorted with local regional icons + air/water/rail featured prominently
 * so every single vehicle (including Ship, Train, Auto, Jets, Rocket, Cars, Buses) is callable from the phone.
 */
export function getVehiclesForLocation(lat: number, lon: number): {
  zone: CountryVehicleZone;
  vehicles: VehicleSpec[];
} {
  const zone = classifyCountryZone(lat, lon);
  const allowed = [...VEHICLE_LIST];

  allowed.sort((a, b) => {
    const aSpecial = a.category === 'air' || a.category === 'water' || a.category === 'rail' ? 0 : 1;
    const bSpecial = b.category === 'air' || b.category === 'water' || b.category === 'rail' ? 0 : 1;
    if (aSpecial !== bSpecial) return aSpecial - bSpecial;
    const aLocal = a.regions?.includes(zone) ? 0 : !a.regions ? 1 : 2;
    const bLocal = b.regions?.includes(zone) ? 0 : !b.regions ? 1 : 2;
    if (aLocal !== bLocal) return aLocal - bLocal;
    return 0;
  });

  return { zone, vehicles: allowed };
}

export function createVehicleRig(id: VehicleId): VehicleModelRig {
  switch (id) {
    case 'suv-jeep':
      return createSuvJeepRig();
    case 'motorbike':
      return createMotorbikeRig();
    case 'helicopter':
      return createHelicopterRig();
    case 'airplane':
      return createAirplaneRig();
    case 'fighter-jet':
      return createFighterJetRig();
    case 'supersonic-jet':
      return createSupersonicJetRig();
    case 'rocket':
      return createRocketRig();
    case 'autorickshaw':
      return createAutorickshawRig();
    case 'ksrtc-bus':
      return createKsrtcBusRig();
    case 'local-bus':
      return createLocalBusRig();
    case 'london-cab':
      return createLondonCabRig();
    case 'double-decker':
      return createDoubleDeckerRig();
    case 'nyc-taxi':
      return createNycTaxiRig();
    case 'pickup':
      return createPickupRig();
    case 'jdm-taxi':
      return createJdmTaxiRig();
    case 'kei-van':
      return createKeiVanRig();
    case 'supercar':
      return createSupercarRig();
    case 'tuk-tuk':
      return createTukTukRig();
    case 'lorry':
      return createLorryRig();
    case 'tanker':
      return createTankerRig();
    case 'tractor':
      return createTractorRig();
    case 'ship':
      return createShipRig();
    case 'train':
      return createTrainRig();
    case 'jcb':
      return createJcbRig();
    case 'car':
    default:
      return createCarRig();
  }
}

export type {
  DrivingSide,
  HeliControlMode,
  HornKind,
  HornToneProfile,
  SteeringControlMode,
  SteeringSide,
  SteeringWheelStyle,
  VehicleCategory,
  VehicleControlSettings,
  VehicleId,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';
export {
  DEFAULT_VEHICLE_CONTROL_SETTINGS,
  getSteeringModeForVehicle,
  getWheelStyleForVehicle,
  loadVehicleControlSettings,
  saveVehicleControlSettings,
} from './vehicleTypes';
