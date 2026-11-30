'use client';

import { useState, useEffect, useCallback } from 'react';

interface PrinterStatus {
  online: boolean;
  lastSeen: string | null;
  ageSeconds: number | null;
  loading: boolean;
  printingPaused: boolean;
  pauseMessage: string | null;
  maxAutoPrintPages: number;
}

interface PrinterStatusApiResponse {
  online?: boolean;
  lastSeen?: string | null;
  ageSeconds?: number | null;
  printingPaused?: boolean;
  pauseMessage?: string | null;
  maxAutoPrintPages?: number;
}

// In-memory module cache to deduplicate simultaneous calls across multiple components
const cacheMap = new Map<string, { data: PrinterStatusApiResponse; timestamp: number }>();
const inFlightMap = new Map<string, Promise<PrinterStatusApiResponse>>();
const CACHE_TTL_MS = 8_000; // 8 seconds client cache so admin toggles appear quickly

async function fetchStationStatus(stationId?: string): Promise<PrinterStatusApiResponse> {
  const cacheKey = stationId || '__default__';
  const now = Date.now();

  const cached = cacheMap.get(cacheKey);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  const existingInFlight = inFlightMap.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const url = stationId
    ? `/api/printer-status?station_id=${encodeURIComponent(stationId)}`
    : '/api/printer-status';

  const promise: Promise<PrinterStatusApiResponse> = fetch(url)
    .then(async (res) => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = (await res.json()) as PrinterStatusApiResponse;
      cacheMap.set(cacheKey, { data, timestamp: Date.now() });
      return data;
    })
    .finally(() => {
      inFlightMap.delete(cacheKey);
    });

  inFlightMap.set(cacheKey, promise);
  return promise;
}

export function usePrinterStatus(pollIntervalMs = 30_000, stationId?: string): PrinterStatus {
  const [status, setStatus] = useState<PrinterStatus>({
    online: true, // Optimistic default until we know
    lastSeen: null,
    ageSeconds: null,
    loading: true,
    printingPaused: false,
    pauseMessage: null,
    maxAutoPrintPages: 25,
  });

  const check = useCallback(async () => {
    // NEVER poll if tab is hidden / device is locked to prevent Vercel CDN request bleed
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }

    try {
      const data = await fetchStationStatus(stationId);
      setStatus({
        online: Boolean(data.online),
        lastSeen: data.lastSeen ?? null,
        ageSeconds: data.ageSeconds ?? null,
        loading: false,
        printingPaused: Boolean(data.printingPaused),
        pauseMessage: data.pauseMessage ?? null,
        maxAutoPrintPages:
          typeof data.maxAutoPrintPages === 'number' ? data.maxAutoPrintPages : 25,
      });
    } catch {
      // Network error — assume offline
      setStatus((prev) => ({ ...prev, online: false, loading: false }));
    }
  }, [stationId]);

  useEffect(() => {
    // Initial check
    queueMicrotask(() => {
      check();
    });

    // Poll on interval (only when tab is visible)
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && !document.hidden) {
        check();
      }
    }, pollIntervalMs);

    // Instant refresh when user returns to tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        check();
      }
    };
    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', check);

    return () => {
      clearInterval(timer);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', check);
    };
  }, [check, pollIntervalMs]);

  return status;
}
