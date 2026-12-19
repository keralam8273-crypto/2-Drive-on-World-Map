import { HornKind, HornToneProfile } from './vehicles/vehicleTypes';

export interface VehicleAudioController {
  setMuted: (muted: boolean) => void;
  setPaused: (paused: boolean) => void;
  setDriveActive: (active: boolean) => void;
  suspendNow: () => void;
  updateEngine: (speedMps: number, maxSpeedMps: number, baseHz: number, throttling: boolean) => void;
  playHorn: (kind: HornKind, toneProfile?: HornToneProfile) => void;
  dispose: () => void;
}

export function createVehicleAudioController(): VehicleAudioController {
  let ctx: AudioContext | null = null;
  let engineOscA: OscillatorNode | null = null;
  let engineOscB: OscillatorNode | null = null;
  let engineFilter: BiquadFilterNode | null = null;
  let engineGain: GainNode | null = null;

  let muted = false;
  let paused = false;
  let tabHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;
  let driveActive = false;
  let lastHornAt = 0;

  const ensureContext = (): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!ctx) {
      try {
        ctx = new AudioCtx();
        engineFilter = ctx.createBiquadFilter();
        engineFilter.type = 'lowpass';
        engineFilter.frequency.value = 260;
        engineFilter.Q.value = 1.4;

        engineGain = ctx.createGain();
        engineGain.gain.value = 0;

        engineOscA = ctx.createOscillator();
        engineOscA.type = 'sawtooth';
        engineOscA.frequency.value = 56;

        engineOscB = ctx.createOscillator();
        engineOscB.type = 'triangle';
        engineOscB.frequency.value = 112;

        engineOscA.connect(engineFilter);
        engineOscB.connect(engineFilter);
        engineFilter.connect(engineGain);
        engineGain.connect(ctx.destination);

        engineOscA.start();
        engineOscB.start();
      } catch {
        ctx = null;
      }
    }

    if (ctx && ctx.state === 'suspended' && !muted && !paused && !tabHidden) {
      ctx.resume().catch(() => {});
    }
    return ctx;
  };

  const silenceEngine = () => {
    if (ctx && engineGain) {
      try {
        engineGain.gain.cancelScheduledValues(ctx.currentTime);
        engineGain.gain.setValueAtTime(0, ctx.currentTime);
      } catch {
        engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      }
    }
  };

  const suspendNow = () => {
    silenceEngine();
    if (ctx && ctx.state === 'running') {
      ctx.suspend().catch(() => {});
    }
  };

  const handleVisibilityOrHide = () => {
    tabHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;
    if (tabHidden) {
      suspendNow();
    } else if (!muted && !paused && driveActive && ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };

  const handlePageHideOrBlur = () => {
    suspendNow();
  };

  const handleFocus = () => {
    tabHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;
    if (!tabHidden && !muted && !paused && driveActive && ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };

  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', handlePageHideOrBlur);
    window.addEventListener('blur', handlePageHideOrBlur);
    window.addEventListener('focus', handleFocus);
  }

  return {
    setMuted: (nextMuted) => {
      muted = nextMuted;
      if (muted) suspendNow();
    },
    setPaused: (nextPaused) => {
      paused = nextPaused;
      if (paused) suspendNow();
    },
    setDriveActive: (active) => {
      driveActive = active;
      if (!active) suspendNow();
    },
    suspendNow,
    updateEngine: (speedMps, maxSpeedMps, baseHz, throttling) => {
      if (muted || paused || tabHidden || !driveActive) {
        silenceEngine();
        return;
      }

      // Only initialize engine synth once player actually drives (respects browser autoplay policy cleanly)
      if (!ctx && Math.abs(speedMps) < 0.3 && !throttling) return;
      const audio = ensureContext();
      if (!audio || !engineOscA || !engineOscB || !engineFilter || !engineGain) return;

      const speedRatio = Math.min(1.2, Math.abs(speedMps) / Math.max(8, maxSpeedMps));
      const rpmPitch = baseHz * (0.95 + speedRatio * 1.65 + (throttling ? 0.14 : 0));
      const targetVol = throttling || speedRatio > 0.04 ? 0.032 + speedRatio * 0.036 : 0.014;

      const now = audio.currentTime;
      engineOscA.frequency.setTargetAtTime(rpmPitch, now, 0.05);
      engineOscB.frequency.setTargetAtTime(rpmPitch * 1.98, now, 0.05);
      engineFilter.frequency.setTargetAtTime(210 + speedRatio * 480 + (throttling ? 110 : 0), now, 0.06);
      engineGain.gain.setTargetAtTime(targetVol, now, 0.07);
    },
    playHorn: (kind, toneProfile = 'auto') => {
      if (muted || paused || tabHidden) return;
      const nowMs = performance.now();
      if (nowMs - lastHornAt < 180) return;
      lastHornAt = nowMs;

      const audio = ensureContext();
      if (!audio) return;

      const now = audio.currentTime;
      const masterGain = audio.createGain();
      const filter = audio.createBiquadFilter();
      filter.type = 'lowpass';

      const osc1 = audio.createOscillator();
      const osc2 = audio.createOscillator();

      const resolvedKind: HornKind =
        toneProfile === 'air'
          ? 'heavy'
          : toneProfile === 'city'
            ? 'auto'
            : toneProfile === 'twin'
              ? 'car'
              : kind;

      let duration = 0.28;
      if (resolvedKind === 'heavy') {
        // Deep twin-trumpet bus / lorry air horn
        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(212, now);
        osc2.frequency.setValueAtTime(268, now);
        filter.frequency.setValueAtTime(1150, now);
        duration = 0.42;
      } else if (resolvedKind === 'auto') {
        // Sharp high-pitched city / autorickshaw peeper horn
        osc1.type = 'square';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(645, now);
        osc2.frequency.setValueAtTime(795, now);
        filter.frequency.setValueAtTime(2100, now);
        duration = 0.22;
      } else if (resolvedKind === 'bike') {
        // Crisp single-tone cruiser bike horn
        osc1.type = 'square';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(510, now);
        osc2.frequency.setValueAtTime(515, now);
        filter.frequency.setValueAtTime(1700, now);
        duration = 0.2;
      } else if (resolvedKind === 'heli') {
        // Aviation twin-chime alert beacon
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(740, now);
        osc2.frequency.setValueAtTime(988, now);
        filter.frequency.setValueAtTime(2600, now);
        duration = 0.3;
      } else {
        // Crisp dual-tone car horn
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(418, now);
        osc2.frequency.setValueAtTime(524, now);
        filter.frequency.setValueAtTime(1550, now);
        duration = 0.28;
      }

      masterGain.gain.setValueAtTime(0.0001, now);
      masterGain.gain.linearRampToValueAtTime(resolvedKind === 'heavy' ? 0.14 : 0.11, now + 0.025);
      masterGain.gain.setValueAtTime(resolvedKind === 'heavy' ? 0.13 : 0.1, now + duration - 0.06);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(masterGain);
      masterGain.connect(audio.destination);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration + 0.02);
      osc2.stop(now + duration + 0.02);
    },
    dispose: () => {
      if (typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrHide);
        window.removeEventListener('pagehide', handlePageHideOrBlur);
        window.removeEventListener('blur', handlePageHideOrBlur);
        window.removeEventListener('focus', handleFocus);
      }
      if (ctx) {
        try {
          engineOscA?.stop();
          engineOscB?.stop();
          ctx.close().catch(() => {});
        } catch {
          // ignore
        }
      }
      ctx = null;
      engineOscA = null;
      engineOscB = null;
      engineFilter = null;
      engineGain = null;
    },
  };
}
