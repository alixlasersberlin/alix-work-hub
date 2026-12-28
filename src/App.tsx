import { isOfferCreatorOnly, offerCreatorRedirect, shouldForceWelcome } from "@/lib/offer-creator-access";
import { TICKET_CREATION_ROLES } from '@/lib/ticket-creator-access';
import { REVISION_ROLES } from '@/lib/finance/revision';
import { Suspense } from "react";
import { RouteErrorBoundary, RouteFallback } from "@/components/RouteBoundary";
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate, useLocation } from "react-router-dom";
import { postLoginTarget, hasPendingWelcome, clearPendingWelcome } from "@/lib/postLogin";
import { canAccessSalesInquiryPath, isSalesLeadPath } from "@/lib/sales/lead-access";
import { isSalesPortalPath, rememberSalesReturn } from '@/lib/sales/portal-navigation';
import SalesPortalLayout from '@/components/sales/SalesPortalLayout';
import SalesPortalDocuments from '@/pages/SalesLeads/SalesPortalDocuments';
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { BackupHealthBanner } from "@/components/backup/BackupHealthBanner";
import { useComplianceProfile } from "@/hooks/useComplianceProfile";
import { useSyncRevenueMaskGlobal } from "@/lib/revenue-mask";
import { useRadixBodyPointerEventsFix } from "@/hooks/useRadixBodyPointerEventsFix";
import { TenantProvider } from "@/contexts/TenantContext";
import { WorkspaceProvider } from "@/contexts/WorkspaceContext";
import WorkspaceDashboard from "@/pages/Workspaces/WorkspaceDashboard";
import WorkspaceAdmin from "@/pages/Workspaces/WorkspaceAdmin";
import { ThemeProvider } from "@/hooks/useTheme";
import { DesignVariantProvider } from "@/hooks/useDesignVariant";
import { ExperienceModeProvider } from "@/hooks/useExperienceMode";
import AuroraSpotlight from "@/components/AuroraSpotlight";
import AuditMount from "@/components/audit/AuditMount";
import { CursorSpotlight } from "@/components/aurora/CursorSpotlight";
import { GlobalCommandBar } from "@/components/infinity/GlobalCommandBar";
import { CopilotBar } from "@/components/infinity/CopilotBar";
import { AIBackground } from "@/components/infinity/AIBackground";
import { ShortcutsOverlay } from "@/components/infinity/ShortcutsOverlay";
import { TopProgressBar } from "@/components/infinity/TopProgressBar";
import { Truck as TruckIcon, Banknote as BanknoteIcon, FileSignature, CreditCard, Loader2 } from "lucide-react";

// Eager: Auth-/Shell-Routen (klein & für initialen Render nötig)
import Login from "./pages/Login";
import CovertLogin from "./pages/CovertLogin";
import Landing from "./pages/Landing";
import AccountBlocked from "./pages/AccountBlocked";
import AccessDenied from "./pages/AccessDenied";
import MfaSetup from "./pages/MfaSetup";
import MfaChallenge from "./pages/MfaChallenge";
import MfaRecovery from "./pages/MfaRecovery";
import AppLayout from "./components/AppLayout";
import { AccountingRegionProvider } from "./contexts/AccountingRegionContext";
import NotFound from "./pages/NotFound";
import { isMfaMandatory } from "@/lib/mfa-required";

// Lazy: alle Hauptseiten → Route-basiertes Code-Splitting
const SetPassword = lazy(() => import("./pages/SetPassword"));
const AlixSmartRegister = lazy(() => import("./pages/AlixSmartRegister"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const FinanceRevision = lazy(() => import('./pages/Finance/Revision'));
const Startseite = lazy(() => import("./pages/Startseite"));
const StartScreen = lazy(() => import("./pages/Start/StartScreen"));
const AreaHome = lazy(() => import("./pages/Start/AreaHome"));
const BuchhaltungHub = lazy(() => import("./pages/Start/BuchhaltungHub"));
const Willkommen = lazy(() => import("./pages/Willkommen"));
const VerkaufDashboard = lazy(() => import("./pages/VerkaufDashboard"));
const BestellungenDashboard = lazy(() => import("./pages/BestellungenDashboard"));
const AtDashboard = lazy(() => import("./pages/AtDashboard"));
const Customers = lazy(() => import("./pages/Customers"));
const CustomerDetail = lazy(() => import("./pages/CustomerDetail"));
const DoppelteKunden = lazy(() => import("./pages/DoppelteKunden"));
const Orders = lazy(() => import("./pages/Orders"));
const OrdersAt = lazy(() => import("./pages/OrdersAt"));
const OrdersCh = lazy(() => import("./pages/OrdersCh"));
const OrderDetail = lazy(() => import("./pages/OrderDetail"));
const OrdersInClarification = lazy(() => import("./pages/OrdersInClarification"));
const PdfOrderImportList = lazy(() => import("./pages/PdfOrderImport/List"));
const PdfOrderImportNew = lazy(() => import("./pages/PdfOrderImport/New"));
const PdfOrderImportDetail = lazy(() => import("./pages/PdfOrderImport/Detail"));
const PdfOrderImportReview = lazy(() => import("./pages/PdfOrderImport/Review"));
const PdfOrderImportKonfiguration = lazy(() => import("./pages/Operation/PdfOrderImportKonfiguration"));
const PriorityList = lazy(() => import("./pages/PriorityList"));
const HoldList = lazy(() => import("./pages/HoldList"));
const RoutePlanning = lazy(() => import("./pages/RoutePlanning"));
const Reparaturannahme = lazy(() => import("./pages/Reparaturannahme"));
const ReparaturLayout = lazy(() => import("./pages/Reparatur/Layout"));
const ReparaturDashboard = lazy(() => import("./pages/Reparatur/Dashboard"));
const ReparaturNew = lazy(() => import("./pages/Reparatur/New"));
const ReparaturList = lazy(() => import("./pages/Reparatur/List"));
const ReparaturDetail = lazy(() => import("./pages/Reparatur/Detail"));
const ReparaturWerkstatt = lazy(() => import("./pages/Reparatur/Werkstattannahme"));
const ReparaturTechnik = lazy(() => import("./pages/Reparatur/Technik"));
const ReparaturErsatzteile = lazy(() => import("./pages/Reparatur/Ersatzteile"));
const ReparaturFinance = lazy(() => import("./pages/Reparatur/FinanceUebergabe"));
const ReparaturTouren = lazy(() => import("./pages/Reparatur/TourenplanungUebergabe"));
const ReparaturArchiv = lazy(() => import("./pages/Reparatur/Archiv"));
const ReparaturKostenvoranschlaege = lazy(() => import("./pages/Reparatur/Kostenvoranschlaege"));
const ReparaturQuoteDetail = lazy(() => import("./pages/Reparatur/QuoteDetail"));
const ReparaturRueckversand = lazy(() => import("./pages/Reparatur/Rueckversand"));
const PublicRepairQuoteDecision = lazy(() => import("./pages/PublicRepairQuote/Decision"));
const BestellwesenErsatzteile = lazy(() => import("./pages/Bestellwesen/Ersatzteile"));
const Ersatzteilmanagement = lazy(() => import("./pages/Ersatzteilmanagement"));
const ManagementDashboard = lazy(() => import("./pages/ManagementDashboard"));
const ExecutiveCommandCenter = lazy(() => import("./pages/ExecutiveCommandCenter"));
const InfinityShowcase = lazy(() => import("./pages/InfinityShowcase"));
const Personalisierung = lazy(() => import("./pages/Personalisierung"));
const Sicherheit = lazy(() => import("./pages/Sicherheit"));
const AiCenter = lazy(() => import("./pages/AiCenter"));
const RoutePlanDetail = lazy(() => import("./pages/RoutePlanDetail"));
const RoutePlanForm = lazy(() => import("./pages/RoutePlanForm"));
const RoutePlanningSettings = lazy(() => import("./pages/RoutePlanningSettings"));
const SmsTemplateSettings = lazy(() => import("./pages/Mobile/SmsTemplateSettings"));
const TourenKalender = lazy(() => import("./pages/Tourenplanung/Kalender"));
const TourenKarte = lazy(() => import("./pages/Tourenplanung/Karte"));
const TourenDashboard = lazy(() => import("./pages/Tourenplanung/Dashboard"));
const DispatchDashboard = lazy(() => import("./pages/Dispatch/Dashboard"));
const DispatchTermine = lazy(() => import("./pages/Dispatch/Termine"));
const DispatchMeineTouren = lazy(() => import("./pages/Dispatch/MeineTouren"));
const DispatchUngeplant = lazy(() => import("./pages/Dispatch/Ungeplant"));
const DispatchLieferstatus = lazy(() => import("./pages/Dispatch/Lieferstatus"));
const DispatchControlTower = lazy(() => import("./pages/Dispatch/ControlTower"));

const DispatchTouren = lazy(() => import("./pages/Dispatch/Touren"));
const DispatchTourDetail = lazy(() => import("./pages/Dispatch/TourDetail"));
const DispatchTagesplanung = lazy(() => import("./pages/Dispatch/Tagesplanung"));

const DispatchFahrzeuge = lazy(() => import("./pages/Dispatch/Fahrzeuge"));
const DispatchFahrer = lazy(() => import("./pages/Dispatch/Fahrer"));
const DispatchEinstellungen = lazy(() => import("./pages/Dispatch/Einstellungen"));
const DispatchKosten = lazy(() => import("./pages/Dispatch/Kosten"));
const DispatchArchiv = lazy(() => import("./pages/Dispatch/Archiv"));
const DispatchSpediteure = lazy(() => import("./pages/Dispatch/Spediteure"));
const DispatchRetouren = lazy(() => import("./pages/Dispatch/Retouren"));
const DispatchSpeditionsversand = lazy(() => import("./pages/Dispatch/Speditionsversand"));
const DispatchAiAssistant = lazy(() => import("./pages/Dispatch/AiAssistant"));
const DispatchWartung = lazy(() => import("./pages/Dispatch/Wartung"));
const DispatchTelematik = lazy(() => import("./pages/Dispatch/Telematik"));
const DispatchPerformance = lazy(() => import("./pages/Dispatch/Performance"));
const LieferterminBestaetigung = lazy(() => import("./pages/Dispatch/public/Liefertermin"));
const Lieferstatus = lazy(() => import("./pages/Dispatch/public/Lieferstatus"));
const Finance = lazy(() => import("./pages/Finance"));
const Ratenzahler = lazy(() => import("./pages/Ratenzahler"));
const WiederkehrendeZahler = lazy(() => import("./pages/Finance/WiederkehrendeZahler"));
const FinanceMonatslauf = lazy(() => import("./pages/Finance/Monatslauf"));
const WzErinnerungen = lazy(() => import("./pages/Finance/WiederkehrendeZahlerErinnerungen"));
const SepaMonatslauf = lazy(() => import("./pages/Finance/SepaMonatslauf"));
const RatenEndeLegal = lazy(() => import("./pages/Finance/RatenEndeLegal"));
const RatenPruefung = lazy(() => import("./pages/Finance/RatenPruefung"));
const Bestandsuebersicht = lazy(() => import("./pages/Finance/Bestandsuebersicht"));
const AlixFlex = lazy(() => import("./pages/AlixFlex"));
const ProvisionUebersicht = lazy(() => import("./pages/Finance/Provision/Uebersicht"));
const ProvisionOffene = lazy(() => import("./pages/Finance/Provision/Offene"));
const ProvisionFreizugeben = lazy(() => import("./pages/Finance/Provision/Freizugeben"));
const ProvisionFreigegeben = lazy(() => import("./pages/Finance/Provision/Freigegeben"));
const ProvisionStornierte = lazy(() => import("./pages/Finance/Provision/Stornierte"));
const ProvisionAuszahlungen = lazy(() => import("./pages/Finance/Provision/Auszahlungen"));
const ProvisionAbrechnungen = lazy(() => import("./pages/Finance/Provision/Abrechnungen"));
const ProvisionZuordnung = lazy(() => import("./pages/Finance/Provision/Zuordnung"));
const ProvisionRegeln = lazy(() => import("./pages/Finance/Provision/Regeln"));
const ProvisionAuswertungen = lazy(() => import("./pages/Finance/Provision/Auswertungen"));
const ProvisionAudit = lazy(() => import("./pages/Finance/Provision/Audit"));
const ProvisionEinstellungen = lazy(() => import("./pages/Finance/Provision/Einstellungen"));
const Invoices = lazy(() => import("./pages/Invoices"));
const OffenePosten = lazy(() => import("./pages/OffenePosten"));
// const ZohoUnpaidInvoices = lazy(() => import("./pages/ZohoUnpaidInvoices")); // deaktiviert
const FinanceDetail = lazy(() => import("./pages/FinanceDetail"));
const Rechnungsvorschlaege = lazy(() => import("./pages/Rechnungsvorschlaege"));
const FinanceStornos = lazy(() => import("./pages/Finance/Stornos"));
const ServiceCockpit = lazy(() => import("./pages/ServiceCockpit"));
const FinanceForm = lazy(() => import("./pages/FinanceForm"));
const FinanceDashboardPhase1 = lazy(() => import("./pages/Finance/Dashboard"));
const FinanceControllingCenter = lazy(() => import("./pages/Finance/FinanceControlling"));
const FinanceAnzahlungen = lazy(() => import("./pages/Finance/Anzahlungen"));
const FinanceOffeneAnzahlungen = lazy(() => import("./pages/Finance/OffeneAnzahlungen"));
const FinanceKassenbuch = lazy(() => import("./pages/Finance/Kassenbuch"));
const FinanceStammdaten = lazy(() => import("./pages/Finance/Stammdaten"));
const FinanceKostenstellenReport = lazy(() => import("./pages/Finance/KostenstellenReport"));
const FinanceDeckungsbeitrag = lazy(() => import("./pages/Finance/Deckungsbeitrag"));
const FinanceSegmentbericht = lazy(() => import("./pages/Finance/Segmentbericht"));
const FinanceKontenblaetter = lazy(() => import("./pages/Finance/Kontenblaetter"));
const FinanceSaldenbilanz = lazy(() => import("./pages/Finance/Saldenbilanz"));
const FinanceRevisionsexport = lazy(() => import("./pages/Finance/Revisionsexport"));
const FinanceBuchungsjournal = lazy(() => import("./pages/Finance/Buchungsjournal"));
const FinanceBankbuchungen = lazy(() => import("./pages/Finance/Bankbuchungen"));
const FinanceZahlungsuebersicht = lazy(() => import("./pages/Finance/Zahlungsuebersicht"));
const FinanceDatevExport = lazy(() => import("./pages/Finance/DatevExport"));
const FinanceAuditRevision = lazy(() => import("./pages/Finance/AuditRevision"));
const FinanceZahlungen = lazy(() => import("./pages/Finance/Zahlungen"));
const TrustpilotKampagne = lazy(() => import("./pages/TrustpilotKampagne"));
const OffenePostenLight = lazy(() => import("./pages/Finance/OffenePostenLight"));
const BankZuordnung = lazy(() => import("./pages/Finance/BankZuordnung"));
const FinanceVertraege = lazy(() => import("./pages/Finance/Vertraege"));
const FinanceMahnwesen = lazy(() => import("./pages/Finance/Mahnwesen"));
const FinanceMahnwesenDetail = lazy(() => import("./pages/Finance/MahnwesenDetail"));
const FinanceMahnwesenSettings = lazy(() => import("./pages/Finance/MahnwesenSettings"));
const FinanceCollect = lazy(() => import("./pages/Finance/Collect"));
const FinanceCollectCase = lazy(() => import("./pages/Finance/CollectCase"));
const FinanceCollectCommand = lazy(() => import("./pages/Finance/CollectCommand"));
const FinanceCollectTasks = lazy(() => import("./pages/Finance/CollectTasks"));
const FinanceCollectBi = lazy(() => import("./pages/Finance/CollectBi"));
const FinanceCollectLegal = lazy(() => import("./pages/Finance/CollectLegal"));
const FinanceCollectLimits = lazy(() => import("./pages/Finance/CollectLimits"));
const FinanceCollectPlaybooks = lazy(() => import("./pages/Finance/CollectPlaybooks"));
const FinanceCollectHealth = lazy(() => import("./pages/Finance/CollectHealth"));
const FinanceCollectSellers = lazy(() => import("./pages/Finance/CollectSellers"));
const FinanceCollectFees = lazy(() => import("./pages/Finance/CollectFees"));
const FinanceCollectSettings = lazy(() => import("./pages/Finance/CollectSettings"));
const FinanceCollectGovernance = lazy(() => import("./pages/Finance/CollectGovernance"));
const FinanceCollectCockpit = lazy(() => import("./pages/Finance/CollectCockpit"));
const FinanceCollectCopilot = lazy(() => import("./pages/Finance/CollectCopilot"));
const FinanceCollectDevices = lazy(() => import("./pages/Finance/CollectDevices"));
const FinanceCollectDossier = lazy(() => import("./pages/Finance/CollectDossier"));
const FinanceCollectDocuments = lazy(() => import("./pages/Finance/CollectDocuments"));
const PortalZahlung = lazy(() => import("./pages/PortalZahlung"));
const FinanceDatev = lazy(() => import("./pages/Finance/Datev"));
const FinanceBank = lazy(() => import("./pages/Finance/Bank"));
const KontoauszuegeLayout = lazy(() => import("./pages/Finance/Kontoauszuege/Layout"));
const KontoauszuegeImport = lazy(() => import("./pages/Finance/Kontoauszuege/Import"));
const KontoauszuegeBuchungen = lazy(() => import("./pages/Finance/Kontoauszuege/Buchungen"));
const KontoauszuegeOffen = lazy(() => import("./pages/Finance/Kontoauszuege/Offen"));
const KontoauszuegeVerbucht = lazy(() => import("./pages/Finance/Kontoauszuege/Verbucht"));
const KontoauszuegeEinzelpruefung = lazy(() => import("./pages/Finance/Kontoauszuege/Einzelpruefung"));
const KontoauszuegeHistorie = lazy(() => import("./pages/Finance/Kontoauszuege/Historie"));
const KontoauszuegeRuecklastschriften = lazy(() => import("./pages/Finance/Kontoauszuege/Ruecklastschriften"));
const KontoauszuegeQuote = lazy(() => import("./pages/Finance/Kontoauszuege/Quote"));
const KontoauszuegeKonten = lazy(() => import("./pages/Finance/Kontoauszuege/Konten"));
const KontoauszuegeRegeln = lazy(() => import("./pages/Finance/Kontoauszuege/Regeln"));
const KontoauszuegeDatev = lazy(() => import("./pages/Finance/Kontoauszuege/Datev"));
const KontoauszuegeBankApi = lazy(() => import("./pages/Finance/Kontoauszuege/BankApi"));
const FinanceSepa = lazy(() => import("./pages/Finance/Sepa"));
const FinanceQrRechnung = lazy(() => import("./pages/Finance/QrRechnung"));
const FinanceChLastschriften = lazy(() => import("./pages/Finance/ChLastschriften"));
const FinanceBankAbgleichCh = lazy(() => import("./pages/Finance/BankAbgleichCh"));
const FinanceCamt054 = lazy(() => import("./pages/Finance/Camt054"));
const FinanceSteuer = lazy(() => import("./pages/Finance/Steuer"));
const FinanceCockpit = lazy(() => import("./pages/Finance/Cockpit"));
const FinanceCockpitMandant = lazy(() => import("./pages/Finance/MandantDrilldown"));
const FinanceSystemstatus = lazy(() => import("./pages/Finance/Systemstatus"));
const FinanceRaten = lazy(() => import("./pages/Finance/Raten"));
const FinanceRatenplanSync = lazy(() => import("./pages/Finance/RatenplanSync"));
const FinanceBelege = lazy(() => import("./pages/Finance/Belege"));
const FinanceEingangsrechnungen = lazy(() => import("./pages/Finance/Eingangsrechnungen"));
const FinanceAnlagen = lazy(() => import("./pages/Finance/Anlagen"));
const FinanceAfaLauf = lazy(() => import("./pages/Finance/AfaLauf"));
const FinanceAnlagenspiegel = lazy(() => import("./pages/Finance/Anlagenspiegel"));
const FinanceLohnbuchhaltung = lazy(() => import("./pages/Finance/Lohnbuchhaltung"));
const FinanceLiquiditaet = lazy(() => import("./pages/Finance/Liquiditaet"));
const FinanceBwa = lazy(() => import("./pages/Finance/Bwa"));
const FinanceGuV = lazy(() => import("./pages/Finance/GuV"));
const FinanceBilanz = lazy(() => import("./pages/Finance/Bilanz"));
const FinanceJahresabschluss = lazy(() => import("./pages/Finance/Jahresabschluss"));
const FinanceBudget = lazy(() => import("./pages/Finance/Budget"));
const FinanceSollIst = lazy(() => import("./pages/Finance/SollIst"));
const FinanceForecast = lazy(() => import("./pages/Finance/Forecast"));
const FinanceControlling = lazy(() => import("./pages/Finance/Controlling"));
const FinanceAiInsights = lazy(() => import("./pages/Finance/AiInsights"));
const FinanceAnomalien = lazy(() => import("./pages/Finance/Anomalien"));
const FinanceAsk = lazy(() => import("./pages/Finance/Ask"));
const FinanceAutomations = lazy(() => import("./pages/Finance/Automations"));
const FinanceFreigaben = lazy(() => import("./pages/Finance/Freigaben"));
const FinanceCompliance = lazy(() => import("./pages/Finance/Compliance"));
const FinanceReports = lazy(() => import("./pages/Finance/Reports"));
const FinanceReportSchedules = lazy(() => import("./pages/Finance/ReportSchedules"));
const FinanceManagementPack = lazy(() => import("./pages/Finance/ManagementPack"));
const FinanceStakeholders = lazy(() => import("./pages/Finance/Stakeholders"));
const StakeholderPortal = lazy(() => import("./pages/StakeholderPortal"));
const CreditIndex = lazy(() => import("./pages/Credit/Index"));
const CreditNew = lazy(() => import("./pages/Credit/New"));
const CreditDetail = lazy(() => import("./pages/Credit/Detail"));
const CreditPolicies = lazy(() => import("./pages/Credit/Policies"));
const PdfAb = lazy(() => import("./pages/PdfAb"));
const FinanceKonsolidierung = lazy(() => import("./pages/Finance/Konsolidierung"));
const FinanceKonsolidierungDetail = lazy(() => import("./pages/Finance/KonsolidierungDetail"));
const FinanceIntercompany = lazy(() => import("./pages/Finance/Intercompany"));
const FinanceFxRates = lazy(() => import("./pages/Finance/FxRates"));
const FinanceKonzernGuv = lazy(() => import("./pages/Finance/KonzernGuv"));
const FinanceKonzernBilanz = lazy(() => import("./pages/Finance/KonzernBilanz"));
const FinanceAusgeliefert = lazy(() => import("./pages/Finance/Ausgeliefert"));
const FinanceTreasury = lazy(() => import("./pages/Finance/Treasury"));
const FinanceP2P = lazy(() => import("./pages/Finance/P2P"));
const FinanceMeldewesen = lazy(() => import("./pages/Finance/Meldewesen"));
const FinanceSteuerkonto = lazy(() => import("./pages/Finance/Steuerkonto"));
const FinancePerioden = lazy(() => import("./pages/Finance/Perioden"));
const FinanceRechnungsnummern = lazy(() => import("./pages/Finance/Rechnungsnummern"));
const FinanceGobdKonflikte = lazy(() => import("./pages/Finance/GobdKonflikte"));
const FinanceGobdAudit = lazy(() => import("./pages/Finance/GobdAudit"));
const FinanceGobdRechnungsnummern = lazy(() => import("./pages/Finance/GobdRechnungsnummern"));
const FinanceGobdGesamtabschluss = lazy(() => import("./pages/Finance/GobdGesamtabschluss"));
const FinanceGobdVerfahrensdoku = lazy(() => import("./pages/Finance/GobdVerfahrensdokumentation"));
const FinanceGobdAufbewahrung = lazy(() => import("./pages/Finance/GobdAufbewahrung"));
const FinanceGobdWiederherstellung = lazy(() => import("./pages/Finance/GobdWiederherstellung"));
const FinanceGobdAbschluss = lazy(() => import("./pages/Finance/GobdAbschluss"));
const UserManagement = lazy(() => import("./pages/UserManagement"));
const ImportManagement = lazy(() => import("./pages/ImportManagement"));
const ZohoAbgleich = lazy(() => import("./pages/Admin/ZohoAbgleich"));
const AuftraegeGesucht = lazy(() => import("./pages/Verkauf/AuftraegeGesucht"));
const Backups = lazy(() => import("./pages/Backups"));
const Rollen = lazy(() => import("./pages/Rollen"));
const SystemMonitoring = lazy(() => import("./pages/SystemMonitoring"));
const LawyerList = lazy(() => import("./pages/LawyerList"));
const FinanceAnwaltsfaelle = lazy(() => import("./pages/Finance/Anwaltsfaelle"));
const DeliveredList = lazy(() => import("./pages/DeliveredList"));
const PartialDeliveryList = lazy(() => import("./pages/PartialDeliveryList"));
const DeviceStatistics = lazy(() => import("./pages/DeviceStatistics"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));
const ProductionOrders = lazy(() => import("./pages/ProductionOrders"));
const OrdersFreiBestellung = lazy(() => import("./pages/OrdersFreiBestellung"));
const BestellwesenOverview = lazy(() => import("./pages/BestellwesenOverview"));
const ProductionOrderForm = lazy(() => import("./pages/ProductionOrderForm"));
const ProductionOrderDetail = lazy(() => import("./pages/ProductionOrderDetail"));
const ProductionTimeline = lazy(() => import("./pages/ProductionTimeline"));
const ProductionPortal = lazy(() => import("./pages/ProductionPortal"));
const ProductionFertig = lazy(() => import("./pages/ProductionFertig"));
const ProductionOrderIn = lazy(() => import("./pages/ProductionOrderIn"));
const OrderApprovalQueue = lazy(() => import("./pages/OrderApprovalQueue"));
const Auslieferungsfreigabe = lazy(() => import("./pages/Operations/Auslieferungsfreigabe"));

const FactoryInvoice = lazy(() => import("./pages/FactoryInvoice"));
const Suppliers = lazy(() => import("./pages/Suppliers"));
const Lager = lazy(() => import("./pages/Lager"));
const MagicStatusPage = lazy(() => import("./pages/Magic/MagicStatus"));
const Lagergeraete = lazy(() => import("./pages/Lagergeraete"));
const Leihgeraete = lazy(() => import("./pages/Leihgeraete"));
const DoppelteReservierungen = lazy(() => import("./pages/DoppelteReservierungen"));
const EquipmentArea = lazy(() => import("./pages/EquipmentArea"));
const EquipmentUnterwegs = lazy(() => import("./pages/EquipmentUnterwegs"));
const EquipmentWarehouse = lazy(() => import("./pages/EquipmentWarehouse"));
const EquipmentProduktion = lazy(() => import("./pages/EquipmentProduktion"));
const EquipmentHold = lazy(() => import("./pages/EquipmentHold"));
const EquipmentAusgeliefert = lazy(() => import("./pages/EquipmentAusgeliefert"));
const Artikel = lazy(() => import("./pages/Artikel"));
const Katalog = lazy(() => import("./pages/Katalog"));
const Kategorie = lazy(() => import("./pages/Kategorie"));
const Wareneingang = lazy(() => import("./pages/Wareneingang"));
const ArtikelUebersicht = lazy(() => import("./pages/ArtikelUebersicht"));
const AngebotErstellen = lazy(() => import("./pages/AngebotErstellen"));
const AngebotImport = lazy(() => import("./pages/AngebotImport"));
const SalesLeadsList = lazy(() => import("./pages/SalesLeads/List"));
const MyLeads = lazy(() => import("./pages/SalesLeads/MyLeads"));
const WhatsAppInbox = lazy(() => import("./pages/SalesLeads/WhatsAppInbox"));
const MyLeadDetail = lazy(() => import("./pages/SalesLeads/MyLeadDetail"));
const Verkaufsfuehrer = lazy(() => import("./pages/Verkaufsfuehrer"));
const SalesLeadDetail = lazy(() => import("./pages/SalesLeads/Detail"));
const SalesFollowups = lazy(() => import("./pages/SalesLeads/Followups"));
const NeueAnfrage = lazy(() => import("./pages/SalesLeads/NeueAnfrage"));
const SalesLeadsDashboard = lazy(() => import("./pages/SalesLeads/Dashboard"));
const SalesLeadsImport = lazy(() => import("./pages/SalesLeads/Import"));
const PublicBeratung = lazy(() => import("./pages/PublicBeratung"));
const PublicBeratungPremium = lazy(() => import("./pages/PublicBeratungPremium"));
const PublicMietanfrage = lazy(() => import("./pages/PublicMietanfrage"));
const PublicMietanfrageErfolg = lazy(() => import("./pages/PublicMietanfrageErfolg"));

const Angebote = lazy(() => import("./pages/Angebote"));
const AuftragUnterzeichnet = lazy(() => import("./pages/Verkauf/AuftragUnterzeichnet"));
const Angebotsanalyse = lazy(() => import("./pages/Verkauf/Angebotsanalyse"));
const AngebotsKalender = lazy(() => import("./pages/Sales/AngebotsKalender"));
const Angebotsueberwachung = lazy(() => import("./pages/Verkauf/Angebotsueberwachung"));
const Anzahlungsrechnung = lazy(() => import("./pages/Anzahlungsrechnung"));
const Gutschriften = lazy(() => import("./pages/Gutschriften"));
const Freigabe = lazy(() => import("./pages/Freigabe"));
const VerkaufUebersicht = lazy(() => import("./pages/VerkaufUebersicht"));
const Operation = lazy(() => import("./pages/Operation"));
const SecurityCenter = lazy(() => import("./pages/SecurityCenter"));
const Logfiles = lazy(() => import("./pages/Logfiles"));
const EmailTemplates = lazy(() => import("./pages/EmailTemplates"));
const Hilfe = lazy(() => import("./pages/Hilfe"));
const Dokumentation = lazy(() => import("./pages/Dokumentation"));
const Arbeitsanleitung = lazy(() => import("./pages/Arbeitsanleitung"));
const TourenplanungDokumentation = lazy(() => import("./pages/TourenplanungDokumentation"));
const TourenplanungArbeitsanleitung = lazy(() => import("./pages/TourenplanungArbeitsanleitung"));
const Papiere = lazy(() => import("./pages/Papiere"));
const VersandPlaceholder = lazy(() => import("./pages/VersandPlaceholder"));
const LeasingBank = lazy(() => import("./pages/LeasingBank"));
const FinanzierungBeantragen = lazy(() => import("./pages/FinanzierungBeantragen"));
const ZusagenBank = lazy(() => import("./pages/ZusagenBank"));
const AbsagenBank = lazy(() => import("./pages/AbsagenBank"));
const AnfragenOffen = lazy(() => import("./pages/AnfragenOffen"));
const Detailsuche = lazy(() => import("./pages/Detailsuche"));
const AuftragStatus = lazy(() => import("./pages/AuftragStatus"));
const Geraetesperren = lazy(() => import("./pages/Geraetesperren"));
const GeraetesperrenBearbeitung = lazy(() => import("./pages/GeraetesperrenBearbeitung"));
const SurveyPublic = lazy(() => import("./pages/SurveyPublic"));
const FeedbackDashboard = lazy(() => import("./pages/Feedback/Dashboard"));
const FeedbackSurveys = lazy(() => import("./pages/Feedback/Surveys"));
const SurveyEditor = lazy(() => import("./pages/Feedback/SurveyEditor"));
const FeedbackResponses = lazy(() => import("./pages/Feedback/Responses"));
const FeedbackRewards = lazy(() => import("./pages/Feedback/Rewards"));
const FeedbackEmailTemplates = lazy(() => import("./pages/Feedback/EmailTemplates"));
const FeedbackRewardAssignments = lazy(() => import("./pages/Feedback/RewardAssignments"));
const FeedbackRewardCodes = lazy(() => import("./pages/Feedback/RewardCodes"));
const FeedbackImport = lazy(() => import("./pages/Feedback/Import"));
const FeedbackRecipientGroups = lazy(() => import("./pages/Feedback/RecipientGroups"));
const FeedbackInsights = lazy(() => import("./pages/Feedback/Insights"));
const FeedbackStatistics = lazy(() => import("./pages/Feedback/Statistics"));
const FeedbackExports = lazy(() => import("./pages/Feedback/Exports"));
const FeedbackAutomation = lazy(() => import("./pages/Feedback/Automation"));
const FeedbackTestimonials = lazy(() => import("./pages/Feedback/Testimonials"));
const FeedbackBenchmark = lazy(() => import("./pages/Feedback/Benchmark"));
const FeedbackMailLog = lazy(() => import("./pages/Feedback/MailLog"));
const FeedbackLibrary = lazy(() => import("./pages/Feedback/Library"));
const FeedbackSettings = lazy(() => import("./pages/Feedback/Settings"));

const Systemwartung = lazy(() => import("./pages/Systemwartung"));
const NewsAdmin = lazy(() => import("./pages/Operation/NewsAdmin"));
const HealthCheck = lazy(() => import("./pages/HealthCheck"));
const BeratungForms = lazy(() => import("./pages/Operation/BeratungForms"));
const Nummernkreise = lazy(() => import("./pages/operation/Nummernkreise"));
const AngebotsKalenderConfig = lazy(() => import("./pages/Operation/AngebotsKalenderConfig"));
const SmsKonfiguration = lazy(() => import("./pages/operation/SmsKonfiguration"));
const AlixCopilotKonfiguration = lazy(() => import("./pages/Operation/AlixCopilotKonfiguration"));
const AlixCopilotConfig = lazy(() => import("./pages/Operation/AlixCopilotConfig"));
const KundenportalKonfiguration = lazy(() => import("./pages/Operation/KundenportalKonfiguration"));
const Datensicherung = lazy(() => import("./pages/operation/Datensicherung"));
const Onlineshops = lazy(() => import("./pages/operation/Onlineshops"));
const FortKnox = lazy(() => import("./pages/operation/FortKnox"));
const AuftragsImport = lazy(() => import("./pages/operation/AuftragsImport"));
const AuftragsAbgleich = lazy(() => import("./pages/operation/AuftragsAbgleich"));
const Mandanten = lazy(() => import("./pages/Mandanten"));
const VoiceConnect = lazy(() => import("./pages/VoiceConnect"));
const Rueckrufzentrale = lazy(() => import("./pages/Rueckrufzentrale"));
const TicketDepartments = lazy(() => import("./pages/Operation/TicketDepartments"));
const AppointmentAction = lazy(() => import("./pages/PublicAppointment/AppointmentAction"));
const KonzernDashboard = lazy(() => import("./pages/KonzernDashboard"));
const MobileLayout = lazy(() => import("./pages/Mobile/Layout"));
const MobileHome = lazy(() => import("./pages/Mobile/Home"));
const MobileEinsatz = lazy(() => import("./pages/Mobile/Einsatz"));
const MobileFotos = lazy(() => import("./pages/Mobile/Fotos"));
const MobileSignatur = lazy(() => import("./pages/Mobile/Signatur"));
const MobileChecklist = lazy(() => import("./pages/Mobile/Checkliste"));
const MobileSync = lazy(() => import("./pages/Mobile/Sync"));
const MobileProfil = lazy(() => import("./pages/Mobile/Profil"));
const MobileSprachnotiz = lazy(() => import("./pages/Mobile/Sprachnotiz"));
const MobileTouren = lazy(() => import("./pages/Mobile/Touren"));
const MobileTourDetail = lazy(() => import("./pages/Mobile/TourDetail"));
const MobileTourStopp = lazy(() => import("./pages/Mobile/TourStopp"));
import MobileAutoRedirect from "@/components/mobil/MobileAutoRedirect";
import { isPhone } from "@/lib/mobil/utils";
const MobilLayout = lazy(() => import("./pages/Mobil/Layout"));
const MobilHome = lazy(() => import("./pages/Mobil/Home"));
const MobilAdressen = lazy(() => import("./pages/Mobil/Adressen"));
const MobilTouren = lazy(() => import("./pages/Mobil/Touren"));
const MobilTourDetail = lazy(() => import("./pages/Mobil/TourDetail"));
const MobilSuche = lazy(() => import("./pages/Mobil/Suche"));
const MobilAuftraege = lazy(() => import("./pages/Mobil/Auftraege"));
const MobilMehr = lazy(() => import("./pages/Mobil/Mehr"));
const MobilInbox = lazy(() => import("./pages/Mobil/Inbox"));
const MobilInboxChat = lazy(() => import("./pages/Mobil/InboxChat"));
const MobilInboxKanaele = lazy(() => import("./pages/Mobil/InboxKanaele"));
const MobilBenachrichtigungen = lazy(() => import("./pages/Mobil/Benachrichtigungen"));
const MobilEinstellungenBenachrichtigungen = lazy(() => import("./pages/Mobil/EinstellungenBenachrichtigungen"));
const MobilPushDiagnose = lazy(() => import("./pages/Mobil/PushDiagnose"));
const MobilAdminEskalationen = lazy(() => import("./pages/Mobil/AdminEskalationen"));
const MobilAdminAlixAi = lazy(() => import("./pages/Mobil/AdminAlixAi"));
const MobilMagicSuche = lazy(() => import("./pages/Mobil/MagicSuche"));
const MobilTicketCenter = lazy(() => import("./pages/Mobil/TicketCenter"));
const MobilWiedervorlagen = lazy(() => import("./pages/Mobil/Wiedervorlagen"));
const MobilSupervisor = lazy(() => import("./pages/Mobil/Supervisor"));
const MobilUebergabe = lazy(() => import("./pages/Mobil/Uebergabe"));
const MobilKpi = lazy(() => import("./pages/Mobil/Kpi"));
const MobilSystemstatus = lazy(() => import("./pages/Mobil/Systemstatus"));
const MobilAdminCommandCenter = lazy(() => import("./pages/Mobil/AdminCommandCenter"));
const MobilAdminGoLive = lazy(() => import("./pages/Mobil/AdminGoLive"));
const MobilAdminStoerungen = lazy(() => import("./pages/Mobil/AdminStoerungen"));
const MobilFeedback = lazy(() => import("./pages/Mobil/Feedback"));
const MobilGeraetDetail = lazy(() => import("./pages/Mobil/GeraetDetail"));
const MobilKontakte = lazy(() => import("./pages/Mobil/Kontakte"));
const MobilSicherheit = lazy(() => import("./pages/Mobil/Sicherheit"));
const MobilDatenschutz = lazy(() => import("./pages/Mobil/Datenschutz"));
const MobilSupport = lazy(() => import("./pages/Mobil/Support"));
const MobilReleaseReadiness = lazy(() => import("./pages/Mobil/AdminReleaseReadiness"));
const MobileSyncAdmin = lazy(() => import("./pages/Admin/MobileSync"));
const MobileGeraete = lazy(() => import("./pages/Einstellungen/MobileGeraete"));


const KalenderLayout = lazy(() => import("./components/kalender/KalenderLayout"));
const KalenderHeute = lazy(() => import("./pages/MobileKalender/Heute"));
const KalenderAgenda = lazy(() => import("./pages/MobileKalender/Agenda"));
const KalenderDetail = lazy(() => import("./pages/MobileKalender/TerminDetail"));
const KalenderErinnerungen = lazy(() => import("./pages/MobileKalender/Erinnerungen"));
const KalenderTeam = lazy(() => import("./pages/MobileKalender/Team"));
const KalenderMehr = lazy(() => import("./pages/MobileKalender/Mehr"));
const KalenderEinstellungen = lazy(() => import("./pages/MobileKalender/Einstellungen"));
const KalenderGeraete = lazy(() => import("./pages/MobileKalender/Geraete"));
const KalenderAudit = lazy(() => import("./pages/MobileKalender/Audit"));
const GeraeteVerwaltung = lazy(() => import("./pages/GeraeteVerwaltung"));
const AdminAuditLog = lazy(() => import("./pages/Admin/AuditLog"));
const AlixSmartMigration = lazy(() => import("./pages/AlixSmartMigration"));
const AlixSmartKonfliktaufloesung = lazy(() => import("./pages/AlixSmartKonfliktaufloesung"));
const AlixSmartStatus = lazy(() => import("./pages/Kunden/AlixSmartStatus"));
const AlixSmartAnalytics = lazy(() => import("./pages/Kunden/AlixSmartAnalytics"));
const AlixSmartSettings = lazy(() => import("./pages/Admin/AlixSmartSettings"));
const AlixSmartDeepSync = lazy(() => import("./pages/Kunden/AlixSmartDeepSync"));
const Geraeteakte = lazy(() => import("./pages/Geraeteakte"));
const GeraeteLebenslauf = lazy(() => import("./pages/GeraeteLebenslauf"));
const Wartungscenter = lazy(() => import("./pages/Wartungscenter"));
const Wartungsmanagement = lazy(() => import("./pages/Wartungsmanagement"));
const Garantiecenter = lazy(() => import("./pages/Garantiecenter"));
const GarantieKulanz = lazy(() => import("./pages/GarantieKulanz"));
const AlixSignPublic = lazy(() => import("./pages/AlixSignPublic"));
const LastOfferManagement = lazy(() => import("./pages/LastOfferManagement"));
const LastOfferPublic = lazy(() => import("./pages/LastOfferPublic"));
const AlixSignPdfDownload = lazy(() => import("./pages/AlixSignPdfDownload"));
const DigitaleSignaturen = lazy(() => import("./pages/DigitaleSignaturen"));
const DigitaleSignaturenAdmin = lazy(() => import("./pages/DigitaleSignaturenAdmin"));
const DigitaleSignaturenFacsimile = lazy(() => import("./pages/DigitaleSignaturenFacsimile"));
const DigitaleSignaturNeu = lazy(() => import("./pages/DigitaleSignaturNeu"));
const DigitaleSignaturenCockpit = lazy(() => import("./pages/DigitaleSignaturenCockpit"));
const SocialDashboard = lazy(() => import("./pages/Social/Dashboard"));
const SocialOnboarding = lazy(() => import("./pages/Social/Onboarding"));
const SocialPlattformen = lazy(() => import("./pages/Social/Plattformen"));
const SocialFragebogen = lazy(() => import("./pages/Social/Fragebogen"));
const SocialKalender = lazy(() => import("./pages/Social/Kalender"));
const SocialBeitragEditor = lazy(() => import("./pages/Social/BeitragEditor"));
const SocialFreigaben = lazy(() => import("./pages/Social/Freigaben"));
const SocialMedien = lazy(() => import("./pages/Social/Medien"));
const SocialAnalytics = lazy(() => import("./pages/Social/Analytics"));
const SocialVeroeffentlichung = lazy(() => import("./pages/Social/Veroeffentlichung"));
const SocialKampagnen = lazy(() => import("./pages/Social/Kampagnen"));
const SocialWettbewerber = lazy(() => import("./pages/Social/Wettbewerber"));
const SocialReports = lazy(() => import("./pages/Social/Reports"));
const SocialPortalView = lazy(() => import("./pages/Social/PortalView"));
const SocialOnboardingPortal = lazy(() => import("./pages/Social/OnboardingPortal"));
const SocialShowcase = lazy(() => import("./pages/Social/Showcase"));

const DigitaleSignaturenBulk = lazy(() => import("./pages/DigitaleSignaturenBulk"));
const DigitaleSignaturenTemplateEditor = lazy(() => import("./pages/DigitaleSignaturenTemplateEditor"));
const SignMarketplace = lazy(() => import("./pages/SignMarketplace"));
const SignApprovals = lazy(() => import("./pages/SignApprovals"));
const Freigaben = lazy(() => import("./pages/Freigaben"));
const SignSlaDashboard = lazy(() => import("./pages/SignSlaDashboard"));
const MobileSignaturen = lazy(() => import("./pages/Mobile/Signaturen"));
const CustomerPortalSignaturen = lazy(() => import("./pages/CustomerPortal/Signaturen"));
const SignDocPublic = lazy(() => import("./pages/SignDocPublic"));
const AlixConnectLayout = lazy(() => import("./pages/AlixConnect/Layout"));
const AlixConnectTeamChat = lazy(() => import("./pages/AlixConnect/TeamChat"));
const AlixConnectInbox = lazy(() => import("./pages/AlixConnect/Inbox"));
const AlixConnectWebsites = lazy(() => import("./pages/AlixConnect/Websites"));
const AlixConnectWidgetCheck = lazy(() => import("./pages/AlixConnect/WidgetCheck"));
const AlixConnectAnalytics = lazy(() => import("./pages/AlixConnect/AnalyticsOverview"));
const AlixConnectWebsiteAnalytics = lazy(() => import("./pages/AlixConnect/WebsiteAnalytics"));
const AlixConnectContacts = lazy(() => import("./pages/AlixConnect/Contacts"));
const AlixConnectSettings = lazy(() => import("./pages/AlixConnect/Settings"));
const AlixConnectCampaigns = lazy(() => import("./pages/AlixConnect/Campaigns"));
const AlixConnectDashboard = lazy(() => import("./pages/AlixConnect/Dashboard"));
const AlixConnectPortal = lazy(() => import("./pages/AlixConnect/Portal"));
const AlixConnectAiAgents = lazy(() => import("./pages/AlixConnect/AiAgents"));
const AlixConnectSurveys = lazy(() => import("./pages/AlixConnect/Surveys"));
const AlixConnectAutomation = lazy(() => import("./pages/AlixConnect/Automation"));
const AlixConnectReporting = lazy(() => import("./pages/AlixConnect/Reporting"));
const AlixConnectAdmin = lazy(() => import("./pages/AlixConnect/Admin"));
const AlixConnectMobile = lazy(() => import("./pages/AlixConnect/Mobile"));
const AlixConnectTelephony = lazy(() => import("./pages/AlixConnect/Telephony"));
const AlixConnectTelephonyWallboard = lazy(() => import("./pages/AlixConnect/TelephonyWallboard"));
const AlixConnectTelephonyQueues = lazy(() => import("./pages/AlixConnect/TelephonyQueues"));
const AlixConnectTelephonyIvr = lazy(() => import("./pages/AlixConnect/TelephonyIvr"));
const AlixConnectTelephonyForwarding = lazy(() => import("./pages/AlixConnect/TelephonyForwarding"));
const AlixConnectTelephonyAnalytics = lazy(() => import("./pages/AlixConnect/TelephonyAnalytics"));
const AlixConnectTelephonyCompliance = lazy(() => import("./pages/AlixConnect/TelephonyCompliance"));
const AlixConnectTelephonyJournal = lazy(() => import("./pages/AlixConnect/TelephonyJournal"));
const AlixConnectSmsTemplates = lazy(() => import("./pages/AlixConnect/SmsTemplates"));
const AlixConnectOptOut = lazy(() => import("./pages/AlixConnect/OptOut"));
const AlixConnectEmailSync = lazy(() => import("./pages/AlixConnect/EmailSync"));
const AlixConnectMarketplace = lazy(() => import("./pages/AlixConnect/Marketplace"));
const AlixConnectCustomer360 = lazy(() => import("./pages/AlixConnect/Customer360"));
const AlixConnectSegments = lazy(() => import("./pages/AlixConnect/Segments"));
const AlixConnectJourneys = lazy(() => import("./pages/AlixConnect/Journeys"));
const AlixConnectVoiceAi = lazy(() => import("./pages/AlixConnect/VoiceAi"));
const AlixConnectCockpit = lazy(() => import("./pages/AlixConnect/Cockpit"));
const AlixConnectMeetings = lazy(() => import("./pages/AlixConnect/Meetings"));
const AlixConnectMeetingRoom = lazy(() => import("./pages/AlixConnect/MeetingRoom"));
const AlixConnectRouting = lazy(() => import("./pages/AlixConnect/Routing"));
const AlixConnectCopilot = lazy(() => import("./pages/AlixConnect/Copilot"));
const AlixConnectQualityMgmt = lazy(() => import("./pages/AlixConnect/QualityMgmt"));
const AlixConnectRoutingSimulator = lazy(() => import("./pages/AlixConnect/RoutingSimulator"));
const AlixConnectRoutingLive = lazy(() => import("./pages/AlixConnect/RoutingLive"));
const AlixConnectWfm = lazy(() => import("./pages/AlixConnect/Wfm"));
const AlixConnectKnowledgeBase = lazy(() => import("./pages/AlixConnect/KnowledgeBase"));
const AlixConnectJourneyAnalytics = lazy(() => import("./pages/AlixConnect/JourneyAnalytics"));
const SelfServicePortal = lazy(() => import("./pages/Public/SelfServicePortal"));
const AlixConnectQmCalibration = lazy(() => import("./pages/AlixConnect/QmCalibration"));
const AlixConnectQmCoaching = lazy(() => import("./pages/AlixConnect/QmCoaching"));
const AlixConnectPredictiveCx = lazy(() => import("./pages/AlixConnect/PredictiveCx"));
const AlixConnectProactiveOutreach = lazy(() => import("./pages/AlixConnect/ProactiveOutreach"));
const AlixConnectRevenueAttribution = lazy(() => import("./pages/AlixConnect/RevenueAttribution"));
const AlixConnectBotStudio = lazy(() => import("./pages/AlixConnect/BotStudio"));
const AlixConnectVoiceAnalytics = lazy(() => import("./pages/AlixConnect/VoiceAnalytics"));
const AlixConnectCustomerHealth = lazy(() => import("./pages/AlixConnect/CustomerHealth"));
const AlixConnectPlaybookAutomation = lazy(() => import("./pages/AlixConnect/PlaybookAutomation"));
const AlixConnectJourneyOrchestrator = lazy(() => import("./pages/AlixConnect/JourneyOrchestrator"));
const AlixConnectInsightsCockpit = lazy(() => import("./pages/AlixConnect/InsightsCockpit"));
const AlixConnectSlaEngine = lazy(() => import("./pages/AlixConnect/SlaEngine"));
const AlixConnectCopilotActions = lazy(() => import("./pages/AlixConnect/CopilotActions"));
const AlixConnectRevenueIntelligence = lazy(() => import("./pages/AlixConnect/RevenueIntelligence"));
const AlixConnectQualityCoaching = lazy(() => import("./pages/AlixConnect/QualityCoaching"));
const AlixConnectOmnichannelCampaigns = lazy(() => import("./pages/AlixConnect/OmnichannelCampaigns"));
const AlixConnectConvIntel = lazy(() => import("./pages/AlixConnect/ConversationalIntelligence"));
const AlixConnectJourneyOptimizer = lazy(() => import("./pages/AlixConnect/JourneyOptimizer"));
const AlixConnectAgentWorkspace = lazy(() => import("./pages/AlixConnect/AgentWorkspace"));
const AlixConnectAgentAssistLive = lazy(() => import("./pages/AlixConnect/AgentAssistLive"));
const AlixConnectCustomerIntel = lazy(() => import("./pages/AlixConnect/CustomerIntelligence"));
const AlixConnectAutonomousAgents = lazy(() => import("./pages/AlixConnect/AutonomousAgents"));
const AlixConnectOmnichannelOrchestrator = lazy(() => import("./pages/AlixConnect/OmnichannelOrchestrator"));
const AlixConnectVoiceAiStudio = lazy(() => import("./pages/AlixConnect/VoiceAiStudio"));
const AlixConnectRevenueIntelV2 = lazy(() => import("./pages/AlixConnect/RevenueIntelligenceV2"));
const AlixConnectPredictiveEngagement = lazy(() => import("./pages/AlixConnect/PredictiveEngagement"));
const AlixConnectKnowledgeRag = lazy(() => import("./pages/AlixConnect/KnowledgeRag"));
const AlixConnectTranslationHub = lazy(() => import("./pages/AlixConnect/TranslationHub"));
const AlixConnectSentimentEmotion = lazy(() => import("./pages/AlixConnect/SentimentEmotion"));
const AlixConnectWorkflowStudio = lazy(() => import("./pages/AlixConnect/WorkflowStudio"));
const AlixConnectComplianceGovernance = lazy(() => import("./pages/AlixConnect/ComplianceGovernance"));
const AlixConnectInboxTwo = lazy(() => import("./pages/AlixConnect/InboxTwo"));
const AlixConnectKnowledgeHub = lazy(() => import("./pages/AlixConnect/KnowledgeHub"));
const AlixConnectPartnerPortal = lazy(() => import("./pages/AlixConnect/PartnerPortal"));
const AlixConnectMarketplace2 = lazy(() => import("./pages/AlixConnect/Marketplace2"));
const AlixConnectFieldDispatch = lazy(() => import("./pages/AlixConnect/FieldDispatch"));
const AlixConnectVoiceAgentStudio = lazy(() => import("./pages/AlixConnect/VoiceAgentStudio"));
const AlixConnectCustomerSuccess = lazy(() => import("./pages/AlixConnect/CustomerSuccess"));
const AlixConnectAdvancedBi = lazy(() => import("./pages/AlixConnect/AdvancedBi"));
const AlixConnectRealtimeCollab = lazy(() => import("./pages/AlixConnect/RealtimeCollab"));
const AlixConnectComplianceAutomation = lazy(() => import("./pages/AlixConnect/ComplianceAutomation"));
const AlixConnectSalesForecast = lazy(() => import("./pages/AlixConnect/SalesForecast"));
const AlixConnectConversationQA = lazy(() => import("./pages/AlixConnect/ConversationQA"));
const AlixConnectChurnDetection = lazy(() => import("./pages/AlixConnect/ChurnDetection"));
const AlixConnectVoiceBotTwilio = lazy(() => import("./pages/AlixConnect/VoiceBotTwilio"));
const AlixConnectOmnichannelMerge = lazy(() => import("./pages/AlixConnect/OmnichannelMerge"));
const AlixDocsComplianceExport = lazy(() => import("./pages/AlixDocsComplianceExport"));
const OrderDocDownload = lazy(() => import("./pages/OrderDocDownload"));
const AlixDocsSearch = lazy(() => import("./pages/AlixDocsSearch"));
const AlixDocsApprovals = lazy(() => import("./pages/AlixDocsApprovals"));
const AlixDocsChainsAdmin = lazy(() => import("./pages/Admin/AlixDocsChains"));
const AlixDocsReindex = lazy(() => import("./pages/Admin/AlixDocsReindex"));
const AlixDocsPreview = lazy(() => import("./pages/AlixDocsPreview"));
const SignApiDocs = lazy(() => import("./pages/Admin/SignApiDocs"));
const AlixDocsReports = lazy(() => import("./pages/Admin/AlixDocsReports"));
const AlixDocsHeatmap = lazy(() => import("./pages/Admin/AlixDocsHeatmap"));
const AlixDocsMobile = lazy(() => import("./pages/mobile/AlixDocsMobile"));
const FreigabenMobile = lazy(() => import("./pages/mobile/FreigabenMobile"));
const AlixDocsDashboardPage = lazy(() => import("./pages/AlixDocsDashboard"));
const AlixDocsSharePublic = lazy(() => import("./pages/AlixDocsSharePublic"));
const CustomerPortalAlixDocs = lazy(() => import("./pages/CustomerPortal/AlixDocs"));
const AlixDocsSmartReview = lazy(() => import("./pages/AlixDocsSmartReview"));
const AlixDocsBulkImport = lazy(() => import("./pages/AlixDocsBulkImport"));
const AlixDocsLearnRules = lazy(() => import("./pages/AlixDocsLearnRules"));
const AlixDocsAiSearch = lazy(() => import("./pages/AlixDocsAiSearch"));
const AlixDocsDuplicates = lazy(() => import("./pages/AlixDocsDuplicates"));
const AlixDocs2Dashboard = lazy(() => import("./pages/AlixDocs2/Dashboard"));
const AlixDocs2Nextcloud = lazy(() => import("./pages/AlixDocs2/Nextcloud"));
const AlixDocs2Inbox = lazy(() => import("./pages/AlixDocs2/Inbox"));
const AlixDocs2Suche = lazy(() => import("./pages/AlixDocs2/Suche"));
const AlixDocs2AiSearch = lazy(() => import("./pages/AlixDocs2/AiSearch"));
const AlixDocs2Viewer = lazy(() => import("./pages/AlixDocs2/Viewer"));
const AlixDocs2Workflows = lazy(() => import("./pages/AlixDocs2/Workflows"));
const AlixDocs2Compliance = lazy(() => import("./pages/AlixDocs2/Compliance"));
const AlixDocs2Papierkorb = lazy(() => import("./pages/AlixDocs2/Papierkorb"));
const AlixDocs2DocTypes = lazy(() => import("./pages/AlixDocs2/DocTypes"));
const AlixDocsEnterpriseHub = lazy(() => import("./pages/AlixDocs2/EnterpriseHub"));
const AlixDocsTasks = lazy(() => import("./pages/AlixDocs2/Tasks"));
const AlixDocs2Editor = lazy(() => import("./pages/AlixDocs2/Editor"));
const WhatsAppServiceCenter = lazy(() => import("./pages/WhatsAppServiceCenter"));
const BugCapaLayoutLazy = lazy(() => import("./pages/BugCapa/_shared").then(m => ({ default: m.BugCapaLayout })));
const BugCapaDashboard = lazy(() => import("./pages/BugCapa/BugCapaDashboard"));
const BugCapaBugs = lazy(() => import("./pages/BugCapa/Bugs"));
const BugCapaCapas = lazy(() => import("./pages/BugCapa/Capas"));
const BugCapaCockpit = lazy(() => import("./pages/BugCapa/CapaCockpit"));
const BugCapaDetail = lazy(() => import("./pages/BugCapa/CapaDetail"));
const BugCapaReklamationen = lazy(() => import("./pages/BugCapa/Reklamationen"));
const BugCapaAudit = lazy(() => import("./pages/BugCapa/AuditFindings"));
const BugCapaMassnahmen = lazy(() => import("./pages/BugCapa/Massnahmen"));
const BugCapaBerichte = lazy(() => import("./pages/BugCapa/Berichte"));
const BugCapaAnalytics = lazy(() => import("./pages/BugCapa/Analytics"));
const BugCapaIsoReport = lazy(() => import("./pages/BugCapa/IsoReport"));

const PerformanceCenter = lazy(() => import("./pages/Operations/PerformanceCenter"));
const SystemHealthCenter = lazy(() => import("./pages/Operations/SystemHealthCenter"));
const AuditCenterLayout = lazy(() => import("./pages/AuditCenter/Layout"));
const AuditOverview = lazy(() => import("./pages/AuditCenter/Overview"));
const AuditTimeline = lazy(() => import("./pages/AuditCenter/Timeline"));
const AuditChanges = lazy(() => import("./pages/AuditCenter/Changes"));
const AuditSecurity = lazy(() => import("./pages/AuditCenter/Security"));
const AuditLive = lazy(() => import("./pages/AuditCenter/Live"));
const AuditEmployees = lazy(() => import("./pages/AuditCenter/Employees"));
const AuditEmployeeDetail = lazy(() => import("./pages/AuditCenter/EmployeeDetail"));
const AuditUps = lazy(() => import("./pages/AuditCenter/Ups"));
const AuditReports = lazy(() => import("./pages/AuditCenter/Reports"));
const AuditPlaceholder = lazy(() => import("./pages/AuditCenter/Placeholder"));
const IsoLayoutLazy = lazy(() => import("./pages/Iso/_shared").then(m => ({ default: m.IsoLayout })));
const IsoDashboard = lazy(() => import("./pages/Iso/Dashboard"));
const IsoAudits = lazy(() => import("./pages/Iso/Audits"));
const IsoTrainings = lazy(() => import("./pages/Iso/Trainings"));
const IsoSuppliers = lazy(() => import("./pages/Iso/Suppliers"));
const IsoChanges = lazy(() => import("./pages/Iso/Changes"));
const IsoVigilance = lazy(() => import("./pages/Iso/Vigilance"));
const KatalogLayoutLazy = lazy(() => import("./pages/Katalog/_shared").then(m => ({ default: m.KatalogLayout })));
const KatalogDashboard = lazy(() => import("./pages/Katalog/Dashboard"));
const KatalogArtikel = lazy(() => import("./pages/Katalog/Artikel"));
const KatalogArtikelDetail = lazy(() => import("./pages/Katalog/ArtikelDetail"));
const KatalogKategorien = lazy(() => import("./pages/Katalog/Kategorien"));
const KatalogLaender = lazy(() => import("./pages/Katalog/Laender"));
const KatalogNiederlassungen = lazy(() => import("./pages/Katalog/Niederlassungen"));
const KatalogPreisregeln = lazy(() => import("./pages/Katalog/Preisregeln"));
const KatalogProtokolle = lazy(() => import("./pages/Katalog/Protokolle"));
const KatalogFreigabe = lazy(() => import("./pages/Katalog/Freigabe"));
const KatalogPreisgruppen = lazy(() => import("./pages/Katalog/Preisgruppen"));
const KatalogCheckouts = lazy(() => import("./pages/Katalog/Checkouts"));
const KatalogReminders = lazy(() => import("./pages/Katalog/Reminders"));
const KatalogPdfTemplates = lazy(() => import("./pages/Katalog/PdfTemplates"));
const KatalogImportManaged = lazy(() => import("./pages/Katalog/ImportManaged"));
const KatalogImport = lazy(() => import("./pages/Katalog/Import"));
const KatalogExport = lazy(() => import("./pages/Katalog/Export"));
const KatalogVersand = lazy(() => import("./pages/Katalog/Versand"));
const KatalogSharePublic = lazy(() => import("./pages/Katalog/SharePublic"));
const KatalogBulkUebersetzung = lazy(() => import("./pages/Katalog/BulkUebersetzung"));
const KatalogAnalytics = lazy(() => import("./pages/Katalog/Analytics"));
const KatalogPreishistorie = lazy(() => import("./pages/Katalog/Preishistorie"));
const KatalogBundles = lazy(() => import("./pages/Katalog/Bundles"));
const KatalogAnfragen = lazy(() => import("./pages/Katalog/Anfragen"));
const KatalogImportCsv = lazy(() => import("./pages/Katalog/ImportCsv"));
const CustomerPortalKatalog = lazy(() => import("./pages/CustomerPortal/Katalog"));
const CustomerPortalWarenkorb = lazy(() => import("./pages/CustomerPortal/Warenkorb"));
const AicLayout = lazy(() => import("./pages/AIC/Layout"));
const AicDashboard = lazy(() => import("./pages/AIC/Dashboard"));
const AicUnternehmen = lazy(() => import("./pages/AIC/Unternehmen"));
const AicForderungen = lazy(() => import("./pages/AIC/Forderungen"));
const AicVertrieb = lazy(() => import("./pages/AIC/Vertrieb"));
const AicService = lazy(() => import("./pages/AIC/Service"));
const AicMitarbeiter = lazy(() => import("./pages/AIC/Mitarbeiter"));
const AicForecasts = lazy(() => import("./pages/AIC/Forecasts"));
const AicTasks = lazy(() => import("./pages/AIC/Tasks"));
const AicBerichte = lazy(() => import("./pages/AIC/Berichte"));
const MdrCe = lazy(() => import("./pages/MdrCe"));
const PlmDashboard = lazy(() => import("./pages/PLM/Dashboard"));
// PRODUCT HUB (additiv)
const PhDashboard = lazy(() => import("./pages/ProductHub/Dashboard"));
const PhGeraete = lazy(() => import("./pages/ProductHub/Geraete"));
const PhV2Preview = lazy(() => import("./pages/ProductHub/V2Preview"));
const PhCommerce = lazy(() => import("./pages/ProductHub/Commerce"));
const PhUebersetzungen = lazy(() => import("./pages/ProductHub/Uebersetzungen"));

const PhImportExport = lazy(() => import("./pages/ProductHub/ImportExport"));
const PhEditor = lazy(() => import("./pages/ProductHub/ProductEditor"));
const PhFreigaben = lazy(() => import("./pages/ProductHub/Freigaben"));
const PhKonflikte = lazy(() => import("./pages/ProductHub/Konflikte"));
const PhMedien = lazy(() => import("./pages/ProductHub/Medien"));
const PhDokumente = lazy(() => import("./pages/ProductHub/Dokumente"));
const PhWebseiten = lazy(() => import("./pages/ProductHub/Webseiten"));
const PhComAbschaltpruefung = lazy(() => import("./pages/ProductHub/ComAbschaltpruefung"));
const PhVerlauf = lazy(() => import("./pages/ProductHub/Verlauf"));
const PhSyncHealth = lazy(() => import("./pages/ProductHub/SyncHealth"));
const PhEinstellungen = lazy(() => import("./pages/ProductHub/Einstellungen"));
const PhValidierung = lazy(() => import("./pages/ProductHub/Validierung"));
const PhMasterReview = lazy(() => import("./pages/ProductHub/MasterReview"));
const PhCanary = lazy(() => import("./pages/ProductHub/Canary"));
const PhComCanary = lazy(() => import("./pages/ProductHub/ComCanary"));
const PhVeroeffentlichungen = lazy(() => import("./pages/ProductHub/Veroeffentlichungen"));
const PhPreislisten = lazy(() => import("./pages/ProductHub/Preislisten"));
const PhKatalogEditor = lazy(() => import("./pages/ProductHub/KatalogEditor"));
const KatalogPublic = lazy(() => import("./pages/KatalogPublic"));
const PmDashboard = lazy(() => import("./pages/Artikel/Dashboard"));
const PmListe = lazy(() => import("./pages/Artikel/Liste"));
const ChCockpit = lazy(() => import("./pages/ContentHub/Cockpit"));
const ChFreigabe = lazy(() => import("./pages/ContentHub/Freigabe"));
const PmNeu = lazy(() => import("./pages/Artikel/Neu"));
const PmAttribute = lazy(() => import("./pages/Artikel/Attribute"));
const PmAbgleich = lazy(() => import("./pages/Artikel/Abgleich"));
const PmVergleich = lazy(() => import("./pages/Artikel/Vergleich"));
const PmAkte = lazy(() => import("./pages/Artikel/Akte"));
const PlmGeraete = lazy(() => import("./pages/PLM/Geraete"));
const PlmBaugruppen = lazy(() => import("./pages/PLM/Baugruppen"));
const PlmEinzelteile = lazy(() => import("./pages/PLM/Einzelteile"));
const PlmStueckliste = lazy(() => import("./pages/PLM/Stueckliste"));
const PlmExplosionszeichnungen = lazy(() => import("./pages/PLM/Explosionszeichnungen"));
const PlmLieferanten = lazy(() => import("./pages/PLM/Lieferanten"));
const PlmWareneingang = lazy(() => import("./pages/PLM/Wareneingang"));
const PlmPruefplaene = lazy(() => import("./pages/PLM/Pruefplaene"));
const PlmPruefmerkmale = lazy(() => import("./pages/PLM/Pruefmerkmale"));
const PlmProduktionsauftraege = lazy(() => import("./pages/PLM/Produktionsauftraege"));
const PlmArbeitsanweisungen = lazy(() => import("./pages/PLM/Arbeitsanweisungen"));
const PlmAenderungen = lazy(() => import("./pages/PLM/Aenderungen"));
const PlmDokumente = lazy(() => import("./pages/PLM/Dokumente"));
const PlmBeschaffung = lazy(() => import("./pages/PLM/Beschaffung"));
const PlmMaterialbedarf = lazy(() => import("./pages/PLM/Materialbedarf"));
const PlmRueckverfolgbarkeit = lazy(() => import("./pages/PLM/Rueckverfolgbarkeit"));
const PlmGeraeteakte = lazy(() => import("./pages/PLM/Geraeteakte"));
const PlmLieferantenbewertung = lazy(() => import("./pages/PLM/Lieferantenbewertung"));
const PlmQualitaetskennzahlen = lazy(() => import("./pages/PLM/Qualitaetskennzahlen"));
const PlmErsatzteilkatalog = lazy(() => import("./pages/PLM/Ersatzteilkatalog"));
const PlmPruefprotokolle = lazy(() => import("./pages/PLM/Pruefprotokolle"));
const PlmAenderungsfreigabe = lazy(() => import("./pages/PLM/Aenderungsfreigabe"));
const PlmKonformitaet = lazy(() => import("./pages/PLM/Konformitaet"));
const PlmFertigungssteuerung = lazy(() => import("./pages/PLM/Fertigungssteuerung"));
const PlmBestellungen = lazy(() => import("./pages/PLM/Bestellungen"));
const PlmRisikomanagement = lazy(() => import("./pages/PLM/Risikomanagement"));
const PlmPruefmittel = lazy(() => import("./pages/PLM/Pruefmittel"));
const PlmSeriennummern = lazy(() => import("./pages/PLM/Seriennummern"));
const PlmStammdatenimport = lazy(() => import("./pages/PLM/Stammdatenimport"));
const PlmHersteller = lazy(() => import("./pages/PLM/Hersteller"));
const PlmHerstellerKarte = lazy(() => import("./pages/PLM/HerstellerKarte"));
const PlmHerstellerDubletten = lazy(() => import("./pages/PLM/HerstellerDubletten"));
const PlmHerstellerDashboard = lazy(() => import("./pages/PLM/HerstellerDashboard"));
const PlmBomImport = lazy(() => import("./pages/PLM/BomImport"));
const PlmSoftwareCompliance = lazy(() => import("./pages/PLM/SoftwareCompliance"));
const PlmSoftwareTraceability = lazy(() => import("./pages/PLM/SoftwareTraceability"));
const PlmSwUnits = lazy(() => import("./pages/PLM/SwUnits"));
const PlmSwRequirements = lazy(() => import("./pages/PLM/SwRequirements"));
const PlmSwRisks = lazy(() => import("./pages/PLM/SwRisks"));
const PlmSwVerification = lazy(() => import("./pages/PLM/SwVerification"));
const PlmSwIntegration = lazy(() => import("./pages/PLM/SwIntegration"));
const PlmSwSystemTests = lazy(() => import("./pages/PLM/SwSystemTests"));
const PlmSwBugs = lazy(() => import("./pages/PLM/SwBugs"));
const PlmSwReleases = lazy(() => import("./pages/PLM/SwReleases"));
const PlmSwTeam = lazy(() => import("./pages/PLM/SwTeam"));
const PlmHwDokumentation = lazy(() => import("./pages/PLM/HwDokumentation"));
const PlmSwSurveys = lazy(() => import("./pages/PLM/SwSurveys"));
const PlmSwSoup = lazy(() => import("./pages/PLM/SwSoup"));
const PlmSwPlans = lazy(() => import("./pages/PLM/SwPlans"));
const PlmSwAnomalies = lazy(() => import("./pages/PLM/SwAnomalies"));
const PlmSwProblems = lazy(() => import("./pages/PLM/SwProblems"));
const PlmSwRiskMeasures = lazy(() => import("./pages/PLM/SwRiskMeasures"));
const PlmSwClassification = lazy(() => import("./pages/PLM/SwClassification"));
const PlmSwSignatures = lazy(() => import("./pages/PLM/SwSignatures"));

const PlmStuecklistenbaum = lazy(() => import("./pages/PLM/Stuecklistenbaum"));
const Iso13485 = lazy(() => import("./pages/Iso13485"));
const ReviewsLayout = lazy(() => import("./pages/Reviews/_layout"));
const ReviewsOverview = lazy(() => import("./pages/Reviews/Overview"));
const ReviewsDelivered = lazy(() => import("./pages/Reviews/DeliveredOrders"));
const ReviewsSubmitted = lazy(() => import("./pages/Reviews/Submitted"));
const ReviewsClosedLayout = lazy(() => import("./pages/Reviews/Closed/_layout"));
const ReviewsClosed = lazy(() => import("./pages/Reviews/Closed"));
const ReviewsClosedWithReview = lazy(() => import("./pages/Reviews/Closed/WithReview"));
const ReviewsFrontendPreview = lazy(() => import("./pages/Reviews/FrontendPreview"));
const PublicReviewForm = lazy(() => import("./pages/PublicReview/ReviewForm"));
const ReviewThanks = lazy(() => import("./pages/PublicReview/ReviewThanks"));
const PortalLookup = lazy(() => import("./pages/Portal/Lookup"));
const PortalCheckDelivery = lazy(() => import("./pages/Portal/CheckDelivery"));

const TicketCsat = lazy(() => import("./pages/Public/TicketCsat"));
const SecurityCenterLayout = lazy(() => import("./pages/SecurityCenter/Layout").then(m => ({ default: m.default })));
const SecurityCenterOverview = lazy(() => import("./pages/SecurityCenter/Layout").then(m => ({ default: m.SecurityCenterOverview })));
const SecurityInventory = lazy(() => import("./pages/SecurityCenter/Inventory"));
const SecurityRoles = lazy(() => import("./pages/SecurityCenter/Roles"));
const SecurityPermissions = lazy(() => import("./pages/SecurityCenter/Permissions"));
const SecurityPolicies = lazy(() => import("./pages/SecurityCenter/Policies"));
const SecurityStorage = lazy(() => import("./pages/SecurityCenter/Storage"));
const SecurityMfa = lazy(() => import("./pages/SecurityCenter/Mfa"));
const RfLayout = lazy(() => import("./pages/RollenFreigaben/Layout"));
const RfOverview = lazy(() => import("./pages/RollenFreigaben/Overview"));
const RfMatrix = lazy(() => import("./pages/RollenFreigaben/Matrix"));
const RfRoles = lazy(() => import("./pages/RollenFreigaben/RolesCards"));
const RfEmployees = lazy(() => import("./pages/RollenFreigaben/EmployeesCards"));
const RfEffective = lazy(() => import("./pages/RollenFreigaben/EffectiveAccess"));
const RfCompare = lazy(() => import("./pages/RollenFreigaben/RoleCompare"));
const RfRequests = lazy(() => import("./pages/RollenFreigaben/Requests"));
const RfAudit = lazy(() => import("./pages/RollenFreigaben/SecurityAudit"));
const RfLog = lazy(() => import("./pages/RollenFreigaben/AuditLog"));
const RfDataScope = lazy(() => import("./pages/RollenFreigaben/DataScope"));
const RfViewAs = lazy(() => import("./pages/RollenFreigaben/ViewAs"));
const RfTempGrants = lazy(() => import("./pages/RollenFreigaben/TempGrants"));
const RfDataClasses = lazy(() => import("./pages/RollenFreigaben/DataClasses"));
const RfNotifications = lazy(() => import("./pages/RollenFreigaben/Notifications"));
const RfBulk = lazy(() => import("./pages/RollenFreigaben/BulkImportExport"));
const RfRecert = lazy(() => import("./pages/RollenFreigaben/Recertification"));
const RfTemplates = lazy(() => import("./pages/RollenFreigaben/TemplatesOnboarding"));
const RfAnalytics = lazy(() => import("./pages/RollenFreigaben/Analytics"));
const RfBreakGlass = lazy(() => import("./pages/RollenFreigaben/BreakGlass"));
const RfContext = lazy(() => import("./pages/RollenFreigaben/ContextPolicies"));
const RfSoD = lazy(() => import("./pages/RollenFreigaben/SoD"));
const RfSSO = lazy(() => import("./pages/RollenFreigaben/SSO"));
const RfScheduled = lazy(() => import("./pages/RollenFreigaben/ScheduledGrants"));
const RfChains = lazy(() => import("./pages/RollenFreigaben/ApprovalChains"));
const RfLifecycle = lazy(() => import("./pages/RollenFreigaben/LifecycleDashboard"));
const RfAuditExport = lazy(() => import("./pages/RollenFreigaben/AuditExport"));
const RfZugriffErteilen = lazy(() => import("./pages/RollenFreigaben/ZugriffErteilen"));
const SelfServiceRoles = lazy(() => import("./pages/SelfService/Roles"));
const SimulateEntry = lazy(() => import("./pages/SimulateEntry"));

const SecurityFindings = lazy(() => import("./pages/SecurityCenter/Findings"));
const SecurityPentest = lazy(() => import("./pages/SecurityCenter/Pentest"));
const SecurityCompliance = lazy(() => import("./pages/SecurityCenter/Compliance"));
const SecuritySimulate = lazy(() => import("./pages/SecurityCenter/Simulate"));
const SecurityPlan = lazy(() => import("./pages/SecurityCenter/Plan"));
const SecurityContinuation = lazy(() => import("./pages/SecurityCenter/Continuation"));
const PortalStatus = lazy(() => import("./pages/Portal/Status"));
const PortalAdmin = lazy(() => import("./pages/PortalAdmin"));
const PortalReleases = lazy(() => import("./pages/PortalReleases"));
const MailCenterLayout = lazy(() => import("./pages/MailCenter/Layout"));
const MailCenterDashboard = lazy(() => import("./pages/MailCenter/Dashboard"));
const MailCenterCompose = lazy(() => import("./pages/MailCenter/Compose"));
const MailCenterVorlagen = lazy(() => import("./pages/MailCenter/Vorlagen"));
const MailCenterKampagnen = lazy(() => import("./pages/MailCenter/Kampagnen"));
const MailCenterAutomationen = lazy(() => import("./pages/MailCenter/Automationen"));
const MailCenterTracking = lazy(() => import("./pages/MailCenter/Tracking"));
const MailCenterAbmeldungen = lazy(() => import("./pages/MailCenter/Abmeldungen"));
const MailCenterDomains = lazy(() => import("./pages/MailCenter/Domains"));
const MailCenterBerichte = lazy(() => import("./pages/MailCenter/Berichte"));
const MailCenterEinstellungen = lazy(() => import("./pages/MailCenter/Einstellungen"));
const MailCenterKIAssistent = lazy(() => import("./pages/MailCenter/KIAssistent"));
const MailCenterDokumentenCenter = lazy(() => import("./pages/MailCenter/DokumentenCenter"));
const MailCenterVersandnachweise = lazy(() => import("./pages/MailCenter/Versandnachweise"));
const MailCenterDokumentenVorlagen = lazy(() => import("./pages/MailCenter/DokumentenVorlagen"));
const MailCenterDokumentenAutomationen = lazy(() => import("./pages/MailCenter/DokumentenAutomationen"));
const CustomerPortalLayout = lazy(() => import("./pages/CustomerPortal/Layout"));
const CustomerPortalLogin = lazy(() => import("./pages/CustomerPortal/Login"));
const AlixIdLayout = lazy(() => import("./pages/AlixId/Layout"));
const AlixIdLogin = lazy(() => import("./pages/AlixId/Login"));
const AlixIdCallback = lazy(() => import("./pages/AlixId/Callback"));
const AlixIdApps = lazy(() => import("./pages/AlixId/Apps"));
const AlixIdKonto = lazy(() => import("./pages/AlixId/Konto"));
const AlixIdSicherheit = lazy(() => import("./pages/AlixId/Sicherheit"));
const AlixIdSitzungen = lazy(() => import("./pages/AlixId/Sitzungen"));
const AlixIdSsoCallback = lazy(() => import("./pages/AlixId/SsoCallback"));
const IdAdminLayout = lazy(() => import("./pages/IdAdmin/Layout"));
const IdAdminIdentities = lazy(() => import("./pages/IdAdmin/Identities"));
const IdAdminOrganizations = lazy(() => import("./pages/IdAdmin/Organizations"));
const IdAdminApplications = lazy(() => import("./pages/IdAdmin/Applications"));
const IdAdminAccess = lazy(() => import("./pages/IdAdmin/Access"));
const IdAdminSessions = lazy(() => import("./pages/IdAdmin/Sessions"));
const IdAdminSecurityEvents = lazy(() => import("./pages/IdAdmin/SecurityEvents"));
const IdAdminEmergencyLock = lazy(() => import("./pages/IdAdmin/EmergencyLock"));
const CustomerPortalDashboard = lazy(() => import("./pages/CustomerPortal/Dashboard"));
const CustomerPortalMessages = lazy(() => import("./pages/CustomerPortal/Messages"));
const CustomerPortalDocuments = lazy(() => import("./pages/CustomerPortal/Documents"));
const CustomerPortalInvoices = lazy(() => import("./pages/CustomerPortal/Invoices"));
const CustomerPortalQuotes = lazy(() => import("./pages/CustomerPortal/Quotes"));
const CustomerPortalRepairs = lazy(() => import("./pages/CustomerPortal/Repairs"));
const CustomerPortalSupport = lazy(() => import("./pages/CustomerPortal/Support"));
const CustomerPortalReviews = lazy(() => import("./pages/CustomerPortal/Reviews"));
const CustomerPortalTimeline = lazy(() => import("./pages/CustomerPortal/Timeline"));
const CustomerPortalDevices = lazy(() => import("./pages/CustomerPortal/Devices"));
const CustomerPortalOrders = lazy(() => import("./pages/CustomerPortal/Orders"));
const CustomerPortalMaintenance = lazy(() => import("./pages/CustomerPortal/Maintenance"));
const CustomerPortalWarranty = lazy(() => import("./pages/CustomerPortal/Warranty"));
const CustomerPortalTickets = lazy(() => import("./pages/CustomerPortal/Tickets"));
const CustomerPortalAppointments = lazy(() => import("./pages/CustomerPortal/Appointments"));
const CustomerPortalHealth = lazy(() => import("./pages/CustomerPortal/Health"));
const CustomerPortalMyData = lazy(() => import("./pages/CustomerPortal/MyData"));
const CustomerPortalDevicesV2 = lazy(() => import("./pages/CustomerPortal/DevicesV2"));
const CustomerPortalContractsV2 = lazy(() => import("./pages/CustomerPortal/ContractsV2"));
const CustomerPortalTicketsV2 = lazy(() => import("./pages/CustomerPortal/TicketsV2"));
const CustomerPortalOffersV2 = lazy(() => import("./pages/CustomerPortal/OffersV2"));
const CustomerPortalOfferDetail = lazy(() => import("./pages/CustomerPortal/OfferDetail"));
const CustomerPortalWarrantyV2 = lazy(() => import("./pages/CustomerPortal/WarrantyV2"));
const CustomerPortalMaintenanceV2 = lazy(() => import("./pages/CustomerPortal/MaintenanceV2"));
const CustomerPortalMessagesV2 = lazy(() => import("./pages/CustomerPortal/MessagesV2"));
const CustomerPortalDocumentsV2 = lazy(() => import("./pages/CustomerPortal/DocumentsV2"));
const CustomerPortalNotificationsCenter = lazy(() => import("./pages/CustomerPortal/NotificationsCenter"));
const CustomerPortalSecurityPage = lazy(() => import("./pages/CustomerPortal/SecurityPage"));
const MailCenterPosteingang = lazy(() => import("./pages/MailCenter/Posteingang"));
const MailCenterGesendet = lazy(() => import("./pages/MailCenter/Gesendet"));
const MailCenterEntwuerfe = lazy(() => import("./pages/MailCenter/Entwuerfe"));
const MailCenterInternal = lazy(() => import("./pages/MailCenter/InterneNachrichten"));
const MailCenterTelefonnotizen = lazy(() => import("./pages/MailCenter/Telefonnotizen"));
const MailCenterGespraechsprotokolle = lazy(() => import("./pages/MailCenter/Gespraechsprotokolle"));
const MailCenterAufgaben = lazy(() => import("./pages/MailCenter/Aufgaben"));
const MailCenterWiedervorlagen = lazy(() => import("./pages/MailCenter/Wiedervorlagen"));
const MailCenterBerechtigungen = lazy(() => import("./pages/MailCenter/Berechtigungen"));
const MailCenterSystemstatus = lazy(() => import("./pages/MailCenter/Systemstatus"));
const MailCenterAuditLog = lazy(() => import("./pages/MailCenter/AuditLog"));
const MailCenterFehlerprotokoll = lazy(() => import("./pages/MailCenter/Fehlerprotokoll"));
const MailCenterTestcenter = lazy(() => import("./pages/MailCenter/Testcenter"));
const MailCenterProduktivfreigabe = lazy(() => import("./pages/MailCenter/Produktivfreigabe"));
const MailCenterExecutive = lazy(() => import("./pages/MailCenter/ExecutiveDashboard"));
const MailCenterTelefonie = lazy(() => import("./pages/MailCenter/Telefonie"));
const MailCenterBackup = lazy(() => import("./pages/MailCenter/BackupCenter"));
const MailCenterImport = lazy(() => import("./pages/MailCenter/ImportCenter"));
const MailCenterExport = lazy(() => import("./pages/MailCenter/ExportCenter"));
const MailCenterSpam = lazy(() => import("./pages/MailCenter/SpamCheck"));
const MailCenterQS = lazy(() => import("./pages/MailCenter/Qualitaetssicherung"));
const MailCenterSchulung = lazy(() => import("./pages/MailCenter/Schulungscenter"));
const MailCenterValidierung = lazy(() => import("./pages/MailCenter/Systemvalidierung"));
const TicketsList = lazy(() => import("./pages/Tickets/TicketsList"));
const TicketsDashboard = lazy(() => import("./pages/Tickets/TicketsDashboard"));
const TicketCalendar = lazy(() => import("./pages/Tickets/TicketCalendar"));
const TicketDetail = lazy(() => import("./pages/Tickets/TicketDetail"));
const TicketByExternal = lazy(() => import("./pages/Tickets/TicketByExternal"));
const TicketsApiSync = lazy(() => import("./pages/Tickets/ApiSyncSettings"));
const TicketsSyncMonitor = lazy(() => import("./pages/Tickets/SyncMonitor"));
const AiServiceCenter = lazy(() => import("./pages/AiServiceCenter"));
const OperationMahnungKonfiguration = lazy(() => import("./pages/Operation/MahnungKonfiguration"));
const AfterSalesDashboard = lazy(() => import("./pages/AfterSales/Dashboard"));
const AfterSalesCaseDetail = lazy(() => import("./pages/AfterSales/CaseDetail"));
const AfterSalesCompleted = lazy(() => import("./pages/AfterSales/Completed"));
const AfterSalesReports = lazy(() => import("./pages/AfterSales/Reports"));
// ESC – Enterprise Scheduling Center (Teamkalender)
const EscLayout = lazy(() => import("./components/esc/EscLayout"));
const EscOverview = lazy(() => import("./pages/ESC/Overview"));
const EscCalendar = lazy(() => import("./pages/ESC/Calendar"));
const EscDepartments = lazy(() => import("./pages/ESC/Departments"));
const EscAppointmentKinds = lazy(() => import("./pages/ESC/AppointmentKinds"));
const EscEmployees = lazy(() => import("./pages/ESC/Employees"));
const EscResources = lazy(() => import("./pages/ESC/Resources"));
const EscBookings = lazy(() => import("./pages/ESC/Bookings"));
const EscConfirmations = lazy(() => import("./pages/ESC/Confirmations"));
const EscSettings = lazy(() => import("./pages/ESC/Settings"));
const EscEmailTemplates = lazy(() => import("./pages/ESC/EmailTemplates"));
const EscAuditLog = lazy(() => import("./pages/ESC/AuditLog"));
const EscTouren = lazy(() => import("./pages/ESC/Touren"));
const RmHub = lazy(() => import("./pages/ESC/rm/Hub"));
const RmEmployees = lazy(() => import("./pages/ESC/rm/Employees"));
const RmVehicles = lazy(() => import("./pages/ESC/rm/Vehicles"));
const RmDevices = lazy(() => import("./pages/ESC/rm/Devices"));
const RmRooms = lazy(() => import("./pages/ESC/rm/Rooms"));
const RmField = lazy(() => import("./pages/ESC/rm/Field"));
const RmCapacity = lazy(() => import("./pages/ESC/rm/Capacity"));
const RmDispatch = lazy(() => import("./pages/ESC/rm/Dispatch"));
const RmLocations = lazy(() => import("./pages/ESC/rm/Locations"));
const AiLayout = lazy(() => import("./components/esc/ai/AiLayout"));
const AiDashboard = lazy(() => import("./pages/ESC/ai/Dashboard"));
const AiScheduler = lazy(() => import("./pages/ESC/ai/Scheduler"));
const AiResourcesPage = lazy(() => import("./pages/ESC/ai/Resources"));
const AiRoutesPage = lazy(() => import("./pages/ESC/ai/Routes"));
const AiCapacity = lazy(() => import("./pages/ESC/ai/Capacity"));
const AiForecasts = lazy(() => import("./pages/ESC/ai/Forecasts"));
const AiRecommendations = lazy(() => import("./pages/ESC/ai/Recommendations"));
const AiSearchPage = lazy(() => import("./pages/ESC/ai/Search"));
const AiProtocol = lazy(() => import("./pages/ESC/ai/Protocol"));
const AiSettingsPage = lazy(() => import("./pages/ESC/ai/Settings"));
const EchLayout = lazy(() => import("./components/esc/ech/EchLayout"));
const EchDashboard = lazy(() => import("./pages/ESC/ech/Dashboard"));
const EchCompose = lazy(() => import("./pages/ESC/ech/Compose"));
const EchCalendar = lazy(() => import("./pages/ESC/ech/Calendar"));
const EchReminders = lazy(() => import("./pages/ESC/ech/Reminders"));
const EchMeetings = lazy(() => import("./pages/ESC/ech/Meetings"));
const EchNotifications = lazy(() => import("./pages/ESC/ech/Notifications"));
const EchIntegrations = lazy(() => import("./pages/ESC/ech/Integrations"));
const EchTemplates = lazy(() => import("./pages/ESC/ech/Templates"));
const EchHistory = lazy(() => import("./pages/ESC/ech/History"));
const EchSettingsPage = lazy(() => import("./pages/ESC/ech/Settings"));
const EscBookingPortal = lazy(() => import("./pages/ESC/public/BookingPortal"));
const EscBookingPortalCreme = lazy(() => import("./pages/ESC/public/BookingPortalCreme"));
const EscBookingPortalAlix = lazy(() => import("./pages/ESC/public/BookingPortalAlix"));
const BookRedirect = lazy(() => import("./pages/BookRedirect"));
const MediapaketWizard = lazy(() => import("./pages/mediapaket/MediapaketWizard"));
const BookTechnik = lazy(() => import("./pages/ESC/public/Technik"));
const BookVerkauf = lazy(() => import("./pages/ESC/public/Verkauf"));
const MediapaketOverview = lazy(() => import("./pages/mediapaket/MediapaketOverview"));
const MediapaketAdmin = lazy(() => import("./pages/mediapaket/MediapaketAdmin"));
const MediapaketWebsites = lazy(() => import("./pages/mediapaket/MediapaketWebsites"));
const MediapaketPrint = lazy(() => import("./pages/mediapaket/MediapaketPrint"));
const MediapaketPreview = lazy(() => import("./pages/mediapaket/MediapaketPreview"));
const MediapaketTemplates = lazy(() => import("./pages/mediapaket/MediapaketTemplates"));
const MediapaketAnalytics = lazy(() => import("./pages/mediapaket/MediapaketAnalytics"));
const MediapaketShowcase = lazy(() => import("./pages/mediapaket/MediapaketShowcase"));
const EscConfirmAppointment = lazy(() => import("./pages/ESC/public/ConfirmAppointment"));
const EscMobileCalendar = lazy(() => import("./pages/ESC/MobileCalendar"));
const EscRescheduleAppointment = lazy(() => import("./pages/ESC/public/RescheduleAppointment"));
const EscCancelAppointment = lazy(() => import("./pages/ESC/public/CancelAppointment"));
const EscCheckin = lazy(() => import("./pages/ESC/public/Checkin"));

// EMP – Enterprise Mobile Platform
const EmpLayout = lazy(() => import("./components/emp/EmpLayout"));
const EmpHome = lazy(() => import("./pages/EMP/Home"));
const EmpCalendar = lazy(() => import("./pages/EMP/Calendar"));
const EmpCustomers = lazy(() => import("./pages/EMP/Customers"));
const EmpCustomerDetail = lazy(() => import("./pages/EMP/CustomerDetail"));
const EmpTasks = lazy(() => import("./pages/EMP/Tasks"));
const EmpMore = lazy(() => import("./pages/EMP/More"));
const EmpAppointmentDetail = lazy(() => import("./pages/EMP/AppointmentDetail"));
const EmpServiceReport = lazy(() => import("./pages/EMP/ServiceReport"));
const EmpApprovals = lazy(() => import("./pages/EMP/Approvals"));
const EmpDashboard = lazy(() => import("./pages/EMP/Dashboard"));
const EmpNotifications = lazy(() => import("./pages/EMP/Notifications"));
const EmpSync = lazy(() => import("./pages/EMP/Sync"));
const EmpSettingsPage = lazy(() => import("./pages/EMP/Settings"));
const EmpSignaturen = lazy(() => import("./pages/EMP/Signaturen"));

// ABIC – Enterprise Analytics & Business Intelligence Center
const AbicLayout = lazy(() => import("./components/abic/AbicLayout"));
const AbicSection = lazy(() => import("./pages/ABIC/SectionPage"));
const AbicKpiDesigner = lazy(() => import("./pages/ABIC/KpiDesigner"));
const AbicReports = lazy(() => import("./pages/ABIC/Reports"));
const AbicExplorer = lazy(() => import("./pages/ABIC/DataExplorer"));
const AbicDashboards = lazy(() => import("./pages/ABIC/Dashboards"));
const AbicGoals = lazy(() => import("./pages/ABIC/Goals"));

// ECQM – Enterprise Compliance & Quality Management Center
const EcqmLayout = lazy(() => import("./components/ecqm/EcqmLayout"));
const EcqmDashboard = lazy(() => import("./pages/ECQM/Dashboard"));
const EcqmDocuments = lazy(() => import("./pages/ECQM/Documents"));
const EcqmProcesses = lazy(() => import("./pages/ECQM/Processes"));
const EcqmCapa = lazy(() => import("./pages/ECQM/Capa"));
const EcqmComplaints = lazy(() => import("./pages/ECQM/Complaints"));
const EcqmRisks = lazy(() => import("./pages/ECQM/Risks"));
const EcqmAudits = lazy(() => import("./pages/ECQM/Audits"));
const EcqmSuppliers = lazy(() => import("./pages/ECQM/Suppliers"));
const EcqmChangeControl = lazy(() => import("./pages/ECQM/ChangeControl"));
const EcqmTraceability = lazy(() => import("./pages/ECQM/Traceability"));
const EcqmTrainings = lazy(() => import("./pages/ECQM/Trainings"));
const EcqmQualifications = lazy(() => import("./pages/ECQM/Qualifications"));
const EcqmManagementReview = lazy(() => import("./pages/ECQM/ManagementReview"));
const EcqmKpis = lazy(() => import("./pages/ECQM/Kpis"));
const EcqmApprovals = lazy(() => import("./pages/ECQM/Approvals"));
const EcqmArchive = lazy(() => import("./pages/ECQM/Archive"));
const EcqmSettings = lazy(() => import("./pages/ECQM/Settings"));

// EAOC – Enterprise Administration & Organization Center
const EaocLayout = lazy(() => import("./components/eaoc/EaocLayout"));
const EaocDashboard = lazy(() => import("./pages/EAOC/Dashboard"));
const EaocCompanies = lazy(() => import("./pages/EAOC/Companies"));
const EaocTenants = lazy(() => import("./pages/EAOC/Tenants"));
const EaocLocations = lazy(() => import("./pages/EAOC/Locations"));
const EaocDepartments = lazy(() => import("./pages/EAOC/Departments"));
const EaocTeams = lazy(() => import("./pages/EAOC/Teams"));
const EaocUsers = lazy(() => import("./pages/EAOC/Users"));
const EaocRoles = lazy(() => import("./pages/EAOC/Roles"));
const EaocPermissions = lazy(() => import("./pages/EAOC/Permissions"));
const EaocOrgChart = lazy(() => import("./pages/EAOC/OrgChart"));
const EaocBranding = lazy(() => import("./pages/EAOC/Branding"));
const EaocIntegrations = lazy(() => import("./pages/EAOC/Integrations"));
const EaocApiKeys = lazy(() => import("./pages/EAOC/ApiKeys"));
const EaocWebhooks = lazy(() => import("./pages/EAOC/Webhooks"));
const EaocLicenses = lazy(() => import("./pages/EAOC/Licenses"));
const EaocSecurity = lazy(() => import("./pages/EAOC/Security"));
const EaocBackups = lazy(() => import("./pages/EAOC/Backups"));
const EaocMonitoring = lazy(() => import("./pages/EAOC/Monitoring"));
const EaocMaintenance = lazy(() => import("./pages/EAOC/Maintenance"));
const EaocNotifications = lazy(() => import("./pages/EAOC/Notifications"));
const EaocExport = lazy(() => import("./pages/EAOC/Export"));
const EaocImport = lazy(() => import("./pages/EAOC/Import"));
const EaocJobs = lazy(() => import("./pages/EAOC/Jobs"));
const EaocSearch = lazy(() => import("./pages/EAOC/Search"));
const EaocPrivacy = lazy(() => import("./pages/EAOC/Privacy"));
const EaocAudit = lazy(() => import("./pages/EAOC/Audit"));
const EaocSettings = lazy(() => import("./pages/EAOC/Settings"));
const EaocDeveloper = lazy(() => import("./pages/EAOC/Developer"));

// EIG – Enterprise Integration Gateway
const EigLayout = lazy(() => import("./components/eig/EigLayout"));
const EigDashboard = lazy(() => import("./pages/EIG/Dashboard"));
const EigApiGateway = lazy(() => import("./pages/EIG/ApiGateway"));
const EigApiExplorer = lazy(() => import("./pages/EIG/ApiExplorer"));
const EigWebhooks = lazy(() => import("./pages/EIG/Webhooks"));
const EigEventBus = lazy(() => import("./pages/EIG/EventBus"));
const EigWorkflowEngine = lazy(() => import("./pages/EIG/WorkflowEngine"));
const EigIntegrations = lazy(() => import("./pages/EIG/Integrations"));
const EigMappings = lazy(() => import("./pages/EIG/Mappings"));
const EigImportExport = lazy(() => import("./pages/EIG/ImportExport"));
const EigJobs = lazy(() => import("./pages/EIG/Jobs"));
const EigQueues = lazy(() => import("./pages/EIG/Queues"));
const EigSync = lazy(() => import("./pages/EIG/Sync"));
const EigPlugins = lazy(() => import("./pages/EIG/Plugins"));
const EigApiKeys = lazy(() => import("./pages/EIG/ApiKeys"));
const EigErrors = lazy(() => import("./pages/EIG/Errors"));
const EigMonitoring = lazy(() => import("./pages/EIG/Monitoring"));
const EigLogs = lazy(() => import("./pages/EIG/Logs"));
const EigDeveloper = lazy(() => import("./pages/EIG/Developer"));

// RC1 – Enterprise Release Candidate
const Rc1Layout = lazy(() => import("./components/rc1/Rc1Layout"));
const Rc1Dashboard = lazy(() => import("./pages/RC1/Dashboard"));
const Rc1GoLive = lazy(() => import("./pages/RC1/GoLive"));
const Rc1Readiness = lazy(() => import("./pages/RC1/Readiness"));
const Rc1TestCenter = lazy(() => import("./pages/RC1/TestCenter"));
const Rc1Production = lazy(() => import("./pages/RC1/Production"));
const Rc1Updates = lazy(() => import("./pages/RC1/Updates"));
const Rc1GlobalSearch = lazy(() => import("./pages/RC1/GlobalSearch"));
const Rc1Quality = lazy(() => import("./pages/RC1/Quality"));
const Rc1License = lazy(() => import("./pages/RC1/License"));
const Rc1Info = {
  Navigation: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Navigation }))),
  Notifications: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Notifications }))),
  Performance: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Performance }))),
  Database: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Database }))),
  Security: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Security }))),
  Permissions: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Permissions }))),
  Accessibility: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Accessibility }))),
  Mobile: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Mobile }))),
  Errors: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Errors }))),
  Logging: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Logging }))),
  Monitoring: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Monitoring }))),
  Releases: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Releases }))),
  Installer: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Installer }))),
  Migration: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Migration }))),
  Docs: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Docs }))),
  DevDocs: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1DevDocs }))),
  DesignReview: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1DesignReview }))),
  I18n: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1I18n }))),
  Backup: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Backup }))),
  Startseite: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Startseite }))),
  Future: lazy(() => import("./pages/RC1/InfoPages").then(m => ({ default: m.Rc1Future }))),
};

// ECP – Enterprise Customer Portal
const EcpLayout = lazy(() => import("./components/ecp/EcpLayout"));
const EcpDashboard = lazy(() => import("./pages/ECP/Dashboard"));
const EcpAppointments = lazy(() => import("./pages/ECP/Appointments"));
const EcpDevices = lazy(() => import("./pages/ECP/Devices"));
const EcpDeviceDetail = lazy(() => import("./pages/ECP/DeviceDetail"));
const EcpService = lazy(() => import("./pages/ECP/Service"));
const EcpTickets = lazy(() => import("./pages/ECP/Tickets"));
const EcpTrainings = lazy(() => import("./pages/ECP/Trainings"));
const EcpDocuments = lazy(() => import("./pages/ECP/Documents"));
const EcpInvoices = lazy(() => import("./pages/ECP/Invoices"));
const EcpQuotes = lazy(() => import("./pages/ECP/Quotes"));
const EcpMessages = lazy(() => import("./pages/ECP/Messages"));
const EcpDownloads = lazy(() => import("./pages/ECP/Downloads"));
const EcpProfile = lazy(() => import("./pages/ECP/Profile"));
const EcpLocations = lazy(() => import("./pages/ECP/Locations"));
const EcpContacts = lazy(() => import("./pages/ECP/Contacts"));
const EcpDealer = lazy(() => import("./pages/ECP/Dealer"));
const EcpServicePartner = lazy(() => import("./pages/ECP/ServicePartner"));
const EcpSupplier = lazy(() => import("./pages/ECP/Supplier"));
const EcpSearch = lazy(() => import("./pages/ECP/Search"));
const EcpNotifications = lazy(() => import("./pages/ECP/Notifications"));
const EcpAdmin = lazy(() => import("./pages/ECP/Admin"));
const CmrDashboard = lazy(() => import("./pages/CMR/Dashboard"));
const MedDashboard = lazy(() => import("./pages/MED/Dashboard"));
const MedArtikel = lazy(() => import("./pages/MED/Artikel"));
const MedBelege = lazy(() => import("./pages/MED/Belege"));
const MedBuchhaltung = lazy(() => import("./pages/MED/Buchhaltung"));
const MedCompliance = lazy(() => import("./pages/MED/Compliance"));
const MedEinstellungen = lazy(() => import("./pages/MED/Einstellungen"));
const CmrArtikel = lazy(() => import("./pages/CMR/Artikel"));
const CmrDokumente = lazy(() => import("./pages/CMR/Dokumente"));
const CmrBuchhaltung = lazy(() => import("./pages/CMR/Buchhaltung"));
const CmrKunden = lazy(() => import("./pages/CMR/Kunden"));
const CmrBetrieb = lazy(() => import("./pages/CMR/Betrieb"));
const CmrEinstellungen = lazy(() => import("./pages/CMR/Einstellungen"));
const CmrProjekte = lazy(() => import("./pages/CMR/Projekte"));
const CmrAbos = lazy(() => import("./pages/CMR/Abos"));
const CmrMahnwesen = lazy(() => import("./pages/CMR/Mahnwesen"));
const CmrZeiten = lazy(() => import("./pages/CMR/Zeiten"));
const CmrSammelrechnungen = lazy(() => import("./pages/CMR/Sammelrechnungen"));
const CmrPortal = lazy(() => import("./pages/CMR/Portal"));
const LicenseDashboard = lazy(() => import("./pages/License/Dashboard"));
const LicenseCockpit = lazy(() => import("./pages/License/Cockpit"));
const LicenseMarken = lazy(() => import("./pages/License/Marken"));
const LicenseLizenznehmer = lazy(() => import("./pages/License/Lizenznehmer"));
const LicenseVertraege = lazy(() => import("./pages/License/Vertraege"));
const LicenseSaetze = lazy(() => import("./pages/License/Saetze"));
const LicenseProdukte = lazy(() => import("./pages/License/Produkte"));
const LicenseRoyalties = lazy(() => import("./pages/License/Royalties"));
const LicenseRechnungen = lazy(() => import("./pages/License/Rechnungen"));
const LicenseIntercompany = lazy(() => import("./pages/License/Intercompany"));
const LicenseAuswertungen = lazy(() => import("./pages/License/Auswertungen"));
const LicenseLaufzeiten = lazy(() => import("./pages/License/Laufzeiten"));
const LicenseEinstellungen = lazy(() => import("./pages/License/Einstellungen"));

// ALIXWORK · SOFTWARE & COMPLIANCE (abgeschotteter Workspace)
const ComplianceLogin = lazy(() => import("./pages/Compliance/ComplianceLogin"));
const ComplianceShell = lazy(() => import("./components/compliance/ComplianceShell"));
const ComplianceDashboard = lazy(() => import("./pages/Compliance/Dashboard"));
const ComplianceMyTasks = lazy(() => import("./pages/Compliance/MyTasks"));
const ComplianceTaskDetail = lazy(() => import("./pages/Compliance/TaskDetail"));
const ComplianceReviews = lazy(() => import("./pages/Compliance/Reviews"));
const ComplianceProjects = lazy(() => import("./pages/Compliance/Projects"));
const ComplianceSupplierRequests = lazy(() => import("./pages/Compliance/SupplierRequests"));
const ComplianceUsers = lazy(() => import("./pages/Compliance/Users"));
const ComplianceAuditTrail = lazy(() => import("./pages/Compliance/AuditTrail"));
import MaintenanceGate from "./components/MaintenanceGate";
import BackupWarningGate from "./components/BackupWarningGate";
import LeihgeraetReminder from "./components/LeihgeraetReminder";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Daten gelten 2 Minuten als frisch; danach wird im Hintergrund erneuert,
      // während der Cache sofort angezeigt wird (kein Spinner beim Zurücknavigieren).
      staleTime: 2 * 60_000,
      // Caches bleiben 15 Minuten nach dem letzten Verbrauch im Speicher.
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: 1,
    },
  },
});

const ORDER_ROLES = ['Admin', 'Super Admin', 'Auftragsverwaltung', 'Order', 'Tourenplanung', 'Finance', 'Österreich'];
const PLANNING_ROLES = ['Admin', 'Super Admin', 'Tourenplanung', 'Auftragsverwaltung', 'Order', 'Österreich'];
const FINANCE_ROLES = ['Admin', 'Super Admin', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH'];
const FINANCING_ROLES = ['Admin', 'Super Admin', 'Finance', 'Finanzierungen', 'Order'];
const ADMIN_ROLES = ['Admin', 'Super Admin'];
const IMPORT_ROLES = ['Admin', 'Super Admin', 'Auftragsverwaltung', 'Order', 'Read Only Audit'];
const SYSTEM_ROLES = ['Admin', 'Super Admin', 'Read Only Audit'];
const PRODUCTION_ROLES = ['Admin', 'Super Admin', 'Lieferant', 'FACTORY INVOICE', 'Order'];
const FACTORY_INVOICE_ROLES = ['Admin', 'Super Admin', 'FACTORY INVOICE'];
const PRODUCTION_VIEW_ROLES = ['Admin', 'Super Admin', 'FACTORY INVOICE', 'Order', 'Österreich'];
const ORDER_MGMT_ROLES = ['Admin', 'Super Admin', 'Order', 'Österreich'];
const WAREHOUSE_ROLES = ['Admin', 'Super Admin', 'Order', 'Österreich'];
const QM_ROLES = ['Admin', 'Super Admin', 'QM'];
const TICKETS_ROLES = ['Admin', 'Super Admin', 'Kundenservice', 'Technik', 'Finance', 'Tourenplanung'];
const AI_SERVICE_ROLES = ['Admin', 'Super Admin', 'Service', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance'];

function isSupplierOnly(roles: string[]) {
  return roles.includes('Lieferant') && !roles.some(r => ['Admin', 'Super Admin'].includes(r));
}

function FullscreenLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
    </div>
  );
}

function ProtectedRoute({ children, requiredRoles, allowEmails }: { children: React.ReactNode; requiredRoles?: string[]; allowEmails?: string[] }) {
  const { user, profile, roles, loading, blockReason, mfaState } = useAuth();
  const compliance = useComplianceProfile();
  const location = useLocation();
  const [personalOfferAccess, setPersonalOfferAccess] = useState(false);
  useEffect(() => {
    if (isSalesPortalPath(location.pathname) && (!user || mfaState !== 'verified')) rememberSalesReturn(`${location.pathname}${location.search}`);
  }, [user?.id, mfaState, location.pathname, location.search]);
  useEffect(() => {
    let active = true;
    setPersonalOfferAccess(false);
    if (!user || !['/verkauf/angebot/neu', '/meine-leads/angebot'].includes(location.pathname)) return;
    const params = new URLSearchParams(location.search);
    const lead = params.get('lead');
    const edit = params.get('edit');
    const check = async () => {
      let id = lead;
      if (!id && edit) {
        const { data } = await supabase.from('offers').select('payload').eq('offer_number', edit).maybeSingle();
        const payload = data?.payload as Record<string, unknown> | undefined;
        if (typeof payload?.lead_id === 'string') id = payload.lead_id;
      }
      if (!id) return;
      const { data, error } = await supabase.rpc('ml_can_access', { _lead_id: id });
      if (active && !error) setPersonalOfferAccess(data === true);
    };
    void check();
    return () => { active = false; };
  }, [user?.id, location.pathname, location.search]);

  if (loading) return <FullscreenLoader />;

  // Compliance-Only-Nutzer dürfen ausschließlich in den Compliance-Workspace.
  if (user && !compliance.loading && compliance.complianceOnly) {
    const allowedPrefixes = ['/software-compliance', '/compliance-login', '/account', '/logout', '/passwort-setzen'];
    if (!allowedPrefixes.some((pfx) => location.pathname === pfx || location.pathname.startsWith(pfx + '/'))) {
      return <Navigate to="/software-compliance" replace />;
    }
  }

  if (!user) return <Navigate to="/alix-control" replace />;
  if (blockReason) return <AccountBlocked />;

  // MFA-Pflicht: Nur für definierte Rollen wird die Einrichtung erzwungen.
  // Wenn MFA bereits eingerichtet wurde, MUSS der Code in jedem Fall verifiziert werden.
  const mfaMandatory = isMfaMandatory(roles);
  if (mfaState === 'not_enrolled' && mfaMandatory) return <Navigate to="/mfa-setup" replace />;
  if (mfaState === 'challenge_required') return <Navigate to="/mfa-challenge" replace />;
  if (mfaState === 'unknown') return <FullscreenLoader />;
  // mfaState ist nun 'verified' ODER 'not_enrolled' für nicht-pflichtige Rollen → Zugriff erlauben.

  const emailAllowed = !!allowEmails && allowEmails.map(e => e.toLowerCase()).includes((profile?.email || '').toLowerCase());

  if (isSupplierOnly(roles)) {
    if (requiredRoles && !requiredRoles.includes('Lieferant') && !emailAllowed) {
      return <Navigate to="/production" replace />;
    }
  }

  if (isSalesLeadPath(location.pathname) && !canAccessSalesInquiryPath(roles, location.pathname)) return <AccessDenied />;
  if (requiredRoles && !requiredRoles.some(r => roles.includes(r)) && !emailAllowed && !personalOfferAccess) return <AccessDenied />;

  return <>{children}</>;
}


function MfaGate({ children, expect }: { children: React.ReactNode; expect: 'not_enrolled' | 'challenge_required' | 'any' }) {
  const { user, loading, mfaState, blockReason } = useAuth();
  if (loading) return <FullscreenLoader />;
  if (!user) return <Navigate to="/alix-control" replace />;
  if (blockReason) return <AccountBlocked />;
  if (mfaState === 'verified') {
    return <Navigate to={postLoginTarget()} replace />;
  }
  if (expect !== 'any' && mfaState !== expect && mfaState !== 'unknown') {
    if (mfaState === 'not_enrolled') return <Navigate to="/mfa-setup" replace />;
    if (mfaState === 'challenge_required') return <Navigate to="/mfa-challenge" replace />;
  }
  return <>{children}</>;
}

/**
 * Erzwingt nach jedem Login genau einmal die Willkommens-Seite.
 * Greift unabhängig davon, über welchen Login-Alias oder MFA-Schritt
 * der Nutzer hereinkommt oder welche Deep-Link-URL gerufen wurde.
 */
function ForceWelcomeGate({ children }: { children: React.ReactNode }) {
  const { roles } = useAuth();
  const location = useLocation();
  const pending = hasPendingWelcome();

  if (pending && (isPhone() || !shouldForceWelcome(roles, pending))) {
    clearPendingWelcome();
    return <>{children}</>;
  }
  if (pending && location.pathname !== '/willkommen') {
    return <Navigate to="/willkommen" replace />;
  }
  if (pending && location.pathname === '/willkommen') {
    clearPendingWelcome();
  }
  return <>{children}</>;
}

function OfferCreatorGuard({ children }: { children: React.ReactNode }) {
  const { roles, user } = useAuth();
  const location = useLocation();
  const target = user ? offerCreatorRedirect(roles, location.pathname) : null;
  if (target) return <Navigate to={target} replace />;
  return <>{children}</>;
}

function HomeRoute() {
  const { roles } = useAuth();
  if (isSupplierOnly(roles)) return <Navigate to="/production" replace />;
  if (isOfferCreatorOnly(roles)) return <Navigate to="/verkauf/angebote" replace />;
  // Nur-Finanzierungen-Nutzer landen direkt im Finanzierungs-Bereich
  if (roles.length > 0 && roles.every((r) => r === 'Finanzierungen')) {
    return <Navigate to="/finanzierungen" replace />;
  }
  // Rolle Österreich (ohne Admin) bekommt dediziertes AT-Dashboard
  if (roles.includes('Österreich') && !(roles.includes('Super Admin') || roles.includes('Admin')) && !roles.includes('Admin')) {
    return <Navigate to="/at-dashboard" replace />;
  }
  return <><BackupHealthBanner /><Dashboard /></>;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  useSyncRevenueMaskGlobal();
  useRadixBodyPointerEventsFix();


  if (loading) return <FullscreenLoader />;

  return (
    <RouteErrorBoundary>
    <OfferCreatorGuard>
    <MobileAutoRedirect />
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* Öffentliche Landing-Page: / und /login zeigen IMMER nur Landing, niemals Redirect */}
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Landing />} />
        {/* Verdeckte Login-Aliasse (nicht im Menü, nicht in Sitemap, noindex) */}
        <Route path="/alix-control" element={user ? <Navigate to={postLoginTarget()} replace /> : <CovertLogin />} />
        <Route path="/alix-secure" element={user ? <Navigate to={postLoginTarget()} replace /> : <CovertLogin />} />
        <Route path="/alix-enterprise" element={user ? <Navigate to={postLoginTarget()} replace /> : <CovertLogin />} />

        <Route path="/passwort-setzen" element={<SetPassword />} />
        <Route path="/stakeholder/:token" element={<StakeholderPortal />} />
        <Route path="/alixsmart/register" element={<AlixSmartRegister />} />
        <Route path="/pdf/ab" element={<PdfAb />} />
        <Route path="/mfa-setup" element={<MfaGate expect="not_enrolled"><MfaSetup /></MfaGate>} />
        <Route path="/mfa-challenge" element={<MfaGate expect="challenge_required"><MfaChallenge /></MfaGate>} />
        <Route path="/mfa-recovery" element={<MfaGate expect="any"><MfaRecovery /></MfaGate>} />
        {/* ESC – öffentliche Routen (kein Login) */}
        {/* /book → öffentliches Buchungsportal (ticket.alix-operation.de leitet hier her um) */}
        <Route path="/book" element={<EscBookingPortal />} />
        {/* Creme-Variante für die Einbindung auf alix-lasers.de (Original /book bleibt blau) */}
        <Route path="/book-creme" element={<EscBookingPortalCreme />} />
        <Route path="/book-creme/:department" element={<EscBookingPortalCreme />} />
        <Route path="/book-creme/:department/:service" element={<EscBookingPortalCreme />} />
        {/* Alix-Lasers-Design-Variante (weiß / Alix-Blau) für die Einbindung auf alix-lasers.de */}
        <Route path="/book-alix" element={<EscBookingPortalAlix />} />
        <Route path="/book-alix/:department" element={<EscBookingPortalAlix />} />
        <Route path="/book-alix/:department/:service" element={<EscBookingPortalAlix />} />
        <Route path="/book/mediapaket" element={<MediapaketWizard />} />
        <Route path="/book/technik" element={<BookTechnik />} />
        <Route path="/book/verkauf" element={<BookVerkauf />} />
        <Route path="/preview/mediapaket" element={<MediapaketPreview />} />
        <Route path="/mediapaket/showcase/:token" element={<MediapaketShowcase />} />
        <Route path="/book/confirmation" element={<EscBookingPortal />} />
        <Route path="/book/:department" element={<EscBookingPortal />} />
        <Route path="/book/:department/:service" element={<EscBookingPortal />} />

        <Route path="/appointment/:token" element={<EscConfirmAppointment />} />
        <Route path="/appointment/reschedule/:token" element={<EscRescheduleAppointment />} />
        <Route path="/appointment/cancel/:token" element={<EscCancelAppointment />} />
        <Route path="/appointment/decline/:token" element={<EscCancelAppointment />} />
        <Route path="/booking/:token" element={<EscConfirmAppointment />} />
        <Route path="/termin-bestaetigen/:token" element={<EscConfirmAppointment />} />
        <Route path="/checkin/:token" element={<EscCheckin />} />
        <Route path="/esc/checkin/:token" element={<EscCheckin />} />
        <Route path="/termin/bestaetigen/:token" element={<AppointmentAction action="confirm" />} />
        <Route path="/termin/verschieben/:token" element={<AppointmentAction action="reschedule" />} />
        <Route path="/termin/ablehnen/:token" element={<AppointmentAction action="cancel" />} />
        <Route path="/m/kalender" element={<ProtectedRoute><EscMobileCalendar /></ProtectedRoute>} />
        <Route path="/simulate/:userId" element={<ProtectedRoute requiredRoles={['Super Admin']}><SimulateEntry /></ProtectedRoute>} />
        <Route path="/meine-leads" element={<ProtectedRoute><SalesPortalLayout /></ProtectedRoute>}>
          <Route index element={<MyLeads />} />
          <Route path="akte/:id" element={<MyLeadDetail />} />
          <Route path="angebote" element={<SalesPortalDocuments kind="offers" />} />
          <Route path="auftraege" element={<SalesPortalDocuments kind="orders" />} />
          <Route path="angebot" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Auftragsverwaltung', 'Order']}><AngebotErstellen /></ProtectedRoute>} />
          <Route path="whatsapp-eingang" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><WhatsAppInbox /></ProtectedRoute>} />
        </Route>

        {/* Öffentliche Kundenportale – KEIN Login, KEIN AppLayout */}
        <Route path="/liefertermin/:token" element={<LieferterminBestaetigung />} />
        <Route path="/lieferstatus/:token" element={<Lieferstatus />} />
        <Route path="/social-portal/:token" element={<SocialPortalView />} />
        <Route path="/social-onboarding/:token" element={<SocialOnboardingPortal />} />
        <Route path="/social/showcase/:token" element={<SocialShowcase />} />
        <Route path="/umfrage/:token" element={<SurveyPublic />} />

        {/* SOFTWARE & COMPLIANCE – eigener Login, eigene Shell, kein AppLayout */}
        <Route path="/compliance-login" element={<ComplianceLogin />} />
        <Route path="/software-compliance" element={<ComplianceShell />}>
          <Route index element={<ComplianceDashboard />} />
          <Route path="aufgaben" element={<ComplianceMyTasks />} />
          <Route path="aufgaben/:taskId" element={<ComplianceTaskDetail />} />
          <Route path="tasks/:taskId" element={<ComplianceTaskDetail />} />
          <Route path="projekte" element={<ComplianceProjects />} />
          <Route path="reviews" element={<ComplianceReviews />} />
          <Route path="lieferanten" element={<ComplianceSupplierRequests />} />
          <Route path="benutzer" element={<ComplianceUsers />} />
          <Route path="audit" element={<ComplianceAuditTrail />} />
        </Route>

        {/* Startbildschirm nach dem Login: eigene helle Ansicht ohne Seitenmenü */}
        <Route path="/home" element={<ProtectedRoute><StartScreen /></ProtectedRoute>} />
        <Route element={<ProtectedRoute><ForceWelcomeGate><AppLayout /></ForceWelcomeGate></ProtectedRoute>}>
          <Route path="/start" element={<Startseite />} />
          <Route path="/bereich/buchhaltung/:hub" element={<ProtectedRoute requiredRoles={[...FINANCE_ROLES, 'FIBU LIGHT']}><BuchhaltungHub /></ProtectedRoute>} />
          <Route path="/bereich/:area" element={<AreaHome />} />
          <Route path="/willkommen" element={<Willkommen />} />

          <Route path="/dashboard" element={<HomeRoute />} />
          <Route path="/w/:code" element={<WorkspaceDashboard />} />
          <Route path="/workspaces-admin" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><WorkspaceAdmin /></ProtectedRoute>} />

          <Route path="/infinity-showcase" element={<InfinityShowcase />} />
          <Route path="/einstellungen/personalisierung" element={<Personalisierung />} />
          <Route path="/sicherheit" element={<Sicherheit />} />
          {/* ESC – Teamkalender */}
          <Route path="/esc" element={<ProtectedRoute><EscLayout /></ProtectedRoute>}>
            <Route index element={<EscOverview />} />
            <Route path="kalender" element={<EscCalendar />} />
            <Route path="ressourcen" element={<EscResources />} />
            <Route path="mitarbeiter" element={<EscEmployees />} />
            <Route path="abteilungen" element={<EscDepartments />} />
            <Route path="terminarten" element={<EscAppointmentKinds />} />
            <Route path="buchungen" element={<EscBookings />} />
            <Route path="bestaetigungen" element={<EscConfirmations />} />
            <Route path="einstellungen" element={<EscSettings />} />
            <Route path="einstellungen/email-vorlagen" element={<EscEmailTemplates />} />
            <Route path="audit" element={<EscAuditLog />} />
            <Route path="touren" element={<EscTouren />} />
            <Route path="rm" element={<RmHub />} />
            <Route path="rm/mitarbeiter" element={<RmEmployees />} />
            <Route path="rm/fahrzeuge" element={<RmVehicles />} />
            <Route path="rm/geraete" element={<RmDevices />} />
            <Route path="rm/raeume" element={<RmRooms />} />
            <Route path="rm/aussendienst" element={<RmField />} />
            <Route path="rm/kapazitaeten" element={<RmCapacity />} />
            <Route path="rm/einsatzplanung" element={<RmDispatch />} />
            <Route path="rm/standorte" element={<RmLocations />} />
          </Route>
          <Route path="/esc/ai" element={<ProtectedRoute><AiLayout /></ProtectedRoute>}>
            <Route index element={<AiDashboard />} />
            <Route path="terminassistent" element={<AiScheduler />} />
            <Route path="ressourcen" element={<AiResourcesPage />} />
            <Route path="touren" element={<AiRoutesPage />} />
            <Route path="kapazitaeten" element={<AiCapacity />} />
            <Route path="prognosen" element={<AiForecasts />} />
            <Route path="empfehlungen" element={<AiRecommendations />} />
            <Route path="suche" element={<AiSearchPage />} />
            <Route path="protokoll" element={<AiProtocol />} />
            <Route path="einstellungen" element={<AiSettingsPage />} />
          </Route>
          <Route path="/esc/ech" element={<ProtectedRoute><EchLayout /></ProtectedRoute>}>
            <Route index element={<EchDashboard />} />
            <Route path="kommunikation" element={<EchCompose />} />
            <Route path="kalender" element={<EchCalendar />} />
            <Route path="erinnerungen" element={<EchReminders />} />
            <Route path="meetings" element={<EchMeetings />} />
            <Route path="benachrichtigungen" element={<EchNotifications />} />
            <Route path="integrationen" element={<EchIntegrations />} />
            <Route path="vorlagen" element={<EchTemplates />} />
            <Route path="historie" element={<EchHistory />} />
            <Route path="einstellungen" element={<EchSettingsPage />} />
          </Route>
          <Route path="/at-dashboard" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Österreich']}><AtDashboard /></ProtectedRoute>} />
          <Route path="/dashboard/bestellungen" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Auftragsverwaltung','Order','Bestellwesen','SACHBEARBEITUNG','Finance']}><BestellungenDashboard /></ProtectedRoute>} />
          <Route path="/dashboards/verkauf" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Auftragsverwaltung','Order','Vertrieb','Vertriebsleitung','SACHBEARBEITUNG']}><VerkaufDashboard /></ProtectedRoute>} />

          <Route path="/detailsuche" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Detailsuche /></ProtectedRoute>} />

          <Route path="/auftragsstatus" element={<ProtectedRoute><AuftragStatus /></ProtectedRoute>} />
          <Route path="/geraetesperren" element={<ProtectedRoute><Geraetesperren /></ProtectedRoute>} />
          <Route path="/geraetesperren/bearbeitung" element={<ProtectedRoute><GeraetesperrenBearbeitung /></ProtectedRoute>} />

          {/* ALIX Feedback & Rewards */}
          <Route path="/umfragen/dashboard" element={<ProtectedRoute><FeedbackDashboard /></ProtectedRoute>} />
          <Route path="/umfragen" element={<ProtectedRoute><FeedbackSurveys /></ProtectedRoute>} />
          <Route path="/umfragen/antworten" element={<ProtectedRoute><FeedbackResponses /></ProtectedRoute>} />
          <Route path="/umfragen/geschenke" element={<ProtectedRoute><FeedbackRewards /></ProtectedRoute>} />
          <Route path="/umfragen/auswertung" element={<ProtectedRoute><FeedbackInsights /></ProtectedRoute>} />
          <Route path="/umfragen/statistik" element={<ProtectedRoute><FeedbackStatistics /></ProtectedRoute>} />
          <Route path="/umfragen/protokoll" element={<ProtectedRoute><FeedbackMailLog /></ProtectedRoute>} />
          <Route path="/umfragen/exporte" element={<ProtectedRoute><FeedbackExports /></ProtectedRoute>} />
          <Route path="/umfragen/einstellungen" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><FeedbackSettings /></ProtectedRoute>} />

          <Route path="/umfragen/bibliothek" element={<ProtectedRoute><FeedbackLibrary /></ProtectedRoute>} />
          <Route path="/umfragen/import" element={<ProtectedRoute><FeedbackImport /></ProtectedRoute>} />

          <Route path="/umfragen/belohnungen" element={<ProtectedRoute><FeedbackRewardAssignments /></ProtectedRoute>} />
          <Route path="/umfragen/automatisierung" element={<ProtectedRoute><FeedbackAutomation /></ProtectedRoute>} />
          <Route path="/umfragen/testimonials" element={<ProtectedRoute><FeedbackTestimonials /></ProtectedRoute>} />
          <Route path="/umfragen/benchmark" element={<ProtectedRoute><FeedbackBenchmark /></ProtectedRoute>} />
          <Route path="/umfragen/gutscheincodes" element={<ProtectedRoute><FeedbackRewardCodes /></ProtectedRoute>} />
          <Route path="/umfragen/empfaenger" element={<ProtectedRoute><FeedbackRecipientGroups /></ProtectedRoute>} />
          <Route path="/umfragen/vorlagen" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Marketing']}><FeedbackEmailTemplates /></ProtectedRoute>} />

          <Route path="/umfragen/:id" element={<ProtectedRoute><SurveyEditor /></ProtectedRoute>} />
          <Route path="/kunden" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Customers /></ProtectedRoute>} />
          <Route path="/kunden/doppelte" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><DoppelteKunden /></ProtectedRoute>} />
          <Route path="/kunden/:id" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><CustomerDetail /></ProtectedRoute>} />
          <Route path="/auftraege" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Orders /></ProtectedRoute>} />
          <Route path="/auftraege/geliefert" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Orders deliveredOnly /></ProtectedRoute>} />
          <Route path="/auftraege-at" element={<ProtectedRoute><OrdersAt /></ProtectedRoute>} />
          <Route path="/auftraege-ch" element={<ProtectedRoute><OrdersCh /></ProtectedRoute>} />
          <Route path="/auftraege/in-klaerung" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><OrdersInClarification /></ProtectedRoute>} />
          <Route path="/auftraege/pdf-import" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Vertrieb', 'Geschäftsführung']}><PdfOrderImportList /></ProtectedRoute>} />
          <Route path="/auftraege/pdf-import/neu" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Vertrieb', 'Geschäftsführung']}><PdfOrderImportNew /></ProtectedRoute>} />
          <Route path="/auftraege/pdf-import/:id" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Vertrieb', 'Geschäftsführung']}><PdfOrderImportDetail /></ProtectedRoute>} />
          <Route path="/auftraege/pdf-import/:id/review" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Geschäftsführung']}><PdfOrderImportReview /></ProtectedRoute>} />
          <Route path="/operation/pdf-import-konfiguration" element={<ProtectedRoute requiredRoles={['Super Admin']}><PdfOrderImportKonfiguration /></ProtectedRoute>} />
          <Route path="/auftraege/:id" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Finanzierungen', 'Order']}><OrderDetail /></ProtectedRoute>} />
          <Route path="/freigaben" element={<ProtectedRoute><Freigaben /></ProtectedRoute>} />
          <Route path="/mediapaket" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Order', 'Mediapaket', 'Auftragsverwaltung', 'SACHBEARBEITUNG']}><MediapaketOverview /></ProtectedRoute>} />
          <Route path="/mediapaket/admin" element={<ProtectedRoute requiredRoles={['Super Admin']}><MediapaketAdmin /></ProtectedRoute>} />
          <Route path="/mediapaket/websites" element={<ProtectedRoute requiredRoles={[...FINANCE_ROLES, 'Order', 'Mediapaket', 'Auftragsverwaltung', 'SACHBEARBEITUNG']}><MediapaketWebsites /></ProtectedRoute>} />
          <Route path="/mediapaket/templates" element={<ProtectedRoute requiredRoles={['Super Admin']}><MediapaketTemplates /></ProtectedRoute>} />
          <Route path="/mediapaket/print/:mpId" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Order', 'Mediapaket', 'Auftragsverwaltung', 'SACHBEARBEITUNG']}><MediapaketPrint /></ProtectedRoute>} />
          <Route path="/mediapaket/analytics" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><MediapaketAnalytics /></ProtectedRoute>} />
          <Route path="/verkauf/artikel" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Artikel /></ProtectedRoute>} />
          <Route path="/verkauf/artikel/katalog" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Katalog /></ProtectedRoute>} />
          <Route path="/verkauf/artikel/kategorie" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Kategorie /></ProtectedRoute>} />
          <Route path="/verkauf/artikel/wareneingang" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Wareneingang /></ProtectedRoute>} />
          <Route path="/verkauf/artikel-uebersicht" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><ArtikelUebersicht /></ProtectedRoute>} />
          <Route path="/verkauf" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><VerkaufUebersicht /></ProtectedRoute>} />
          <Route path="/vertrieb/meine-leads" element={<ProtectedRoute><MyLeads /></ProtectedRoute>} />
          <Route path="/vertrieb/whatsapp-eingang" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><WhatsAppInbox /></ProtectedRoute>} />
          <Route path="/vertrieb/meine-leads/:id" element={<ProtectedRoute><MyLeadDetail /></ProtectedRoute>} />
          <Route path="/verkauf/angebot/neu" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Auftragsverwaltung', 'Order', 'Angebotsersteller']}><AngebotErstellen /></ProtectedRoute>} />
          <Route path="/verkauf/angebot/import" element={<ProtectedRoute requiredRoles={['Super Admin']}><AngebotImport /></ProtectedRoute>} />
          <Route path="/verkauf/anfragen" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><SalesLeadsList /></ProtectedRoute>} />
          <Route path="/verkauf/verkaufsfuehrer" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertriebsleitung','Finance']}><Verkaufsfuehrer /></ProtectedRoute>} />
          <Route path="/verkauf/anfragen/:id" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><SalesLeadDetail /></ProtectedRoute>} />
          <Route path="/verkauf/nachfassen" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><SalesFollowups /></ProtectedRoute>} />
          <Route path="/verkauf/neue-anfrage" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><NeueAnfrage /></ProtectedRoute>} />
          <Route path="/verkauf/anfragen/neu" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><NeueAnfrage /></ProtectedRoute>} />
          <Route path="/verkauf/anfragen/dashboard" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><SalesLeadsDashboard /></ProtectedRoute>} />
          <Route path="/verkauf/anfragen/import" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><SalesLeadsImport /></ProtectedRoute>} />

          <Route path="/verkauf/angebote" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Angebotsersteller']}><Angebote /></ProtectedRoute>} />
          <Route path="/verkauf/letztes-angebot" element={<ProtectedRoute requiredRoles={['Super Admin']}><LastOfferManagement /></ProtectedRoute>} />
          <Route path="/verkauf/auftrag-unterzeichnet" element={<ProtectedRoute requiredRoles={[...ORDER_ROLES, 'Angebotsersteller']}><AuftragUnterzeichnet /></ProtectedRoute>} />
          <Route path="/verkauf/angebotsanalyse" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Angebotsanalyse /></ProtectedRoute>} />
          <Route path="/verkauf/angebotsueberwachung" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Angebotsersteller', 'Auftragsverwaltung', 'Order', 'Vertrieb', 'Vertriebsleitung', 'SACHBEARBEITUNG']}><Angebotsueberwachung /></ProtectedRoute>} />
          <Route path="/verkauf/angebotskalender" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Vertrieb','Vertriebsleitung','Order','SACHBEARBEITUNG']}><AngebotsKalender /></ProtectedRoute>} />


          <Route path="/verkauf/anzahlungsrechnung" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Auftragsverwaltung', 'Order', 'Finance', 'Tourenplanung', 'Read Only Audit', 'Read Only', 'Geschäftsführung', 'Marketing', 'Technik', 'Kundenservice', 'Vertrieb', 'Reparaturannahme', 'Bestellwesen', 'Serviceleitung', 'Service', 'QM', 'SACHBEARBEITUNG']}><Anzahlungsrechnung /></ProtectedRoute>} />
          <Route path="/verkauf/gutschriften" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Gutschriften /></ProtectedRoute>} />
          <Route path="/verkauf/freigabe" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Freigabe /></ProtectedRoute>} />
          <Route path="/operation" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Operation /></ProtectedRoute>} />
          <Route path="/operation/logfiles" element={<ProtectedRoute requiredRoles={SYSTEM_ROLES}><Logfiles /></ProtectedRoute>} />
          <Route path="/operation/email-vorlagen" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><EmailTemplates /></ProtectedRoute>} />
          <Route path="/operation/systemwartung" element={<ProtectedRoute requiredRoles={['Super Admin']}><Systemwartung /></ProtectedRoute>} />
          <Route path="/operation/performance" element={<ProtectedRoute requiredRoles={['Super Admin']}><PerformanceCenter /></ProtectedRoute>} />
          <Route path="/operation/system-health" element={<ProtectedRoute requiredRoles={['Super Admin']}><SystemHealthCenter /></ProtectedRoute>} />

          <Route path="/operation/news" element={<ProtectedRoute requiredRoles={['Super Admin']}><NewsAdmin /></ProtectedRoute>} />
          <Route path="/operation/beratung" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><BeratungForms /></ProtectedRoute>} />
          <Route path="/operation/health-check" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><HealthCheck /></ProtectedRoute>} />
          <Route path="/operation/nummernkreise" element={<ProtectedRoute requiredRoles={['Super Admin']}><Nummernkreise /></ProtectedRoute>} />
          <Route path="/operation/ticket-abteilungen" element={<ProtectedRoute requiredRoles={['Super Admin']}><TicketDepartments /></ProtectedRoute>} />
          <Route path="/operation/angebotskalender-config" element={<ProtectedRoute requiredRoles={['Super Admin']}><AngebotsKalenderConfig /></ProtectedRoute>} />
          <Route path="/operation/sms-konfiguration" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><SmsKonfiguration /></ProtectedRoute>} />
          <Route path="/operation/alix-copilot" element={<ProtectedRoute requiredRoles={['Super Admin']}><AlixCopilotKonfiguration /></ProtectedRoute>} />
          <Route path="/operations/alix-copilot-config" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','QM']}><AlixCopilotConfig /></ProtectedRoute>} />
          <Route path="/operation/kundenportal" element={<ProtectedRoute requiredRoles={['Super Admin']}><KundenportalKonfiguration /></ProtectedRoute>} />
          <Route path="/operation/security-center" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung']}><SecurityCenter /></ProtectedRoute>} />
          <Route path="/operation/datensicherung" element={<ProtectedRoute requiredRoles={['Super Admin']}><Datensicherung /></ProtectedRoute>} />
          <Route path="/einstellungen/schnittstellen/onlineshops" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><Onlineshops /></ProtectedRoute>} />
          <Route path="/operation/fort-knox" element={<ProtectedRoute requiredRoles={['Super Admin']}><FortKnox /></ProtectedRoute>} />
          <Route path="/operation/auftrags-import" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AuftragsImport /></ProtectedRoute>} />
          <Route path="/operation/auftrags-abgleich" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AuftragsAbgleich /></ProtectedRoute>} />
          <Route path="/mandanten" element={<ProtectedRoute requiredRoles={['Super Admin']}><Mandanten /></ProtectedRoute>} />
          <Route path="/operation/voice-connect" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><VoiceConnect /></ProtectedRoute>} />
          <Route path="/operation/rueckrufzentrale" element={<ProtectedRoute><Rueckrufzentrale /></ProtectedRoute>} />
          <Route path="/cmr" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrDashboard /></ProtectedRoute>} />
          <Route path="/cmr/artikel" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrArtikel /></ProtectedRoute>} />
          <Route path="/cmr/dokumente" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrDokumente /></ProtectedRoute>} />
          <Route path="/cmr/buchhaltung" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrBuchhaltung /></ProtectedRoute>} />
          <Route path="/cmr/kunden" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrKunden /></ProtectedRoute>} />
          <Route path="/cmr/projekte" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrProjekte /></ProtectedRoute>} />
          <Route path="/cmr/abos" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrAbos /></ProtectedRoute>} />
          <Route path="/cmr/mahnwesen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrMahnwesen /></ProtectedRoute>} />
          <Route path="/cmr/zeiten" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrZeiten /></ProtectedRoute>} />
          <Route path="/cmr/sammelrechnungen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrSammelrechnungen /></ProtectedRoute>} />
          <Route path="/cmr/betrieb" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','CMR','CMR Viewer']}><CmrBetrieb /></ProtectedRoute>} />
          <Route path="/cmr/einstellungen" element={<ProtectedRoute requiredRoles={['Super Admin']}><CmrEinstellungen /></ProtectedRoute>} />
          <Route path="/license" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseDashboard /></ProtectedRoute>} />
          <Route path="/license/cockpit" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseCockpit /></ProtectedRoute>} />
          <Route path="/license/marken" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseMarken /></ProtectedRoute>} />
          <Route path="/license/lizenznehmer" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseLizenznehmer /></ProtectedRoute>} />
          <Route path="/license/vertraege" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseVertraege /></ProtectedRoute>} />
          <Route path="/license/saetze" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseSaetze /></ProtectedRoute>} />
          <Route path="/license/produkte" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseProdukte /></ProtectedRoute>} />
          <Route path="/license/royalties" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseRoyalties /></ProtectedRoute>} />
          <Route path="/license/rechnungen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseRechnungen /></ProtectedRoute>} />
          <Route path="/license/intercompany" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseIntercompany /></ProtectedRoute>} />
          <Route path="/license/auswertungen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseAuswertungen /></ProtectedRoute>} />
          <Route path="/license/laufzeiten" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','License Manager']}><LicenseLaufzeiten /></ProtectedRoute>} />
          <Route path="/license/einstellungen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','License Manager']}><LicenseEinstellungen /></ProtectedRoute>} />
          <Route path="/med" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Medical']}><MedDashboard /></ProtectedRoute>} />
          <Route path="/med/artikel" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Medical']}><MedArtikel /></ProtectedRoute>} />
          <Route path="/med/belege" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Medical']}><MedBelege /></ProtectedRoute>} />
          <Route path="/med/buchhaltung" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Medical']}><MedBuchhaltung /></ProtectedRoute>} />
          <Route path="/med/compliance" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Medical']}><MedCompliance /></ProtectedRoute>} />
          <Route path="/med/einstellungen" element={<ProtectedRoute requiredRoles={['Super Admin']}><MedEinstellungen /></ProtectedRoute>} />
          <Route path="/admin/audit" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung']}><AdminAuditLog /></ProtectedRoute>} />
          <Route path="/admin/geraete" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><GeraeteVerwaltung /></ProtectedRoute>} />
          <Route path="/konzern/dashboard" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><KonzernDashboard /></ProtectedRoute>} />
          <Route path="/operation/alixsmart-migration" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixSmartMigration /></ProtectedRoute>} />
          <Route path="/operation/alixsmart-konfliktaufloesung" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixSmartKonfliktaufloesung /></ProtectedRoute>} />
          <Route path="/kunden/alixsmart-status" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Vertrieb','Kundenservice']}><AlixSmartStatus /></ProtectedRoute>} />
          <Route path="/kunden/alixsmart-analytics" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung']}><AlixSmartAnalytics /></ProtectedRoute>} />
          <Route path="/admin/alixsmart-settings" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixSmartSettings /></ProtectedRoute>} />
          <Route path="/admin/alixsmart-deepsync" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixSmartDeepSync /></ProtectedRoute>} />
          <Route path="/portal-admin" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><PortalAdmin /></ProtectedRoute>} />
          <Route path="/portal-admin/freigaben" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><PortalReleases /></ProtectedRoute>} />

          <Route path="/hilfe" element={<ProtectedRoute><Hilfe /></ProtectedRoute>} />
          <Route path="/hilfe/dokumentation" element={<ProtectedRoute><Dokumentation /></ProtectedRoute>} />
          <Route path="/hilfe/arbeitsanleitung" element={<ProtectedRoute><Arbeitsanleitung /></ProtectedRoute>} />
          <Route path="/hilfe/tourenplanung/dokumentation" element={<ProtectedRoute><TourenplanungDokumentation /></ProtectedRoute>} />
          <Route path="/hilfe/tourenplanung/arbeitsanleitung" element={<ProtectedRoute><TourenplanungArbeitsanleitung /></ProtectedRoute>} />
          <Route path="/operation/hilfe" element={<Navigate to="/hilfe" replace />} />
          <Route path="/papiere" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><Papiere /></ProtectedRoute>} />
          <Route path="/versand/lieferscheine" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><VersandPlaceholder title="Lieferscheine" description="Versand & Lieferdokumente" icon={TruckIcon} /></ProtectedRoute>} />
          <Route path="/versand/ratenplan" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><VersandPlaceholder title="Ratenplan" description="Übersicht aller Ratenpläne" icon={BanknoteIcon} /></ProtectedRoute>} />
          <Route path="/versand/mietkauf" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><VersandPlaceholder title="Mietkauf" description="Mietkauf-Verträge" icon={FileSignature} /></ProtectedRoute>} />
          <Route path="/versand/sepa-mandat" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><VersandPlaceholder title="SEPA Mandat" description="SEPA-Lastschriftmandate" icon={CreditCard} /></ProtectedRoute>} />
          <Route path="/prio-liste" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><PriorityList /></ProtectedRoute>} />
          <Route path="/prio-liste/hold" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><HoldList /></ProtectedRoute>} />
          <Route path="/anwaltsliste" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><LawyerList /></ProtectedRoute>} />
          <Route path="/geliefert" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><DeliveredList /></ProtectedRoute>} />
          <Route path="/teilgeliefert" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><PartialDeliveryList /></ProtectedRoute>} />
          <Route path="/geraetetypen" element={<ProtectedRoute requiredRoles={ORDER_ROLES}><DeviceStatistics /></ProtectedRoute>} />
          <Route path="/tourenplanung" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><RoutePlanning /></ProtectedRoute>} />
          <Route path="/tourenplanung/einstellungen" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Tourenplanung']}><RoutePlanningSettings /></ProtectedRoute>} />
          <Route path="/tourenplanung/sms-vorlage" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Tourenplanung']}><SmsTemplateSettings /></ProtectedRoute>} />
          <Route path="/reparaturannahme" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><Reparaturannahme /></ProtectedRoute>} />
          <Route path="/tourenplanung/reparaturannahme" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><Reparaturannahme /></ProtectedRoute>} />
          <Route path="/reparatur" element={<ProtectedRoute><ReparaturLayout /></ProtectedRoute>}>
            <Route index element={<ReparaturDashboard />} />
            <Route path="neu" element={<ReparaturNew />} />
            <Route path="auftraege" element={<ReparaturList />} />
            <Route path="werkstattannahme" element={<ReparaturWerkstatt />} />
            <Route path="technik" element={<ReparaturTechnik />} />
            <Route path="ersatzteile" element={<ReparaturErsatzteile />} />
            <Route path="finance" element={<ReparaturFinance />} />
            <Route path="tourenplanung" element={<ReparaturTouren />} />
            <Route path="archiv" element={<ReparaturArchiv />} />
            <Route path="kostenvoranschlaege" element={<ReparaturKostenvoranschlaege />} />
            <Route path="kostenvoranschlaege/:id" element={<ReparaturQuoteDetail />} />
            <Route path="rueckversand" element={<ReparaturRueckversand />} />
            <Route path=":id" element={<ReparaturDetail />} />
          </Route>
          <Route path="/bestellwesen/ersatzteile" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Bestellwesen', 'Order', 'Technik']}><BestellwesenErsatzteile /></ProtectedRoute>} />
          <Route path="/ersatzteilmanagement" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Bestellwesen', 'Order', 'Technik', 'Reparaturannahme', 'Serviceleitung', 'Service', 'Finance']}><Ersatzteilmanagement /></ProtectedRoute>} />


          <Route path="/tourenplanung/kalender" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><TourenKalender /></ProtectedRoute>} />
          <Route path="/tourenplanung/karte" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><TourenKarte /></ProtectedRoute>} />
          <Route path="/tourenplanung/dashboard" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><TourenDashboard /></ProtectedRoute>} />
          <Route path="/tourenplanung/neu" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Tourenplanung']}><RoutePlanForm /></ProtectedRoute>} />
          <Route path="/tourenplanung/:id" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><RoutePlanDetail /></ProtectedRoute>} />
          <Route path="/tourenplanung/:id/bearbeiten" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Tourenplanung']}><RoutePlanForm /></ProtectedRoute>} />
          <Route path="/dispatch" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchDashboard /></ProtectedRoute>} />
          <Route path="/dispatch/meine-touren" element={<ProtectedRoute><DispatchMeineTouren /></ProtectedRoute>} />
          <Route path="/dispatch/termine" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchTermine /></ProtectedRoute>} />
          <Route path="/dispatch/ungeplant" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchUngeplant /></ProtectedRoute>} />
          <Route path="/dispatch/lieferstatus" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchLieferstatus /></ProtectedRoute>} />
          <Route path="/dispatch/control-tower" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchControlTower /></ProtectedRoute>} />


          <Route path="/dispatch/touren" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchTouren /></ProtectedRoute>} />
          <Route path="/dispatch/touren/:id" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchTourDetail /></ProtectedRoute>} />
          <Route path="/dispatch/tagesplanung" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchTagesplanung /></ProtectedRoute>} />

          <Route path="/dispatch/fahrzeuge" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchFahrzeuge /></ProtectedRoute>} />
          <Route path="/dispatch/fahrer" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchFahrer /></ProtectedRoute>} />
          <Route path="/dispatch/einstellungen" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Tourenplanung']}><DispatchEinstellungen /></ProtectedRoute>} />
          <Route path="/dispatch/kosten" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchKosten /></ProtectedRoute>} />
          <Route path="/dispatch/archiv" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchArchiv /></ProtectedRoute>} />
          <Route path="/dispatch/spediteure" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchSpediteure /></ProtectedRoute>} />
          <Route path="/dispatch/speditionsversand" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchSpeditionsversand /></ProtectedRoute>} />
          <Route path="/dispatch/retouren" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchRetouren /></ProtectedRoute>} />
          <Route path="/dispatch/ki" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchAiAssistant /></ProtectedRoute>} />
          <Route path="/dispatch/performance" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchPerformance /></ProtectedRoute>} />
          <Route path="/dispatch/wartung" element={<ProtectedRoute requiredRoles={PLANNING_ROLES}><DispatchWartung /></ProtectedRoute>} />
          <Route path="/dispatch/telematik" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Tourenplanung']}><DispatchTelematik /></ProtectedRoute>} />
          <Route path="/finance" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Finance /></ProtectedRoute>} />
          <Route path="/finance/provision" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionUebersicht /></ProtectedRoute>} />
          <Route path="/finance/provision/offene" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionOffene /></ProtectedRoute>} />
          <Route path="/finance/provision/freizugeben" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><ProvisionFreizugeben /></ProtectedRoute>} />
          <Route path="/finance/provision/freigegeben" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionFreigegeben /></ProtectedRoute>} />
          <Route path="/finance/provision/stornierte" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionStornierte /></ProtectedRoute>} />
          <Route path="/finance/provision/auszahlungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionAuszahlungen /></ProtectedRoute>} />
          <Route path="/finance/provision/abrechnungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionAbrechnungen /></ProtectedRoute>} />
          <Route path="/finance/provision/zuordnung" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><ProvisionZuordnung /></ProtectedRoute>} />
          <Route path="/finance/provision/regeln" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><ProvisionRegeln /></ProtectedRoute>} />
          <Route path="/finance/provision/auswertungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><ProvisionAuswertungen /></ProtectedRoute>} />
          <Route path="/finance/provision/audit" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><ProvisionAudit /></ProtectedRoute>} />
          <Route path="/finance/provision/einstellungen" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><ProvisionEinstellungen /></ProtectedRoute>} />
          <Route path="/finance/ratenzahler" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Ratenzahler /></ProtectedRoute>} />
          <Route path="/finance/alix-flex" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><AlixFlex /></ProtectedRoute>} />
          <Route path="/finance/rechnungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Invoices /></ProtectedRoute>} />
          <Route path="/finance/vermietung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Invoices mietkaufOnly /></ProtectedRoute>} />
          <Route path="/finance/offene-posten" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><OffenePosten /></ProtectedRoute>} />
          <Route path="/kampagne/trustpilot" element={<ProtectedRoute requiredRoles={["Super Admin","Admin"]}><TrustpilotKampagne /></ProtectedRoute>} />
          <Route path="/offene-posten-light" element={<ProtectedRoute requiredRoles={[...FINANCE_ROLES, 'FIBU LIGHT']}><OffenePostenLight /></ProtectedRoute>} />
          <Route path="/fibu-light/bank" element={<ProtectedRoute requiredRoles={[...FINANCE_ROLES, 'FIBU LIGHT']}><BankZuordnung /></ProtectedRoute>} />
          {/* /finance/unpaid-zoho deaktiviert – Daten bleiben in DB für andere Übersichten */}
          <Route path="/finance/rechnungsvorschlaege" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Rechnungsvorschlaege /></ProtectedRoute>} />
          <Route path="/finance/stornos" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceStornos /></ProtectedRoute>} />

          <Route path="/finance/dashboard" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceDashboardPhase1 /></ProtectedRoute>} />
          <Route path="/finance/finance-controlling" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceControllingCenter /></ProtectedRoute>} />
          <Route path="/finance/anzahlungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAnzahlungen /></ProtectedRoute>} />
          <Route path="/finance/offene-anzahlungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceOffeneAnzahlungen /></ProtectedRoute>} />
          <Route path="/finance/kassenbuch" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKassenbuch /></ProtectedRoute>} />
          <Route path="/finance/stammdaten" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Finance','Buchhaltung Admin','Buchhaltung EU','Buchhaltung CH']}><FinanceStammdaten /></ProtectedRoute>} />
          <Route path="/finance/buchungsjournal" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBuchungsjournal /></ProtectedRoute>} />
          <Route path="/finance/bankbuchungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBankbuchungen /></ProtectedRoute>} />
          <Route path="/finance/zahlungsuebersicht" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceZahlungsuebersicht /></ProtectedRoute>} />
          <Route path="/finance/datev-export" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceDatevExport /></ProtectedRoute>} />
          <Route path="/finance/audit-revision" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAuditRevision /></ProtectedRoute>} />
          <Route path="/revision" element={<ProtectedRoute requiredRoles={REVISION_ROLES}><FinanceRevision /></ProtectedRoute>} />

          <Route path="/finance/zahlungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceZahlungen /></ProtectedRoute>} />
          <Route path="/finance/vertraege" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceVertraege /></ProtectedRoute>} />
          <Route path="/finance/mahnwesen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceMahnwesen /></ProtectedRoute>} />
          <Route path="/finance/mahnwesen/einstellungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceMahnwesenSettings /></ProtectedRoute>} />
          <Route path="/finance/mahnwesen/:customerId" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceMahnwesenDetail /></ProtectedRoute>} />
          <Route path="/finance/collect" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectCommand /></ProtectedRoute>} />
          <Route path="/finance/collect/liste" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollect /></ProtectedRoute>} />
          <Route path="/finance/collect/aufgaben" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectTasks /></ProtectedRoute>} />
          <Route path="/finance/collect/auswertungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectBi /></ProtectedRoute>} />
          <Route path="/finance/collect/recht" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectLegal /></ProtectedRoute>} />
          <Route path="/finance/collect/limits" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectLimits /></ProtectedRoute>} />
          <Route path="/finance/collect/playbooks" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectPlaybooks /></ProtectedRoute>} />
          <Route path="/finance/collect/health" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectHealth /></ProtectedRoute>} />
          <Route path="/finance/collect/verkaeufer" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectSellers /></ProtectedRoute>} />
          <Route path="/finance/collect/gebuehren" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectFees /></ProtectedRoute>} />
          <Route path="/finance/collect/einstellungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectSettings /></ProtectedRoute>} />
          <Route path="/finance/collect/freigaben" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectGovernance /></ProtectedRoute>} />
          <Route path="/finance/collect/cockpit" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectCockpit /></ProtectedRoute>} />
          <Route path="/finance/collect/copilot" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectCopilot /></ProtectedRoute>} />
          <Route path="/finance/collect/geraete" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectDevices /></ProtectedRoute>} />
          <Route path="/finance/collect/akte" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectDossier /></ProtectedRoute>} />
          <Route path="/finance/collect/schriftverkehr" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectDocuments /></ProtectedRoute>} />
          <Route path="/finance/collect/:caseId" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCollectCase /></ProtectedRoute>} />
          <Route path="/operation/anzahlung-mahnung-konfiguration" element={<ProtectedRoute requiredRoles={['Super Admin']}><OperationMahnungKonfiguration /></ProtectedRoute>} />
          <Route path="/finance/datev" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceDatev /></ProtectedRoute>} />
          <Route path="/finance/bank" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBank /></ProtectedRoute>} />
          <Route path="/finance/kontoauszuege" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><KontoauszuegeLayout /></ProtectedRoute>}>
            <Route index element={<KontoauszuegeImport />} />
            <Route path="import" element={<KontoauszuegeImport />} />
            <Route path="buchungen" element={<KontoauszuegeBuchungen />} />
            <Route path="offen" element={<KontoauszuegeOffen />} />
            <Route path="verbucht" element={<KontoauszuegeVerbucht />} />
            <Route path="historie" element={<KontoauszuegeHistorie />} />
            <Route path="einzelpruefung" element={<KontoauszuegeEinzelpruefung />} />
            <Route path="ruecklastschriften" element={<KontoauszuegeRuecklastschriften />} />
            <Route path="quote" element={<KontoauszuegeQuote />} />
            <Route path="konten" element={<KontoauszuegeKonten />} />
            <Route path="regeln" element={<KontoauszuegeRegeln />} />
            <Route path="datev" element={<KontoauszuegeDatev />} />
            <Route path="bank-api" element={<KontoauszuegeBankApi />} />
          </Route>
          <Route path="/finance/sepa" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSepa /></ProtectedRoute>} />
          <Route path="/finance/qr-rechnung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceQrRechnung /></ProtectedRoute>} />
          <Route path="/finance/ch-lastschriften" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceChLastschriften /></ProtectedRoute>} />
          <Route path="/finance/camt054" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCamt054 /></ProtectedRoute>} />
          <Route path="/finance/bank-abgleich-ch" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBankAbgleichCh /></ProtectedRoute>} />
          <Route path="/finance/steuer" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSteuer /></ProtectedRoute>} />
          <Route path="/finance/kostenstellen-report" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKostenstellenReport /></ProtectedRoute>} />
          <Route path="/finance/deckungsbeitrag" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceDeckungsbeitrag /></ProtectedRoute>} />
          <Route path="/finance/segmentbericht" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSegmentbericht /></ProtectedRoute>} />
          <Route path="/finance/kontenblaetter" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKontenblaetter /></ProtectedRoute>} />
          <Route path="/finance/saldenbilanz" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSaldenbilanz /></ProtectedRoute>} />
          <Route path="/finance/revisionsexport" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceRevisionsexport /></ProtectedRoute>} />
          <Route path="/finance/cockpit" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCockpit /></ProtectedRoute>} />
          <Route path="/finance/cockpit/mandant/:code" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceCockpitMandant /></ProtectedRoute>} />
          <Route path="/finance/wiederkehrende-zahler" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><WiederkehrendeZahler /></ProtectedRoute>} />
          <Route path="/finance/sepa-monatslauf" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Finance','Buchhaltung Admin','Buchhaltung EU']}><SepaMonatslauf /></ProtectedRoute>} />
          <Route path="/finance/raten-pruefung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><RatenPruefung /></ProtectedRoute>} />
          <Route path="/finance/raten-ende-legal" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><RatenEndeLegal /></ProtectedRoute>} />
          <Route path="/finance/wz-erinnerungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><WzErinnerungen /></ProtectedRoute>} />
          <Route path="/finance/anwaltsfaelle" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAnwaltsfaelle /></ProtectedRoute>} />
          <Route path="/finance/bestandsuebersicht" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><Bestandsuebersicht /></ProtectedRoute>} />
          <Route path="/finance/einstellungen/systemstatus" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSystemstatus /></ProtectedRoute>} />
          <Route path="/finance/raten" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceRaten /></ProtectedRoute>} />
          <Route path="/finance/monatslauf" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><FinanceMonatslauf /></ProtectedRoute>} />
          <Route path="/finance/ratenplan-sync" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><FinanceRatenplanSync /></ProtectedRoute>} />

          <Route path="/finance/belege" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBelege /></ProtectedRoute>} />
          <Route path="/finance/eingangsrechnungen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceEingangsrechnungen /></ProtectedRoute>} />
          <Route path="/finance/anlagen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAnlagen /></ProtectedRoute>} />
          <Route path="/finance/anlagen/afa-lauf" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAfaLauf /></ProtectedRoute>} />
          <Route path="/finance/anlagenspiegel" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAnlagenspiegel /></ProtectedRoute>} />
          <Route path="/finance/lohnbuchhaltung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceLohnbuchhaltung /></ProtectedRoute>} />
          <Route path="/finance/liquiditaet" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceLiquiditaet /></ProtectedRoute>} />
          <Route path="/finance/bwa" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBwa /></ProtectedRoute>} />
          <Route path="/finance/guv" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGuV /></ProtectedRoute>} />
          <Route path="/finance/bilanz" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBilanz /></ProtectedRoute>} />
          <Route path="/finance/jahresabschluss" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceJahresabschluss /></ProtectedRoute>} />
          <Route path="/finance/budget" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceBudget /></ProtectedRoute>} />
          <Route path="/finance/soll-ist" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSollIst /></ProtectedRoute>} />
          <Route path="/finance/forecast" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceForecast /></ProtectedRoute>} />
          <Route path="/finance/controlling" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceControlling /></ProtectedRoute>} />
          <Route path="/finance/ai-insights" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAiInsights /></ProtectedRoute>} />
          <Route path="/finance/anomalien" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAnomalien /></ProtectedRoute>} />
          <Route path="/finance/ask" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAsk /></ProtectedRoute>} />
          <Route path="/finance/automations" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAutomations /></ProtectedRoute>} />
          <Route path="/finance/freigaben" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceFreigaben /></ProtectedRoute>} />
          <Route path="/finance/compliance" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Geschäftsführung']}><FinanceCompliance /></ProtectedRoute>} />
          <Route path="/finance/reports" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceReports /></ProtectedRoute>} />
          <Route path="/finance/schedules" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceReportSchedules /></ProtectedRoute>} />
          <Route path="/finance/management-pack" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceManagementPack /></ProtectedRoute>} />
          <Route path="/finance/stakeholders" element={<ProtectedRoute requiredRoles={['Super Admin','Geschäftsführung']}><FinanceStakeholders /></ProtectedRoute>} />
          <Route path="/finance/konsolidierung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKonsolidierung /></ProtectedRoute>} />
          <Route path="/finance/konsolidierung/:id" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKonsolidierungDetail /></ProtectedRoute>} />
          <Route path="/finance/intercompany" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceIntercompany /></ProtectedRoute>} />
          <Route path="/finance/fx" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceFxRates /></ProtectedRoute>} />
          <Route path="/finance/konzern-guv" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKonzernGuv /></ProtectedRoute>} />
          <Route path="/finance/konzern-bilanz" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceKonzernBilanz /></ProtectedRoute>} />
          <Route path="/finance/ausgeliefert" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceAusgeliefert /></ProtectedRoute>} />
          <Route path="/finance/treasury" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceTreasury /></ProtectedRoute>} />
          <Route path="/finance/p2p" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceP2P /></ProtectedRoute>} />
          <Route path="/finance/meldewesen" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceMeldewesen /></ProtectedRoute>} />
          <Route path="/finance/steuerkonto" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceSteuerkonto /></ProtectedRoute>} />
          <Route path="/finance/perioden" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinancePerioden /></ProtectedRoute>} />
          <Route path="/finance/rechnungsnummern" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceRechnungsnummern /></ProtectedRoute>} />
          <Route path="/finance/gobd/konflikte" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdKonflikte /></ProtectedRoute>} />
          <Route path="/finance/gobd/audit" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdAudit /></ProtectedRoute>} />
          <Route path="/finance/gobd/rechnungsnummern" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdRechnungsnummern /></ProtectedRoute>} />
          <Route path="/finance/gobd/gesamtabschluss" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdGesamtabschluss /></ProtectedRoute>} />
          <Route path="/finance/gobd/verfahrensdokumentation" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdVerfahrensdoku /></ProtectedRoute>} />
          <Route path="/finance/gobd/aufbewahrung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdAufbewahrung /></ProtectedRoute>} />
          <Route path="/finance/gobd/wiederherstellung" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdWiederherstellung /></ProtectedRoute>} />
          <Route path="/finance/gobd/abschluss" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceGobdAbschluss /></ProtectedRoute>} />


          <Route path="/service-cockpit" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Serviceleitung']}><ServiceCockpit /></ProtectedRoute>} />
          <Route path="/geraeteakte" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Technik', 'Kundenservice', 'Serviceleitung', 'Service', 'Reparaturannahme', 'Tourenplanung', 'Finance']}><Geraeteakte /></ProtectedRoute>} />
          <Route path="/geraete-lebenslauf" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Technik', 'Kundenservice', 'Serviceleitung', 'Service', 'Reparaturannahme', 'Finance']}><GeraeteLebenslauf /></ProtectedRoute>} />
          <Route path="/wartungscenter" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Service', 'Serviceleitung', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance', 'Tourenplanung']}><Wartungscenter /></ProtectedRoute>} />
          <Route path="/wartungsmanagement" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Service', 'Serviceleitung', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance', 'Tourenplanung']}><Wartungsmanagement /></ProtectedRoute>} />
          <Route path="/service/wartungsmanagement" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Service', 'Serviceleitung', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance', 'Tourenplanung']}><Wartungsmanagement /></ProtectedRoute>} />
          <Route path="/garantiecenter" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Service', 'Serviceleitung', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance', 'Vertrieb']}><Garantiecenter /></ProtectedRoute>} />
          <Route path="/garantie-kulanz" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Service', 'Serviceleitung', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance', 'Tourenplanung']}><GarantieKulanz /></ProtectedRoute>} />
          <Route path="/service/garantie-kulanz" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Service', 'Serviceleitung', 'Technik', 'Kundenservice', 'Reparaturannahme', 'Finance', 'Tourenplanung']}><GarantieKulanz /></ProtectedRoute>} />
          <Route path="/management-dashboard" element={<ProtectedRoute requiredRoles={['Super Admin']}><ManagementDashboard /></ProtectedRoute>} />
          <Route path="/executive" element={<ProtectedRoute requiredRoles={['Super Admin']}><ExecutiveCommandCenter /></ProtectedRoute>} />
          <Route path="/ai-center" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Geschäftsführung', 'Serviceleitung', 'Service', 'Technik', 'Finance', 'Österreich']}><AiCenter /></ProtectedRoute>} />

          <Route path="/design-template" element={<Navigate to="/dashboard" replace />} />

          <Route path="/finance/neu" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Finance']}><FinanceForm /></ProtectedRoute>} />
          <Route path="/finance/:id" element={<ProtectedRoute requiredRoles={FINANCE_ROLES}><FinanceDetail /></ProtectedRoute>} />
          <Route path="/finance/:id/bearbeiten" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin', 'Finance']}><FinanceForm /></ProtectedRoute>} />
          <Route path="/finanzierungen" element={<ProtectedRoute requiredRoles={FINANCING_ROLES}><LeasingBank /></ProtectedRoute>} />
          <Route path="/finanzierungen/leasing-bank" element={<ProtectedRoute requiredRoles={FINANCING_ROLES}><LeasingBank /></ProtectedRoute>} />
          <Route path="/finanzierungen/beantragen" element={<ProtectedRoute requiredRoles={FINANCING_ROLES}><FinanzierungBeantragen /></ProtectedRoute>} />
          <Route path="/finanzierungen/zusagen-bank" element={<ProtectedRoute requiredRoles={FINANCING_ROLES}><ZusagenBank /></ProtectedRoute>} />
          <Route path="/finanzierungen/absagen-bank" element={<ProtectedRoute requiredRoles={FINANCING_ROLES}><AbsagenBank /></ProtectedRoute>} />
          <Route path="/finanzierungen/anfragen-offen" element={<ProtectedRoute requiredRoles={FINANCING_ROLES}><AnfragenOffen /></ProtectedRoute>} />
          
          <Route path="/benutzer" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><UserManagement /></ProtectedRoute>} />
          <Route path="/connect" element={<ProtectedRoute requiredRoles={['Super Admin']}><AlixConnectLayout /></ProtectedRoute>}>
            <Route index element={<AlixConnectDashboard />} />
            <Route path="dashboard" element={<AlixConnectDashboard />} />
            <Route path="portal" element={<AlixConnectPortal />} />
            <Route path="team" element={<AlixConnectTeamChat />} />
            <Route path="inbox" element={<AlixConnectInbox />} />
            <Route path="contacts" element={<AlixConnectContacts />} />
            <Route path="campaigns" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectCampaigns /></ProtectedRoute>} />
            <Route path="ai" element={<AlixConnectAiAgents />} />
            <Route path="surveys" element={<AlixConnectSurveys />} />
            <Route path="automation" element={<AlixConnectAutomation />} />
            <Route path="reporting" element={<AlixConnectReporting />} />
            <Route path="admin" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectAdmin /></ProtectedRoute>} />
            <Route path="mobile" element={<AlixConnectMobile />} />
            <Route path="telefonie" element={<AlixConnectTelephony />} />
            <Route path="wallboard" element={<AlixConnectTelephonyWallboard />} />
            <Route path="queues" element={<AlixConnectTelephonyQueues />} />
            <Route path="ivr" element={<AlixConnectTelephonyIvr />} />
            <Route path="forwarding" element={<AlixConnectTelephonyForwarding />} />
            <Route path="analytics-anrufe" element={<AlixConnectTelephonyAnalytics />} />
            <Route path="compliance" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectTelephonyCompliance /></ProtectedRoute>} />
            <Route path="journal" element={<AlixConnectTelephonyJournal />} />
            <Route path="sms-templates" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectSmsTemplates /></ProtectedRoute>} />
            <Route path="opt-out" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectOptOut /></ProtectedRoute>} />
            <Route path="email" element={<AlixConnectEmailSync />} />
            <Route path="marketplace" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectMarketplace /></ProtectedRoute>} />
            <Route path="customer-360" element={<AlixConnectCustomer360 />} />
            <Route path="segmente" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectSegments /></ProtectedRoute>} />
            <Route path="journeys" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectJourneys /></ProtectedRoute>} />
            <Route path="websites" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectWebsites /></ProtectedRoute>} />
            <Route path="widget-check" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectWidgetCheck /></ProtectedRoute>} />
            <Route path="websites/:id/analytics" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectWebsiteAnalytics /></ProtectedRoute>} />
            <Route path="analytics" element={<AlixConnectAnalytics />} />
            <Route path="settings" element={<AlixConnectSettings />} />
            <Route path="voice-ai" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectVoiceAi /></ProtectedRoute>} />
            <Route path="cockpit" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectCockpit /></ProtectedRoute>} />
            <Route path="meetings" element={<AlixConnectMeetings />} />
            <Route path="meetings/:code" element={<AlixConnectMeetingRoom />} />
            <Route path="routing" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRouting /></ProtectedRoute>} />
            <Route path="copilot" element={<AlixConnectCopilot />} />
            <Route path="qm" element={<ProtectedRoute><AlixConnectQualityMgmt /></ProtectedRoute>} />
            <Route path="routing-sim" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRoutingSimulator /></ProtectedRoute>} />
            <Route path="routing-live" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRoutingLive /></ProtectedRoute>} />

            <Route path="qm-kalibrierung" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','QM']}><AlixConnectQmCalibration /></ProtectedRoute>} />
            <Route path="qm-coaching" element={<ProtectedRoute><AlixConnectQmCoaching /></ProtectedRoute>} />
            <Route path="wfm" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','QM']}><AlixConnectWfm /></ProtectedRoute>} />
            <Route path="knowledge" element={<ProtectedRoute><AlixConnectKnowledgeBase /></ProtectedRoute>} />
            <Route path="journey" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectJourneyAnalytics /></ProtectedRoute>} />
            <Route path="predictive-cx" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','QM','Order']}><AlixConnectPredictiveCx /></ProtectedRoute>} />
            <Route path="outreach" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectProactiveOutreach /></ProtectedRoute>} />
            <Route path="revenue-attribution" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRevenueAttribution /></ProtectedRoute>} />
            <Route path="bot-studio" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectBotStudio /></ProtectedRoute>} />
            <Route path="voice-analytics" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','QM']}><AlixConnectVoiceAnalytics /></ProtectedRoute>} />
            <Route path="customer-health" element={<ProtectedRoute requiredRoles={['Admin','Super Admin','Order','QM']}><AlixConnectCustomerHealth /></ProtectedRoute>} />
            <Route path="playbooks" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectPlaybookAutomation /></ProtectedRoute>} />
            <Route path="journey-orchestrator" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectJourneyOrchestrator /></ProtectedRoute>} />
            <Route path="insights-cockpit" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectInsightsCockpit /></ProtectedRoute>} />
            <Route path="sla-engine" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectSlaEngine /></ProtectedRoute>} />
            <Route path="copilot-actions" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectCopilotActions /></ProtectedRoute>} />
            <Route path="revenue-intelligence" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRevenueIntelligence /></ProtectedRoute>} />
            <Route path="quality-coaching" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectQualityCoaching /></ProtectedRoute>} />
            <Route path="omnichannel-campaigns" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectOmnichannelCampaigns /></ProtectedRoute>} />
            <Route path="conv-intel" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectConvIntel /></ProtectedRoute>} />
            <Route path="journey-optimizer" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectJourneyOptimizer /></ProtectedRoute>} />
            <Route path="workspace" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectAgentWorkspace /></ProtectedRoute>} />
            <Route path="agent-assist-live" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectAgentAssistLive /></ProtectedRoute>} />
            <Route path="customer-intelligence" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectCustomerIntel /></ProtectedRoute>} />
            <Route path="autonomous-agents" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectAutonomousAgents /></ProtectedRoute>} />
            <Route path="omnichannel-orchestrator" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectOmnichannelOrchestrator /></ProtectedRoute>} />
            <Route path="voice-ai-studio" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectVoiceAiStudio /></ProtectedRoute>} />
            <Route path="revenue-intel-v2" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRevenueIntelV2 /></ProtectedRoute>} />
            <Route path="predictive-engagement" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectPredictiveEngagement /></ProtectedRoute>} />
            <Route path="knowledge-rag" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectKnowledgeRag /></ProtectedRoute>} />
            <Route path="translation-hub" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectTranslationHub /></ProtectedRoute>} />
            <Route path="sentiment-emotion" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectSentimentEmotion /></ProtectedRoute>} />
            <Route path="workflow-studio" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectWorkflowStudio /></ProtectedRoute>} />
            <Route path="compliance-governance" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectComplianceGovernance /></ProtectedRoute>} />
            <Route path="inbox-2" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectInboxTwo /></ProtectedRoute>} />
            <Route path="knowledge-hub" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectKnowledgeHub /></ProtectedRoute>} />
            <Route path="partner-portal" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectPartnerPortal /></ProtectedRoute>} />
            <Route path="marketplace-2" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectMarketplace2 /></ProtectedRoute>} />
            <Route path="field-dispatch" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectFieldDispatch /></ProtectedRoute>} />
            <Route path="voice-agent-studio" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectVoiceAgentStudio /></ProtectedRoute>} />
            <Route path="customer-success" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectCustomerSuccess /></ProtectedRoute>} />
            <Route path="advanced-bi" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectAdvancedBi /></ProtectedRoute>} />
            <Route path="realtime-collab" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectRealtimeCollab /></ProtectedRoute>} />
            <Route path="compliance-automation" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectComplianceAutomation /></ProtectedRoute>} />
            <Route path="sales-forecast" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectSalesForecast /></ProtectedRoute>} />
            <Route path="conversation-qa" element={<ProtectedRoute requiredRoles={['Admin','Super Admin']}><AlixConnectConversationQA /></ProtectedRoute>} />
            <Route path="churn-detection" element={<ProtectedRoute requiredRoles={['Super Admin']}><AlixConnectChurnDetection /></ProtectedRoute>} />
            <Route path="voice-bot-twilio" element={<ProtectedRoute requiredRoles={['Super Admin']}><AlixConnectVoiceBotTwilio /></ProtectedRoute>} />
            <Route path="omnichannel-merge" element={<ProtectedRoute requiredRoles={['Super Admin']}><AlixConnectOmnichannelMerge /></ProtectedRoute>} />

          </Route>
          <Route path="/dokumente/compliance-export" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocsComplianceExport /></ProtectedRoute>} />
          <Route path="/signaturen" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><DigitaleSignaturen /></ProtectedRoute>} />
          <Route path="/signaturen/neu" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><DigitaleSignaturNeu /></ProtectedRoute>} />
          <Route path="/signaturen/cockpit" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><DigitaleSignaturenCockpit /></ProtectedRoute>} />
          <Route path="/signaturen/bulk" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><DigitaleSignaturenBulk /></ProtectedRoute>} />
          <Route path="/admin/signaturen" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><DigitaleSignaturenAdmin /></ProtectedRoute>} />
          <Route path="/admin/signaturen/templates/:id" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><DigitaleSignaturenTemplateEditor /></ProtectedRoute>} />
          <Route path="/admin/signaturen/facsimile" element={<ProtectedRoute requiredRoles={['Super Admin']}><DigitaleSignaturenFacsimile /></ProtectedRoute>} />
          <Route path="/signaturen/genehmigungen" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><SignApprovals /></ProtectedRoute>} />
          <Route path="/signaturen/dashboard" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><SignSlaDashboard /></ProtectedRoute>} />
          <Route path="/social" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialDashboard /></ProtectedRoute>} />
          <Route path="/social/dashboard" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialDashboard /></ProtectedRoute>} />
          <Route path="/social/onboarding" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialOnboarding /></ProtectedRoute>} />
          <Route path="/social/plattformen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialPlattformen /></ProtectedRoute>} />
          <Route path="/social/fragebogen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialFragebogen /></ProtectedRoute>} />
          <Route path="/social/kalender" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialKalender /></ProtectedRoute>} />
          <Route path="/social/beitrag/neu" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialBeitragEditor /></ProtectedRoute>} />
          <Route path="/social/beitrag/:id" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialBeitragEditor /></ProtectedRoute>} />
          <Route path="/social/freigaben" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialFreigaben /></ProtectedRoute>} />
          <Route path="/social/medien" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialMedien /></ProtectedRoute>} />
          <Route path="/social/analytics" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialAnalytics /></ProtectedRoute>} />
          <Route path="/social/veroeffentlichung" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialVeroeffentlichung /></ProtectedRoute>} />
          <Route path="/social/kampagnen" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialKampagnen /></ProtectedRoute>} />
          <Route path="/social/wettbewerber" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing','Grafiker']}><SocialWettbewerber /></ProtectedRoute>} />
          <Route path="/social/reports" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Marketing']}><SocialReports /></ProtectedRoute>} />
          {/* Public social portal routes moved outside ProtectedRoute – siehe oberhalb von /simulate */}


          <Route path="/dokumente" element={<ProtectedRoute><AlixDocsSearch /></ProtectedRoute>} />
          <Route path="/bonitaet" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Vertriebsleitung','Vertrieb','Finance']}><CreditIndex /></ProtectedRoute>} />
          <Route path="/bonitaet/neu" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Vertriebsleitung','Vertrieb','Finance']}><CreditNew /></ProtectedRoute>} />
          <Route path="/bonitaet/richtlinien" element={<ProtectedRoute requiredRoles={['Super Admin']}><CreditPolicies /></ProtectedRoute>} />
          <Route path="/bonitaet/:id" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Geschäftsführung','Vertriebsleitung','Vertrieb','Finance']}><CreditDetail /></ProtectedRoute>} />

          <Route path="/dokumente/vorschau" element={<ProtectedRoute><AlixDocsPreview /></ProtectedRoute>} />
          <Route path="/dokumente/smart-review" element={<ProtectedRoute><AlixDocsSmartReview /></ProtectedRoute>} />
          <Route path="/dokumente/bulk-import" element={<ProtectedRoute><AlixDocsBulkImport /></ProtectedRoute>} />
          <Route path="/dokumente/lernregeln" element={<ProtectedRoute><AlixDocsLearnRules /></ProtectedRoute>} />
          <Route path="/dokumente/ai-suche" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocsAiSearch /></ProtectedRoute>} />
          <Route path="/dokumente/duplikate" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocsDuplicates /></ProtectedRoute>} />


          <Route path="/dokumente/dashboard" element={<ProtectedRoute><AlixDocsDashboardPage /></ProtectedRoute>} />
          <Route path="/alixdocs" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocsEnterpriseHub /></ProtectedRoute>} />
          <Route path="/alixdocs/aufgaben" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocsTasks /></ProtectedRoute>} />
          <Route path="/alixdocs/edit/:id" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Editor /></ProtectedRoute>} />
          <Route path="/alixdocs2" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Dashboard /></ProtectedRoute>} />
          <Route path="/alixdocs2/nextcloud" element={<ProtectedRoute requiredRoles={['Super Admin']}><AlixDocs2Nextcloud /></ProtectedRoute>} />
          <Route path="/alixdocs2/inbox" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Inbox /></ProtectedRoute>} />
          <Route path="/alixdocs2/suche" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Suche /></ProtectedRoute>} />
          <Route path="/alixdocs2/ai" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2AiSearch /></ProtectedRoute>} />
          <Route path="/alixdocs2/dokument/:id" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Viewer /></ProtectedRoute>} />
          <Route path="/alixdocs2/workflows" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Workflows /></ProtectedRoute>} />
          <Route path="/alixdocs2/compliance" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Compliance /></ProtectedRoute>} />
          <Route path="/alixdocs2/papierkorb" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2Papierkorb /></ProtectedRoute>} />
          <Route path="/alixdocs2/doctypes" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><AlixDocs2DocTypes /></ProtectedRoute>} />
          <Route path="/admin/sign-api-docs" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><SignApiDocs /></ProtectedRoute>} />
          <Route path="/dokumente/freigaben" element={<ProtectedRoute><AlixDocsApprovals /></ProtectedRoute>} />
          <Route path="/admin/alixdocs/chains" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><AlixDocsChainsAdmin /></ProtectedRoute>} />
          <Route path="/admin/alixdocs/reindex" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><AlixDocsReindex /></ProtectedRoute>} />
          <Route path="/admin/alixdocs/reports" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><AlixDocsReports /></ProtectedRoute>} />
          <Route path="/admin/alixdocs/heatmap" element={<ProtectedRoute requiredRoles={['Admin', 'Super Admin']}><AlixDocsHeatmap /></ProtectedRoute>} />
          <Route path="/m/alixdocs" element={<ProtectedRoute><AlixDocsMobile /></ProtectedRoute>} />
          <Route path="/m/freigaben" element={<ProtectedRoute><FreigabenMobile /></ProtectedRoute>} />



          <Route path="/admin/sign-marketplace" element={<ProtectedRoute requiredRoles={['Super Admin']}><SignMarketplace /></ProtectedRoute>} />
          <Route path="/import" element={<ProtectedRoute requiredRoles={IMPORT_ROLES}><ImportManagement /></ProtectedRoute>} />
          <Route path="/admin/zoho-abgleich" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><ZohoAbgleich /></ProtectedRoute>} />
          <Route path="/admin/mobile-sync" element={<ProtectedRoute requiredRoles={['Super Admin','Admin']}><MobileSyncAdmin /></ProtectedRoute>} />
          <Route path="/einstellungen/mobile-geraete" element={<ProtectedRoute><MobileGeraete /></ProtectedRoute>} />

          <Route path="/auftraege/gesucht" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Order']}><AuftraegeGesucht /></ProtectedRoute>} />

          <Route path="/datensicherung" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><Backups /></ProtectedRoute>} />
          <Route path="/rollen" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><Rollen /></ProtectedRoute>} />
          <Route path="/system" element={<ProtectedRoute requiredRoles={SYSTEM_ROLES}><SystemMonitoring /></ProtectedRoute>} />
          <Route path="/security-center" element={<ProtectedRoute requiredRoles={['Super Admin']}><SecurityCenterLayout /></ProtectedRoute>}>
            <Route index element={<SecurityCenterOverview />} />
            <Route path="inventory" element={<SecurityInventory />} />
            <Route path="roles" element={<SecurityRoles />} />
            <Route path="permissions" element={<SecurityPermissions />} />
            <Route path="policies" element={<SecurityPolicies />} />
            <Route path="storage" element={<SecurityStorage />} />
            <Route path="mfa" element={<SecurityMfa />} />
            <Route path="findings" element={<SecurityFindings />} />
            <Route path="pentest" element={<SecurityPentest />} />
            <Route path="compliance" element={<SecurityCompliance />} />
            <Route path="simulate" element={<SecuritySimulate />} />
            <Route path="plan" element={<SecurityPlan />} />
            <Route path="fortsetzen" element={<SecurityContinuation />} />
          </Route>
          <Route path="/admin/rollen-freigaben" element={<ProtectedRoute requiredRoles={['Super Admin']}><RfLayout /></ProtectedRoute>}>
            <Route index element={<RfOverview />} />
            <Route path="zugriff-erteilen" element={<RfZugriffErteilen />} />
            <Route path="matrix" element={<RfMatrix />} />
            <Route path="rollen" element={<RfRoles />} />
            <Route path="mitarbeiter" element={<RfEmployees />} />
            <Route path="effektiv" element={<RfEffective />} />
            <Route path="vergleich" element={<RfCompare />} />
            <Route path="antraege" element={<RfRequests />} />
            <Route path="pruefung" element={<RfAudit />} />
            <Route path="ansicht-als" element={<RfViewAs />} />
            <Route path="befristet" element={<RfTempGrants />} />
            <Route path="datenklassen" element={<RfDataClasses />} />
            <Route path="benachrichtigungen" element={<RfNotifications />} />
            <Route path="bulk" element={<RfBulk />} />
            <Route path="rezertifizierung" element={<RfRecert />} />
            <Route path="vorlagen" element={<RfTemplates />} />
            <Route path="analytics" element={<RfAnalytics />} />
            <Route path="break-glass" element={<RfBreakGlass />} />
            <Route path="kontext" element={<RfContext />} />
            <Route path="sod" element={<RfSoD />} />
            <Route path="sso" element={<RfSSO />} />
            <Route path="geplant" element={<RfScheduled />} />
            <Route path="ketten" element={<RfChains />} />
            <Route path="lifecycle" element={<RfLifecycle />} />
            <Route path="exporte" element={<RfAuditExport />} />
            <Route path="datenbereich" element={<RfDataScope />} />
            <Route path="protokoll" element={<RfLog />} />
          </Route>

          <Route path="/self-service/rollen" element={<ProtectedRoute><SelfServiceRoles /></ProtectedRoute>} />



          <Route path="/auftragsverwaltung/bestellungen" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><BestellwesenOverview /></ProtectedRoute>} />
          <Route path="/order" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionOrders /></ProtectedRoute>} />
          <Route path="/order/freigabe" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><OrderApprovalQueue /></ProtectedRoute>} />
          <Route path="/operation/auslieferungsfreigabe" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Order','Auftragsverwaltung','Bereitstellung','Tourenplanung','Buchhaltung Admin','Buchhaltung EU','Buchhaltung CH','Finance']}><Auslieferungsfreigabe /></ProtectedRoute>} />

          <Route path="/order/frei-bestellung" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><OrdersFreiBestellung /></ProtectedRoute>} />
          <Route path="/order/timeline" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionTimeline /></ProtectedRoute>} />
          <Route path="/order/zulieferer" element={<ProtectedRoute requiredRoles={ADMIN_ROLES}><Suppliers /></ProtectedRoute>} />
          <Route path="/order/neu" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionOrderForm /></ProtectedRoute>} />
          <Route path="/order/reklamation" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionOrders mode="reclamation" /></ProtectedRoute>} />
          <Route path="/order/reklamation/neu" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionOrderForm mode="reclamation" /></ProtectedRoute>} />
          <Route path="/order/reklamation/:id" element={<ProtectedRoute requiredRoles={PRODUCTION_VIEW_ROLES}><ProductionOrderDetail /></ProtectedRoute>} />
          <Route path="/order/reklamation/:id/bearbeiten" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionOrderForm mode="reclamation" /></ProtectedRoute>} />
          <Route path="/order/:id" element={<ProtectedRoute requiredRoles={PRODUCTION_VIEW_ROLES}><ProductionOrderDetail /></ProtectedRoute>} />
          <Route path="/order/:id/bearbeiten" element={<ProtectedRoute requiredRoles={ORDER_MGMT_ROLES}><ProductionOrderForm /></ProtectedRoute>} />

          <Route path="/production" element={<ProtectedRoute requiredRoles={PRODUCTION_ROLES}><ProductionPortal /></ProtectedRoute>} />
          <Route path="/production/fertig" element={<ProtectedRoute requiredRoles={PRODUCTION_ROLES}><ProductionFertig /></ProtectedRoute>} />
          <Route path="/production/order-in" element={<ProtectedRoute requiredRoles={PRODUCTION_ROLES}><ProductionOrderIn /></ProtectedRoute>} />
          <Route path="/production/factory-invoice" element={<ProtectedRoute requiredRoles={FACTORY_INVOICE_ROLES} allowEmails={["natalia.p@alix-operation.de"]}><FactoryInvoice /></ProtectedRoute>} />
          <Route path="/lager" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><Lager /></ProtectedRoute>} />
          <Route path="/magic" element={<ProtectedRoute><MagicStatusPage /></ProtectedRoute>} />

          <Route path="/lager/lagergeraete" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><Lagergeraete filterType="Neugerät" pageTitle="Lagergeräte" pageSubtitle="Erfassung und Übersicht aller Neugeräte im Lager" addLabel="Neues Lagergerät" dialogTitle="Lagergerät" emptyLabel="Noch keine Lagergeräte erfasst." rowAccentClass="bg-emerald-500/10 hover:bg-emerald-500/15" /></ProtectedRoute>} />
          <Route path="/lager/leihgeraete" element={<ProtectedRoute><Leihgeraete /></ProtectedRoute>} />
          <Route path="/lager/doppelte-reservierungen" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><DoppelteReservierungen /></ProtectedRoute>} />
          <Route path="/lager/equipment-area" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><EquipmentArea /></ProtectedRoute>} />
          <Route path="/lager/equipment-area/warehouse" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><EquipmentWarehouse /></ProtectedRoute>} />
          <Route path="/lager/equipment-area/unterwegs" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><EquipmentUnterwegs /></ProtectedRoute>} />
          <Route path="/lager/equipment-area/produktion" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><EquipmentProduktion /></ProtectedRoute>} />
          <Route path="/lager/equipment-area/hold" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><EquipmentHold /></ProtectedRoute>} />
          <Route path="/lager/equipment-area/ausgeliefert" element={<ProtectedRoute requiredRoles={WAREHOUSE_ROLES}><EquipmentAusgeliefert /></ProtectedRoute>} />

          <Route path="/bug-capa" element={<BugCapaLayoutLazy />}>
            <Route index element={<BugCapaDashboard />} />
            <Route path="bugs" element={<BugCapaBugs />} />
            <Route path="capa" element={<BugCapaCapas />} />
            <Route path="capa-cockpit" element={<BugCapaCockpit />} />
            <Route path="capa/:id" element={<BugCapaDetail />} />
            <Route path="reklamationen" element={<BugCapaReklamationen />} />
            <Route path="audit" element={<BugCapaAudit />} />
            <Route path="massnahmen" element={<BugCapaMassnahmen />} />
            <Route path="berichte" element={<BugCapaBerichte />} />
            <Route path="analytics" element={<BugCapaAnalytics />} />
            <Route path="iso-report" element={<BugCapaIsoReport />} />
          </Route>


          <Route path="/audit-center" element={<AuditCenterLayout />}>
            <Route index element={<AuditOverview />} />
            <Route path="timeline" element={<AuditTimeline />} />
            <Route path="live" element={<AuditLive />} />
            <Route path="employees" element={<AuditEmployees />} />
            <Route path="employees/:userId" element={<AuditEmployeeDetail />} />
            <Route path="changes" element={<AuditChanges />} />
            <Route path="security" element={<AuditSecurity />} />
            <Route path="ups" element={<AuditUps />} />
            <Route path="reports" element={<AuditReports />} />
          </Route>

          <Route path="/katalog" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Katalog','Katalog Preise','Vertrieb','Vertriebsleitung','Marketing','Service','Geschäftsführung']}><KatalogLayoutLazy /></ProtectedRoute>}>
            <Route index element={<KatalogDashboard />} />
            <Route path="artikel" element={<KatalogArtikel />} />
            <Route path="artikel/:id" element={<KatalogArtikelDetail />} />
            <Route path="kategorien" element={<KatalogKategorien />} />
            <Route path="laender" element={<KatalogLaender />} />
            <Route path="niederlassungen" element={<KatalogNiederlassungen />} />
            <Route path="preisregeln" element={<KatalogPreisregeln />} />
            <Route path="protokolle" element={<KatalogProtokolle />} />
            <Route path="import" element={<KatalogImport />} />
            <Route path="export" element={<KatalogExport />} />
            <Route path="versand" element={<KatalogVersand />} />
            <Route path="freigabe" element={<KatalogFreigabe />} />
            <Route path="uebersetzung" element={<KatalogBulkUebersetzung />} />
            <Route path="analytics" element={<KatalogAnalytics />} />
            <Route path="preishistorie" element={<KatalogPreishistorie />} />
            <Route path="bundles" element={<KatalogBundles />} />
            <Route path="anfragen" element={<KatalogAnfragen />} />
            <Route path="import-csv" element={<KatalogImportCsv />} />
            <Route path="preisgruppen" element={<KatalogPreisgruppen />} />
            <Route path="checkouts" element={<KatalogCheckouts />} />
            <Route path="reminders" element={<KatalogReminders />} />
            <Route path="pdf-templates" element={<KatalogPdfTemplates />} />
            <Route path="import-managed" element={<KatalogImportManaged />} />
          </Route>

          {/* Alias-Routen unter /catalog (intern) – spiegeln /katalog 1:1 */}
          <Route path="/catalog" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Katalog','Katalog Preise','Vertrieb','Vertriebsleitung','Marketing','Service','Geschäftsführung']}><KatalogLayoutLazy /></ProtectedRoute>}>
            <Route index element={<KatalogDashboard />} />
            <Route path="artikel" element={<KatalogArtikel />} />
            <Route path="artikel/:id" element={<KatalogArtikelDetail />} />
            <Route path="kategorien" element={<KatalogKategorien />} />
            <Route path="laender" element={<KatalogLaender />} />
            <Route path="niederlassungen" element={<KatalogNiederlassungen />} />
            <Route path="preisregeln" element={<KatalogPreisregeln />} />
            <Route path="protokolle" element={<KatalogProtokolle />} />
            <Route path="import" element={<KatalogImport />} />
            <Route path="export" element={<KatalogExport />} />
            <Route path="versand" element={<KatalogVersand />} />
            <Route path="freigabe" element={<KatalogFreigabe />} />
            <Route path="uebersetzung" element={<KatalogBulkUebersetzung />} />
            <Route path="analytics" element={<KatalogAnalytics />} />
            <Route path="preishistorie" element={<KatalogPreishistorie />} />
            <Route path="bundles" element={<KatalogBundles />} />
            <Route path="anfragen" element={<KatalogAnfragen />} />
            <Route path="import-csv" element={<KatalogImportCsv />} />
            <Route path="preisgruppen" element={<KatalogPreisgruppen />} />
            <Route path="checkouts" element={<KatalogCheckouts />} />
            <Route path="reminders" element={<KatalogReminders />} />
            <Route path="pdf-templates" element={<KatalogPdfTemplates />} />
            <Route path="import-managed" element={<KatalogImportManaged />} />
          </Route>



          <Route path="/iso" element={<ProtectedRoute requiredRoles={['Super Admin', 'Admin', 'QM']}><IsoLayoutLazy /></ProtectedRoute>}>
            <Route index element={<IsoDashboard />} />
            <Route path="audits" element={<IsoAudits />} />
            <Route path="trainings" element={<IsoTrainings />} />
            <Route path="suppliers" element={<IsoSuppliers />} />
            <Route path="changes" element={<IsoChanges />} />
            <Route path="vigilance" element={<IsoVigilance />} />
          </Route>

          <Route path="/tickets" element={<ProtectedRoute requiredRoles={TICKET_CREATION_ROLES}><TicketsList /></ProtectedRoute>} />
          <Route path="/tickets/dashboard" element={<ProtectedRoute requiredRoles={TICKETS_ROLES}><TicketsDashboard /></ProtectedRoute>} />
          <Route path="/tickets/kalender" element={<ProtectedRoute requiredRoles={TICKETS_ROLES}><TicketCalendar /></ProtectedRoute>} />

          <Route path="/tickets/api-sync" element={<ProtectedRoute requiredRoles={['Super Admin']}><TicketsApiSync /></ProtectedRoute>} />
          <Route path="/tickets/sync" element={<ProtectedRoute requiredRoles={['Super Admin', 'Admin']}><TicketsSyncMonitor /></ProtectedRoute>} />
          <Route path="/tickets/by-external/:externalId" element={<ProtectedRoute requiredRoles={TICKETS_ROLES}><TicketByExternal /></ProtectedRoute>} />
          <Route path="/tickets/:id" element={<ProtectedRoute requiredRoles={TICKET_CREATION_ROLES}><TicketDetail /></ProtectedRoute>} />
          <Route path="/whatsapp" element={<ProtectedRoute requiredRoles={TICKETS_ROLES}><WhatsAppServiceCenter /></ProtectedRoute>} />
          <Route path="/ai-service-center" element={<ProtectedRoute requiredRoles={AI_SERVICE_ROLES}><AiServiceCenter /></ProtectedRoute>} />

          <Route path="/aic" element={<ProtectedRoute><AicLayout /></ProtectedRoute>}>
            <Route index element={<AicDashboard />} />
            <Route path="unternehmen" element={<AicUnternehmen />} />
            <Route path="forderungen" element={<AicForderungen />} />
            <Route path="vertrieb" element={<AicVertrieb />} />
            <Route path="service" element={<AicService />} />
            <Route path="mitarbeiter" element={<AicMitarbeiter />} />
            <Route path="forecasts" element={<AicForecasts />} />
            <Route path="tasks" element={<AicTasks />} />
            <Route path="berichte" element={<AicBerichte />} />
          </Route>


          <Route path="/mailcenter" element={<ProtectedRoute><MailCenterLayout /></ProtectedRoute>}>
            <Route index element={<MailCenterDashboard />} />
            <Route path="schreiben" element={<MailCenterCompose />} />
            <Route path="posteingang" element={<MailCenterPosteingang />} />
            <Route path="gesendet" element={<MailCenterGesendet />} />
            <Route path="entwuerfe" element={<MailCenterEntwuerfe />} />
            <Route path="intern" element={<MailCenterInternal />} />
            <Route path="vorlagen" element={<MailCenterVorlagen />} />
            <Route path="kampagnen" element={<MailCenterKampagnen />} />
            <Route path="automationen" element={<MailCenterAutomationen />} />
            <Route path="tracking" element={<MailCenterTracking />} />
            <Route path="abmeldungen" element={<MailCenterAbmeldungen />} />
            <Route path="domains" element={<MailCenterDomains />} />
            <Route path="berichte" element={<MailCenterBerichte />} />
            <Route path="ki-assistent" element={<MailCenterKIAssistent />} />
            <Route path="dokumente" element={<MailCenterDokumentenCenter />} />
            <Route path="versandnachweise" element={<MailCenterVersandnachweise />} />
            <Route path="dokumente-vorlagen" element={<MailCenterDokumentenVorlagen />} />
            <Route path="dokumente-automationen" element={<MailCenterDokumentenAutomationen />} />
            <Route path="telefonnotizen" element={<MailCenterTelefonnotizen />} />
            <Route path="gespraechsprotokolle" element={<MailCenterGespraechsprotokolle />} />
            <Route path="aufgaben" element={<MailCenterAufgaben />} />
            <Route path="wiedervorlagen" element={<MailCenterWiedervorlagen />} />
            <Route path="berechtigungen" element={<MailCenterBerechtigungen />} />
            <Route path="einstellungen" element={<MailCenterEinstellungen />} />
            <Route path="systemstatus" element={<MailCenterSystemstatus />} />
            <Route path="audit-log" element={<MailCenterAuditLog />} />
            <Route path="fehlerprotokoll" element={<MailCenterFehlerprotokoll />} />
            <Route path="testcenter" element={<MailCenterTestcenter />} />
            <Route path="produktivfreigabe" element={<MailCenterProduktivfreigabe />} />
            <Route path="executive" element={<MailCenterExecutive />} />
            <Route path="telefonie" element={<MailCenterTelefonie />} />
            <Route path="backup" element={<MailCenterBackup />} />
            <Route path="import" element={<MailCenterImport />} />
            <Route path="export" element={<MailCenterExport />} />
            <Route path="spam" element={<MailCenterSpam />} />
            <Route path="qualitaetssicherung" element={<MailCenterQS />} />
            <Route path="schulungscenter" element={<MailCenterSchulung />} />
            <Route path="systemvalidierung" element={<MailCenterValidierung />} />
          </Route>

          <Route path="/mdr-ce" element={<ProtectedRoute requiredRoles={['Super Admin']}><MdrCe /></ProtectedRoute>} />

          {/* ALIXWORK PRODUCT HUB (Master für alix-lasers.com / .de) */}
          <Route path="/product-hub" element={<ProtectedRoute><PhDashboard /></ProtectedRoute>} />
          <Route path="/product-hub/geraete" element={<ProtectedRoute><PhGeraete /></ProtectedRoute>} />
          <Route path="/product-hub/v2" element={<ProtectedRoute requiredRoles={['Super Admin', 'Admin']}><PhV2Preview /></ProtectedRoute>} />
          <Route path="/product-hub/commerce" element={<ProtectedRoute requiredRoles={['Super Admin']}><PhCommerce /></ProtectedRoute>} />
          <Route path="/product-hub/uebersetzungen" element={<ProtectedRoute><PhUebersetzungen /></ProtectedRoute>} />

          <Route path="/product-hub/import-export" element={<ProtectedRoute><PhImportExport /></ProtectedRoute>} />
          <Route path="/product-hub/geraete/:id" element={<ProtectedRoute><PhEditor /></ProtectedRoute>} />
          <Route path="/product-hub/freigaben" element={<ProtectedRoute><PhFreigaben /></ProtectedRoute>} />
          <Route path="/product-hub/konflikte" element={<ProtectedRoute><PhKonflikte /></ProtectedRoute>} />
          <Route path="/product-hub/medien" element={<ProtectedRoute><PhMedien /></ProtectedRoute>} />
          <Route path="/product-hub/dokumente" element={<ProtectedRoute><PhDokumente /></ProtectedRoute>} />
          <Route path="/product-hub/webseiten" element={<ProtectedRoute><PhWebseiten /></ProtectedRoute>} />
          <Route path="/product-hub/com-abschaltpruefung" element={<ProtectedRoute><PhComAbschaltpruefung /></ProtectedRoute>} />
          <Route path="/product-hub/de-abschaltpruefung" element={<ProtectedRoute><PhComAbschaltpruefung key="de" channel="de" /></ProtectedRoute>} />
          <Route path="/product-hub/verlauf" element={<ProtectedRoute><PhVerlauf /></ProtectedRoute>} />
          <Route path="/product-hub/sync-health" element={<ProtectedRoute><PhSyncHealth /></ProtectedRoute>} />
          <Route path="/product-hub/einstellungen" element={<ProtectedRoute><PhEinstellungen /></ProtectedRoute>} />
          <Route path="/product-hub/validierung" element={<ProtectedRoute><PhValidierung /></ProtectedRoute>} />
          <Route path="/product-hub/canary" element={<ProtectedRoute><PhCanary /></ProtectedRoute>} />
          <Route path="/product-hub/com-canary" element={<ProtectedRoute><PhComCanary /></ProtectedRoute>} />
          <Route path="/product-hub/master-review" element={<ProtectedRoute><PhMasterReview /></ProtectedRoute>} />
          <Route path="/product-hub/master-review/:id" element={<ProtectedRoute><PhMasterReview /></ProtectedRoute>} />
          <Route path="/product-hub/veroeffentlichungen" element={<ProtectedRoute><PhVeroeffentlichungen /></ProtectedRoute>} />
          <Route path="/product-hub/preislisten" element={<ProtectedRoute><PhPreislisten /></ProtectedRoute>} />
          <Route path="/product-hub/preislisten/:id" element={<ProtectedRoute><PhKatalogEditor /></ProtectedRoute>} />

          {/* ALIX PRODUCT MASTER – Artikel & Produkte */}
          <Route path="/artikel" element={<ProtectedRoute><PmDashboard /></ProtectedRoute>} />
          <Route path="/artikel/liste" element={<ProtectedRoute><PmListe /></ProtectedRoute>} />
          <Route path="/artikel/neu" element={<ProtectedRoute><PmNeu /></ProtectedRoute>} />
          <Route path="/artikel/attribute" element={<ProtectedRoute><PmAttribute /></ProtectedRoute>} />
          <Route path="/artikel/abgleich" element={<ProtectedRoute><PmAbgleich /></ProtectedRoute>} />
          <Route path="/artikel/vergleich" element={<ProtectedRoute><PmVergleich /></ProtectedRoute>} />
          <Route path="/artikel/:id" element={<ProtectedRoute><PmAkte /></ProtectedRoute>} />

          {/* ALIX CONTENT HUB – Edit once, publish everywhere */}
          <Route path="/content-hub" element={<ProtectedRoute><ChCockpit /></ProtectedRoute>} />
          <Route path="/content-hub/:id" element={<ProtectedRoute><ChFreigabe /></ProtectedRoute>} />




          {/* ALIXWORK Produktion & Beschaffung (PLM / MDR / ISO 13485) */}
          <Route path="/produktion" element={<ProtectedRoute><PlmDashboard /></ProtectedRoute>} />
          <Route path="/produktion/geraete" element={<ProtectedRoute><PlmGeraete /></ProtectedRoute>} />
          <Route path="/produktion/baugruppen" element={<ProtectedRoute><PlmBaugruppen /></ProtectedRoute>} />
          <Route path="/produktion/einzelteile" element={<ProtectedRoute><PlmEinzelteile /></ProtectedRoute>} />
          <Route path="/produktion/stueckliste" element={<ProtectedRoute><PlmStueckliste /></ProtectedRoute>} />
          <Route path="/produktion/stuecklistenbaum" element={<ProtectedRoute><PlmStuecklistenbaum /></ProtectedRoute>} />
          <Route path="/produktion/materialbedarf" element={<ProtectedRoute><PlmMaterialbedarf /></ProtectedRoute>} />
          <Route path="/produktion/rueckverfolgbarkeit" element={<ProtectedRoute><PlmRueckverfolgbarkeit /></ProtectedRoute>} />
          <Route path="/produktion/geraeteakte" element={<ProtectedRoute><PlmGeraeteakte /></ProtectedRoute>} />
          <Route path="/produktion/lieferantenbewertung" element={<ProtectedRoute><PlmLieferantenbewertung /></ProtectedRoute>} />
          <Route path="/produktion/qualitaetskennzahlen" element={<ProtectedRoute><PlmQualitaetskennzahlen /></ProtectedRoute>} />
          <Route path="/produktion/ersatzteilkatalog" element={<ProtectedRoute><PlmErsatzteilkatalog /></ProtectedRoute>} />
          <Route path="/produktion/pruefprotokolle" element={<ProtectedRoute><PlmPruefprotokolle /></ProtectedRoute>} />
          <Route path="/produktion/aenderungsfreigabe" element={<ProtectedRoute><PlmAenderungsfreigabe /></ProtectedRoute>} />
          <Route path="/produktion/konformitaet" element={<ProtectedRoute><PlmKonformitaet /></ProtectedRoute>} />
          <Route path="/produktion/fertigungssteuerung" element={<ProtectedRoute><PlmFertigungssteuerung /></ProtectedRoute>} />
          <Route path="/produktion/bestellungen" element={<ProtectedRoute><PlmBestellungen /></ProtectedRoute>} />
          <Route path="/produktion/risikomanagement" element={<ProtectedRoute><PlmRisikomanagement /></ProtectedRoute>} />
          <Route path="/produktion/pruefmittel" element={<ProtectedRoute><PlmPruefmittel /></ProtectedRoute>} />
          <Route path="/produktion/seriennummern" element={<ProtectedRoute><PlmSeriennummern /></ProtectedRoute>} />
          <Route path="/produktion/stammdatenimport" element={<ProtectedRoute><PlmStammdatenimport /></ProtectedRoute>} />
          <Route path="/produktion/hersteller" element={<ProtectedRoute><PlmHersteller /></ProtectedRoute>} />
          <Route path="/produktion/hersteller-dashboard" element={<ProtectedRoute><PlmHerstellerDashboard /></ProtectedRoute>} />
          <Route path="/produktion/hersteller-dubletten" element={<ProtectedRoute><PlmHerstellerDubletten /></ProtectedRoute>} />
          <Route path="/produktion/bom-import" element={<ProtectedRoute><PlmBomImport /></ProtectedRoute>} />
          <Route path="/produktion/software" element={<ProtectedRoute><PlmSoftwareCompliance /></ProtectedRoute>} />
          <Route path="/produktion/software/traceability" element={<ProtectedRoute><PlmSoftwareTraceability /></ProtectedRoute>} />
          <Route path="/produktion/software/units" element={<ProtectedRoute><PlmSwUnits /></ProtectedRoute>} />
          <Route path="/produktion/software/requirements" element={<ProtectedRoute><PlmSwRequirements /></ProtectedRoute>} />
          <Route path="/produktion/software/risiken" element={<ProtectedRoute><PlmSwRisks /></ProtectedRoute>} />
          <Route path="/produktion/software/verifikation" element={<ProtectedRoute><PlmSwVerification /></ProtectedRoute>} />
          <Route path="/produktion/software/integration" element={<ProtectedRoute><PlmSwIntegration /></ProtectedRoute>} />
          <Route path="/produktion/software/systemtests" element={<ProtectedRoute><PlmSwSystemTests /></ProtectedRoute>} />
          <Route path="/produktion/software/bugs" element={<ProtectedRoute><PlmSwBugs /></ProtectedRoute>} />
          <Route path="/produktion/software/releases" element={<ProtectedRoute><PlmSwReleases /></ProtectedRoute>} />
          <Route path="/produktion/software/team" element={<ProtectedRoute><PlmSwTeam /></ProtectedRoute>} />
          <Route path="/produktion/hardware-dokumentation" element={<ProtectedRoute><PlmHwDokumentation /></ProtectedRoute>} />
          <Route path="/produktion/software/anwenderbefragung" element={<ProtectedRoute><PlmSwSurveys /></ProtectedRoute>} />
          <Route path="/produktion/software/soup" element={<ProtectedRoute><PlmSwSoup /></ProtectedRoute>} />
          <Route path="/produktion/software/plaene" element={<ProtectedRoute><PlmSwPlans /></ProtectedRoute>} />
          <Route path="/produktion/software/anomalien" element={<ProtectedRoute><PlmSwAnomalies /></ProtectedRoute>} />
          <Route path="/produktion/software/problem-reports" element={<ProtectedRoute><PlmSwProblems /></ProtectedRoute>} />
          <Route path="/produktion/software/risikomassnahmen" element={<ProtectedRoute><PlmSwRiskMeasures /></ProtectedRoute>} />
          <Route path="/produktion/software/klassifizierung" element={<ProtectedRoute><PlmSwClassification /></ProtectedRoute>} />
          <Route path="/produktion/software/freigaben" element={<ProtectedRoute><PlmSwSignatures /></ProtectedRoute>} />
          <Route path="/produktion/hersteller/:id" element={<ProtectedRoute><PlmHerstellerKarte /></ProtectedRoute>} />


          <Route path="/produktion/beschaffung" element={<ProtectedRoute><PlmBeschaffung /></ProtectedRoute>} />
          <Route path="/produktion/explosionszeichnungen" element={<ProtectedRoute><PlmExplosionszeichnungen /></ProtectedRoute>} />
          <Route path="/produktion/lieferanten" element={<ProtectedRoute><PlmLieferanten /></ProtectedRoute>} />
          <Route path="/produktion/wareneingang" element={<ProtectedRoute><PlmWareneingang /></ProtectedRoute>} />
          <Route path="/produktion/pruefplaene" element={<ProtectedRoute><PlmPruefplaene /></ProtectedRoute>} />
          <Route path="/produktion/pruefmerkmale" element={<ProtectedRoute><PlmPruefmerkmale /></ProtectedRoute>} />
          <Route path="/produktion/auftraege" element={<ProtectedRoute><PlmProduktionsauftraege /></ProtectedRoute>} />
          <Route path="/produktion/arbeitsanweisungen" element={<ProtectedRoute><PlmArbeitsanweisungen /></ProtectedRoute>} />
          <Route path="/produktion/aenderungen" element={<ProtectedRoute><PlmAenderungen /></ProtectedRoute>} />
          <Route path="/produktion/dokumente" element={<ProtectedRoute><PlmDokumente /></ProtectedRoute>} />


          

          <Route path="/bewertungen" element={<ProtectedRoute><ReviewsLayout /></ProtectedRoute>}>
            <Route index element={<ReviewsOverview />} />
            <Route path="geliefert" element={<ReviewsDelivered />} />
            <Route path="abgegeben" element={<ReviewsSubmitted />} />
            <Route path="geschlossen" element={<ReviewsClosedLayout />}>
              <Route index element={<ReviewsClosed />} />
              <Route path="mit-bewertung" element={<ReviewsClosedWithReview />} />
            </Route>
            <Route path="frontend" element={<ReviewsFrontendPreview />} />
          </Route>

          <Route path="/crm/after-sales" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','After Sales','Vertrieb','Marketing','Service','Geschäftsführung','Order','SACHBEARBEITUNG','Kundenservice','Auftragsverwaltung']}><AfterSalesDashboard /></ProtectedRoute>} />
          <Route path="/crm/after-sales/erledigt" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','After Sales','Vertrieb','Marketing','Service','Geschäftsführung','Order','SACHBEARBEITUNG','Kundenservice','Auftragsverwaltung']}><AfterSalesCompleted /></ProtectedRoute>} />
          <Route path="/crm/after-sales/reports" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','After Sales','Vertrieb','Marketing','Service','Geschäftsführung','Order','SACHBEARBEITUNG','Kundenservice','Auftragsverwaltung']}><AfterSalesReports /></ProtectedRoute>} />
          <Route path="/crm/after-sales/:id" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','After Sales','Vertrieb','Marketing','Service','Geschäftsführung','Order','SACHBEARBEITUNG','Kundenservice','Auftragsverwaltung']}><AfterSalesCaseDetail /></ProtectedRoute>} />


        </Route>
        <Route path="/unsubscribe" element={<Unsubscribe />} />
        <Route path="/repair-quote/:token" element={<PublicRepairQuoteDecision />} />
        <Route path="/bewertung/danke" element={<ReviewThanks />} />
        <Route path="/bewertung/:token" element={<PublicReviewForm />} />
        <Route path="/csat/:token" element={<TicketCsat />} />
        <Route path="/help" element={<SelfServicePortal />} />
        <Route path="/preisliste/:slug" element={<KatalogPublic />} />
        <Route path="/portal" element={<PortalLookup />} />
        <Route path="/portal/check" element={<PortalCheckDelivery />} />

        <Route path="/zahlung/:token" element={<PortalZahlung />} />
        <Route path="/cmr-portal" element={<CmrPortal />} />
        <Route path="/cmr-portal/:token" element={<CmrPortal />} />
        <Route path="/portal/status" element={<PortalStatus />} />
        <Route path="/sign/:token" element={<AlixSignPublic />} />
        <Route path="/sonderangebot/:token" element={<LastOfferPublic />} />
        <Route path="/dokumente/share/:token" element={<AlixDocsSharePublic />} />
        <Route path="/sign/pdf/:signatureId" element={<AlixSignPdfDownload />} />
        <Route path="/sign-doc/:token" element={<SignDocPublic />} />
        <Route path="/d/:token" element={<OrderDocDownload />} />
        <Route path="/catalog/share/:token" element={<KatalogSharePublic />} />
        <Route path="/catalog/portal" element={<Navigate to="/kunde/katalog" replace />} />

        <Route path="/beratung" element={<PublicBeratung />} />
        <Route path="/beratung/premium" element={<PublicBeratungPremium />} />
        <Route path="/beratung-alix" element={<PublicBeratungPremium />} />
        <Route path="/angebot" element={<PublicBeratung />} />
        <Route path="/miete" element={<Navigate to="/miete/premium" replace />} />
        <Route path="/miete/premium" element={<PublicMietanfrage />} />
        <Route path="/miete/premium/erfolgreich" element={<PublicMietanfrageErfolg />} />

        <Route path="/kunde/login" element={<CustomerPortalLogin />} />
        <Route path="/kunde" element={<CustomerPortalLayout />}>
          <Route index element={<CustomerPortalDashboard />} />
          <Route path="rechnungen" element={<CustomerPortalInvoices />} />
          <Route path="meine-daten" element={<CustomerPortalMyData />} />
          {/* Phase 2 */}
          <Route path="geraete" element={<CustomerPortalDevicesV2 />} />
          <Route path="vertraege" element={<CustomerPortalContractsV2 />} />
          <Route path="tickets" element={<CustomerPortalTicketsV2 />} />
          {/* Phase 3 – Sub-Phase 2b */}
          <Route path="angebote" element={<CustomerPortalOffersV2 />} />
          <Route path="angebote/:id" element={<CustomerPortalOfferDetail />} />
          <Route path="garantie" element={<CustomerPortalWarrantyV2 />} />
          <Route path="wartungen" element={<CustomerPortalMaintenanceV2 />} />
          <Route path="nachrichten" element={<CustomerPortalMessagesV2 />} />
          <Route path="nachrichten/:id" element={<CustomerPortalMessagesV2 />} />
          <Route path="dokumente" element={<CustomerPortalDocumentsV2 />} />
          <Route path="alixdocs" element={<CustomerPortalAlixDocs />} />
          <Route path="signaturen" element={<CustomerPortalSignaturen />} />
          <Route path="benachrichtigungen" element={<CustomerPortalNotificationsCenter />} />
          <Route path="sicherheit" element={<CustomerPortalSecurityPage />} />
          {/* Noch nicht freigegebene Bereiche */}
          <Route path="reparaturen" element={<Navigate to="/kunde" replace />} />
          <Route path="support" element={<Navigate to="/kunde" replace />} />
          <Route path="bewertungen" element={<Navigate to="/kunde" replace />} />
          <Route path="verlauf" element={<Navigate to="/kunde" replace />} />
          <Route path="bestellungen" element={<Navigate to="/kunde" replace />} />
          <Route path="termine" element={<Navigate to="/kunde" replace />} />
          <Route path="gesundheit" element={<Navigate to="/kunde" replace />} />
          <Route path="katalog" element={<Navigate to="/kunde" replace />} />
          <Route path="warenkorb" element={<Navigate to="/kunde" replace />} />
        </Route>

        {/* Alix ID — zentrale Identität und SSO (Phase 3) */}
        <Route path="/id/login" element={<AlixIdLogin />} />
        <Route path="/sso/callback" element={<AlixIdSsoCallback />} />
        <Route path="/id/callback" element={<AlixIdCallback />} />
        <Route path="/id" element={<AlixIdLayout />}>
          <Route index element={<Navigate to="/id/apps" replace />} />
          <Route path="apps" element={<AlixIdApps />} />
          <Route path="konto" element={<AlixIdKonto />} />
          <Route path="sicherheit" element={<AlixIdSicherheit />} />
          <Route path="sitzungen" element={<AlixIdSitzungen />} />
        </Route>

        {/* Alix ID — Administration (Phase 3e) */}
        <Route path="/id-admin" element={<IdAdminLayout />}>
          <Route index element={<Navigate to="/id-admin/identities" replace />} />
          <Route path="identities" element={<IdAdminIdentities />} />
          <Route path="organizations" element={<IdAdminOrganizations />} />
          <Route path="applications" element={<IdAdminApplications />} />
          <Route path="access" element={<IdAdminAccess />} />
          <Route path="sessions" element={<IdAdminSessions />} />
          <Route path="security-events" element={<IdAdminSecurityEvents />} />
          <Route path="emergency-lock" element={<IdAdminEmergencyLock />} />
        </Route>

        {/* AlixWork Kalender – Mobile PWA (spiegelt den bestehenden Teamkalender) */}
        <Route path="/m/kalender" element={<ProtectedRoute><KalenderLayout /></ProtectedRoute>}>
          <Route index element={<KalenderHeute />} />
          <Route path="agenda" element={<KalenderAgenda />} />
          <Route path="termin/:id" element={<KalenderDetail />} />
          <Route path="erinnerungen" element={<KalenderErinnerungen />} />
          <Route path="team" element={<KalenderTeam />} />
          <Route path="mehr" element={<KalenderMehr />} />
          <Route path="einstellungen" element={<KalenderEinstellungen />} />
          <Route path="geraete" element={<KalenderGeraete />} />
          <Route path="audit" element={<KalenderAudit />} />
        </Route>

        {/* Mobile Techniker-App – eigenes Layout (kein AppLayout) */}
        <Route path="/m" element={<ProtectedRoute requiredRoles={['Super Admin','Admin','Technik','Tourenplanung','Service','Reparaturannahme']}><MobileLayout /></ProtectedRoute>}>
          <Route index element={<MobileHome />} />
          <Route path="heute" element={<MobileHome />} />
          <Route path="tour" element={<MobileTouren />} />
          <Route path="tour/:tourId" element={<MobileTourDetail />} />
          <Route path="tour/:tourId/stopp/:stopId" element={<MobileTourStopp />} />
          <Route path="sync" element={<MobileSync />} />
          <Route path="profil" element={<MobileProfil />} />
          <Route path="einsatz/:id" element={<MobileEinsatz />} />
          <Route path="einsatz/:id/fotos" element={<MobileFotos />} />
          <Route path="einsatz/:id/signatur" element={<MobileSignatur />} />
          <Route path="einsatz/:id/checkliste" element={<MobileChecklist />} />
          <Route path="einsatz/:id/sprachnotiz" element={<MobileSprachnotiz />} />
          <Route path="sprachnotiz" element={<MobileSprachnotiz />} />
          <Route path="signaturen" element={<MobileSignaturen />} />
        </Route>



        {/* Mobile Mitarbeiteransicht – große Buttons, Adressen & Touren */}
        <Route path="/mobil" element={<ProtectedRoute><MobilLayout /></ProtectedRoute>}>
          <Route index element={<MobilHome />} />
          <Route path="adressen" element={<MobilAdressen />} />
          <Route path="touren" element={<MobilTouren />} />
          <Route path="tour/:tourId" element={<MobilTourDetail />} />
          <Route path="suche" element={<MobilSuche />} />
          <Route path="auftraege" element={<MobilAuftraege />} />
          <Route path="kontakte" element={<MobilKontakte />} />
          <Route path="mehr" element={<MobilMehr />} />
          <Route path="inbox" element={<MobilInbox />} />
          <Route path="inbox/kanaele" element={<MobilInboxKanaele />} />
          <Route path="inbox/:id" element={<MobilInboxChat />} />
          <Route path="benachrichtigungen" element={<MobilBenachrichtigungen />} />
          <Route path="einstellungen/benachrichtigungen" element={<MobilEinstellungenBenachrichtigungen />} />
          <Route path="push-diagnose" element={<MobilPushDiagnose />} />
          <Route path="admin/eskalationen" element={<MobilAdminEskalationen />} />
          <Route path="admin/alix-ai" element={<MobilAdminAlixAi />} />
          <Route path="magic-suche" element={<MobilMagicSuche />} />
          <Route path="tickets" element={<MobilTicketCenter />} />
          <Route path="wiedervorlagen" element={<MobilWiedervorlagen />} />
          <Route path="supervisor" element={<MobilSupervisor />} />
          <Route path="uebergabe" element={<MobilUebergabe />} />
          <Route path="kpi" element={<MobilKpi />} />
          <Route path="systemstatus" element={<MobilSystemstatus />} />
          <Route path="admin/command-center" element={<MobilAdminCommandCenter />} />
          <Route path="geraet/:id" element={<MobilGeraetDetail />} />
          <Route path="sicherheit" element={<MobilSicherheit />} />
          <Route path="datenschutz" element={<MobilDatenschutz />} />
          <Route path="support" element={<MobilSupport />} />
          <Route path="admin/release-readiness" element={<MobilReleaseReadiness />} />
          <Route path="admin/go-live" element={<MobilAdminGoLive />} />
          <Route path="admin/stoerungen" element={<MobilAdminStoerungen />} />
          <Route path="feedback" element={<MobilFeedback />} />


        </Route>

        {/* EMP – Enterprise Mobile Platform (rollenbasierte mobile Oberfläche) */}
        <Route path="/emp" element={<ProtectedRoute><EmpLayout /></ProtectedRoute>}>
          <Route index element={<EmpHome />} />
          <Route path="kalender" element={<EmpCalendar />} />
          <Route path="kunden" element={<EmpCustomers />} />
          <Route path="kunde/:id" element={<EmpCustomerDetail />} />
          <Route path="aufgaben" element={<EmpTasks />} />
          <Route path="mehr" element={<EmpMore />} />
          <Route path="termin/:id" element={<EmpAppointmentDetail />} />
          <Route path="servicebericht" element={<EmpServiceReport />} />
          <Route path="genehmigungen" element={<EmpApprovals />} />
          <Route path="dashboard" element={<EmpDashboard />} />
          <Route path="benachrichtigungen" element={<EmpNotifications />} />
          <Route path="sync" element={<EmpSync />} />
          <Route path="einstellungen" element={<EmpSettingsPage />} />
          <Route path="signaturen" element={<EmpSignaturen />} />
        </Route>

        {/* ECP – Enterprise Customer Portal (rollenbasiert: Kunde, Händler, Servicepartner, ...) */}
        <Route path="/ecp" element={<ProtectedRoute><EcpLayout /></ProtectedRoute>}>
          <Route index element={<EcpDashboard />} />
          <Route path="termine" element={<EcpAppointments />} />
          <Route path="geraete" element={<EcpDevices />} />
          <Route path="geraete/:id" element={<EcpDeviceDetail />} />
          <Route path="service" element={<EcpService />} />
          <Route path="tickets" element={<EcpTickets />} />
          <Route path="schulungen" element={<EcpTrainings />} />
          <Route path="dokumente" element={<EcpDocuments />} />
          <Route path="rechnungen" element={<EcpInvoices />} />
          <Route path="angebote" element={<EcpQuotes />} />
          <Route path="nachrichten" element={<EcpMessages />} />
          <Route path="downloads" element={<EcpDownloads />} />
          <Route path="profil" element={<EcpProfile />} />
          <Route path="standorte" element={<EcpLocations />} />
          <Route path="ansprechpartner" element={<EcpContacts />} />
          <Route path="haendler" element={<EcpDealer />} />
          <Route path="servicepartner" element={<EcpServicePartner />} />
          <Route path="lieferant" element={<EcpSupplier />} />
          <Route path="suche" element={<EcpSearch />} />
          <Route path="benachrichtigungen" element={<EcpNotifications />} />
          <Route path="admin" element={<EcpAdmin />} />
        </Route>

        {/* ABIC – Enterprise Analytics & Business Intelligence Center */}
        <Route path="/abic" element={<ProtectedRoute><AbicLayout /></ProtectedRoute>}>
          <Route index element={<AbicSection sectionKey="executive" />} />
          <Route path="sales" element={<AbicSection sectionKey="sales" />} />
          <Route path="service" element={<AbicSection sectionKey="service" />} />
          <Route path="training" element={<AbicSection sectionKey="training" />} />
          <Route path="finance" element={<AbicSection sectionKey="finance" />} />
          <Route path="customers" element={<AbicSection sectionKey="customers" />} />
          <Route path="operations" element={<AbicSection sectionKey="operations" />} />
          <Route path="marketing" element={<AbicSection sectionKey="marketing" />} />
          <Route path="devices" element={<AbicSection sectionKey="devices" />} />
          <Route path="employees" element={<AbicSection sectionKey="employees" />} />
          <Route path="locations" element={<AbicSection sectionKey="locations" />} />
          <Route path="forecast" element={<AbicSection sectionKey="forecast" />} />
          <Route path="kpi-designer" element={<AbicKpiDesigner />} />
          <Route path="reports" element={<AbicReports />} />
          <Route path="explorer" element={<AbicExplorer />} />
          <Route path="dashboards" element={<AbicDashboards />} />
          <Route path="goals" element={<AbicGoals />} />
        </Route>

        {/* ECQM – Enterprise Compliance & Quality Management Center */}
        <Route path="/ecqm" element={<ProtectedRoute><EcqmLayout /></ProtectedRoute>}>
          <Route index element={<EcqmDashboard />} />
          <Route path="dokumente" element={<EcqmDocuments />} />
          <Route path="sops" element={<EcqmDocuments onlySop />} />
          <Route path="prozesse" element={<EcqmProcesses />} />
          <Route path="capa" element={<EcqmCapa />} />
          <Route path="reklamationen" element={<EcqmComplaints />} />
          <Route path="risiken" element={<EcqmRisks />} />
          <Route path="audits" element={<EcqmAudits />} />
          <Route path="lieferanten" element={<EcqmSuppliers />} />
          <Route path="schulungen" element={<EcqmTrainings />} />
          <Route path="qualifikationen" element={<EcqmQualifications />} />
          <Route path="change-control" element={<EcqmChangeControl />} />
          <Route path="rueckverfolgbarkeit" element={<EcqmTraceability />} />
          <Route path="managementbewertung" element={<EcqmManagementReview />} />
          <Route path="kennzahlen" element={<EcqmKpis />} />
          <Route path="freigaben" element={<EcqmApprovals />} />
          <Route path="archiv" element={<EcqmArchive />} />
          <Route path="einstellungen" element={<EcqmSettings />} />
        </Route>

        {/* EAOC – Enterprise Administration & Organization Center */}
        <Route path="/eaoc" element={<ProtectedRoute><EaocLayout /></ProtectedRoute>}>
          <Route index element={<EaocDashboard />} />
          <Route path="companies" element={<EaocCompanies />} />
          <Route path="tenants" element={<EaocTenants />} />
          <Route path="locations" element={<EaocLocations />} />
          <Route path="departments" element={<EaocDepartments />} />
          <Route path="teams" element={<EaocTeams />} />
          <Route path="users" element={<EaocUsers />} />
          <Route path="roles" element={<EaocRoles />} />
          <Route path="permissions" element={<EaocPermissions />} />
          <Route path="orgchart" element={<EaocOrgChart />} />
          <Route path="branding" element={<EaocBranding />} />
          <Route path="integrations" element={<EaocIntegrations />} />
          <Route path="api-keys" element={<EaocApiKeys />} />
          <Route path="webhooks" element={<EaocWebhooks />} />
          <Route path="licenses" element={<EaocLicenses />} />
          <Route path="security" element={<EaocSecurity />} />
          <Route path="backups" element={<EaocBackups />} />
          <Route path="monitoring" element={<EaocMonitoring />} />
          <Route path="maintenance" element={<EaocMaintenance />} />
          <Route path="notifications" element={<EaocNotifications />} />
          <Route path="export" element={<EaocExport />} />
          <Route path="import" element={<EaocImport />} />
          <Route path="jobs" element={<EaocJobs />} />
          <Route path="search" element={<EaocSearch />} />
          <Route path="privacy" element={<EaocPrivacy />} />
          <Route path="audit" element={<EaocAudit />} />
          <Route path="settings" element={<EaocSettings />} />
          <Route path="developer" element={<EaocDeveloper />} />
        </Route>

        {/* EIG – Enterprise Integration Gateway */}
        <Route path="/eig" element={<ProtectedRoute><EigLayout /></ProtectedRoute>}>
          <Route index element={<EigDashboard />} />
          <Route path="api" element={<EigApiGateway />} />
          <Route path="explorer" element={<EigApiExplorer />} />
          <Route path="webhooks" element={<EigWebhooks />} />
          <Route path="events" element={<EigEventBus />} />
          <Route path="workflows" element={<EigWorkflowEngine />} />
          <Route path="integrations" element={<EigIntegrations />} />
          <Route path="mappings" element={<EigMappings />} />
          <Route path="import-export" element={<EigImportExport />} />
          <Route path="jobs" element={<EigJobs />} />
          <Route path="queues" element={<EigQueues />} />
          <Route path="sync" element={<EigSync />} />
          <Route path="plugins" element={<EigPlugins />} />
          <Route path="api-keys" element={<EigApiKeys />} />
          <Route path="errors" element={<EigErrors />} />
          <Route path="monitoring" element={<EigMonitoring />} />
          <Route path="logs" element={<EigLogs />} />
          <Route path="developer" element={<EigDeveloper />} />
        </Route>

        {/* RC1 – Enterprise Release Candidate */}
        <Route path="/rc1" element={<ProtectedRoute><Rc1Layout /></ProtectedRoute>}>
          <Route index element={<Rc1Dashboard />} />
          <Route path="navigation" element={<Rc1Info.Navigation />} />
          <Route path="search" element={<Rc1GlobalSearch />} />
          <Route path="notifications" element={<Rc1Info.Notifications />} />
          <Route path="performance" element={<Rc1Info.Performance />} />
          <Route path="database" element={<Rc1Info.Database />} />
          <Route path="security" element={<Rc1Info.Security />} />
          <Route path="permissions" element={<Rc1Info.Permissions />} />
          <Route path="accessibility" element={<Rc1Info.Accessibility />} />
          <Route path="mobile" element={<Rc1Info.Mobile />} />
          <Route path="errors" element={<Rc1Info.Errors />} />
          <Route path="logging" element={<Rc1Info.Logging />} />
          <Route path="monitoring" element={<Rc1Info.Monitoring />} />
          <Route path="updates" element={<Rc1Updates />} />
          <Route path="releases" element={<Rc1Info.Releases />} />
          <Route path="installer" element={<Rc1Info.Installer />} />
          <Route path="migration" element={<Rc1Info.Migration />} />
          <Route path="docs" element={<Rc1Info.Docs />} />
          <Route path="devdocs" element={<Rc1Info.DevDocs />} />
          <Route path="test-center" element={<Rc1TestCenter />} />
          <Route path="quality" element={<Rc1Quality />} />
          <Route path="design-review" element={<Rc1Info.DesignReview />} />
          <Route path="i18n" element={<Rc1Info.I18n />} />
          <Route path="backup" element={<Rc1Info.Backup />} />
          <Route path="license" element={<Rc1License />} />
          <Route path="startseite" element={<Rc1Info.Startseite />} />
          <Route path="go-live" element={<Rc1GoLive />} />
          <Route path="production" element={<Rc1Production />} />
          <Route path="readiness" element={<Rc1Readiness />} />
          <Route path="future" element={<Rc1Info.Future />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
    </OfferCreatorGuard>
    </RouteErrorBoundary>
  );
}

function InternalWorkspaceTools() {
  const location = useLocation();
  if (isSalesPortalPath(location.pathname)) return null;
  return <><AuroraSpotlight /><CursorSpotlight /><GlobalCommandBar /><CopilotBar /><ShortcutsOverlay />{!isPhone() && <><LeihgeraetReminder /><BackupWarningGate /></>}</>;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <ExperienceModeProvider>
        <DesignVariantProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter>
              <AuthProvider>
                <TenantProvider>
                  <WorkspaceProvider>
                  <AccountingRegionProvider>
                  <MaintenanceGate>
                    <AIBackground />
                    <AppRoutes />
                    <AuditMount />
                    <InternalWorkspaceTools />
                    <TopProgressBar />
                    {/* TemplateSwitcher (Standard / ALIXWORK NEO) deaktiviert */}
                  </MaintenanceGate>
                  </AccountingRegionProvider>
                  </WorkspaceProvider>
                </TenantProvider>
              </AuthProvider>
            </BrowserRouter>
          </TooltipProvider>
        </DesignVariantProvider>
      </ExperienceModeProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
