// A locally editable mapping is not proof of the remote identity.
export function remoteMappingMatches(payload: unknown, hubId: string, target: string): boolean {
  if (!payload || typeof payload !== 'object' || !hubId || !target) return false;
  const p = payload as Record<string, unknown>;
  const rows = Array.isArray(payload) ? payload : Array.isArray(p.mappings) ? p.mappings : Array.isArray(p.results) ? p.results : null;
  if (!rows) return false;
  const matches = rows.filter((r: any) => r && String(r.hub_id ?? '') === hubId);
  return matches.length === 1 && String(matches[0].product_id ?? matches[0].remote_product_id ?? '') === target;
}
