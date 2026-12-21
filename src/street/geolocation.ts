export interface PlayerLocationSuccess {
  ok: true;
  lat: number;
  lon: number;
  accuracyM: number;
}

export interface PlayerLocationFailure {
  ok: false;
  reason: 'unavailable' | 'denied' | 'timeout' | 'error';
  message: string;
}

export type PlayerLocationResult = PlayerLocationSuccess | PlayerLocationFailure;

function getPos(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

function mapGeolocationError(err: unknown): PlayerLocationFailure {
  const code =
    err && typeof err === 'object' && 'code' in err ? Number((err as { code?: unknown }).code) : 0;
  const rawMsg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || '').toLowerCase()
      : '';
  if (rawMsg.includes('permissions policy') || rawMsg.includes('feature policy')) {
    return {
      ok: false,
      reason: 'denied',
      message: 'Location blocked by frame policy — reload preview or open shared URL',
    };
  }
  if (code === 1) {
    return {
      ok: false,
      reason: 'denied',
      message: 'Location denied — allow GPS in browser settings & reload',
    };
  }
  if (code === 3) {
    return {
      ok: false,
      reason: 'timeout',
      message: 'GPS timed out — move outdoors or retry',
    };
  }
  if (code === 2) {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'GPS unavailable on this device',
    };
  }
  return {
    ok: false,
    reason: 'error',
    message: 'Could not get your location',
  };
}

/**
 * Fetches the player's current location with a two-stage strategy:
 * 1) High-accuracy GPS fix (fast timeout, accepts 30s cached fix).
 * 2) Automatic fallback to standard/network accuracy (Wi-Fi/cell, 5m cache)
 *    so desktops, indoors, and slow mobile GPS locks succeed reliably.
 */
export async function requestPlayerLocation(): Promise<PlayerLocationResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'Location is unavailable in this browser',
    };
  }

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'Location requires HTTPS',
    };
  }

  try {
    const pos = await getPos({
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 30000,
    });
    return {
      ok: true,
      lat: pos.coords.latitude,
      lon: pos.coords.longitude,
      accuracyM: pos.coords.accuracy,
    };
  } catch (err) {
    const mapped = mapGeolocationError(err);
    if (mapped.reason === 'denied') {
      return mapped;
    }
  }

  try {
    const pos = await getPos({
      enableHighAccuracy: false,
      timeout: 15000,
      maximumAge: 300000,
    });
    return {
      ok: true,
      lat: pos.coords.latitude,
      lon: pos.coords.longitude,
      accuracyM: pos.coords.accuracy,
    };
  } catch (err) {
    return mapGeolocationError(err);
  }
}
