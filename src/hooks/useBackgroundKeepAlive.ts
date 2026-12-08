import { useEffect, useRef, useState, useCallback } from 'react';
import { tacticalAudio } from '../utils/audio';
import { TacticalNotificationService } from '../utils/browserNotifications';
import { getUserScopedItem, setUserScopedItem } from '../services/userStateService';

interface UseBackgroundKeepAliveProps {
  uid?: string | null;
  onResumeFromBackground?: () => void;
  onBackgroundTick?: () => void;
}

export function useBackgroundKeepAlive({
  uid = null,
  onResumeFromBackground,
  onBackgroundTick,
}: UseBackgroundKeepAliveProps = {}) {
  const [backgroundModeEnabled, setBackgroundModeEnabled] = useState<boolean>(() => {
    const saved = getUserScopedItem(uid, 'background_mode');
    return saved === null ? true : saved === 'true';
  });
  const [isInBackground, setIsInBackground] = useState<boolean>(
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const [keepAliveAudioActive, setKeepAliveAudioActive] = useState<boolean>(false);

  const workerRef = useRef<Worker | null>(null);
  const wakeLockRef = useRef<any>(null);
  const resumeCbRef = useRef(onResumeFromBackground);
  resumeCbRef.current = onResumeFromBackground;
  const tickCbRef = useRef(onBackgroundTick);
  tickCbRef.current = onBackgroundTick;

  const activateMediaAndAudioKeepAlive = useCallback(() => {
    const audioOk = tacticalAudio.startSilentKeepAlive();
    setKeepAliveAudioActive(audioOk);

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'ARES-X Terminal 24/7',
          artist: 'Hyperliquid L1 · Escudo Verde Plus',
          album: 'Vigilancia Autónoma en Segundo Plano',
          artwork: [
            { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          ],
        });
        navigator.mediaSession.playbackState = 'playing';
      } catch {
        // MediaSession unsupported in this WebView
      }
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    if (document.visibilityState !== 'visible') return;
    try {
      if (!wakeLockRef.current) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        setWakeLockActive(true);
        wakeLockRef.current.addEventListener?.('release', () => {
          wakeLockRef.current = null;
          setWakeLockActive(false);
        });
      }
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      await wakeLockRef.current?.release();
    } catch {
      // ignore
    } finally {
      wakeLockRef.current = null;
      setWakeLockActive(false);
    }
  }, []);

  // Toggle background keep-alive mode explicitly (also activates notifications & audio unlock)
  const toggleBackgroundMode = useCallback(
    async (forceState?: boolean) => {
      const next = typeof forceState === 'boolean' ? forceState : !backgroundModeEnabled;
      setBackgroundModeEnabled(next);
      setUserScopedItem(uid, 'background_mode', String(next));

      tacticalAudio.playToggle(next);
      if (next) {
        activateMediaAndAudioKeepAlive();
        await requestWakeLock();
        await TacticalNotificationService.requestPermission();
        tacticalAudio.speakTacticalVoice(
          'Modo segundo plano activado. ARES-X seguirá vigilando el mercado aunque cambies de aplicación.',
          { priority: 'high' }
        );
      } else {
        tacticalAudio.stopSilentKeepAlive();
        setKeepAliveAudioActive(false);
        await releaseWakeLock();
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'none';
          } catch {}
        }
        tacticalAudio.speakTacticalVoice('Modo segundo plano desactivado.', { priority: 'high' });
      }
      return next;
    },
    [activateMediaAndAudioKeepAlive, backgroundModeEnabled, releaseWakeLock, requestWakeLock, uid]
  );

  // Unlock silent audio keep-alive on first user gesture whenever backgroundModeEnabled is true
  useEffect(() => {
    if (!backgroundModeEnabled) {
      tacticalAudio.stopSilentKeepAlive();
      setKeepAliveAudioActive(false);
      releaseWakeLock();
      return;
    }

    const handleFirstGesture = () => {
      activateMediaAndAudioKeepAlive();
      requestWakeLock();
    };

    window.addEventListener('pointerdown', handleFirstGesture, { once: true, passive: true });
    window.addEventListener('keydown', handleFirstGesture, { once: true, passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, [backgroundModeEnabled, activateMediaAndAudioKeepAlive, requestWakeLock, releaseWakeLock]);

  // Dedicated Web Worker heartbeat so timers remain alive when app is minimized/backgrounded
  useEffect(() => {
    if (!backgroundModeEnabled || typeof Worker === 'undefined') return;

    let blobUrl: string | null = null;
    try {
      const workerCode = `
        let timer = null;
        self.onmessage = function(e) {
          if (e.data === 'START') {
            if (timer) clearInterval(timer);
            timer = setInterval(function() { self.postMessage('TICK'); }, 3000);
          } else if (e.data === 'STOP') {
            if (timer) clearInterval(timer);
            timer = null;
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);
      workerRef.current = worker;
      worker.onmessage = (ev) => {
        if (ev.data === 'TICK') {
          tickCbRef.current?.();
        }
      };
      worker.postMessage('START');
    } catch {
      // Fallback if Worker blocked by CSP
    }

    return () => {
      try {
        workerRef.current?.postMessage('STOP');
        workerRef.current?.terminate();
      } catch {}
      workerRef.current = null;
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [backgroundModeEnabled]);

  // Handle visibilitychange / focus when user switches back from another app
  useEffect(() => {
    const handleVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      setIsInBackground(hidden);
      if (!hidden && backgroundModeEnabled) {
        activateMediaAndAudioKeepAlive();
        requestWakeLock();
        resumeCbRef.current?.();
      }
    };

    const handleFocusOrOnline = () => {
      if (backgroundModeEnabled) {
        activateMediaAndAudioKeepAlive();
        resumeCbRef.current?.();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocusOrOnline);
    window.addEventListener('online', handleFocusOrOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocusOrOnline);
      window.removeEventListener('online', handleFocusOrOnline);
    };
  }, [backgroundModeEnabled, activateMediaAndAudioKeepAlive, requestWakeLock]);

  return {
    backgroundModeEnabled,
    setBackgroundModeEnabled,
    toggleBackgroundMode,
    isInBackground,
    wakeLockActive,
    keepAliveAudioActive,
  };
}
