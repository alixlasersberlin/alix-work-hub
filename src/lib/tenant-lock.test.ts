import { describe, expect, it } from 'vitest';
import { isTenantLocked, tenantCreationBlock, tenantLabel, TENANT_LOCK_MESSAGE } from './tenant-lock';

describe('Mandantensperre Alix Austria', () => {
  it('sperrt Austria, auch wenn nur der Kunde zu Austria gehört', () => {
    expect(isTenantLocked('zoho_eu_2')).toBe(true);
    expect(isTenantLocked('internal', 'zoho_eu_2')).toBe(true);
    expect(tenantCreationBlock(true, 'internal', 'zoho_eu_2')).toBe(TENANT_LOCK_MESSAGE);
  });
  it('lässt Alix Deutschland offen', () => {
    expect(isTenantLocked('zoho_eu_1', 'internal', 'manual', null, undefined)).toBe(false);
    expect(tenantLabel('zoho_eu_1')).toBe('Alix Deutschland');
  });
  it('verlangt die ausdrückliche Bestätigung des Mandanten', () => {
    expect(tenantCreationBlock(false, 'zoho_eu_1')).toBe('Bitte zuerst den Mandanten bestätigen.');
    expect(tenantCreationBlock(true, 'zoho_eu_1')).toBeNull();
  });
});
