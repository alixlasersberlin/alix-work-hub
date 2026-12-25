import { z } from "npm:zod@3";

export const PREMIUM_CONTRACT = "alix-premium-consultation/1";
export const PRIVACY_URL = "https://alix-lasers.de/datenschutz";
const LegacyBody = z.object({
  interests: z.array(z.string()).default([]),
  additional_interests: z.array(z.string()).default([]),
  delivery_preference: z.string().max(400).optional().nullable(),
  first_name: z.string().trim().max(80).optional().nullable().default(""),
  last_name: z.string().trim().min(1).max(80),
  company: z.string().trim().max(160).optional().nullable(),
  country_code: z.string().trim().max(8).optional().nullable(),
  phone: z.string().trim().min(3).max(40),
  email: z.string().trim().email().max(160),
  consultation_type: z.string().max(400).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  consent_data: z.literal(true),
  consent_contact: z.literal(true),
  service_rating: z.number().int().min(0).max(5).optional().nullable(),
  source: z.string().max(80).default("alixwork_wizard"),
  turnstile_token: z.string().min(1).optional().nullable(),
});



const PremiumBody = LegacyBody.extend({
  request_contract: z.literal(PREMIUM_CONTRACT),
  request_purpose: z.literal("requested_consultation"),
  source: z.literal("ALIX Premium Beratung"),
  interests: z.array(z.enum(['Haarentfernung', 'Haut & Anti Aging', 'Körper & Abnehmen', 'Tattoo & Pigment', 'Alix Beauty Geräte', 'Luxme Germany'])).min(1).max(6).refine((v) => new Set(v).size === v.length, 'duplicate category'),
  delivery_preference: z.string().trim().min(1).max(400),
  consultation_type: z.string().trim().min(1).max(400),
  first_name: z.string().trim().max(100).optional().nullable().default(""),
  last_name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(255),
  country_code: z.string().regex(/^\+\d{1,4}$/),
  request_message: z.string().max(2000),
  consent_data: z.null(),
  consent_contact: z.null(),
  turnstile_token: z.string().trim().min(1),
});
export const Body = z.union([
  PremiumBody,
  LegacyBody.extend({ request_contract: z.undefined(), request_purpose: z.undefined() }),
]);
export type WizardInput = z.infer<typeof Body>;
export function isPremium(input: WizardInput): input is z.infer<typeof PremiumBody> {
  return input.request_contract === PREMIUM_CONTRACT;
}
export function requestMetadata(input: WizardInput) {
  if (!isPremium(input)) return {};
  return { consultation_request: {
    contract: PREMIUM_CONTRACT, purpose: "requested_consultation", requested: true,
    contact_methods: input.consultation_type.split(",").map((v) => v.trim()).filter(Boolean),
    privacy_notice_url: PRIVACY_URL, marketing_consent: false,
  } };
}
// Premium is fail-closed; legacy forms retain their existing verification behavior.
export async function verifyPremiumTurnstile(token: string, secret: string | undefined, ip: string, fetcher: typeof fetch = fetch) {
  if (!secret || !token) return false;
  try {
    const form = new FormData();
    form.append("secret", secret); form.append("response", token); form.append("remoteip", ip);
    const response = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const result = await response.json();
    return response.ok && result.success === true;
  } catch { return false; }
}
