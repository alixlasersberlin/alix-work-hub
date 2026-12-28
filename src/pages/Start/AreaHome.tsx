import { useEffect, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Lock } from 'lucide-react';
import { useMenuAccess } from '@/hooks/useMenuAccess';
import { useActiveArea } from '@/hooks/useActiveArea';
import { areaDef, areaNavForRoles, canOpenArea, isAreaId, leafPaths } from '@/lib/start/areas';
import { categorize } from '@/lib/start/areaCategories';
import type { NavChild } from '@/lib/nav/navItems';
import { HUBS } from '@/lib/buchhaltung/hubs';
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
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {HUBS.map(h => (
        <Link key={h.id} to={`/bereich/buchhaltung/${h.id}`} data-testid={`fibu-tile-${h.id}`}
          className="flex items-center gap-3 rounded-xl border bg-white p-3 transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          style={{ borderColor: '#e5e7eb' }}>
          <h.icon style={{ color: h.color, width: 32, height: 32 }} strokeWidth={1.75} className="flex-shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-base font-semibold" style={{ color: '#111827' }}>{h.title}</div>
            <div className="text-sm" style={{ color: '#6b7280' }}>{h.subtitle}</div>
          </div>
          <ArrowUpRight className="h-4 w-4 flex-shrink-0" style={{ color: '#9ca3af' }} aria-hidden />
        </Link>
      ))}
    </div>
  );
}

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
        {categories.map(cat => (
        <div key={cat.name ?? 'alle'} className="space-y-2" data-testid="area-category">
          {cat.name && <h3 className="pt-2 text-base font-semibold text-foreground">{cat.name}</h3>}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {cat.sections.map((s, idx) => (
            <Card key={`${s.title}-${idx}`}>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-6 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
                  <span>{s.title}</span><ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
              <CardContent className="pt-0">
                <ul className="space-y-0.5">
                  {s.items.filter(i => !i.path.startsWith('#')).map((i, k) => (
                    <li key={`${i.path}-${k}`}>
                      <Link to={i.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
                        <i.icon className="h-4 w-4 flex-shrink-0" /> <span className="truncate">{i.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
              </details>
            </Card>
          ))}
        </div>
        </div>
        ))}
      </section>

      {NOT_AVAILABLE[area] && (
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
          Im System derzeit nicht als eigene Funktion vorhanden: {NOT_AVAILABLE[area].join(', ')}.
        </p>
      )}
    </div>
  );
}
