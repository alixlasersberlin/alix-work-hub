import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, Lock, LayoutGrid } from 'lucide-react';
import { useMenuAccess } from '@/hooks/useMenuAccess';
import { useActiveArea } from '@/hooks/useActiveArea';
import { AREAS, areasOfPath, canOpenArea } from '@/lib/start/areas';
import { cn } from '@/lib/utils';

/** Dauerhafter Wechsel zwischen den Arbeitsbereichen in der Kopfzeile. */
export default function AreaSwitcher() {
  const { roles, limits, ready } = useMenuAccess();
  const { area, setArea } = useActiveArea();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const open = useMemo(() => Object.fromEntries(AREAS.map(a => [a.id, canOpenArea(a.id, roles, ready, limits)])), [roles, ready, limits]);

  // Direkt aufgerufene Seiten eines anderen Bereichs: Menü folgt der Seite.
  useEffect(() => {
    if (!ready || !area) return;
    const hits = areasOfPath(pathname, roles, limits);
    if (hits.length > 0 && !hits.includes(area)) setArea(hits[0]);
    else if (!open[area]) setArea(null);
  }, [pathname, ready, roles, limits, area, setArea, open]);

  const base = 'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap border transition-colors';
  return (
    <nav aria-label="Arbeitsbereiche" className="flex-shrink-0 border-b border-border bg-card">
      <div className="flex items-center gap-1 px-2 md:px-4 py-1.5 overflow-x-auto scroll-touch">
        <Link to="/home" className={cn(base, 'border-transparent text-foreground hover:bg-accent')} aria-label="ALIXWORK Start">
          <Home className="w-4 h-4" />
          <span className="font-semibold tracking-tight">ALIX<span style={{ color: '#3182ed' }}>WORK</span></span>
        </Link>
        <div className="w-px h-5 bg-border mx-1 flex-shrink-0" />
        {AREAS.map(a => {
          const active = area === a.id;
          const locked = !open[a.id];
          const admin = a.id === 'administration';
          if (locked) {
            return (
              <span key={a.id} aria-disabled="true" title={admin ? 'Zugang ausschließlich für Super-Admins' : 'Kein Zugriff'}
                className={cn(base, 'border-transparent text-muted-foreground/50 cursor-not-allowed select-none')}>
                <Lock className="w-3.5 h-3.5" /> {a.short}
              </span>
            );
          }
          return (
            <button key={a.id} type="button" aria-current={active ? 'page' : undefined}
              onClick={() => { setArea(a.id); navigate(`/bereich/${a.id}`); }}
              className={cn(base, active ? 'bg-primary/10 text-primary border-primary/40' : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-accent')}>
              <a.icon className="w-4 h-4" /> {a.short}
            </button>
          );
        })}
        <div className="flex-1" />
        <button type="button" onClick={() => setArea(null)} aria-pressed={area === null}
          title="Gesamtes bisheriges Menü anzeigen"
          className={cn(base, area === null ? 'bg-primary/10 text-primary border-primary/40' : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-accent')}>
          <LayoutGrid className="w-4 h-4" /> Gesamtes Menü
        </button>
      </div>
    </nav>
  );
}
