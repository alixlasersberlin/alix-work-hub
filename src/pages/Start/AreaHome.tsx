import { useEffect, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Lock } from 'lucide-react';
import { useMenuAccess } from '@/hooks/useMenuAccess';
import { useActiveArea } from '@/hooks/useActiveArea';
import { areaDef, areaNavForRoles, canOpenArea, isAreaId, leafPaths } from '@/lib/start/areas';
import { categorize, categoryIcon } from '@/lib/start/areaCategories';
import type { NavChild } from '@/lib/nav/navItems';
import { HUBS } from '@/lib/buchhaltung/hubs';
import { useFinanceAutomation } from '@/hooks/useFinanceAutomation';
import { Card, CardContent } from '@/components/ui/card';

const flatten = (items: NavChild[]): NavChild[] => items.flatMap(i => (i.children?.length ? flatten(i.children) : [i]));

/** Funktionen, die im Auftrag genannt sind, im Bestand aber nicht als eigene Funktion existieren. */
const NOT_AVAILABLE: Record<string, string[]> = {
  mdr: ['Klinische Bewertung', 'EUDAMED-Anbindung', 'Behördenkommunikation als eigener Bereich'],
};

function Denied({ admin }: { admin: boolean }) {
  return (
    <div className="mx-auto max-w-xl p-8 text-center">
      <Lock className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden />
      <h1 className="mt-4 text-xl font-semibold">Kein Zugriff auf diesen Arbeitsbereich</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {admin ? 'Die Administration ist ausschließlich Super-Admins vorbehalten.' : 'Für diesen Bereich sind dir keine Funktionen freigegeben.'}
      </p>
      <Link to="/home" className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">Zur Bereichsauswahl</Link>
    </div>
  );
}

export function BuchhaltungTiles() {
  const automation = useFinanceAutomation();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {HUBS.map(h => (
        <Link key={h.id} to={`/bereich/buchhaltung/${h.id}`} data-testid={`fibu-tile-${h.id}`}
          className="flex items-center gap-3 rounded-xl border bg-white p-3 transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          style={{ borderColor: '#e5e7eb' }}>
          <h.icon style={{ color: h.color, width: 32, height: 32 }} strokeWidth={1.75} className="flex-shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-base font-semibold" style={{ color: '#111827' }}>{h.title}</div>
            <div className="text-sm" style={{ color: '#6b7280' }}>{automation.subtitle(h)}</div>
          </div>
          <ArrowUpRight className="h-4 w-4 flex-shrink-0" style={{ color: '#9ca3af' }} aria-hidden />
        </Link>
      ))}
    </div>
  );
}

const summaryCls = 'flex cursor-pointer list-none items-center justify-between rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden';

/** Einstieg eines Arbeitsbereichs: zeigt nur, was die bestehenden Rollen des Benutzers erlauben. */
export default function AreaHome() {
  const { area: param } = useParams();
  const { roles, limits, ready } = useMenuAccess();
  const { setArea } = useActiveArea();
  const area = isAreaId(param) ? param : null;
  const allowed = !!area && canOpenArea(area, roles, ready, limits);
  const nav = useMemo(() => (area && allowed ? areaNavForRoles(area, roles, limits) : []), [area, allowed, roles, limits]);

  useEffect(() => { if (allowed && area) setArea(area); }, [allowed, area, setArea]);
  useEffect(() => { if (area) document.title = `${areaDef(area).title} — ALIXWORK`; }, [area]);

  if (!area) return <div className="p-8 text-center text-sm text-muted-foreground">Dieser Arbeitsbereich existiert nicht. <Link to="/home" className="text-primary underline">Zur Bereichsauswahl</Link></div>;
  if (!ready) return <div className="p-8 text-center text-sm text-muted-foreground">Berechtigungen werden geprüft …</div>;
  if (!allowed) return <Denied admin={area === 'administration'} />;

  const def = areaDef(area);
  const sections = nav.flatMap(top => {
    const direct = (top.children ?? []).filter(c => !c.children?.length);
    const groups = (top.children ?? []).filter(c => c.children?.length);
    const out: { title: string; items: NavChild[] }[] = [];
    if (!top.children?.length) out.push({ title: top.label, items: [top] });
    if (direct.length) out.push({ title: top.label, items: direct });
    for (const g of groups) out.push({ title: `${top.label} › ${g.label}`, items: flatten(g.children!) });
    return out;
  });
  const categories = categorize(area, sections);
  const total = new Set(leafPaths(nav)).size;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-6">
      <header className="alix-area-heading flex items-center gap-4 rounded-2xl p-4" style={{ backgroundColor: def.bg }}>
        <def.icon style={{ color: def.iconColor, width: 36, height: 36 }} strokeWidth={1.75} aria-hidden />
        <div>
          <h1 className="text-[22px] font-semibold">{def.title}</h1>
          <p className="text-sm">{def.description}</p>
        </div>
      </header>

      {area === 'buchhaltung' && <BuchhaltungTiles />}

      <section aria-label="Funktionen dieses Bereichs" className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {area === 'buchhaltung' ? 'Weitere Funktionen der Buchhaltung' : 'Funktionen'} ({total})
        </h2>
        <div className="space-y-2">
          {categories.map(cat => {
            const Icon = categoryIcon(cat.name);
            const groups = (sec: typeof sections) => sec.map((s, idx) => (
              <details key={`${s.title}-${idx}`} className="group/sub rounded-lg border border-border">
                <summary className={`${summaryCls} px-4 py-3 text-sm font-semibold`}>
                  <span>{s.title}</span><ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open/sub:rotate-180" aria-hidden />
                </summary>
                <ul className="space-y-0.5 px-2 pb-2">
                  {s.items.filter(i => !i.path.startsWith('#')).map((i, k) => (
                    <li key={`${i.path}-${k}`}>
                      <Link to={i.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
                        <i.icon className="h-4 w-4 flex-shrink-0" /> <span className="truncate">{i.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            ));
            if (!cat.name) return <div key="alle" className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 [&>details]:bg-card">{groups(cat.sections)}</div>;
            return (
              <Card key={cat.name} data-testid="area-category">
                <details className="group">
                  <summary className={`${summaryCls} gap-3 px-5 py-4 text-base font-bold uppercase tracking-wide`}>
                    <span className="flex items-center gap-3"><Icon className="h-5 w-5 shrink-0" aria-hidden />{cat.name}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <CardContent className="grid grid-cols-1 items-start gap-2 pt-0 md:grid-cols-2 xl:grid-cols-3">{groups(cat.sections)}</CardContent>
                </details>
              </Card>
            );
          })}
        </div>
      </section>

      {NOT_AVAILABLE[area] && (
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
          Im System derzeit nicht als eigene Funktion vorhanden: {NOT_AVAILABLE[area].join(', ')}.
        </p>
      )}
    </div>
  );
}
