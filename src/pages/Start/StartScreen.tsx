import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CircleUser, Lock, LogOut } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useMenuAccess } from '@/hooks/useMenuAccess';
import { useActiveArea } from '@/hooks/useActiveArea';
import { useKiWatchPreference } from '@/hooks/useKiWatchPreference';
import { AREAS, canOpenArea, type AreaDef } from '@/lib/start/areas';
import ThemeSelector from '@/components/ThemeSelector';
import { NotificationCenter } from '@/components/infinity/NotificationCenter';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu';

function AreaCard({ area, enabled, onOpen }: { area: AreaDef; enabled: boolean; onOpen: () => void }) {
  const Icon = area.icon;
  const body = (
    <>
      <Icon style={{ color: area.iconColor, width: 34, height: 34 }} strokeWidth={1.75} aria-hidden />
      <h2 className="mt-4 text-[22px] font-semibold leading-tight text-white">{area.title}</h2>
      <p className="mt-1.5 text-sm leading-snug" style={{ color: area.textColor }}>{area.description}</p>
      <div className="mt-5 h-px w-full" style={{ backgroundColor: area.divider }} />
      <div className="mt-3 flex items-center justify-between text-sm font-medium text-white">
        <span>{enabled ? 'Öffnen' : 'Kein Zugriff'}</span>
        {enabled ? <ArrowUpRight className="h-5 w-5" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />}
      </div>
    </>
  );
  const cls = 'flex h-full flex-col rounded-2xl p-4 text-left';
  if (!enabled) {
    return <div data-testid={`start-card-${area.id}`} aria-disabled="true" className={`${cls} cursor-not-allowed opacity-60`} style={{ backgroundColor: area.bg }}>{body}</div>;
  }
  return (
    <Link data-testid={`start-card-${area.id}`} to={`/bereich/${area.id}`} onClick={onOpen}
      className={`${cls} transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#3182ed]`}
      style={{ backgroundColor: area.bg }}>
      {body}
    </Link>
  );
}

function AdminCard({ area, enabled, onOpen }: { area: AreaDef; enabled: boolean; onOpen: () => void }) {
  const Icon = area.icon;
  const body = (
    <>
      <div className="flex items-start gap-4">
        <Icon style={{ color: area.iconColor, width: 36, height: 36 }} strokeWidth={1.75} className="flex-shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px] font-semibold leading-tight text-white">{area.title}</h2>
          <p className="mt-1 text-sm leading-snug" style={{ color: area.textColor }}>{area.description}</p>
        </div>
        <Lock className="h-5 w-5 flex-shrink-0" style={{ color: area.iconColor }} aria-hidden />
      </div>
      <div className="mt-4 h-px w-full" style={{ backgroundColor: area.divider }} />
      <p className="mt-3 text-sm" style={{ color: '#d1d5db' }}>Zugang ausschließlich für Super-Admins</p>
    </>
  );
  const cls = 'block rounded-2xl p-4 text-left';
  if (!enabled) {
    return <div data-testid="start-card-administration" aria-disabled="true" className={`${cls} cursor-not-allowed`} style={{ backgroundColor: area.bg }}>{body}</div>;
  }
  return (
    <Link data-testid="start-card-administration" to="/bereich/administration" onClick={onOpen}
      className={`${cls} transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#3182ed]`}
      style={{ backgroundColor: area.bg }}>
      {body}
    </Link>
  );
}

/** Freigegebener Startbildschirm: Auswahl des Arbeitsbereichs nach dem Login. */
export default function StartScreen() {
  const { profile, signOut } = useAuth();
  const { roles, limits, ready } = useMenuAccess();
  const { setArea } = useActiveArea();
  const kiWatch = useKiWatchPreference();

  useEffect(() => {
    document.title = 'Start — ALIXWORK';
    // Dekorative Lichteffekte des App-Designs gehören nicht zum freigegebenen Entwurf.
    document.documentElement.classList.add('alix-start-active');
    return () => document.documentElement.classList.remove('alix-start-active');
  }, []);

  const main = AREAS.filter(a => a.id !== 'administration');
  const admin = AREAS.find(a => a.id === 'administration')!;

  return (
    <div className="alix-start relative z-10 min-h-screen w-full bg-background text-foreground px-4 py-6 sm:px-6 sm:py-10" style={{ isolation: 'isolate' }}>
      {/* Die fünf farbigen Karten bleiben in beiden Ansichten unverändert. */}
      <style>{`html.alix-start-active::before,html.alix-start-active::after{display:none!important}.alix-start .alix-start-bell button{background:transparent!important;border:0!important;box-shadow:none!important;backdrop-filter:none!important;opacity:1!important}.alix-start .alix-start-bell button svg{color:hsl(var(--foreground))!important;stroke:hsl(var(--foreground))!important;width:24px!important;height:24px!important;opacity:1!important}`}</style>
      <div className="mx-auto w-full max-w-[960px] rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-10">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-5">
          <div className="text-2xl font-bold tracking-tight" aria-label="ALIXWORK">
            <span className="text-foreground">ALIX</span><span className="text-primary">WORK</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <ThemeSelector />
            <div className="alix-start-bell">
              <NotificationCenter />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Profil" className="inline-flex h-9 w-9 items-center justify-center rounded-xl hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <CircleUser className="h-6 w-6 text-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="truncate">{profile?.full_name || profile?.email || 'Mein Profil'}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild><Link to="/einstellungen/personalisierung">Personalisierung</Link></DropdownMenuItem>
                <DropdownMenuItem asChild><Link to="/einstellungen/mobile-geraete">Meine Geräte</Link></DropdownMenuItem>
                <DropdownMenuItem asChild><Link to="/sicherheit">Sicherheit</Link></DropdownMenuItem>
                <DropdownMenuCheckboxItem checked={kiWatch.enabled} disabled={!kiWatch.ready || kiWatch.saving}
                  onCheckedChange={v => kiWatch.setEnabled(v === true)}>KI WATCH nutzen</DropdownMenuCheckboxItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={signOut} className="text-destructive"><LogOut className="mr-2 h-4 w-4" /> Abmelden</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <div role="main" className="pt-8 sm:pt-10">
          <div className="text-center">
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl text-foreground">Willkommen bei ALIXWORK</h1>
            <p className="mt-2 text-base text-muted-foreground">Wähle deinen Arbeitsbereich.</p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:auto-rows-fr">
            {main.map(a => <AreaCard key={a.id} area={a} enabled={canOpenArea(a.id, roles, ready, limits)} onOpen={() => setArea(a.id)} />)}
          </div>
          <div className="mt-4">
            <AdminCard area={admin} enabled={canOpenArea('administration', roles, ready, limits)} onOpen={() => setArea('administration')} />
          </div>
        </div>

        <footer className="pt-8 text-center text-xs tracking-wide text-muted-foreground">ALIXWORK 2027 · ALIX LASERS GROUP</footer>
      </div>
    </div>
  );
}
