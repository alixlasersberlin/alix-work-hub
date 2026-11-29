import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { securityLampState } from "@/lib/securityControl";

/**
 * Ampel-Lampe im Header: grün = keine offenen kritischen/hohen Findings,
 * rot = Sicherheitsbedenken im System.
 */
export function SecurityStatusLamp() {
  const { data } = useQuery({
    queryKey: ["security-lamp"],
    staleTime: 60_000,
    refetchInterval: 120_000,
    queryFn: async () => {
      const access = await supabase.rpc('has_role', { check_role: 'Super Admin' });
      if (access.error || access.data !== true) return { allowed: false, count: 0, unknown: true };
      const { count, error } = await supabase
        .from("security_audit_findings")
        .select("id", { count: "exact", head: true })
        .eq("status", "open")
        .in("severity", ["critical", "high"]);
      if (error) return { allowed: true, count: 0, unknown: true };
      return { allowed: true, count: count ?? 0, unknown: false };
    },
  });

  const state = securityLampState(data);
  if (state === 'hidden') return null;
  const alert = state === 'alert';
  const label = state === 'unknown' ? 'Sicherheitsstatus nicht verfügbar' : alert
    ? `${data?.count} offene Sicherheits-Findings (kritisch/hoch)`
    : "Keine offenen kritischen oder hohen Sicherheitsereignisse";

  return (
    <Link
      to="/security-center/findings"
      title={label}
      aria-label={label}
      className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-accent transition-colors"
    >
      <span className="relative flex h-3 w-3">
        {alert && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-60" />
        )}
        <span
          className={
            "relative inline-flex h-3 w-3 rounded-full ring-2 " +
            (state === 'unknown' ? 'bg-muted ring-border' : alert
              ? "bg-destructive ring-destructive/30 shadow-[0_0_10px_hsl(var(--destructive))]"
              : "bg-success ring-success/30")
          }
        />
      </span>
    </Link>
  );
}

export default SecurityStatusLamp;
