import { useEffect, useRef } from 'react';
import * as Updates from 'expo-updates';
import { Kiosk } from '@/modules/kiosk';
import { useActivity } from './activity';
import { restartApp } from './restartApp';
import { useGuestBusy } from './useGuestBusy';

// Restart between these hours (tablet time), when restaurants are closed
const FROM_HOUR = 3;
const UNTIL_HOUR = 5;
// Only when nobody has touched the tablet for this long
const IDLE_MS = 10 * 60 * 1000;
// Longer than the window, so the app that starts after a restart doesn't restart again that night
const MIN_UPTIME_MS = 3 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 5 * 60 * 1000;
const ABANDONED_MS = 30 * 60 * 1000;
const MAX_UPTIME_MS = 26 * 60 * 60 * 1000;

/**
 * Restarts the app once a night while the tablet is idle, so a tablet left on for weeks starts each
 * day with fresh memory and connections, and picks up any downloaded update. Release builds only.
 */
export const NightlyRestart = () => {
  const guestBusy = useGuestBusy();
  const busy = useRef(guestBusy);
  busy.current = guestBusy;

  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    const startedAt = Date.now();
    const id = setInterval(() => {
      const hour = new Date().getHours();
      const uptime = Date.now() - startedAt;
      const untouched = Date.now() - useActivity.getState().lastTouch;
      if (untouched < IDLE_MS) return;
      const night = hour >= FROM_HOUR && hour < UNTIL_HOUR;
      if (night && uptime >= MIN_UPTIME_MS && (!busy.current || untouched >= ABANDONED_MS)) {
        (Kiosk.canReboot() ? Kiosk.reboot() : restartApp()).catch(() => restartApp().catch(() => {}));
      } else if (uptime >= MAX_UPTIME_MS && !busy.current) {
        restartApp().catch(() => {});
      }
    }, CHECK_EVERY_MS);
    return () => clearInterval(id);
  }, []);

  return null;
};
