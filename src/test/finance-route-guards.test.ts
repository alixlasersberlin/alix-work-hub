import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** Zugang zur Rechnungsansicht: Die Routen müssen hinter der Anmeldung mit Buchhaltungsrollen bleiben. */
const app = readFileSync('src/App.tsx', 'utf8');
const route = (path: string) => app.split('\n').find((l) => l.includes(`path="${path}"`)) ?? '';

describe('Zugang zur Rechnungsansicht und zu Offene Posten', () => {
  it.each(['/finance/rechnungen', '/finance/vermietung', '/finance/offene-posten'])('%s verlangt eine Buchhaltungsrolle', (path) => {
    expect(route(path)).toContain('<ProtectedRoute requiredRoles={FINANCE_ROLES}>');
  });
  it('Buchhaltungsrollen enthalten keine allgemeine oder lesende Rolle', () => {
    const roles = /const FINANCE_ROLES = \[([^\]]*)\]/.exec(app)?.[1] ?? '';
    expect(roles.split(',').map((r) => r.trim().replace(/'/g, '')).sort()).toEqual(['Admin', 'Buchhaltung Admin', 'Buchhaltung CH', 'Buchhaltung EU', 'Super Admin']);
  });
  it('ohne Anmeldung leitet die Schutzroute zur Anmeldung, ohne passende Rolle wird der Zugriff verweigert', () => {
    const guard = app.slice(app.indexOf('function ProtectedRoute('), app.indexOf('function MfaGate('));
    expect(guard).toContain("if (!user) return <Navigate to=\"/alix-control\" replace />;");
    expect(guard).toContain('if (requiredRoles && !requiredRoles.some(r => roles.includes(r)) && !emailAllowed && !personalOfferAccess) return <AccessDenied />;');
  });
});
