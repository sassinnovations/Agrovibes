let serverClockOffsetMs = 0;

/** Track server-to-device clock offset from HTTP Date headers so 30-min payment countdowns stay exact. */
export function syncServerClock(dateHeader?: string | null): void {
  if (!dateHeader) return;
  const serverMs = Date.parse(dateHeader);
  if (!Number.isFinite(serverMs)) return;
  serverClockOffsetMs = serverMs - Date.now();
}

export function getServerNow(): number {
  return Date.now() + serverClockOffsetMs;
}
