import { useCallback, useEffect, useRef, useState } from 'react';

export const OFFER_AUTOSAVE_MS = 5 * 60 * 1000;

/** Only persists changed, saveable offers; manual saves restart the deadline. */
export function useOfferAutosave(options: {
  ready: boolean;
  canSave: boolean;
  fingerprint: string;
  initiallyDirty: boolean;
  onSave: () => Promise<boolean>;
}) {
  const latest = useRef(options);
  latest.current = options;
  const saved = useRef<string | null>(null);
  const initialized = useRef(false);
  const busy = useRef(false);
  const [generation, setGeneration] = useState(0);

  const markSaved = useCallback((fingerprint: string) => {
    saved.current = fingerprint;
    setGeneration(value => value + 1);
  }, []);

  useEffect(() => {
    if (!options.ready) return;
    if (!initialized.current) {
      initialized.current = true;
      saved.current = options.initiallyDirty ? null : options.fingerprint;
    }
    const timer = window.setInterval(async () => {
      const current = latest.current;
      if (!current.ready || !current.canSave || busy.current || saved.current === current.fingerprint) return;
      busy.current = true;
      try {
        if (await current.onSave()) markSaved(current.fingerprint);
      } finally {
        busy.current = false;
      }
    }, OFFER_AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [options.ready, generation, markSaved]);

  return markSaved;
}