// Kategorie-/Gerätezuordnung für die Premium-Beratung (/beratung/premium).
// Nutzt ausschliesslich bestehende Gerätenamen aus src/lib/alix-models.ts.

import imgHair from '@/assets/wizard-premium/haarentfernung.jpg';
import imgSkin from '@/assets/wizard-premium/haut.jpg';
import imgBody from '@/assets/wizard-premium/koerper.jpg';
import imgTattoo from '@/assets/wizard-premium/tattoo.jpg';
import imgBeauty from '@/assets/wizard-premium/alix-beauty-behandlung.webp.asset.json';
import imgLuxme from '@/assets/wizard-premium/luxme-pflege.webp.asset.json';

export type PremiumCategory =
  | 'Haarentfernung'
  | 'Haut & Anti Aging'
  | 'Körper & Abnehmen'
  | 'Tattoo & Pigment'
  | 'Alix Beauty Geräte'
  | 'Luxme Germany';

export type PremiumDevice = {
  name: string;
  features: [string, string, string];
  /** Nur Originalfotos: URL/Import eines echten ALIX Produktfotos. Leer = keine Abbildung. */
  photo?: string;
};

export type PremiumCategoryDef = {
  key: PremiumCategory;
  no: string;
  desc: string;
  img?: string;
  /** Tailwind gradient tokens für die visuelle Welt der Kategorie. */
  world: string;
  devices: PremiumDevice[];
};

export const PREMIUM_CATEGORIES: PremiumCategoryDef[] = [
  {
    key: 'Haarentfernung',
    no: '01',
    desc: 'Dauerhafte Haarreduktion mit Dioden- und SHR-Technologie.',
    img: imgHair,
    world: 'from-[#f7f9fb] via-[#eef4f8] to-[#e2edf5]',
    devices: [
      { name: 'Alix BlueIce Smart KI', features: ['KI-gestützte Parametrik', 'Kontaktkühlung', 'Hohe Behandlungsgeschwindigkeit'] },
      { name: 'Alix BlueIce 2 Max KI', features: ['Maximale Leistung', 'Grossflächiger Spot', 'Smart-KI-Steuerung'] },
      { name: 'Alix BlueIce', features: ['Bewährte Dioden-Technologie', 'Effiziente Kühlung', 'Einfache Bedienung'] },
      { name: 'Alix Lumina', features: ['Multiwellenlänge', 'Premium-Handstück', 'Hoher Patientenkomfort'] },
      { name: 'Alix IPL SHR KI', features: ['SHR-Modus', 'KI-Hauttyp-Erkennung', 'Kurze Behandlungszeit'] },
      { name: 'Alix Speed', features: ['Sehr schnelle Sessions', 'Kompaktes Design', 'Wartungsarm'] },
    ],
  },
  {
    key: 'Haut & Anti Aging',
    no: '02',
    desc: 'Hautbild, Straffung und Regeneration auf medizinischem Niveau.',
    img: imgSkin,
    world: 'from-[#fdfbf7] via-[#f7f1e6] to-[#efe6d6]',
    devices: [
      { name: 'Alix Secret Twin', features: ['Fraktionierte RF-Microneedling', 'Zwei Handstücke', 'Präzise Tiefensteuerung'] },
      { name: 'Alix Co2-NEX', features: ['Fraktionierter CO2-Laser', 'Skin Resurfacing', 'Vielseitige Modi'] },
      { name: 'Alix HIFU 12D Pro', features: ['12D-Fokussierter Ultraschall', 'Lifting ohne OP', 'Mehrere Kartuschen'] },
      { name: 'Alix Revita', features: ['Regenerationsprotokolle', 'Sanfte Anwendung', 'Sichtbare Hautverbesserung'] },
      { name: 'Alix Carbon Peeling', features: ['Carbon-Peel-Modus', 'Porenverfeinerung', 'Schnelle Sessions'] },
      { name: 'Skin Master', features: ['Multifunktions-Plattform', 'Analyse & Pflege', 'Modularer Aufbau'] },
    ],
  },
  {
    key: 'Körper & Abnehmen',
    no: '03',
    desc: 'Body Contouring, Cellulite und Fettreduktion.',
    img: imgBody,
    world: 'from-[#fafafa] via-[#eceef0] to-[#dfe3e6]',
    devices: [
      { name: 'ALIX Sculpt IQ', features: ['Muskelstimulation', 'Intelligente Programme', 'Mehrere Applikatoren'] },
      { name: 'Slim 2 KI Smart', features: ['KI-Programme', 'Kryo-Technologie', 'Komfortable Anwendung'] },
      { name: 'Glacier Slim X', features: ['Kryolipolyse', 'Grossflächige Applikatoren', 'Kurze Zykluszeiten'] },
      { name: 'DeepWave', features: ['Tiefenwirksame Wellen', 'Cellulite-Protokolle', 'Straffungseffekt'] },
      { name: 'CelluEX Pro', features: ['Cellulite-Fokus', 'Vakuum & Massage', 'Individuelle Programme'] },
      { name: 'VelvetVac Ultra', features: ['Vakuumtherapie', 'Lymph-Programme', 'Sanftes Handling'] },
    ],
  },
  {
    key: 'Tattoo & Pigment',
    no: '04',
    desc: 'Tattooentfernung und Pigmentkorrektur mit Q-Switch-Technologie.',
    img: imgTattoo,
    world: 'from-[#f4f5f6] via-[#e6e8ea] to-[#d3d7db]',
    devices: [
      { name: 'Alix Shark', features: ['Q-Switch-Technologie', 'Mehrere Wellenlängen', 'Hohe Spitzenleistung'] },
      { name: 'Alix Apex', features: ['Pigmentkorrektur', 'Präzise Spotgrössen', 'Robuste Bauweise'] },
      { name: 'Alix Nexus', features: ['Multiindikation', 'Schnelle Repetitionsrate', 'Premium-Optik'] },
      { name: 'Alix Saphir', features: ['Feine Pigmentarbeit', 'Stabile Energieabgabe', 'Kompaktes Gehäuse'] },
      { name: 'Alix Lumina', features: ['Multiwellenlänge', 'Kombinierbare Protokolle', 'Hoher Komfort'] },
    ],
  },
  {
    key: 'Alix Beauty Geräte',
    no: '05',
    desc: 'Professionelle Kosmetik- und Beautygeräte von ALIX Beauty.',
    img: imgBeauty.url,
    world: 'from-[#fdfbf7] via-[#f7f1e6] to-[#efe6d6]',
    devices: [],
  },
  {
    key: 'Luxme Germany',
    no: '06',
    desc: 'Entdecken Sie die Gerätewelt von Luxme Germany.',
    img: imgLuxme.url,
    world: 'from-[#fafafa] via-[#eceef0] to-[#dfe3e6]',
    devices: [],
  },
];

/** Vereinte, nach Gerätename deduplizierte Empfehlungen aller gewählten Kategorien (kanonische Reihenfolge). */
export function devicesForCategories(cats: readonly PremiumCategory[]): PremiumDevice[] {
  const seen = new Set<string>();
  return PREMIUM_CATEGORIES.filter((c) => cats.includes(c.key))
    .flatMap((c) => c.devices)
    .filter((d) => (seen.has(d.name) ? false : (seen.add(d.name), true)));
}
