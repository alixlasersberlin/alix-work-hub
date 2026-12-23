import { z } from 'npm:zod@3';
import { personalGreeting, validNamePart, type Salutation } from '../_shared/voice-connect/greeting.ts';

/** Freigabe zur Namensansprache am Telefon: je Kunde, dokumentiert, jederzeit widerrufbar, nie pauschal. */
export const GreetingActions = [
  z.object({ action: z.literal('greeting_consent_get'), customer_id: z.string().uuid() }),
  z.object({
    action: z.literal('greeting_consent_grant'), customer_id: z.string().uuid(),
    salutation: z.enum(['herr', 'frau']).nullable(), first_name: z.string().max(60), last_name: z.string().max(60),
    consent_note: z.string().trim().min(10).max(500),
  }),
  z.object({ action: z.literal('greeting_consent_revoke'), customer_id: z.string().uuid() }),
] as const;
export const GREETING_ACTION_NAMES = ['greeting_consent_get', 'greeting_consent_grant', 'greeting_consent_revoke'];
export const GRANT_ROLES = ['Super Admin', 'Admin'];

export type ConsentRow = {
  salutation: Salutation | null; first_name: string; last_name: string; consent_note: string;
  granted_at: string; granted_by: string; revoked_at: string | null; revoked_by: string | null; history: unknown[];
};
export type GreetingCtx = {
  userId: string; roles: string[];
  /** Aktiver interner Mitarbeiter des deutschen Mandanten. */
  internal: boolean;
  /** Kunde mit der eigenen Anmeldung des Aufrufers lesbar und Teil des deutschen Mandanten. */
  readable(customerId: string): Promise<boolean>;
  load(customerId: string): Promise<ConsentRow | null>;
  save(customerId: string, row: ConsentRow): Promise<void>;
  nowIso: string;
  reply(body: unknown, status?: number): Response;
};

function view(row: ConsentRow | null, canGrant: boolean) {
  const active = !!row && !row.revoked_at;
  return {
    active, can_grant: canGrant, can_revoke: active,
    salutation: row?.salutation ?? null, first_name: row?.first_name ?? '', last_name: row?.last_name ?? '',
    consent_note: row?.consent_note ?? '', granted_at: row?.granted_at ?? null, revoked_at: row?.revoked_at ?? null,
    greeting: active ? personalGreeting(row) : null,
  };
}

export async function handleGreeting(input: any, ctx: GreetingCtx): Promise<Response> {
  if (!ctx.internal) return ctx.reply({ error: 'Kein aktiver interner Mandantenzugang.' }, 403);
  if (!(await ctx.readable(input.customer_id))) return ctx.reply({ error: 'Kunde nicht zugänglich.' }, 404);
  const canGrant = ctx.roles.some((r) => GRANT_ROLES.includes(r));
  const current = await ctx.load(input.customer_id);
  if (input.action === 'greeting_consent_get') return ctx.reply(view(current, canGrant));
  const history = Array.isArray(current?.history) ? current!.history : [];

  if (input.action === 'greeting_consent_revoke') {
    // Ein Widerruf wird von jedem Mitarbeiter angenommen, der den Kunden betreut; er wirkt beim nächsten Anruf.
    if (!current || current.revoked_at) return ctx.reply(view(current, canGrant));
    const row = { ...current, revoked_at: ctx.nowIso, revoked_by: ctx.userId, history: [...history, { at: ctx.nowIso, by: ctx.userId, action: 'revoked' }] };
    await ctx.save(input.customer_id, row);
    return ctx.reply(view(row, canGrant));
  }

  if (!canGrant) return ctx.reply({ error: 'Die Freigabe zur Namensansprache dürfen nur Admin und Super Admin eintragen.' }, 403);
  const first = validNamePart(input.first_name);
  const last = validNamePart(input.last_name);
  if (!first || !last) return ctx.reply({ error: 'Bitte Vor- und Nachname der Person ohne Firma, Titel oder Sonderzeichen eintragen.' }, 400);
  const row: ConsentRow = {
    salutation: input.salutation, first_name: first, last_name: last, consent_note: input.consent_note.trim(),
    granted_at: ctx.nowIso, granted_by: ctx.userId, revoked_at: null, revoked_by: null,
    history: [...history, { at: ctx.nowIso, by: ctx.userId, action: 'granted' }],
  };
  await ctx.save(input.customer_id, row);
  return ctx.reply(view(row, canGrant));
}
