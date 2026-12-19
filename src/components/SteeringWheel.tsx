import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SteeringWheelStyle, VehicleId } from '../street/vehicles/vehicleRegistry';

interface SteeringWheelProps {
  onSteerChange: (steerAnalog: number) => void;
  disabled?: boolean;
  sizeScale?: number;
  rimWidth?: number;
  styleVariant?: SteeringWheelStyle;
  vehicleId?: VehicleId;
}

const MAX_WHEEL_DEG = 360;

type ResolvedWheelStyle = Exclude<SteeringWheelStyle, 'auto'>;

function resolveWheelStyle(variant: SteeringWheelStyle, vehicleId?: VehicleId): ResolvedWheelStyle {
  if (variant !== 'auto') return variant;
  switch (vehicleId) {
    case 'motorbike':
    case 'autorickshaw':
    case 'tuk-tuk':
      return 'handlebar';
    case 'ksrtc-bus':
    case 'local-bus':
    case 'double-decker':
    case 'lorry':
    case 'jcb':
      return 'bus';
    case 'supercar':
    case 'helicopter':
      return 'yoke';
    case 'suv-jeep':
    case 'pickup':
      return 'sport';
    default:
      return 'classic';
  }
}

export default function SteeringWheel({
  onSteerChange,
  disabled = false,
  sizeScale = 1.08,
  rimWidth = 10,
  styleVariant = 'auto',
  vehicleId,
}: SteeringWheelProps) {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const [wheelDeg, setWheelDeg] = useState(0);
  const draggingRef = useRef<{ active: boolean; lastAngle: number; deg: number }>({
    active: false,
    lastAngle: 0,
    deg: 0,
  });
  const springRafRef = useRef<number>(0);

  const resolvedStyle = useMemo(
    () => resolveWheelStyle(styleVariant, vehicleId),
    [styleVariant, vehicleId],
  );
  const clampedScale = Math.max(0.7, Math.min(1.65, sizeScale));
  const clampedRim = Math.max(5, Math.min(15, rimWidth));
  const boxPx = Math.round(108 * clampedScale);
  const maxTurnDeg = resolvedStyle === 'handlebar' ? 95 : resolvedStyle === 'yoke' ? 210 : MAX_WHEEL_DEG;

  const cancelSpring = () => {
    if (springRafRef.current) {
      cancelAnimationFrame(springRafRef.current);
      springRafRef.current = 0;
    }
  };

  const emitSteer = useCallback(
    (deg: number) => {
      // Counter-clockwise drag (negative visual deg) steers left (+1); clockwise steers right (-1)
      const analog = Math.max(-1, Math.min(1, -deg / maxTurnDeg));
      onSteerChange(Math.abs(analog) < 0.015 ? 0 : analog);
    },
    [maxTurnDeg, onSteerChange],
  );

  const startSpringBack = useCallback(() => {
    cancelSpring();
    const step = () => {
      if (draggingRef.current.active) return;
      const cur = draggingRef.current.deg;
      if (Math.abs(cur) < 1.2) {
        draggingRef.current.deg = 0;
        setWheelDeg(0);
        onSteerChange(0);
        springRafRef.current = 0;
        return;
      }
      const next = cur * 0.78;
      draggingRef.current.deg = next;
      setWheelDeg(next);
      emitSteer(next);
      springRafRef.current = requestAnimationFrame(step);
    };
    springRafRef.current = requestAnimationFrame(step);
  }, [emitSteer, onSteerChange]);

  useEffect(() => {
    return () => {
      cancelSpring();
      onSteerChange(0);
    };
  }, [onSteerChange]);

  const computePointerAngle = (clientX: number, clientY: number): number => {
    const el = wheelRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    return Math.atan2(clientY - cy, clientX - cx);
  };

  return (
    <div
      ref={wheelRef}
      role="slider"
      aria-label="Steering wheel"
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={Math.round((wheelDeg / maxTurnDeg) * 100)}
      style={{ width: `${boxPx}px`, height: `${boxPx}px` }}
      onPointerDown={(e) => {
        if (disabled) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        cancelSpring();
        const angle = computePointerAngle(e.clientX, e.clientY);
        draggingRef.current.active = true;
        draggingRef.current.lastAngle = angle;
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current.active || disabled) return;
        const nextAngle = computePointerAngle(e.clientX, e.clientY);
        const deltaRad = Math.atan2(
          Math.sin(nextAngle - draggingRef.current.lastAngle),
          Math.cos(nextAngle - draggingRef.current.lastAngle),
        );
        draggingRef.current.lastAngle = nextAngle;
        const nextDeg = Math.max(
          -maxTurnDeg,
          Math.min(maxTurnDeg, draggingRef.current.deg + (deltaRad * 180) / Math.PI),
        );
        draggingRef.current.deg = nextDeg;
        setWheelDeg(nextDeg);
        emitSteer(nextDeg);
      }}
      onPointerUp={() => {
        if (!draggingRef.current.active) return;
        draggingRef.current.active = false;
        startSpringBack();
      }}
      onPointerCancel={() => {
        if (!draggingRef.current.active) return;
        draggingRef.current.active = false;
        startSpringBack();
      }}
      onLostPointerCapture={() => {
        if (!draggingRef.current.active) return;
        draggingRef.current.active = false;
        startSpringBack();
      }}
      className={`touch-none select-none relative flex items-center justify-center cursor-grab active:cursor-grabbing ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      }`}
    >
      <div
        className="w-full h-full flex items-center justify-center will-change-transform"
        style={{ transform: `rotate(${wheelDeg}deg)` }}
      >
        <svg
          viewBox="0 0 120 120"
          className="w-full h-full drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]"
          aria-hidden="true"
        >
          {resolvedStyle === 'handlebar' ? (
            <>
              {/* Transparent handlebar silhouette (zero circle fill inside) */}
              <path
                d="M 10 64 Q 32 50 60 52 Q 88 50 110 64"
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={Math.max(5, clampedRim * 0.65)}
                strokeLinecap="round"
              />
              {/* Left & right rubber grips */}
              <path
                d="M 8 66 L 26 57"
                fill="none"
                stroke="#1e293b"
                strokeWidth={Math.max(8, clampedRim * 1.05)}
                strokeLinecap="round"
              />
              <path
                d="M 112 66 L 94 57"
                fill="none"
                stroke="#1e293b"
                strokeWidth={Math.max(8, clampedRim * 1.05)}
                strokeLinecap="round"
              />
              <path d="M 60 52 L 60 66" fill="none" stroke="#94a3b8" strokeWidth="6" strokeLinecap="round" />
              <circle cx="60" cy="60" r="10" fill="#0f172a" stroke="#38bdf8" strokeWidth="2.2" />
              <circle cx="60" cy="60" r="3.5" fill="#38bdf8" />
            </>
          ) : resolvedStyle === 'yoke' ? (
            <>
              {/* F1 / GT Yoke — transparent center with side grips & flat bottom */}
              <path
                d="M 22 24 C 12 42 12 78 24 94 L 96 94 C 108 78 108 42 98 24"
                fill="none"
                stroke="#1e293b"
                strokeWidth={clampedRim}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M 22 24 C 12 42 12 78 24 94 L 96 94 C 108 78 108 42 98 24"
                fill="none"
                stroke="#64748b"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
              <path d="M 16 46 L 16 74" fill="none" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
              <path d="M 104 46 L 104 74" fill="none" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
              <path d="M 18 59 L 102 59" fill="none" stroke="#475569" strokeWidth="7" strokeLinecap="round" />
              <rect x="44" y="49" width="32" height="20" rx="5" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
              <circle cx="60" cy="59" r="3.5" fill="#38bdf8" />
            </>
          ) : resolvedStyle === 'bus' ? (
            <>
              {/* Heavy Bus / Lorry 4-spoke wheel — strictly transparent inside */}
              <circle
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="#1e293b"
                strokeWidth={clampedRim}
              />
              <circle cx="60" cy="60" r="50" fill="none" stroke="#64748b" strokeWidth="1.2" opacity="0.7" />
              <path
                d="M 16 46 L 45 55 M 104 46 L 75 55 M 24 88 L 48 69 M 96 88 L 72 69"
                fill="none"
                stroke="#64748b"
                strokeWidth="6.5"
                strokeLinecap="round"
              />
              <rect x="57" y="5" width="6" height="10" rx="1.5" fill="#f59e0b" />
              <circle cx="60" cy="60" r="14" fill="#0f172a" stroke="#94a3b8" strokeWidth="2" />
              <circle cx="60" cy="60" r="4.5" fill="#f59e0b" />
            </>
          ) : resolvedStyle === 'sport' ? (
            <>
              {/* Sport 3-spoke leather-stitch look with bright top stripe — zero center fill */}
              <circle
                cx="60"
                cy="60"
                r="49"
                fill="none"
                stroke="#0f172a"
                strokeWidth={clampedRim}
              />
              <circle
                cx="60"
                cy="60"
                r="49"
                fill="none"
                stroke="#ef4444"
                strokeWidth="1.6"
                strokeDasharray="4 4"
                opacity="0.75"
              />
              <rect x="56" y="4" width="8" height="11" rx="2" fill="#ef4444" />
              <path
                d="M 15 58 L 45 58 M 75 58 L 105 58 M 60 72 L 60 105"
                fill="none"
                stroke="#94a3b8"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <circle cx="60" cy="60" r="15" fill="#0f172a" stroke="#ef4444" strokeWidth="2" />
              <circle cx="60" cy="60" r="5" fill="#ef4444" />
            </>
          ) : (
            <>
              {/* Classic 3-spoke transparent wheel (no dark circle fill inside!) */}
              <circle
                cx="60"
                cy="60"
                r="49"
                fill="none"
                stroke="#1e293b"
                strokeWidth={clampedRim}
              />
              <circle cx="60" cy="60" r="49" fill="none" stroke="#94a3b8" strokeWidth="1.4" opacity="0.6" />
              <rect x="56" y="5" width="8" height="10" rx="2" fill="#38bdf8" />
              <path
                d="M 15 57 L 45 57 M 75 57 L 105 57 M 60 72 L 60 104"
                fill="none"
                stroke="#64748b"
                strokeWidth="6.5"
                strokeLinecap="round"
              />
              <circle cx="60" cy="60" r="15" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
              <circle cx="60" cy="60" r="5" fill="#38bdf8" />
            </>
          )}
        </svg>
      </div>
    </div>
  );
}
