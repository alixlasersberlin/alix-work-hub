import { Link, useLocation } from 'react-router-dom';
import { Boxes, Globe, ShieldCheck, LayoutDashboard, MoreHorizontal, FileText, Image, Languages, History, ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';

export const productStatusLabel = (status: string) => ({
  draft: 'Entwurf', review: 'In Prüfung', approved: 'Freigegeben',
  published: 'Veröffentlicht', archived: 'Archiviert',
}[status] || status);

const sections = [
  { path: '/product-hub', label: 'Übersicht', icon: LayoutDashboard },
  { path: '/product-hub/geraete', label: 'Geräte', icon: Boxes },
  { path: '/product-hub/freigaben', label: 'Freigaben', icon: ShieldCheck },
  { path: '/product-hub/webseiten', label: 'Webseiten', icon: Globe },
  { path: '/product-hub/commerce', label: 'ALIX Commerce', icon: ShoppingBag },
];

export function ProductHubWorkspace() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Product Hub" className="flex flex-wrap items-center gap-1 border-b border-border pb-3">
      {sections.map(({ path, label, icon: Icon }) => {
        const active = path === '/product-hub' ? pathname === path : pathname.startsWith(path);
        return <Button key={path} asChild size="sm" variant={active ? 'secondary' : 'ghost'}>
          <Link to={path} aria-current={active ? 'page' : undefined}><Icon className="mr-2 h-4 w-4" />{label}</Link>
        </Button>;
      })}
      <Popover>
        <PopoverTrigger asChild><Button variant="ghost" size="sm" aria-label="Weitere Product-Hub-Bereiche" title="Weitere Bereiche"><MoreHorizontal className="h-4 w-4" /></Button></PopoverTrigger>
        <PopoverContent align="end" className="w-56 p-2">
          {[
            { path: 'medien', label: 'Bilder & Medien', icon: Image },
            { path: 'dokumente', label: 'Dokumente', icon: FileText },
            { path: 'uebersetzungen', label: 'Übersetzungen', icon: Languages },
            { path: 'verlauf', label: 'Änderungsverlauf', icon: History },
          ].map(({ path, label, icon: Icon }) => <Button key={path} asChild variant="ghost" size="sm" className="w-full justify-start"><Link to={`/product-hub/${path}`}><Icon className="mr-2 h-4 w-4" />{label}</Link></Button>)}
        </PopoverContent>
      </Popover>
    </nav>
  );
}

const editorGroups = [
  { label: 'Gerätedaten', tabs: [['allgemein', 'Stammdaten'], ['technik', 'Technik'], ['konfiguration', 'Konfiguration'], ['anwendungen', 'Anwendungen'], ['smartki', 'Smart KI']] },
  { label: 'Inhalte & Medien', tabs: [['beschreibungen', 'Beschreibungen'], ['medien', 'Bilder & Medien'], ['dokumente', 'Dokumente'], ['sprachen', 'Übersetzungen'], ['seo', 'SEO']] },
  { label: 'Preise & Kataloge', tabs: [['preise', 'Preise'], ['preislisten', 'Preislisten']] },
  { label: 'Prüfung & Webseiten', tabs: [['regulatory', 'Zulassung'], ['marktfreigaben', 'Marktfreigaben'], ['webseiten', 'Webseiten'], ['historie', 'Verlauf']] },
];

export function ProductEditorNavigation({ activeTab, onChange, mediaCount, documentCount }: { activeTab: string; onChange: (tab: string) => void; mediaCount?: number; documentCount?: number }) {
  const activeGroup = editorGroups.find(group => group.tabs.some(([tab]) => tab === activeTab)) || editorGroups[0];
  return <div className="space-y-3 border-b border-border pb-3">
    <div className="flex flex-wrap gap-1" role="group" aria-label="Bearbeitungsbereiche">
      {editorGroups.map(group => <Button key={group.label} size="sm" variant={group === activeGroup ? 'secondary' : 'ghost'} aria-pressed={group === activeGroup} onClick={() => onChange(group.tabs[0][0])}>{group.label}</Button>)}
    </div>
    <TabsList className="flex h-auto w-fit max-w-full flex-wrap justify-start gap-1 bg-transparent p-0">
      {activeGroup.tabs.map(([tab, label]) => <TabsTrigger key={tab} value={tab} className="gap-2 data-[state=active]:bg-muted data-[state=active]:shadow-none">{label}{tab === 'medien' && mediaCount !== undefined && <span className="text-xs text-muted-foreground">{mediaCount}</span>}{tab === 'dokumente' && documentCount !== undefined && <span className="text-xs text-muted-foreground">{documentCount}</span>}</TabsTrigger>)}
    </TabsList>
  </div>;
}