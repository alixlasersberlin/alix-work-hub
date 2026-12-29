import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  Shield, Database, Download, Loader2, Trash2, RefreshCw, Mail, Clock, HardDrive, CheckCircle2, AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader } from '@/components/infinity/PageHeader';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { decryptBackupFile, backupPasswordError } from '@/lib/backup/crypto';
import { Lock, KeyRound, FileLock2, Play, ScanSearch } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { parseBackupProgress } from '@/lib/backup/progress';
import { HetznerStatusCard } from '@/components/backup/HetznerStatusCard';

interface BackupRow {
  id: string;
  backup_type: string;
  backup_scope: string;
  backup_status: string;
  started_at: string | null;
  completed_at: string | null;
  backup_size_bytes: number | null;
  storage_location: string | null;
  storage_path: string | null;
  file_count: number | null;
  notify_email: string | null;
  message: string | null;
  integrity_status?: string | null;
  created_at: string;
}

interface VerifyResult {
  success: boolean;
  total: number;
  checked: number;
  complete: boolean;
  missing_count: number;
  size_mismatch_count: number;
  sha_mismatch_count: number;
  sha_verified: number;
  sha_unavailable: number;
  missing: string[];
  error?: string;
}

const fmtSize = (b: number | null) => {
  if (!b) return '–';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(2)} MB`;
};

const fmtDate = (d: string | null) => d ? new Date(d).toLocaleString('de-DE') : '–';

export default function Backups() {
  const { profile } = useAuth();
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [pwTarget, setPwTarget] = useState<BackupRow | null>(null);
  const [accountPw, setAccountPw] = useState('');
  const [encPw, setEncPw] = useState('');
  const [encPw2, setEncPw2] = useState('');
  const [decFile, setDecFile] = useState<File | null>(null);
  const [decPw, setDecPw] = useState('');
  const [decrypting, setDecrypting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingFailed, setDeletingFailed] = useState(false);
  const [verify, setVerify] = useState<{ row: BackupRow; result: VerifyResult } | null>(null);


  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('backups_metadata')
      .select('*')
      .order('started_at', { ascending: false, nullsFirst: false })
      .limit(50);
    if (error) {
      toast.error('Backups konnten nicht geladen werden: ' + error.message);
    } else {
      setBackups((data ?? []) as any);
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);
  // Live-Fortschritt: solange eine Sicherung läuft, alle 10 Sekunden aktualisieren.
  const anyRunning = backups.some((b) => b.backup_status === 'running');
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => { load(); }, 10_000);
    return () => clearInterval(t);
  }, [anyRunning]);

  const resumeBackup = async (b: BackupRow) => {
    setBusyId(b.id);
    try {
      const { data, error } = await supabase.functions.invoke('create-full-backup', { body: { resume_backup_id: b.id } });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'Fortsetzen nicht möglich');
      toast.success('Sicherung wird ab dem letzten Zwischenstand fortgesetzt.');
      await load();
    } catch (e: any) {
      toast.error('Fortsetzen fehlgeschlagen: ' + (e?.message ?? String(e)));
    } finally {
      setBusyId(null);
    }
  };

  const verifyHetzner = async (b: BackupRow) => {
    setBusyId(b.id);
    try {
      const { data, error } = await supabase.functions.invoke('sync-backup-to-hetzner', { body: { verify: true, backup_id: b.id } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setVerify({ row: b, result: data as VerifyResult });
    } catch (e: any) {
      toast.error('Hetzner-Abgleich fehlgeschlagen: ' + (e?.message ?? String(e)));
    } finally {
      setBusyId(null);
    }
  };

  const runBackup = async () => {
    setRunning(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-full-backup', {
        body: { source: 'manual', notify: false, scope: 'full' },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'Unbekannter Fehler');
      toast.success(data.accepted ? 'Backup gestartet und wird im Hintergrund verarbeitet.' : `Backup erstellt (${fmtSize(data.size_bytes)})`);
      await load();
    } catch (e: any) {
      toast.error('Backup fehlgeschlagen: ' + (e?.message ?? String(e)));
    } finally {
      setRunning(false);
    }
  };

  const startDownload = (b: BackupRow) => {
    if (!b.storage_path) {
      toast.error('Kein Pfad hinterlegt – diese Sicherung enthält keine Datei zum Download.');
      return;
    }
    setPwTarget(b);
    setAccountPw('');
    setEncPw('');
    setEncPw2('');
  };

  const confirmDownload = async () => {
    const b = pwTarget;
    if (!b) return;
    if (!accountPw) return toast.error('Bitte Kontopasswort eingeben');
    const pwErr = backupPasswordError(encPw);
    if (pwErr) return toast.error('Verschlüsselungs-Passwort: ' + pwErr);
    if (encPw !== encPw2) return toast.error('Verschlüsselungs-Passwörter stimmen nicht überein');

    setDownloadingId(b.id);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Keine aktive Session');

      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/download-backup-zip`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          backup_id: b.id,
          account_password: accountPw,
          encryption_password: encPw,
        }),
      });
      if (!res.ok) {
        const txt = await res.text();
        let msg = txt.slice(0, 300);
        try { msg = JSON.parse(txt).error ?? msg; } catch { /* ignore */ }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const match = cd.match(/filename="?([^"]+)"?/);
      const fileName = match?.[1] || `backup-${b.id.slice(0, 8)}.zip.enc`;

      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      toast.success('Verschlüsselte Sicherung heruntergeladen (.zip.enc)');
      setPwTarget(null);
      setAccountPw(''); setEncPw(''); setEncPw2('');
    } catch (e: any) {
      toast.error('Download fehlgeschlagen: ' + (e?.message ?? String(e)));
    } finally {
      setDownloadingId(null);
    }
  };

  const decryptFile = async () => {
    if (!decFile) return toast.error('Bitte .zip.enc-Datei wählen');
    if (!decPw) return toast.error('Bitte Verschlüsselungs-Passwort eingeben');
    setDecrypting(true);
    try {
      const blob = await decryptBackupFile(decFile, decPw);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = decFile.name.replace(/\.enc$/, '') || 'backup.zip';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      toast.success('Sicherung entschlüsselt');
    } catch (e: any) {
      toast.error(e?.message ?? String(e));
    } finally {
      setDecrypting(false);
    }
  };


  const deleteBackup = async (b: BackupRow) => {
    if (!confirm('Sicherung unwiderruflich löschen?')) return;
    try {
      if (b.storage_path) {
        await supabase.storage.from('backups').remove([b.storage_path]);
      }
      const { error } = await supabase.from('backups_metadata').delete().eq('id', b.id);
      if (error) throw error;
      toast.success('Sicherung gelöscht');
      await load();
    } catch (e: any) {
      toast.error('Löschen fehlgeschlagen: ' + (e?.message ?? String(e)));
    }
  };

  const failedCount = backups.filter((b) => b.backup_status === 'failed').length;
  // Entfernt alle fehlgeschlagenen Sicherungen samt Teildateien; der Server arbeitet in Abschnitten.
  const deleteFailed = async () => {
    if (!confirm('Alle fehlgeschlagenen Sicherungen samt Teildateien unwiderruflich löschen?')) return;
    setDeletingFailed(true);
    try {
      let total = 0;
      for (let round = 0; round < 30; round++) {
        const { data, error } = await supabase.functions.invoke('create-full-backup', { body: { delete_failed: true } });
        if (error) throw error;
        if (!data?.success) throw new Error(data?.error || 'Löschen nicht möglich');
        total += data.deleted ?? 0;
        if (!data.remaining || (!data.deleted && !data.files)) break;
      }
      toast.success(`${total} fehlgeschlagene Sicherung(en) gelöscht`);
    } catch (e: any) {
      toast.error('Löschen fehlgeschlagen: ' + (e?.message ?? String(e)));
    } finally {
      setDeletingFailed(false);
      await load();
    }
  };

  const statusBadge = (s: string) => {
    if (s === 'success' || s === 'completed') return <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/30"><CheckCircle2 className="w-3 h-3 mr-1" />Erfolgreich</Badge>;
    if (s === 'failed') return <Badge className="bg-destructive/10 text-destructive border-destructive/30"><AlertTriangle className="w-3 h-3 mr-1" />Fehlgeschlagen</Badge>;
    return <Badge variant="secondary"><Loader2 className="w-3 h-3 mr-1 animate-spin" />{s}</Badge>;
  };

  return (
    <div className="container max-w-6xl py-6 space-y-6">
      <PageHeader
        icon={Shield}
        title="Datensicherung"
        subtitle="Vollständige Sicherung aller Datenbanktabellen und Storage-Inventar – verschlüsselt im privaten Bucket gespeichert."
        noBreadcrumbs
      />

      <HetznerStatusCard />

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Automatik</CardDescription>
            <CardTitle className="text-base">Täglich + wöchentlich</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Täglich 22:00 UTC und sonntags 03:00 UTC Vollsicherung; danach Sicherung nach Hetzner in kleinen Schritten mit Rücklese-Prüfung und Wiederherstellungstest. Als gesichert gilt Hetzner erst nach vollständiger Prüfung.</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5"><HardDrive className="w-3.5 h-3.5" /> Speicherort</CardDescription>
            <CardTitle className="text-base">Privater Bucket</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Zugriff nur für Administratoren via signierte Links.</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" /> Zugriff</CardDescription>
            <CardTitle className="text-base">Nur Benutzerkonto</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Kein E-Mail-Versand, keine Links. Download nur als Super Admin mit Passwort-Bestätigung, AES-256-verschlüsselt.</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Database className="w-5 h-5" /> Manuelles Backup erstellen</CardTitle>
          <CardDescription>
            Dumpt alle Tabellen und das Storage-Inventar als JSON und legt es im privaten <code>backups</code>-Bucket ab.
            Es werden keine Download-Links erzeugt und keine E-Mails versendet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button onClick={runBackup} disabled={running} className="w-full sm:w-auto">
            {running ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Sicherung läuft …</> : <><Database className="w-4 h-4 mr-2" /> Jetzt sichern</>}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileLock2 className="w-5 h-5" /> Sicherung entschlüsseln</CardTitle>
          <CardDescription>
            Heruntergeladene <code>.zip.enc</code>-Datei lokal im Browser mit dem Verschlüsselungs-Passwort entschlüsseln (AES-256-GCM).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input type="file" accept=".enc" onChange={(e) => setDecFile(e.target.files?.[0] ?? null)} />
          <Input
            type="password"
            autoComplete="off"
            placeholder="Verschlüsselungs-Passwort"
            value={decPw}
            onChange={(e) => setDecPw(e.target.value)}
          />
          <Button variant="outline" onClick={decryptFile} disabled={decrypting}>
            {decrypting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Entschlüsseln …</> : <><KeyRound className="w-4 h-4 mr-2" /> Entschlüsseln & speichern</>}
          </Button>
        </CardContent>
      </Card>


      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Sicherungsverlauf</CardTitle>
            <CardDescription>Letzte 50 Sicherungen</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {failedCount > 0 && (
              <Button variant="outline" size="sm" onClick={deleteFailed} disabled={deletingFailed} className="text-destructive hover:text-destructive">
                {deletingFailed ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                <span className="ml-1">Fehlgeschlagene löschen</span>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : backups.length === 0 ? (
            <div className="text-center py-12 text-sm text-muted-foreground">
              Noch keine Sicherungen vorhanden.
            </div>
          ) : (
            <div className="space-y-2">
              {backups.map((b) => (
                <div key={b.id} className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg border bg-card/50 hover:bg-card transition">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      {statusBadge(b.backup_status)}
                      <Badge variant="outline" className="text-xs">{b.backup_type}</Badge>
                      <Badge variant="outline" className="text-xs">{b.backup_scope}</Badge>
                      {b.notify_email && <Badge variant="outline" className="text-xs"><Mail className="w-3 h-3 mr-1" />{b.notify_email}</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {fmtDate(b.started_at)} • {fmtSize(b.backup_size_bytes)}
                      {b.file_count != null && ` • ${b.file_count} Storage-Dateien`}
                    </div>
                    {b.backup_status === 'running' && (() => {
                      const pr = parseBackupProgress(b.message);
                      return (
                        <div className="mt-2 space-y-1">
                          <Progress value={pr?.percent ?? 2} className="h-1.5" />
                          <div className="text-xs">
                            {pr ? <>{pr.phase === 'tables' ? 'Tabelle' : 'Speicher'} {pr.current} von {pr.total}: <span className="font-mono">{pr.item}</span> · {pr.percent}%</> : 'Wird vorbereitet …'}
                          </div>
                        </div>
                      );
                    })()}
                    {b.message && <div className="text-xs text-muted-foreground mt-1 break-words">{b.message}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {b.storage_path && (b.backup_status === 'success' || b.backup_status === 'completed') && (
                      <Button size="sm" variant="outline" onClick={() => startDownload(b)} disabled={downloadingId === b.id}>
                        {downloadingId === b.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      </Button>
                    )}
                    {b.backup_status === 'failed' && b.storage_path && (
                      <Button size="sm" variant="outline" onClick={() => resumeBackup(b)} disabled={busyId === b.id} title="Ab letztem Zwischenstand fortsetzen">
                        {busyId === b.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                        <span className="ml-1 hidden sm:inline">Fortsetzen</span>
                      </Button>
                    )}
                    {(b.backup_status === 'success' || b.backup_status === 'completed') && b.storage_path && (
                      <Button size="sm" variant="outline" onClick={() => verifyHetzner(b)} disabled={busyId === b.id} title="SHA-256 / Größe mit Hetzner-Kopie vergleichen">
                        {busyId === b.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanSearch className="w-3.5 h-3.5" />}
                        <span className="ml-1 hidden sm:inline">Hetzner prüfen</span>
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => deleteBackup(b)} className="text-destructive hover:text-destructive">
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <Dialog open={!!verify} onOpenChange={(o) => !o && setVerify(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ScanSearch className="w-4 h-4" /> Abgleich mit Hetzner-Kopie</DialogTitle>
            <DialogDescription>Sicherung vom {fmtDate(verify?.row.started_at ?? null)} – Größe und SHA-256 je Datei.</DialogDescription>
          </DialogHeader>
          {verify && (
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2">
                {verify.result.success ? <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/30">Übereinstimmend</Badge> : <Badge className="bg-destructive/10 text-destructive border-destructive/30">Abweichungen</Badge>}
                {!verify.result.complete && <Badge variant="outline">Nur teilweise geprüft (Zeitlimit)</Badge>}
              </div>
              <div>Geprüft: {verify.result.checked} von {verify.result.total} Dateien</div>
              <div>SHA-256 bestätigt: {verify.result.sha_verified} · ohne Prüfsumme auf Hetzner (ältere Kopien): {verify.result.sha_unavailable}</div>
              <div>Fehlend: {verify.result.missing_count} · Größe abweichend: {verify.result.size_mismatch_count} · Prüfsumme abweichend: {verify.result.sha_mismatch_count}</div>
              {verify.result.missing.length > 0 && (
                <div className="max-h-40 overflow-auto rounded border p-2 font-mono text-xs">{verify.result.missing.map((m) => <div key={m}>{m}</div>)}</div>
              )}
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setVerify(null)}>Schließen</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!pwTarget} onOpenChange={(o) => !o && setPwTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Lock className="w-4 h-4" /> Sicherung verschlüsselt herunterladen</DialogTitle>
            <DialogDescription>
              Bestätigen Sie Ihr Kontopasswort und vergeben Sie ein starkes Verschlüsselungs-Passwort
              (min. 16 Zeichen, Groß-/Kleinbuchstaben, Ziffern, Sonderzeichen). Ohne dieses Passwort
              ist die Datei nicht wiederherstellbar.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Kontopasswort ({profile?.email})</Label>
              <Input type="password" autoComplete="current-password" value={accountPw} onChange={(e) => setAccountPw(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Verschlüsselungs-Passwort</Label>
              <Input type="password" autoComplete="new-password" value={encPw} onChange={(e) => setEncPw(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Verschlüsselungs-Passwort wiederholen</Label>
              <Input type="password" autoComplete="new-password" value={encPw2} onChange={(e) => setEncPw2(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPwTarget(null)}>Abbrechen</Button>
            <Button onClick={confirmDownload} disabled={!!downloadingId}>
              {downloadingId ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Verschlüsseln …</> : <><Download className="w-4 h-4 mr-2" /> Verschlüsselt herunterladen</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
