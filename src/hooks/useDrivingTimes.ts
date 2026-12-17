import { useState, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { LOST_LOGIN_TEXT } from './useLostLoginNotice';

interface DrivingResult {
  duration_text: string;
  duration_seconds: number;
  distance_text: string;
}

type DrivingTimeMap = Record<string, DrivingResult | null>;

interface CacheEntry {
  addressKey: string;
  result: DrivingResult | null;
  timestamp: number;
}

const CACHE_PREFIX = 'dt_v1_';
// Fahrtzeit wird nur einmal pro Auftrag berechnet. Neuberechnung erfolgt
// ausschließlich, wenn sich die Adresse ändert (kein Zeit-Ablauf).

function resolveAddress(order: any): string | null {
  const hasAddr = (a: any) => a && (a.city || a.address || a.street || a.zip || a.postal_code);
  const addr =
    (hasAddr(order.customers?.shipping_address) ? order.customers?.shipping_address : null) ||
    (hasAddr(order.customers?.billing_address) ? order.customers?.billing_address : null) ||
    (hasAddr(order.shipping_address) ? order.shipping_address : null) ||
    (hasAddr(order.billing_address) ? order.billing_address : null);

  if (!addr) return null;
  if (typeof addr === 'string') return addr;

  const parts = [
    addr.address || addr.street || '',
    addr.zip || addr.postal_code || '',
    addr.city || '',
    addr.country || '',
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(', ') : null;
}

function addressKey(address: string | null): string {
  return (address ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function readCache(orderId: string): CacheEntry | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + orderId);
    if (!raw) return null;
    return JSON.parse(raw) as CacheEntry;
  } catch {
    return null;
  }
}

function writeCache(orderId: string, entry: CacheEntry) {
  try {
    localStorage.setItem(CACHE_PREFIX + orderId, JSON.stringify(entry));
  } catch {
    // ignore quota errors
  }
}

function clearCache(orderId: string) {
  try { localStorage.removeItem(CACHE_PREFIX + orderId); } catch { /* noop */ }
}

export function useDrivingTimes() {
  const [drivingTimes, setDrivingTimes] = useState<DrivingTimeMap>({});
  const [loading, setLoading] = useState(false);
  const [requestedIds, setRequestedIds] = useState<Set<string>>(new Set());

  const fetchDrivingTimes = useCallback(async (orders: any[]) => {
    const cachedHits: DrivingTimeMap = {};
    const toFetch: { id: string; address: string }[] = [];
    const attemptedIds = new Set<string>();

    for (const o of orders) {
      attemptedIds.add(o.id);
      const address = resolveAddress(o);
      if (!address) continue;

      const key = addressKey(address);
      const cached = readCache(o.id);

      // Fahrtzeit nur einmal berechnen: Cache gilt permanent, solange Adresse gleich bleibt.
      // Fehlgeschlagene Einträge (result === null) werden erneut versucht.
      if (cached && cached.addressKey === key && cached.result !== null) {
        cachedHits[o.id] = cached.result;
      } else {
        // Adresse hat sich geändert oder Cache veraltet → neu abrufen
        toFetch.push({ id: o.id, address });
      }
    }

    setRequestedIds(prev => {
      const next = new Set(prev);
      attemptedIds.forEach(id => next.add(id));
      return next;
    });

    if (Object.keys(cachedHits).length > 0) {
      setDrivingTimes(prev => ({ ...prev, ...cachedHits }));
    }

    if (toFetch.length === 0) return;

    setLoading(true);
    try {
      // A locally stored token can outlive its server session. Do not call the
      // protected calculator until Auth has confirmed that session still exists.
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        toast.error(LOST_LOGIN_TEXT, { id: 'lost-login' });
        return;
      }
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) {
        if (!userError || userError.status === 401 || userError.status === 403) {
          toast.error(LOST_LOGIN_TEXT, { id: 'lost-login' });
        } else {
          toast.error('Die Anmeldung konnte nicht geprüft werden. Bitte versuchen Sie die Fahrzeitberechnung später erneut.');
        }
        return;
      }
      const { data, error } = await supabase.functions.invoke('calculate-driving-time', {
        body: { destinations: toFetch },
      });

      // The session can also end between the preflight and the calculation.
      if (error?.context?.status === 401) {
        toast.error(LOST_LOGIN_TEXT, { id: 'lost-login' });
        return;
      }
      if (!error && data?.results) {
        const results = data.results as DrivingTimeMap;
        // Cache schreiben (mit jeweiliger aktueller Adresse als Key)
        for (const item of toFetch) {
          // Nicht bearbeitete Adressen (Zeitlimit) nicht als Fehler cachen
          if (!(item.id in results)) continue;
          const result = results[item.id] ?? null;
          writeCache(item.id, {
            addressKey: addressKey(item.address),
            result,
            timestamp: Date.now(),
          });
        }
        setDrivingTimes(prev => ({ ...prev, ...results }));
      }
    } catch (e) {
      console.error('Driving time fetch failed:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  const retryFailed = useCallback(async (orders: any[]) => {
    const failed = orders.filter(o => drivingTimes[o.id] === null);
    if (failed.length === 0) return;
    // Cache fehlgeschlagener Einträge verwerfen, damit sofort neu geholt wird
    failed.forEach(o => clearCache(o.id));
    setDrivingTimes(prev => {
      const next = { ...prev };
      failed.forEach(o => { delete next[o.id]; });
      return next;
    });
    setRequestedIds(prev => {
      const next = new Set(prev);
      failed.forEach(o => next.delete(o.id));
      return next;
    });
    await fetchDrivingTimes(failed);
  }, [drivingTimes, fetchDrivingTimes]);

  return { drivingTimes, loading, requestedIds, fetchDrivingTimes, retryFailed };
}
