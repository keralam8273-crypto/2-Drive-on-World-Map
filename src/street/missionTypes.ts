import type { StreetRoad } from './osmStreetData';

export type BusServiceType = 'ordinary' | 'limited' | 'private';

export type WeatherMode = 'clear' | 'cloudy' | 'rain' | 'fog' | 'storm';
export type TimeOfDayMode = 'day' | 'sunset' | 'night';

export interface EnvironmentSettings {
  weather: WeatherMode;
  timeOfDay: TimeOfDayMode;
}

export type PhoneSmsKind = 'camera' | 'signal' | 'bus' | 'taxi' | 'dispatch' | 'info';

export interface PhoneSmsMessage {
  id: string;
  sender: string;
  title: string;
  body: string;
  kind: PhoneSmsKind;
  timeLabel: string;
}

export interface ActiveMissionSnapshot {
  kind: 'bus' | 'taxi' | 'pin';
  serviceType?: BusServiceType;
  targetName: string;
  distanceM: number;
  phase: 'pickup' | 'dropoff' | 'stop' | 'pinned';
  completedStops: number;
  totalStops: number;
}

export interface RadarTarget {
  x: number;
  z: number;
  label: string;
  kind: 'bus' | 'taxi' | 'pin';
}

export interface GeoNavDestination {
  lat: number;
  lon: number;
  label: string;
}

export interface RadarSnapshot {
  active: boolean;
  playerX: number;
  playerZ: number;
  heading: number;
  speedMps: number;
  speedKmh: number;
  isAir: boolean;
  altitudeM: number;
  roads: StreetRoad[];
  offsetX: number;
  offsetZ: number;
  busStops: { id: string; name: string; wx: number; wz: number; isMajor: boolean }[];
  speedCameras: { id: string; wx: number; wz: number; limitKmh: number }[];
  activeTarget: RadarTarget | null;
  routeWorldPts?: [number, number][];
}

export const BUS_VEHICLE_IDS = new Set(['ksrtc-bus', 'local-bus', 'double-decker']);
export const TAXI_VEHICLE_IDS = new Set(['london-cab', 'nyc-taxi', 'jdm-taxi']);
export const FIXED_WING_IDS = new Set(['airplane', 'fighter-jet', 'supersonic-jet']);
export const AIR_VEHICLE_IDS = new Set([
  'helicopter',
  'airplane',
  'fighter-jet',
  'supersonic-jet',
  'rocket',
]);

export function createEmptyRadarSnapshot(): RadarSnapshot {
  return {
    active: false,
    playerX: 0,
    playerZ: 0,
    heading: 0,
    speedMps: 0,
    speedKmh: 0,
    isAir: false,
    altitudeM: 0,
    roads: [],
    offsetX: 0,
    offsetZ: 0,
    busStops: [],
    speedCameras: [],
    activeTarget: null,
  };
}
