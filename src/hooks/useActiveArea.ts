import { useCallback, useSyncExternalStore } from 'react';
import { isAreaId, type AreaId } from '@/lib/start/areas';

/** Gewählter Arbeitsbereich (nur Anzeige des Menüs – vergibt keine Rechte). null = gesamtes Menü. */
const KEY = 'alixwork.activeArea';
const EVT = 'alixwork:active-area';

function read(): AreaId | null {
  try { const v = localStorage.getItem(KEY); return isAreaId(v) ? v : null; } catch { return null; }
}
function subscribe(cb: () => void) {
  window.addEventListener(EVT, cb);
  window.addEventListener('storage', cb);
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener('storage', cb); };
}

export function useActiveArea() {
  const area = useSyncExternalStore(subscribe, read, () => null);
  const setArea = useCallback((next: AreaId | null) => {
    try { if (next) localStorage.setItem(KEY, next); else localStorage.removeItem(KEY); } catch { /* Speicher evtl. blockiert */ }
    window.dispatchEvent(new Event(EVT));
  }, []);
  return { area, setArea };
}
