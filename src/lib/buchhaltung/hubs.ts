import { FileText, Landmark, Mail, Scale, type LucideIcon } from 'lucide-react';

/** Die vier Hauptbereiche der Buchhaltung. Jeder Link zeigt auf eine bereits bestehende Funktion. */
export type HubId = 'offene-rechnungen' | 'zahlungsimport' | 'mahnwesen' | 'inkasso';
export interface HubLink { path: string; label: string; hint?: string }
export interface HubGroup { title: string; links: HubLink[] }
/** automation: Bereich, dessen Automatik-/Sperrstatus live neben dem Untertitel steht (nie fest behauptet). */
export interface HubDef { id: HubId; title: string; subtitle: string; automation?: 'bank' | 'dunning'; icon: LucideIcon; color: string; groups: HubGroup[] }

export const HUBS: HubDef[] = [
  {
    id: 'offene-rechnungen', title: 'Offene Rechnungen', subtitle: 'Forderungen aller Gesellschaften', icon: FileText, color: '#2563eb',
    groups: [
      { title: 'Bearbeiten und buchen', links: [
        { path: '/offene-posten-light', label: 'Offene Posten Light', hint: 'Zahlung buchen, Teilzahlung, Klärung, Ratenvereinbarung' },
        { path: '/finance/offene-posten', label: 'Offene Posten' },
        { path: '/finance/offene-anzahlungen', label: 'Offene Anzahlungen' },
        { path: '/finance/zahlungen', label: 'Zahlungen' },
      ] },
      { title: 'Rechnungen und Belege', links: [
        { path: '/finance/rechnungen', label: 'Rechnungen' },
        { path: '/verkauf/gutschriften', label: 'Gutschriften' },
        { path: '/finance/stornos', label: 'Stornos' },
        { path: '/finance/belege', label: 'Belegarchiv' },
      ] },
      { title: 'Raten und laufende Verträge', links: [
        { path: '/finance/raten', label: 'Laufende Raten' },
        { path: '/finance/monatslauf', label: 'Monatslauf (Belege)' },
        { path: '/finance/wiederkehrende-zahler', label: 'Wiederkehrende Zahler' },
        { path: '/finance/vertraege', label: 'Vertragsprüfung' },
      ] },
    ],
  },
  {
    id: 'zahlungsimport', title: 'Zahlungsimport', subtitle: 'Zahlungsabgleich', automation: 'bank', icon: Landmark, color: '#16a34a',
    groups: [
      { title: 'Kontoauszüge', links: [
        { path: '/finance/kontoauszuege/import', label: 'Kontoauszüge importieren', hint: 'Datei-Upload mit Format- und Kontoprüfung' },
        { path: '/finance/kontoauszuege/historie', label: 'Importhistorie' },
        { path: '/finance/kontoauszuege/buchungen', label: 'Importierte Buchungen' },
        { path: '/finance/bank', label: 'Bankimport' },
      ] },
      { title: 'Zuordnung und Klärung', links: [
        { path: '/fibu-light/bank', label: 'Bank & Zuordnung', hint: 'Vorschläge bestätigen, unklare Zahlungen klären' },
        { path: '/finance/kontoauszuege/offen', label: 'Offene Zuordnungen' },
        { path: '/finance/kontoauszuege/verbucht', label: 'Bereits verbuchte Zahlungen' },
        { path: '/finance/kontoauszuege/regeln', label: 'Importregeln' },
      ] },
      { title: 'Lastschrift und Rücklastschrift', links: [
        { path: '/finance/sepa', label: 'SEPA Lastschriften' },
        { path: '/finance/sepa-monatslauf', label: 'SEPA-Monatslauf' },
        { path: '/finance/sepa-monatslauf?tab=ruecklast', label: 'Rücklastschriften (SEPA)' },
        { path: '/finance/kontoauszuege/quote', label: 'Rücklastschriftquote' },
      ] },
      { title: 'Bankverbindung', links: [
        { path: '/finance/kontoauszuege/konten', label: 'Bankkonten' },
        { path: '/finance/kontoauszuege/bank-api', label: 'Bank-API / EBICS', hint: 'Status der Bankanbindung' },
        { path: '/finance/camt054', label: 'CAMT.054 Import (CH)' },
        { path: '/finance/bank-abgleich-ch', label: 'Bank-Abgleich (CH)' },
      ] },
    ],
  },
  {
    id: 'mahnwesen', title: 'Mahnwesen', subtitle: 'Mahnungen', automation: 'dunning', icon: Mail, color: '#d97706',
    groups: [
      { title: 'Mahnläufe', links: [
        { path: '/finance/mahnwesen', label: 'Mahnwesen', hint: 'Entwürfe prüfen und versenden' },
        { path: '/finance/collect', label: 'ALIX COLLECT' },
        { path: '/finance/collect/liste', label: 'Prioritätenliste' },
        { path: '/finance/collect/aufgaben', label: 'Aufgaben & Wiedervorlagen' },
      ] },
      { title: 'Erinnerungen und Verlauf', links: [
        { path: '/finance/wz-erinnerungen', label: 'Zahlungserinnerungen' },
        { path: '/finance/wz-erinnerungen?tab=historie', label: 'Versandhistorie' },
        { path: '/finance/collect/schriftverkehr', label: 'Schriftverkehr & Zahl-Links' },
        { path: '/offene-posten-light', label: 'Offene Posten Light', hint: 'Mahnsperre, Klärung und Ratenvereinbarung je Rechnung' },
      ] },
      { title: 'Regeln und Sperren', links: [
        { path: '/finance/collect/einstellungen', label: 'Mahnstufen-Konfiguration' },
        { path: '/finance/collect/gebuehren', label: 'Gebühren & Zinsen' },
        { path: '/finance/raten-pruefung', label: 'Ratenprüfung (Versandstopp)' },
        { path: '/finance/collect/limits', label: 'Kreditlimits & Sperren' },
        { path: '/geraetesperren', label: 'Gerätesperren' },
      ] },
    ],
  },
  {
    id: 'inkasso', title: 'Inkasso', subtitle: 'Forderungsübergabe und Verfolgung', icon: Scale, color: '#dc2626',
    groups: [
      { title: 'Übergabe und Verfolgung', links: [
        { path: '/finance/collect/recht', label: 'Recht & Inkasso', hint: 'Übergabe vorbereiten – kein automatischer Versand nach außen' },
        { path: '/finance/anwaltsfaelle', label: 'Anwaltsfälle' },
        { path: '/finance/raten-ende-legal', label: 'Raten Ende Legal' },
        { path: '/finance/collect/freigaben', label: 'Governance & Freigaben' },
      ] },
      { title: 'Nachweise', links: [
        { path: '/finance/collect/akte', label: 'Digitale Akte', hint: 'Forderungsnachweis und Zahlungshistorie' },
        { path: '/finance/collect/geraete', label: 'Geräte & Remote-Sperren' },
      ] },
      { title: 'Berichte', links: [
        { path: '/finance/collect/cockpit', label: 'Executive Cockpit' },
        { path: '/finance/collect/auswertungen', label: 'Collect Auswertungen' },
      ] },
    ],
  },
];

export const hubDef = (id: string | undefined) => HUBS.find(h => h.id === id);
