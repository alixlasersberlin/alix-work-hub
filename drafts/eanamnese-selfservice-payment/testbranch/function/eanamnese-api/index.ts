// @ts-nocheck
// ERZEUGTE DATEI – nicht von Hand ändern. Quelle: drafts/eanamnese-selfservice-payment (testbranch/build.sh).
// NUR für den Supabase-Testbranch uyxxbimnwujctqdjjneg, Funktionsname eanamnese-api, verify_jwt = false.
// Außerhalb dieses Testbranchs antwortet jede Route 503 TESTBRANCH_GUARD; kein Mailanbieter, kein Stripe.
// testbranch/entry.ts
import { createClient as createClient2 } from "npm:@supabase/supabase-js@2";

// src/edge.ts
import { createClient } from "npm:@supabase/supabase-js@2";

// src/schedule.ts
var FREE_MONTHS = 3;
var FIRST_TERM_PAID_MONTHS = 12;
var RENEWAL_MONTHS = 12;
var NOTICE_MONTHS = 3;
var DISCOUNTED_PERIODS = 12;
var pad = (n) => String(n).padStart(2, "0");
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = /* @__PURE__ */ new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
var addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function addMonths(anchor, n) {
  const [y, m, d] = anchor.split("-").map(Number);
  const index = y * 12 + (m - 1) + n;
  const year = Math.floor(index / 12), month = index - year * 12;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(d, daysInMonth))}`;
}
function berlinDate(iso) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(iso));
}
var freeMonths = (mode) => mode === "free_start" ? FREE_MONTHS : 0;
function cancelBy(contractStart, months) {
  const anchored = addDays(addMonths(contractStart, months - NOTICE_MONTHS), -1);
  const fromLastDay = addMonths(addDays(addMonths(contractStart, months), -1), -NOTICE_MONTHS);
  return anchored > fromLastDay ? anchored : fromLastDay;
}
function contractTerms(mode, contractStart) {
  const offset = freeMonths(mode);
  return {
    first_paid_day: addMonths(contractStart, offset),
    /** exklusiv: erster Tag nach der Erstlaufzeit (12 bzw. 15 Vertragsmonate). */
    min_term_end: addMonths(contractStart, offset + FIRST_TERM_PAID_MONTHS),
    /** inklusiv: letzter Tag, an dem die Kündigung zum Ende der Erstlaufzeit zugehen kann (siehe cancelBy). */
    cancel_by: cancelBy(contractStart, offset + FIRST_TERM_PAID_MONTHS),
    discounted_paid_periods: mode === "direct" ? DISCOUNTED_PERIODS : 0,
    free_months: offset
  };
}
function paidPeriod(mode, contractStart, k) {
  const offset = freeMonths(mode);
  return {
    index: k,
    installment_no: k + 1,
    period_start: addMonths(contractStart, offset + k),
    period_end: addMonths(contractStart, offset + k + 1)
  };
}
function paidIndexOf(mode, contractStart, periodStart) {
  for (let k = 0; k < 1200; k++) {
    const start = paidPeriod(mode, contractStart, k).period_start;
    if (start === periodStart) return k;
    if (start > periodStart) return null;
  }
  return null;
}
function dueIndex(mode, contractStart, today) {
  let k = -1;
  while (k < 1200 && paidPeriod(mode, contractStart, k + 1).period_start <= today) k++;
  return k;
}
function noticeDeadline(mode, contractStart, endDate) {
  const first = freeMonths(mode) + FIRST_TERM_PAID_MONTHS;
  for (let j = 0; j < 100; j++) {
    const months = first + j * RENEWAL_MONTHS;
    const boundary = addMonths(contractStart, months);
    if (boundary === endDate) return cancelBy(contractStart, months);
    if (boundary > endDate) return null;
  }
  return null;
}

// ../../supabase/functions/eanamnese-api/tariffs.ts
var TARIFFS = {
  booking: {
    code: "booking",
    sku: "EA-TERM-PLUS",
    name: "Online Terminplaner Studio Plus",
    net_minor: 1995,
    tax_minor: 379,
    gross_minor: 2374,
    modules: [
      "booking"
    ]
  },
  anamnesis: {
    code: "anamnesis",
    sku: "EA-ANAM-PLUS",
    name: "eAnamnese Plus",
    net_minor: 1995,
    tax_minor: 379,
    gross_minor: 2374,
    modules: [
      "anamnesis"
    ]
  },
  "booking-anamnesis": {
    code: "booking-anamnesis",
    sku: "EA-PRO",
    name: "PRO Paket \u2013 Online Terminplaner Studio & eAnamnese Plus",
    net_minor: 2995,
    tax_minor: 569,
    gross_minor: 3564,
    modules: [
      "booking",
      "anamnesis"
    ]
  }
};

// src/pricing.ts
var DISCOUNT_BASIS_POINTS = 500;
var VAT_BASIS_POINTS = 1900;
var roundDiv = (a, b) => Math.floor((2 * a + b) / (2 * b));
var tariffOf = (code) => Object.hasOwn(TARIFFS, code) ? TARIFFS[code] : null;
function periodPrice(code, mode, k) {
  const t = tariffOf(code);
  if (!t || !Number.isInteger(k) || k < 0) return null;
  const discounted = mode === "direct" && k < DISCOUNTED_PERIODS;
  const net = discounted ? roundDiv(t.net_minor * (1e4 - DISCOUNT_BASIS_POINTS), 1e4) : t.net_minor;
  const tax = roundDiv(net * VAT_BASIS_POINTS, 1e4);
  return {
    tariff_code: t.code,
    sku: t.sku,
    name: t.name,
    installment_no: k + 1,
    discounted,
    list_net_minor: t.net_minor,
    discount_net_minor: t.net_minor - net,
    net_minor: net,
    tax_minor: tax,
    gross_minor: net + tax
  };
}

// ../../supabase/functions/_shared/invoice-document-rules.ts
var CONFIRMED_INVOICE_COMPANY = {
  name: "Alix Lasers GmbH",
  street: "Zeppelinstra\xDFe 3",
  city: "12529 Sch\xF6nefeld",
  country: "Deutschland",
  registeredOffice: "Sch\xF6nefeld",
  court: "Amtsgericht Charlottenburg",
  register: "HRB 245388",
  director: "Tran Thi Thuy Huong"
};

// src/issuer.ts
var ISSUERS = {
  ALIX: {
    ...CONFIRMED_INVOICE_COMPANY,
    code: "ALIX",
    street: "Zeppelinstra\xDFe 3",
    city: "12529 Sch\xF6nefeld-Waltersdorf",
    country: "Deutschland",
    court: "Amtsgericht Berlin-Charlottenburg",
    register: "HRB 245388",
    vatId: "DE321691012",
    phone: "+49 30 577 127 45",
    fax: "+49 30 577 127 46",
    email: "help@alix-operation.de",
    signoff: "Alix Lasers Finance",
    tenantCode: "DE",
    invoiceSource: "internal",
    documents: {
      terms_version: "EA-B2B-2026-12-26-V1.0",
      payment_authorization_version: "EA-KARTE-2026-12-26-V1.0"
    },
    letterhead: true
  },
  MM: {
    code: "MM",
    name: "Medi Metropole GmbH",
    street: "Lilienthalstra\xDFe 4",
    city: "12529 Sch\xF6nefeld-Waltersdorf",
    country: "Deutschland",
    court: "Amtsgericht Charlottenburg",
    register: "HRB 239565 B",
    vatId: "DE353962891",
    phone: "+49 30 577 127 42",
    fax: null,
    email: "support@medi-metropole.de",
    director: "Huong Tran",
    directorTitle: "Gesch\xE4ftsf\xFChrung",
    signoff: "Medi Metropole GmbH",
    tenantCode: "MM",
    invoiceSource: "mm_internal",
    documents: {
      terms_version: "EA-MM-B2B-2026-12-26-V1.0",
      payment_authorization_version: "EA-MM-KARTE-2026-12-26-V1.0"
    },
    letterhead: false
  }
};
var NEW_CONTRACT_ISSUER = "MM";
var LEGACY_ISSUER = "ALIX";
var issuerOf = (code) => code === void 0 || code === null ? ISSUERS[LEGACY_ISSUER] : Object.hasOwn(ISSUERS, code) ? ISSUERS[code] : null;
var mailSender = (i) => ({
  from: `${i.name} <${i.email}>`,
  reply_to: i.email
});
var SELF_SERVICE_ISSUER = ISSUERS.ALIX;
var SELF_SERVICE_MAIL_SENDER = mailSender(ISSUERS.ALIX);

// src/wire.ts
var VERSION = "ea-selfservice-v1";
var WINDOW_SECONDS = 300;
var MAX_BODY_BYTES = 16 * 1024;
var BASE = "/functions/v1/eanamnese-api/v1/selfservice";
var EA_BASE = "/functions/v1/selfservice-alixwork-collect";
var PATHS = {
  contracts: `${BASE}/contracts`,
  payments: `${BASE}/payments`,
  cancellations: `${BASE}/cancellations`,
  preflights: `${BASE}/preflights`,
  authorizations: `${BASE}/payment-authorizations`,
  collections: `${EA_BASE}/payment-collections`
};
var collectionStatusPath = (collectionId2) => `${PATHS.collections}/${encodeURIComponent(collectionId2)}`;
var KEYS = {
  "ss-in-sandbox-v1": {
    env: "sandbox",
    direction: "inbound",
    secret: "EANAMNESE_SS_IN_SANDBOX_HMAC_SECRET"
  },
  "ss-in-production-v1": {
    env: "production",
    direction: "inbound",
    secret: "EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET"
  },
  "ss-out-sandbox-v1": {
    env: "sandbox",
    direction: "outbound",
    secret: "EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET"
  },
  "ss-out-production-v1": {
    env: "production",
    direction: "outbound",
    secret: "EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET"
  }
};
var hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
async function sha256Hex(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {
    name: "HMAC",
    hash: "SHA-256"
  }, false, [
    "sign"
  ]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
async function sign(secret, p) {
  const message = [
    VERSION,
    p.keyId,
    p.method.toUpperCase(),
    p.origin,
    p.path,
    p.timestamp,
    p.nonce,
    p.eventId,
    await sha256Hex(p.body)
  ].join("\n");
  return `v1=${await hmacHex(secret, message)}`;
}
async function signedHeaders(secret, p) {
  return {
    "Content-Type": "application/json",
    "X-EA-SS-Version": VERSION,
    "X-EA-SS-Key-Id": p.keyId,
    "X-EA-SS-Timestamp": p.timestamp,
    "X-EA-SS-Nonce": p.nonce,
    "X-EA-SS-Signature": await sign(secret, p),
    "Idempotency-Key": p.eventId
  };
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function authenticate(input) {
  const deny = (code = "UNAUTHORIZED", status = 401) => ({
    ok: false,
    status,
    code
  });
  if (input.headers.get("x-ea-ss-version") !== VERSION) return deny("VERSION_UNSUPPORTED", 400);
  const keyId = input.headers.get("x-ea-ss-key-id") ?? "";
  if (!Object.hasOwn(KEYS, keyId) || KEYS[keyId].direction !== input.direction) return deny();
  const key = KEYS[keyId];
  const secret = input.secret(key.secret);
  if (!secret || secret.length < 32) return deny("NOT_CONFIGURED", 503);
  if (Object.entries(KEYS).some(([id2, k]) => id2 !== keyId && input.secret(k.secret) === secret)) return deny("NOT_CONFIGURED", 503);
  const timestamp = input.headers.get("x-ea-ss-timestamp") ?? "";
  const nonce = input.headers.get("x-ea-ss-nonce") ?? "";
  const signature = input.headers.get("x-ea-ss-signature") ?? "";
  const eventId = input.headers.get("idempotency-key") ?? "";
  if (!/^\d{9,11}$/.test(timestamp) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nonce) || !/^v1=[0-9a-f]{64}$/.test(signature) || eventId.length > 100) return deny();
  const expected = await sign(secret, {
    keyId,
    method: input.method,
    origin: input.origin,
    path: input.path,
    timestamp,
    nonce,
    eventId,
    body: input.body
  });
  if (!equal(expected, signature)) return deny();
  if (Math.abs(input.now - Number(timestamp)) > WINDOW_SECONDS) return deny("SIGNATURE_EXPIRED");
  let fresh;
  try {
    fresh = await input.claimNonce(keyId, nonce);
  } catch {
    return deny("TEMPORARILY_UNAVAILABLE", 503);
  }
  if (!fresh) return deny("REPLAY_REJECTED");
  return {
    ok: true,
    keyId,
    env: key.env,
    eventId
  };
}
var ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
var PAYMENT_INTENT = /^pi_[A-Za-z0-9_]{8,96}$/;
var HEALTH_KEYS = /patient|anamnes|diagnos|health|gesund|medi[ck]|befund|allerg|birth|geburt|symptom|therap|behandl|krank|treatment/i;
var text = (max) => (v) => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v);
var id = (v) => typeof v === "string" && ID.test(v);
var orderId = (v) => id(v) && v.length <= 64;
var cents = (v) => Number.isInteger(v) && v >= 0 && v <= 1e7;
var oneOf = (...values) => (v) => values.includes(v);
var nullable = (check2) => (v) => v === null || check2(v);
var instant = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) && !Number.isNaN(Date.parse(v));
function check(raw, shape, path, out) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    out.fields.push(path || "$");
    return;
  }
  const obj = raw;
  for (const k of Object.keys(obj)) if (!Object.hasOwn(shape, k)) {
    if (HEALTH_KEYS.test(k)) out.forbidden = true;
    else out.fields.push(path ? `${path}.*` : "*");
  }
  for (const [k, rule] of Object.entries(shape)) {
    const p = path ? `${path}.${k}` : k, v = obj[k];
    if (typeof rule === "function") {
      if (!rule(v)) out.fields.push(p);
      continue;
    }
    if ("nullable" in rule && Object.keys(rule).length === 1 && typeof rule.nullable === "object") {
      if (v !== null) check(v, rule.nullable, p, out);
      continue;
    }
    if ("optional" in rule && Object.keys(rule).length === 1 && typeof rule.optional === "object") {
      if (v !== void 0 && v !== null) check(v, rule.optional, p, out);
      continue;
    }
    check(v, rule, p, out);
  }
}
function parse(raw, shape) {
  const out = {
    fields: [],
    forbidden: false
  };
  check(raw, shape, "", out);
  if (out.forbidden) return {
    ok: false,
    code: "FORBIDDEN_DATA",
    fields: []
  };
  if (out.fields.length) return {
    ok: false,
    code: "INVALID_INPUT",
    fields: [
      ...new Set(out.fields)
    ]
  };
  return {
    ok: true,
    data: raw
  };
}
var amounts = {
  net_minor: cents,
  tax_minor: cents,
  gross_minor: cents
};
var DOCUMENTS = {
  ...ISSUERS[NEW_CONTRACT_ISSUER].documents
};
var LEGACY_DOCUMENTS = {
  ...ISSUERS.ALIX.documents
};
var issuerCode = (v) => v === void 0 || typeof v === "string" && /^[A-Z]{2,8}$/.test(v);
var billingParty = {
  company_name: text(200),
  street: text(200),
  postal_code: text(12),
  city: text(100),
  country: (v) => typeof v === "string" && /^[A-Z]{2}$/.test(v),
  vat_id: nullable(text(20)),
  invoice_email: (v) => typeof v === "string" && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  alixwork_customer_number: nullable(text(64)),
  company_verified: (v) => typeof v === "boolean"
};
function parseContractEvent(raw) {
  return parse(raw, {
    version: oneOf(VERSION),
    event_type: oneOf("contract.accepted"),
    event_id: id,
    order_id: orderId,
    studio_id: id,
    service_channel: oneOf("selfservice"),
    tariff_code: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,49}$/.test(v),
    checkout_mode: oneOf("direct", "free_start"),
    status: oneOf("active"),
    contract_start: validDate,
    first_paid_day: validDate,
    min_term_end: validDate,
    cancel_by: validDate,
    discounted_paid_periods: oneOf(0, 12),
    currency: oneOf("EUR"),
    list_net_minor: cents,
    regular: amounts,
    first_paid_period: {
      ...amounts,
      period_start: validDate,
      period_end: validDate
    },
    payment: {
      nullable: {
        payment_intent_id: (v) => typeof v === "string" && PAYMENT_INTENT.test(v),
        status: oneOf("succeeded"),
        amount_minor: cents,
        paid_at: instant
      }
    },
    billing_party: billingParty,
    accepted_at: instant,
    issuer_code: issuerCode,
    documents: {
      optional: {
        terms_version: text(64),
        payment_authorization_version: text(64),
        accepted_at: instant
      }
    }
  });
}
var PAYMENT_RESULTS = [
  "succeeded",
  "failed",
  "requires_action",
  "uncertain",
  "refunded",
  "disputed",
  "dispute_won",
  "dispute_lost"
];
var NOT_CREATED = "not_created";
var actionLink = {
  url: (v) => typeof v === "string" && v.length <= 1024 && /^https:\/\/[^\s]+$/.test(v),
  expires_at: instant
};
function parsePaymentEvent(raw) {
  const parsed = parse(raw, {
    version: oneOf(VERSION),
    event_type: oneOf("payment.result"),
    event_id: id,
    order_id: orderId,
    period_start: validDate,
    period_end: validDate,
    collection_id: nullable(id),
    invoice_id: nullable((v) => typeof v === "string" && /^[0-9a-f-]{8,64}$/i.test(v)),
    payment_intent_id: nullable((v) => typeof v === "string" && PAYMENT_INTENT.test(v)),
    result: oneOf(...PAYMENT_RESULTS),
    amount_minor: cents,
    currency: oneOf("EUR"),
    occurred_at: instant,
    failure_code: nullable((v) => typeof v === "string" && /^[a-z0-9_]{1,64}$/.test(v)),
    action: {
      optional: actionLink
    },
    customer_action: {
      optional: actionLink
    }
  });
  if (!parsed.ok) return parsed;
  {
    const d = parsed.data;
    if (d.action && d.customer_action && (d.action.url !== d.customer_action.url || d.action.expires_at !== d.customer_action.expires_at)) return {
      ok: false,
      code: "INVALID_INPUT",
      fields: [
        "action"
      ]
    };
    if (!d.action && d.customer_action) parsed.data = {
      ...d,
      action: d.customer_action
    };
  }
  const p = parsed.data, notCreated = p.result === "failed" && p.failure_code === NOT_CREATED;
  if (p.payment_intent_id === null && !notCreated && p.result !== "uncertain") return {
    ok: false,
    code: "INVALID_INPUT",
    fields: [
      "payment_intent_id"
    ]
  };
  if (p.action && p.result !== "requires_action") return {
    ok: false,
    code: "INVALID_INPUT",
    fields: [
      "action"
    ]
  };
  if (p.failure_code === NOT_CREATED && (p.payment_intent_id !== null || p.result !== "failed")) return {
    ok: false,
    code: "INVALID_INPUT",
    fields: [
      "failure_code"
    ]
  };
  return parsed;
}
function parsePreflightRequest(raw) {
  return parse(raw, {
    version: oneOf(VERSION),
    event_type: oneOf("customer.preflight"),
    event_id: id,
    studio_id: id,
    tariff_code: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,49}$/.test(v),
    checkout_mode: oneOf("direct", "free_start"),
    billing_party: billingParty,
    issuer_code: issuerCode,
    verification: {
      optional: {
        email: {
          method: oneOf("otp", "magic_link"),
          address: billingParty.invoice_email,
          verified_at: instant
        },
        company: {
          method: oneOf("vies", "commercial_register", "trade_license", "manual"),
          reference: text(120),
          verified_at: instant
        }
      }
    }
  });
}
function parseRevocationEvent(raw) {
  return parse(raw, {
    version: oneOf(VERSION),
    event_type: oneOf("payment_authorization.revoked"),
    event_id: id,
    order_id: orderId,
    revoked_at: instant
  });
}
function parseCancellationEvent(raw) {
  return parse(raw, {
    version: oneOf(VERSION),
    event_type: oneOf("contract.cancelled"),
    event_id: id,
    order_id: orderId,
    end_date: validDate,
    received_on: validDate
  });
}
var collectionId = (orderId2, periodStart) => `col:${orderId2}:${periodStart}`;
var ApiError = class extends Error {
  status;
  code;
  fields;
  retryable;
  constructor(status, code, fields = [], retryable = false) {
    super(code), this.status = status, this.code = code, this.fields = fields, this.retryable = retryable;
  }
};

// src/core.ts
var fail = (status, code, fields = []) => {
  throw new ApiError(status, code, fields);
};
var DAY = 864e5;
var EMAIL_PROOF_MAX_DAYS = 30;
var COMPANY_PROOF_MAX_DAYS = 365;
var ACTION_LINK_MAX_HOURS = 168;
async function evaluateVerification(deps, party, v) {
  const now = (deps.now?.() ?? /* @__PURE__ */ new Date()).getTime();
  const age = (iso) => now - Date.parse(iso);
  const fresh = (iso, days) => age(iso) >= -3e5 && age(iso) <= days * DAY;
  const email = !v ? "missing" : v.email.address.trim().toLowerCase() !== party.invoice_email.trim().toLowerCase() ? "mismatch" : !fresh(v.email.verified_at, EMAIL_PROOF_MAX_DAYS) ? "stale" : "verified";
  let company;
  if (!v || !party.company_verified) company = "missing";
  else if (!fresh(v.company.verified_at, COMPANY_PROOF_MAX_DAYS)) company = "stale";
  else if (v.company.method === "vies" && !party.vat_id) company = "unconfirmed";
  else if (v.company.reference.trim().length < 4) company = "unconfirmed";
  else if (party.vat_id) {
    let r;
    try {
      r = deps.verify ? await deps.verify.vat(party.vat_id) : "unavailable";
    } catch {
      r = "unavailable";
    }
    company = r === "valid" ? "verified" : r;
  } else company = "verified";
  return {
    email,
    company
  };
}
function issuerProblems(p) {
  const f = [], docs = ISSUERS[NEW_CONTRACT_ISSUER].documents;
  if (p.issuer_code !== NEW_CONTRACT_ISSUER) f.push("issuer_code");
  if (!p.documents || p.documents.terms_version !== docs.terms_version || p.documents.payment_authorization_version !== docs.payment_authorization_version) f.push("documents");
  return f;
}
function contractProblems(p) {
  const f = [];
  const tariff = tariffOf(p.tariff_code);
  if (!tariff) return [
    "tariff_code"
  ];
  const terms = contractTerms(p.checkout_mode, p.contract_start);
  if (p.first_paid_day !== terms.first_paid_day) f.push("first_paid_day");
  if (p.min_term_end !== terms.min_term_end) f.push("min_term_end");
  if (p.cancel_by !== terms.cancel_by) f.push("cancel_by");
  if (p.discounted_paid_periods !== terms.discounted_paid_periods) f.push("discounted_paid_periods");
  if (p.list_net_minor !== tariff.net_minor) f.push("list_net_minor");
  if (p.documents && Date.parse(p.documents.accepted_at) > Date.parse(p.accepted_at)) f.push("documents");
  const regular = periodPrice(p.tariff_code, "free_start", 0);
  if (p.regular.net_minor !== regular.net_minor || p.regular.tax_minor !== regular.tax_minor || p.regular.gross_minor !== regular.gross_minor) f.push("regular");
  const first = periodPrice(p.tariff_code, p.checkout_mode, 0), period = paidPeriod(p.checkout_mode, p.contract_start, 0);
  const fp = p.first_paid_period;
  if (fp.period_start !== period.period_start || fp.period_end !== period.period_end || fp.net_minor !== first.net_minor || fp.tax_minor !== first.tax_minor || fp.gross_minor !== first.gross_minor) f.push("first_paid_period");
  if (p.checkout_mode === "direct") {
    if (!p.payment || p.payment.amount_minor !== first.gross_minor || berlinDate(p.payment.paid_at) !== p.contract_start) f.push("payment");
  } else if (p.payment !== null) f.push("payment");
  if (berlinDate(p.accepted_at) !== p.contract_start) f.push("accepted_at");
  return f;
}
async function deliver(deps, invoiceId) {
  if (!await deps.store.reserveMail(invoiceId)) return "already";
  let state;
  try {
    state = await deps.out.sendInvoiceMail(invoiceId);
  } catch {
    state = "uncertain";
  }
  await deps.store.finishMail(invoiceId, state);
  return state;
}
async function requestCollection(deps, c, p) {
  const reserved = await deps.store.reserveCollection(c.order_id, p.period_start);
  if (reserved !== "reserved") return p.collection;
  const id2 = collectionId(c.order_id, p.period_start);
  const req = {
    version: VERSION,
    event_type: "payment.collection_requested",
    event_id: id2,
    collection_id: id2,
    order_id: c.order_id,
    studio_id: c.studio_id,
    invoice_id: p.invoice_id,
    invoice_number: p.number,
    installment_no: p.installment_no,
    period_start: p.period_start,
    period_end: p.period_end,
    net_minor: p.price.net_minor,
    tax_minor: p.price.tax_minor,
    gross_minor: p.price.gross_minor,
    currency: "EUR"
  };
  let state;
  try {
    state = await deps.out.sendCollection(req);
  } catch {
    state = "uncertain";
  }
  await deps.store.finishCollection(c.order_id, p.period_start, state);
  return state;
}
async function processContract(deps, orderId2, today, dryRun) {
  const item = {
    order_id: orderId2,
    result: "skipped"
  };
  const s = await deps.store.settings();
  const c = await deps.store.getContract(orderId2);
  if (!c) return {
    ...item,
    reason: "CONTRACT_NOT_FOUND"
  };
  if (c.customer.state !== "matched") return {
    ...item,
    result: "blocked",
    reason: c.customer.reason
  };
  const k = dueIndex(c.checkout_mode, c.contract_start, today);
  if (k < 0) return {
    ...item,
    result: "not_due",
    reason: c.checkout_mode === "free_start" ? "FREE_PERIOD" : "BEFORE_CONTRACT_START"
  };
  const existing = await deps.store.periods(orderId2);
  const have = new Set(existing.map((p) => p.period_start));
  const missing = [];
  for (let i = 0; i <= k; i++) {
    const start = paidPeriod(c.checkout_mode, c.contract_start, i).period_start;
    if (!have.has(start) && !(c.end_date && start >= c.end_date)) missing.push(i);
  }
  if (missing.length > 1) {
    if (!dryRun) await deps.store.flag(orderId2, "BACKLOG_REVIEW").catch(() => {
    });
    return {
      ...item,
      result: "blocked",
      reason: "BACKLOG_REVIEW"
    };
  }
  let held = null;
  if (missing.length === 1) {
    const span = paidPeriod(c.checkout_mode, c.contract_start, missing[0]);
    const price = periodPrice(c.tariff_code, c.checkout_mode, missing[0]);
    Object.assign(item, {
      period_start: span.period_start,
      gross_minor: price.gross_minor
    });
    const prepaid = await deps.store.hasParkedPayment(orderId2, span.period_start);
    if (!prepaid && !s.collection_enabled) return {
      ...item,
      result: "blocked",
      reason: "COLLECTION_SWITCH_OFF"
    };
    const unresolved = !prepaid && (c.collection_hold ? "CONTRACT_HOLD" : existing.some((p) => p.payment !== "paid") ? "PREDECESSOR_UNRESOLVED" : null);
    if (dryRun) return unresolved ? {
      ...item,
      result: "blocked",
      reason: unresolved
    } : {
      ...item,
      result: "would_create"
    };
    const issued = await deps.store.issue({
      order_id: orderId2,
      period_start: span.period_start,
      today,
      expected_gross_minor: price.gross_minor
    });
    if (issued.outcome === "blocked") {
      if (issued.reason !== "PREDECESSOR_UNRESOLVED" && issued.reason !== "CONTRACT_HOLD") return {
        ...item,
        result: "blocked",
        reason: issued.reason ?? null
      };
      held = issued.reason;
    }
    item.result = issued.outcome;
  } else item.result = existing.length ? "existing" : "ended";
  if (dryRun) return item;
  const all = (await deps.store.periods(orderId2)).sort((x, y) => x.period_start < y.period_start ? -1 : 1);
  for (const period of all) {
    let delivery = period.delivery, collection = period.collection;
    if (period.delivery === "not_sent" || period.delivery === "failed") {
      const d = await deliver(deps, period.invoice_id);
      if (d !== "already") delivery = d;
    }
    if (period.payment === "open" && s.collection_enabled) {
      if (period.collection === "not_requested") collection = await requestCollection(deps, c, period);
      else if (period.collection === "requested" || period.collection === "uncertain") {
        const known = await deps.out.collectionStatus(collectionId(orderId2, period.period_start)).catch(() => "unreachable");
        if (known === "accepted") {
          await deps.store.finishCollection(orderId2, period.period_start, "accepted");
          collection = "accepted";
        } else if (known === "unknown") {
          await deps.store.finishCollection(orderId2, period.period_start, "hold");
          collection = "hold";
        }
      }
    }
    Object.assign(item, {
      period_start: period.period_start,
      number: period.number,
      gross_minor: period.price.gross_minor,
      payment: period.payment,
      collection,
      delivery
    });
  }
  if (held) Object.assign(item, {
    result: "blocked",
    reason: held
  });
  return item;
}
async function selfserviceRun(deps, today, dryRun) {
  const out = {
    ok: true,
    date: today,
    dry_run: dryRun,
    skipped: null,
    created: 0,
    items: []
  };
  if (!(await deps.store.settings()).enabled) return {
    ...out,
    skipped: "SELFSERVICE_SWITCH_OFF"
  };
  const ids = /* @__PURE__ */ new Set();
  for (let offset = 0; ; offset += 200) {
    const page = await deps.store.contractIds(offset, 200);
    for (const id2 of page) ids.add(id2);
    if (page.length < 200) break;
  }
  for (const id2 of ids) {
    let item;
    try {
      item = await processContract(deps, id2, today, dryRun);
    } catch {
      item = {
        order_id: id2,
        result: "error",
        reason: "PROCESSING_FAILED"
      };
    }
    if (item.result === "created") out.created++;
    out.items.push(item);
  }
  return out;
}
async function preflight(deps, p) {
  if (!(await deps.store.settings()).enabled) fail(403, "ENVIRONMENT_DISABLED");
  if (p.issuer_code !== NEW_CONTRACT_ISSUER) fail(422, "ISSUER_MISMATCH", [
    "issuer_code"
  ]);
  if (!tariffOf(p.tariff_code)) fail(422, "CONTRACT_TERMS_MISMATCH", [
    "tariff_code"
  ]);
  const checks = await evaluateVerification(deps, p.billing_party, p.verification);
  const r = await deps.store.resolveCustomer({
    event_id: p.event_id,
    studio_id: p.studio_id,
    party: p.billing_party,
    checks,
    issuer: NEW_CONTRACT_ISSUER
  });
  if (r.outcome === "disabled") fail(403, "ENVIRONMENT_DISABLED");
  if (r.outcome === "issuer_rejected") fail(422, "ISSUER_MISMATCH", [
    "issuer_code"
  ]);
  if (r.outcome === "issuer_not_configured") fail(403, "ISSUER_NOT_CONFIGURED", [
    "issuer_code"
  ]);
  if (r.outcome === "idempotency_conflict") fail(409, "IDEMPOTENCY_CONFLICT", [
    "event_id"
  ]);
  const base = {
    ok: true,
    version: VERSION,
    event_id: p.event_id,
    preflight_id: p.event_id,
    studio_id: p.studio_id,
    issuer_code: NEW_CONTRACT_ISSUER,
    verification: checks
  };
  if (r.outcome === "allowed") {
    return {
      status: 200,
      body: {
        ...base,
        payment_release: "allowed",
        reason: null,
        customer_id: r.customer_id,
        alixwork_customer_number: r.customer_number,
        customer_created: r.created,
        review_id: null
      }
    };
  }
  const blocked = r;
  return {
    status: 200,
    body: {
      ...base,
      payment_release: "blocked",
      reason: blocked.reason,
      customer_id: null,
      alixwork_customer_number: null,
      customer_created: false,
      review_id: blocked.review_id
    }
  };
}
async function preflightStatus(deps, preflightId) {
  if (!(await deps.store.settings()).enabled) fail(403, "ENVIRONMENT_DISABLED");
  const s = await deps.store.preflightStatus(preflightId);
  if (s.outcome === "disabled") fail(403, "ENVIRONMENT_DISABLED");
  if (s.outcome === "not_found") fail(404, "PREFLIGHT_NOT_FOUND", [
    "preflight_id"
  ]);
  const st = s;
  const base = {
    ok: true,
    version: VERSION,
    event_id: preflightId,
    preflight_id: preflightId,
    studio_id: st.studio_id,
    issuer_code: st.issuer_code ?? LEGACY_ISSUER,
    verification: st.checks,
    evaluated_at: st.evaluated_at
  };
  if (st.outcome === "allowed") {
    return {
      status: 200,
      body: {
        ...base,
        payment_release: "allowed",
        reason: null,
        customer_id: st.customer_id,
        alixwork_customer_number: st.customer_number,
        customer_created: st.created,
        review_id: null
      }
    };
  }
  return {
    status: 200,
    body: {
      ...base,
      payment_release: "blocked",
      reason: st.reason,
      customer_id: null,
      alixwork_customer_number: null,
      customer_created: false,
      review_id: st.review_id
    }
  };
}
async function receiveContract(deps, p, _env, today) {
  const s = await deps.store.settings();
  if (!s.enabled) fail(403, "ENVIRONMENT_DISABLED");
  const hash = await sha256Hex(canonicalJson(p));
  const seen = await deps.store.getEvent(p.event_id);
  if (seen) {
    if (seen.hash !== hash) fail(409, "IDEMPOTENCY_CONFLICT", [
      "event_id"
    ]);
    return {
      status: 200,
      body: {
        ...seen.result,
        replayed: true
      }
    };
  }
  const wrongIssuer = issuerProblems(p);
  if (wrongIssuer.length) fail(422, "ISSUER_MISMATCH", wrongIssuer);
  const problems = contractProblems(p);
  if (problems.length) fail(422, "CONTRACT_TERMS_MISMATCH", problems);
  if (p.contract_start > today) fail(422, "CONTRACT_TERMS_MISMATCH", [
    "contract_start"
  ]);
  if (s.earliest_contract_start && p.contract_start < s.earliest_contract_start) fail(422, "BEFORE_GO_LIVE", [
    "contract_start"
  ]);
  const contract = {
    order_id: p.order_id,
    studio_id: p.studio_id,
    tariff_code: p.tariff_code,
    checkout_mode: p.checkout_mode,
    contract_start: p.contract_start,
    first_paid_day: p.first_paid_day,
    min_term_end: p.min_term_end,
    cancel_by: p.cancel_by,
    billing_party: p.billing_party,
    documents: p.documents ?? null,
    terms: termsRecord(p),
    issuer_code: NEW_CONTRACT_ISSUER
  };
  const skeleton = {
    ok: true,
    version: VERSION,
    event_id: p.event_id,
    replayed: false,
    order_id: p.order_id,
    service_channel: "selfservice",
    issuer_code: NEW_CONTRACT_ISSUER,
    contract: {
      status: "active",
      checkout_mode: p.checkout_mode,
      contract_start: p.contract_start,
      first_paid_day: p.first_paid_day,
      min_term_end: p.min_term_end,
      cancel_by: p.cancel_by
    }
  };
  const done = await deps.store.acceptContract({
    event_id: p.event_id,
    event_hash: hash,
    contract,
    result: skeleton,
    first_payment: p.payment ? {
      payment_intent_id: p.payment.payment_intent_id,
      amount_minor: p.payment.amount_minor,
      occurred_at: p.payment.paid_at
    } : null
  });
  if (done.outcome === "replayed") return {
    status: 200,
    body: {
      ...done.result,
      replayed: true
    }
  };
  if (done.outcome === "idempotency_conflict") fail(409, "IDEMPOTENCY_CONFLICT", [
    "event_id"
  ]);
  if (done.outcome === "order_conflict") fail(409, "ORDER_CONFLICT", [
    "order_id"
  ]);
  if (done.outcome === "studio_conflict") fail(409, "STUDIO_CONTRACT_CONFLICT", [
    "studio_id"
  ]);
  if (done.outcome === "legacy_conflict") fail(409, "LEGACY_CONTRACT_EXISTS", [
    "studio_id"
  ]);
  if (done.outcome === "disabled") fail(403, "ENVIRONMENT_DISABLED");
  if (done.outcome === "issuer_rejected") fail(422, "ISSUER_MISMATCH", [
    "issuer_code"
  ]);
  if (done.outcome === "issuer_not_configured") fail(403, "ISSUER_NOT_CONFIGURED", [
    "issuer_code"
  ]);
  let body = done.result;
  if (p.checkout_mode === "direct" && done.customer?.state === "matched") {
    try {
      const item = await processContract(deps, p.order_id, today, false);
      if (item.number) body = {
        ...body,
        invoice: {
          status: "issued",
          number: item.number,
          period_start: item.period_start,
          payment: item.payment,
          delivery: item.delivery
        }
      };
    } catch {
    }
  }
  return {
    status: 201,
    body
  };
}
function actionLinkProblem(deps, url, expiresAt) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "url";
  }
  if (!deps.eaOrigin || u.protocol !== "https:" || u.origin !== deps.eaOrigin || u.username || u.password) return "origin";
  if (!/[A-Za-z0-9_-]{32,}/.test(u.pathname + u.search)) return "token";
  const now = (deps.now?.() ?? /* @__PURE__ */ new Date()).getTime(), exp = Date.parse(expiresAt);
  if (!(exp > now) || exp - now > ACTION_LINK_MAX_HOURS * 36e5) return "expires_at";
  return null;
}
async function receivePayment(deps, p, today) {
  if (!(await deps.store.settings()).enabled) fail(403, "ENVIRONMENT_DISABLED");
  const c = await deps.store.getContract(p.order_id);
  if (!c) fail(404, "CONTRACT_NOT_FOUND", [
    "order_id"
  ]);
  const k = paidIndexOf(c.checkout_mode, c.contract_start, p.period_start);
  if (k === null || paidPeriod(c.checkout_mode, c.contract_start, k).period_end !== p.period_end) fail(422, "PERIOD_INVALID", [
    "period_start"
  ]);
  const link = p.result === "requires_action" && p.action ? p.action : null;
  if (link && actionLinkProblem(deps, link.url, link.expires_at)) fail(400, "INVALID_INPUT", [
    "action"
  ]);
  const hash = link ? await sha256Hex(link.url) : null;
  const done = await deps.store.recordPayment({
    event_id: p.event_id,
    event_hash: await sha256Hex(canonicalJson(p)),
    order_id: p.order_id,
    period_start: p.period_start,
    period_end: p.period_end,
    payment_intent_id: p.payment_intent_id,
    result: p.result,
    amount_minor: p.amount_minor,
    currency: p.currency,
    occurred_at: p.occurred_at,
    failure_code: p.failure_code,
    collection_id: p.collection_id,
    invoice_id: p.invoice_id,
    action: link ? {
      hash,
      expires_at: link.expires_at
    } : null
  });
  if (done.outcome === "idempotency_conflict") fail(409, "IDEMPOTENCY_CONFLICT", [
    "event_id"
  ]);
  if (done.outcome === "contract_not_found") fail(404, "CONTRACT_NOT_FOUND", [
    "order_id"
  ]);
  if (done.outcome === "period_invalid") fail(422, "PERIOD_INVALID", [
    "period_start"
  ]);
  if (done.outcome === "disabled") fail(403, "ENVIRONMENT_DISABLED");
  if (done.outcome === "replayed") return {
    status: 200,
    body: {
      ...done.result,
      replayed: true
    }
  };
  let outcome = done.outcome, invoice = done.result?.invoice ?? null;
  let action = null;
  if (done.outcome === "parked") {
    try {
      const item = await processContract(deps, p.order_id, today, false);
      if (item.period_start === p.period_start && item.payment === "paid") {
        outcome = "booked";
        invoice = {
          number: item.number
        };
      }
    } catch {
    }
  }
  if (done.outcome === "recorded" && link) {
    const r = await deps.store.reserveAction(p.order_id, p.period_start, hash);
    if (r.outcome === "reserved") {
      let state;
      try {
        state = await deps.out.sendActionMail({
          recipient: r.recipient,
          customer_name: r.customer_name,
          number: r.number,
          gross_minor: r.gross_minor,
          expires_at: r.expires_at,
          url: link.url,
          issuer_code: c.issuer_code ?? LEGACY_ISSUER
        });
      } catch {
        state = "uncertain";
      }
      await deps.store.finishAction(p.order_id, p.period_start, hash, state);
      action = {
        delivery: state
      };
    } else action = {
      delivery: r.outcome === "already" ? "already" : "not_sent",
      reason: r.reason ?? null
    };
  }
  return {
    status: outcome === "parked" ? 202 : 200,
    // customer_action: gleichbedeutender Feldname für die eAnamnese-Seite (identischer Inhalt wie action).
    body: {
      ok: true,
      version: VERSION,
      event_id: p.event_id,
      replayed: false,
      order_id: p.order_id,
      period_start: p.period_start,
      outcome,
      reason: done.reason ?? null,
      invoice,
      action,
      customer_action: action
    }
  };
}
function termsRecord(p, issuer = NEW_CONTRACT_ISSUER) {
  const t = contractTerms(p.checkout_mode, p.contract_start), regular = periodPrice(p.tariff_code, "free_start", 0), first = periodPrice(p.tariff_code, p.checkout_mode, 0);
  const who = issuerOf(issuer);
  return {
    issuer_code: who.code,
    contracting_party: who.name,
    invoice_issuer: who.name,
    currency: "EUR",
    vat_basis_points: VAT_BASIS_POINTS,
    list_net_minor: regular.list_net_minor,
    regular_net_minor: regular.net_minor,
    regular_gross_minor: regular.gross_minor,
    discounted_net_minor: first.discounted ? first.net_minor : null,
    discounted_gross_minor: first.discounted ? first.gross_minor : null,
    discounted_paid_periods: t.discounted_paid_periods,
    free_months: t.free_months,
    initial_term_end: t.min_term_end,
    renewal_months: 12,
    notice_months: 3,
    card_data_stored: false
  };
}
async function receiveRevocation(deps, p) {
  if (!(await deps.store.settings()).enabled) fail(403, "ENVIRONMENT_DISABLED");
  const result = {
    ok: true,
    version: VERSION,
    event_id: p.event_id,
    replayed: false,
    order_id: p.order_id,
    payment_authorization: "revoked",
    collection_hold: true,
    review_id: `ctr:${p.order_id}`
  };
  const done = await deps.store.revoke({
    event_id: p.event_id,
    event_hash: await sha256Hex(canonicalJson(p)),
    order_id: p.order_id,
    revoked_at: p.revoked_at,
    result
  });
  if (done.outcome === "idempotency_conflict") fail(409, "IDEMPOTENCY_CONFLICT", [
    "event_id"
  ]);
  if (done.outcome === "contract_not_found") fail(404, "CONTRACT_NOT_FOUND", [
    "order_id"
  ]);
  if (done.outcome === "disabled") fail(403, "ENVIRONMENT_DISABLED");
  return {
    status: 200,
    body: done.outcome === "replayed" ? {
      ...done.result,
      replayed: true
    } : result
  };
}
async function receiveCancellation(deps, p) {
  if (!(await deps.store.settings()).enabled) fail(403, "ENVIRONMENT_DISABLED");
  const c = await deps.store.getContract(p.order_id);
  if (!c) fail(404, "CONTRACT_NOT_FOUND", [
    "order_id"
  ]);
  const deadline = noticeDeadline(c.checkout_mode, c.contract_start, p.end_date);
  if (deadline === null) fail(422, "CHANGE_REQUIRES_REVIEW", [
    "end_date"
  ]);
  if (p.received_on > deadline) fail(422, "CHANGE_REQUIRES_REVIEW", [
    "received_on"
  ]);
  const result = {
    ok: true,
    version: VERSION,
    event_id: p.event_id,
    replayed: false,
    order_id: p.order_id,
    contract: {
      status: "cancelled",
      end_date: p.end_date
    }
  };
  const done = await deps.store.cancel({
    event_id: p.event_id,
    event_hash: await sha256Hex(canonicalJson(p)),
    order_id: p.order_id,
    end_date: p.end_date,
    result
  });
  if (done.outcome === "idempotency_conflict") fail(409, "IDEMPOTENCY_CONFLICT", [
    "event_id"
  ]);
  if (done.outcome === "contract_not_found") fail(404, "CONTRACT_NOT_FOUND", [
    "order_id"
  ]);
  if (done.outcome === "disabled") fail(403, "ENVIRONMENT_DISABLED");
  return {
    status: 200,
    body: done.outcome === "replayed" ? {
      ...done.result,
      replayed: true
    } : result
  };
}

// src/handler.ts
var json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  }
});
var error = (status, code, fields = [], retryable = false) => json(status, {
  ok: false,
  version: VERSION,
  error: {
    code,
    fields,
    retryable
  }
});
async function handle(req, deps) {
  const url = new URL(req.url);
  const at = url.pathname.indexOf("/eanamnese-api/");
  const path = at >= 0 ? `/functions/v1${url.pathname.slice(at)}` : url.pathname;
  const route = req.method === "POST" && path === PATHS.contracts ? "contract" : req.method === "POST" && path === PATHS.payments ? "payment" : req.method === "POST" && path === PATHS.cancellations ? "cancellation" : req.method === "POST" && path === PATHS.preflights ? "preflight" : req.method === "POST" && path === PATHS.authorizations ? "revocation" : req.method === "GET" && path.startsWith(`${PATHS.contracts}/`) ? "status" : req.method === "GET" && path.startsWith(`${PATHS.preflights}/`) ? "preflight_status" : null;
  if (!route) return error(404, "NOT_FOUND");
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.byteLength > MAX_BODY_BYTES) return error(413, "BODY_TOO_LARGE");
  const auth = await authenticate({
    headers: req.headers,
    method: req.method,
    path: path + url.search,
    body,
    now: deps.now(),
    direction: "inbound",
    origin: deps.origin,
    secret: deps.secret,
    claimNonce: (keyId, nonce) => deps.env[keyId.includes("production") ? "production" : "sandbox"].store.claimNonce(keyId, nonce)
  });
  if (!auth.ok) return error(auth.status, auth.code);
  const d = deps.env[auth.env];
  try {
    if (route === "preflight_status") {
      let id2;
      try {
        id2 = decodeURIComponent(path.slice(PATHS.preflights.length + 1));
      } catch {
        throw new ApiError(400, "INVALID_INPUT", [
          "preflight_id"
        ]);
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(id2)) throw new ApiError(400, "INVALID_INPUT", [
        "preflight_id"
      ]);
      const out2 = await preflightStatus(d, id2);
      return json(out2.status, out2.body);
    }
    if (route === "status") {
      const orderId2 = decodeURIComponent(path.slice(PATHS.contracts.length + 1));
      if (!(await d.store.settings()).enabled) throw new ApiError(403, "ENVIRONMENT_DISABLED");
      const c = await d.store.getContract(orderId2);
      if (!c) throw new ApiError(404, "CONTRACT_NOT_FOUND", [
        "order_id"
      ]);
      const periods = (await d.store.periods(orderId2)).map((p) => ({
        period_start: p.period_start,
        period_end: p.period_end,
        installment_no: p.installment_no,
        invoice_number: p.number,
        net_minor: p.price.net_minor,
        tax_minor: p.price.tax_minor,
        gross_minor: p.price.gross_minor,
        discounted: p.price.discounted,
        payment: p.payment,
        collection: p.collection,
        delivery: p.delivery,
        review: p.review
      }));
      return json(200, {
        ok: true,
        version: VERSION,
        order_id: orderId2,
        service_channel: "selfservice",
        issuer_code: c.issuer_code ?? "ALIX",
        contract: {
          status: c.status,
          end_date: c.end_date,
          collection_hold: c.collection_hold === true,
          payment_authorization: c.authorization_revoked ? "revoked" : "active",
          documents: c.documents ?? null,
          terms: c.terms ?? null,
          customer_match: c.customer.state,
          alixwork_customer_number: c.customer.state === "matched" ? c.customer.customer_number ?? null : null
        },
        periods
      });
    }
    let raw;
    try {
      raw = JSON.parse(new TextDecoder().decode(body));
    } catch {
      throw new ApiError(400, "INVALID_INPUT");
    }
    const parsed = route === "contract" ? parseContractEvent(raw) : route === "payment" ? parsePaymentEvent(raw) : route === "preflight" ? parsePreflightRequest(raw) : route === "revocation" ? parseRevocationEvent(raw) : parseCancellationEvent(raw);
    if (!parsed.ok) throw new ApiError(400, parsed.code, parsed.fields);
    if (parsed.data.event_id !== auth.eventId) throw new ApiError(400, "INVALID_INPUT", [
      "event_id"
    ]);
    const out = route === "contract" ? await receiveContract(d, parsed.data, auth.env, deps.today()) : route === "payment" ? await receivePayment(d, parsed.data, deps.today()) : route === "preflight" ? await preflight(d, parsed.data) : route === "revocation" ? await receiveRevocation(d, parsed.data) : await receiveCancellation(d, parsed.data);
    return json(out.status, out.body);
  } catch (e) {
    if (e instanceof ApiError) return error(e.status, e.code, e.fields, e.retryable);
    return error(503, "TEMPORARILY_UNAVAILABLE", [], true);
  }
}

// src/pdf_card.ts
import { PDFDocument as PDFDocument2, StandardFonts as StandardFonts2, degrees as degrees2, rgb as rgb2 } from "npm:pdf-lib@1.17.1";

// ../../supabase/functions/eanamnese-api/pdf.ts
import { PDFDocument, StandardFonts, degrees, rgb } from "npm:pdf-lib@1.17.1";
function wrapLines(value, maxWidth, widthOf) {
  const lines = [];
  let current = "";
  const push = () => {
    if (current) lines.push(current);
    current = "";
  };
  for (const word of value.split(" ").filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (widthOf(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    push();
    let rest = word;
    while (rest.length > 1 && widthOf(rest) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && widthOf(rest.slice(0, cut)) > maxWidth) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  }
  push();
  return lines;
}

// src/pdf_card.ts
var LETTERHEAD_URL = "https://alixwork.de/__l5e/assets-v1/bd6a7a37-f311-4e47-8d59-177f546680e8/kontoauszug-vorlage.png";
var SAMPLE_HEADING = "MUSTERRECHNUNG \u2013 KEINE ZAHLUNG";
var paymentWording = (d, date2) => d.payment === "paid" && d.paid_on ? {
  state: "paid",
  head: `BEZAHLT per Karte am ${date2(d.paid_on)}`,
  lines: [
    "Der Rechnungsbetrag ist vollst\xE4ndig beglichen. Es ist keine Zahlung mehr erforderlich."
  ]
} : {
  state: "pending",
  head: "ZAHLUNG AUSSTEHEND \u2013 Einzug per Karte",
  lines: [
    "Der Rechnungsbetrag wird von der in Ihrem eAnamnese-Konto hinterlegten Karte eingezogen.",
    "Eine \xDCberweisung ist nicht vorgesehen und nicht erforderlich."
  ]
};
async function createCardInvoicePdf(d, options = {}) {
  const sample = options.sample === true;
  const ISSUER = issuerOf(d.issuer_code);
  if (!ISSUER) throw new Error("Aussteller des Belegs unbekannt.");
  if (sample && !/^MUSTER-/.test(d.number)) throw new Error("Musterbeleg ben\xF6tigt eine Musterbelegnummer (MUSTER-\u2026).");
  if (!sample && /^MUSTER-/.test(d.number)) throw new Error("Musterbelegnummer nur im Mustermodus.");
  const label = sample ? "Musterbeleg" : "Rechnung";
  const doc = await PDFDocument2.create();
  doc.setTitle(`${label} ${d.number}`);
  doc.setAuthor(ISSUER.name);
  const normal = await doc.embedFont(StandardFonts2.Helvetica), bold = await doc.embedFont(StandardFonts2.HelveticaBold);
  let png = options.letterhead;
  if (!ISSUER.letterhead) png = null;
  if (png === void 0) {
    const response = await fetch(LETTERHEAD_URL, {
      signal: AbortSignal.timeout(15e3)
    });
    if (!response.ok) throw new Error("Rechnungsvorlage nicht verf\xFCgbar.");
    png = new Uint8Array(await response.arrayBuffer());
  }
  const bg = png ? await doc.embedPng(png) : null;
  const money = (minor) => `${minor < 0 ? "-" : ""}${Math.floor(Math.abs(minor) / 100).toLocaleString("de-DE")},${String(Math.abs(minor) % 100).padStart(2, "0")} \u20AC`;
  const date2 = (v) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`;
  const lastDay = (endExclusive) => new Date(Date.parse(`${endExclusive}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const clean = (v) => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/–/g, "-").replace(/[^\x20-\x7E\xA0-\xFF€]/g, "?").trim();
  const mm = (n) => n * 72 / 25.4;
  const H = 841.89, left = mm(28), right = mm(195), BOTTOM = 256, ROW = 4.6;
  const ink = rgb2(0.1, 0.1, 0.1), muted = rgb2(0.43, 0.43, 0.43);
  let page = doc.addPage([
    595.28,
    H
  ]), pageNo = 0, y = 0;
  const text2 = (value, x, top, size = 9, strong = false, alignRight = false, color = ink) => {
    const font = strong ? bold : normal, str = clean(value);
    page.drawText(str, {
      x: alignRight ? x - font.widthOfTextAtSize(str, size) : x,
      y: H - mm(top),
      size,
      font,
      color
    });
  };
  const rule = (top) => page.drawLine({
    start: {
      x: left,
      y: H - mm(top)
    },
    end: {
      x: right,
      y: H - mm(top)
    },
    thickness: 0.5,
    color: rgb2(0.84, 0.84, 0.84)
  });
  const startPage = () => {
    if (pageNo > 0) page = doc.addPage([
      595.28,
      H
    ]);
    pageNo++;
    if (bg) page.drawImage(bg, {
      x: 0,
      y: 0,
      width: 595.28,
      height: H
    });
    if (sample) page.drawText("MUSTER", {
      x: mm(52),
      y: mm(95),
      size: 110,
      font: bold,
      color: rgb2(0.5, 0.5, 0.5),
      opacity: 0.1,
      rotate: degrees2(45)
    });
    rule(263);
    text2(ISSUER.name, left, 268, 7.5, true);
    text2(`${ISSUER.street} \xB7 ${ISSUER.city} \xB7 ${ISSUER.country}`, left, 273, 7, false, false, muted);
    text2(ISSUER.fax ? `Tel. ${ISSUER.phone} \xB7 Fax ${ISSUER.fax}` : `Tel. ${ISSUER.phone}`, left, 278, 7, false, false, muted);
    text2(`${ISSUER.email} \xB7 USt-IdNr. ${ISSUER.vatId}`, left, 283, 7, false, false, muted);
    text2(sample ? "Muster \xB7 keine Zahlung" : "Zahlungsart", right, 268, 7.5, true, true);
    text2("Kartenzahlung \xFCber eAnamnese", right, 273, 7, false, true, muted);
    text2("Keine \xDCberweisung erforderlich", right, 278, 7, false, true, muted);
    text2(`${ISSUER.director ? `${ISSUER.directorTitle ?? "Gesch\xE4ftsf\xFChrerin"}: ${ISSUER.director} \xB7 ` : ""}${ISSUER.court} \xB7 ${ISSUER.register}`, left, 287, 6, false, false, muted);
    text2(`${label} ${d.number} \xB7 Seite ${pageNo}`, right, 293, 7, false, true, muted);
  };
  const ensure = (need) => {
    if (y + need > BOTTOM) {
      startPage();
      y = 30;
    }
  };
  startPage();
  text2(ISSUER.name, right, 26, 10, true, true);
  [
    ISSUER.street,
    `${ISSUER.city} \xB7 ${ISSUER.country}`,
    `Tel. ${ISSUER.phone}`,
    ...ISSUER.fax ? [
      `Fax ${ISSUER.fax}`
    ] : [],
    ISSUER.email
  ].forEach((line, i) => text2(line, right, 30.5 + i * 4.5, 8, false, true, muted));
  text2(`${ISSUER.name} \xB7 ${ISSUER.street} \xB7 ${ISSUER.city}`, left, 42, 6.5, false, false, muted);
  const a = d.billing_address ?? {};
  const address = [
    a.address || a.street || a.address1,
    a.street2 || a.address2,
    [
      a.zip || a.postal_code,
      a.city
    ].filter(Boolean).join(" "),
    a.country
  ].filter(Boolean);
  const width = (s) => normal.widthOfTextAtSize(s, 9);
  y = 50;
  for (const line of wrapLines(clean(d.customer_name), mm(85), (s) => bold.widthOfTextAtSize(s, 11)).slice(0, 2)) {
    text2(line, left, y, 11, true);
    y += 5.5;
  }
  for (const line of address.slice(0, 4)) {
    text2(wrapLines(clean(line), mm(85), (s) => normal.widthOfTextAtSize(s, 9.5))[0] ?? "", left, y, 9.5, false, false, muted);
    y += 5;
  }
  y = 96;
  if (sample) {
    page.drawText(SAMPLE_HEADING, {
      x: left,
      y: H - mm(y),
      size: 16,
      font: bold,
      color: ink
    });
    y += 8;
    text2(`Musterbeleg Nr. ${d.number}`, left, y);
    y += 5;
  } else {
    text2(`Rechnung Nr. ${d.number}`, left, y, 16, true);
    y += 8;
  }
  text2(`Kundennummer: ${d.customer_number}`, left, y);
  y += 5;
  text2(`${sample ? "Musterrechnungsdatum" : "Rechnungsdatum"}: ${date2(d.invoice_date)} \xB7 Leistungszeitraum: ${date2(d.period_start)} - ${date2(lastDay(d.period_end))}`, left, y);
  y += 5;
  text2("Zahlungsart: Kartenzahlung \xFCber eAnamnese (Zahlungsabwicklung Stripe)", left, y);
  y += 10;
  text2("Sehr geehrte Damen und Herren,", left, y, 10);
  y += 5.5;
  text2(sample ? "so sieht eine Rechnung f\xFCr die Nutzung von eAnamnese bei Kartenzahlung aus (Muster, keine Rechnung):" : `f\xFCr die Nutzung von eAnamnese berechnen wir Ihnen mit Rechnung ${d.number} vom ${date2(d.invoice_date)}:`, left, y);
  y += 9;
  page.drawRectangle({
    x: left,
    y: H - mm(y + 3),
    width: right - left,
    height: mm(8),
    color: rgb2(243 / 255, 240 / 255, 232 / 255)
  });
  text2("Position", left + mm(2), y, 9, true);
  text2("Menge", left + mm(96), y, 9, true, true);
  text2("Einzelpreis", left + mm(122), y, 9, true, true);
  text2("Betrag", right - mm(2), y, 9, true, true);
  y += 8;
  const p = d.price;
  text2("1 Monat", left + mm(96), y, 9, false, true);
  text2(money(p.list_net_minor), left + mm(122), y, 9, false, true);
  text2(money(p.list_net_minor), right - mm(2), y, 9, false, true);
  const column = mm(74);
  const rows = [
    ...wrapLines(clean(`${p.name} (Art.-Nr. ${p.sku})`), column, width).map((line) => ({
      line,
      color: ink
    })),
    ...wrapLines(clean(`Vertragsmonat ${date2(d.period_start)} - ${date2(lastDay(d.period_end))} \xB7 Rate ${d.installment_no}`), column, width).map((line) => ({
      line,
      color: muted
    }))
  ];
  rows.forEach((row, i) => {
    if (i > 0) {
      y += ROW;
      ensure(ROW);
    }
    text2(row.line, left + mm(2), y, 9, false, false, row.color);
  });
  if (p.discounted && p.discount_net_minor > 0) {
    y += 7;
    ensure(ROW);
    text2(`Vertraglicher Selfservice-Rabatt 5 % (Rate ${d.installment_no} von 12)`, left + mm(2), y, 9);
    text2(money(-p.discount_net_minor), right - mm(2), y, 9, false, true);
  }
  y += 7.6;
  rule(y - 1.5);
  y += 6;
  ensure(21);
  const total = (name, minor, strong = false) => {
    text2(name, right - mm(55), y, strong ? 11 : 9.5, strong, true);
    text2(money(minor), right - mm(2), y, strong ? 11 : 9.5, strong, true);
    y += strong ? 8 : 5.5;
  };
  total("Zwischensumme netto", p.net_minor);
  total("Umsatzsteuer 19 %", p.tax_minor);
  total("Gesamtbetrag", p.gross_minor, true);
  y += 5;
  ensure(22);
  const pay = paymentWording(d, date2);
  page.drawRectangle({
    x: left,
    y: H - mm(y + 5 + pay.lines.length * 5),
    width: right - left,
    height: mm(11 + pay.lines.length * 5),
    borderColor: rgb2(0.6, 0.6, 0.6),
    borderWidth: 0.6
  });
  y += 2;
  text2(sample ? `${pay.head} (Muster)` : pay.head, left + mm(3), y, 10.5, true);
  y += 6;
  for (const line of pay.lines) {
    text2(line, left + mm(3), y, 9);
    y += 5;
  }
  y += 4;
  if (sample) {
    ensure(6);
    text2("Dieses Dokument ist ein Muster und keine Rechnung. Es entsteht keine Forderung.", left, y, 9, true);
    y += 5;
  }
  if (y + 30 <= BOTTOM) y += 14;
  else if (y + 17 <= BOTTOM) y += 8;
  else {
    startPage();
    y = 30;
  }
  text2("Mit freundlichen Gr\xFC\xDFen", left, y, 10);
  y += 7;
  text2(ISSUER.signoff, left, y, 10, true);
  return doc.save();
}

// src/outbound.ts
var date = (v) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`;
var euro = (minor) => `${Math.floor(minor / 100).toLocaleString("de-DE")},${String(minor % 100).padStart(2, "0")} \u20AC`;
var base64 = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(bin);
};
function invoiceMailText(d) {
  const pay = paymentWording(d, date);
  return {
    subject: `Ihre Rechnung ${d.number} \u2013 eAnamnese`,
    text: `Guten Tag,

anbei erhalten Sie Ihre Rechnung ${d.number} vom ${date(d.invoice_date)} f\xFCr ${d.price.name} \xFCber ${euro(d.price.gross_minor)} als PDF.

` + (pay.state === "paid" ? `Der Betrag wurde am ${date(d.paid_on)} per Karte bezahlt. Es ist keine Zahlung mehr erforderlich.` : "Der Betrag wird von der in Ihrem eAnamnese-Konto hinterlegten Karte eingezogen. Eine \xDCberweisung ist nicht erforderlich.") + `

Mit freundlichen Gr\xFC\xDFen
${(issuerOf(d.issuer_code) ?? issuerOf(null)).signoff}`
  };
}
function liveOutbound(cfg) {
  const signed = async (method, path, eventId, body) => signedHeaders(cfg.secret, {
    keyId: cfg.keyId,
    method,
    origin: cfg.eaOrigin,
    path,
    timestamp: String(cfg.now()),
    nonce: cfg.nonce(),
    eventId,
    body
  });
  return {
    async sendCollection(req) {
      const body = new TextEncoder().encode(JSON.stringify(req));
      let res;
      try {
        res = await cfg.fetch(`${cfg.eaOrigin}${PATHS.collections}`, {
          method: "POST",
          headers: await signed("POST", PATHS.collections, req.event_id, body),
          body,
          signal: AbortSignal.timeout(2e4)
        });
      } catch {
        return "uncertain";
      }
      const answer = await res.json().catch(() => null);
      if (res.status === 200 && answer?.status === "accepted") return "accepted";
      if (res.status === 422 && answer?.status === "rejected") return "rejected";
      return "uncertain";
    },
    async collectionStatus(id2) {
      const path = collectionStatusPath(id2);
      let res;
      try {
        res = await cfg.fetch(`${cfg.eaOrigin}${path}`, {
          method: "GET",
          headers: await signed("GET", path, "", new Uint8Array()),
          signal: AbortSignal.timeout(2e4)
        });
      } catch {
        return "unreachable";
      }
      const answer = await res.json().catch(() => null);
      if (res.status === 200 && answer?.status === "accepted") return "accepted";
      return res.status === 404 ? "unknown" : "unreachable";
    },
    async sendInvoiceMail(invoiceId) {
      let d, pdf;
      try {
        d = await cfg.store.document(invoiceId);
        if (!d || !d.recipient) return "failed";
        pdf = base64(await (cfg.renderPdf ?? ((x) => createCardInvoicePdf(x)))(d));
        if (cfg.archive) await cfg.archive(invoiceId, pdf);
      } catch {
        return "failed";
      }
      const m = invoiceMailText(d), who = issuerOf(d.issuer_code);
      if (!who) return "failed";
      try {
        const accepted = await cfg.mail({
          ...mailSender(who),
          to: d.recipient,
          subject: m.subject,
          text: m.text,
          idempotency_key: `ea-ss-invoice-${invoiceId}`,
          attachments: [
            {
              filename: `Rechnung_${d.number}.pdf`,
              content: pdf,
              content_type: "application/pdf"
            }
          ]
        });
        await cfg.store.finishMail(invoiceId, "sent", {
          provider_id: accepted.id
        }).catch(() => {
        });
        return "sent";
      } catch (e) {
        return e?.definite === true ? "failed" : "uncertain";
      }
    },
    async sendActionMail(a) {
      const who = issuerOf(a.issuer_code);
      if (!who) return "failed";
      const text2 = `Guten Tag,

f\xFCr die Kartenzahlung Ihrer Rechnung ${a.number} \xFCber ${euro(a.gross_minor)} verlangt Ihre Bank eine Best\xE4tigung.

Bitte best\xE4tigen Sie die Zahlung \xFCber diesen sicheren Link Ihres eAnamnese-Kontos (g\xFCltig bis ${date(a.expires_at.slice(0, 10))}):
${a.url}

Es wird dadurch keine weitere Zahlung ausgel\xF6st; eine \xDCberweisung ist nicht erforderlich.

Mit freundlichen Gr\xFC\xDFen
${who.signoff}`;
      try {
        await cfg.mail({
          ...mailSender(who),
          to: a.recipient,
          subject: `Kartenbest\xE4tigung erforderlich \u2013 Rechnung ${a.number}`,
          text: text2,
          idempotency_key: `ea-ss-action-${a.number}-${a.expires_at}`
        });
        return "sent";
      } catch (e) {
        return e?.definite === true ? "failed" : "uncertain";
      }
    }
  };
}
var simulatedMail = () => Promise.resolve({
  id: "simulated"
});
function viesVerifier(fetcher) {
  return {
    async vat(vatId) {
      const v = vatId.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (!/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(v)) return "invalid";
      try {
        const res = await fetcher("https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            countryCode: v.slice(0, 2),
            vatNumber: v.slice(2)
          }),
          signal: AbortSignal.timeout(15e3)
        });
        if (!res.ok) return "unavailable";
        const answer = await res.json();
        if (answer.valid === true) return "valid";
        return answer.valid === false && (answer.userError === "INVALID" || answer.userError === "VALID" || answer.userError === void 0) ? "invalid" : "unavailable";
      } catch {
        return "unavailable";
      }
    }
  };
}

// src/rpc_store.ts
function rpcStore(rpc, sandbox) {
  const call = async (fn, args = {}) => await rpc(fn, args);
  const state = async (orderId2) => call("ea_ss_state", {
    p_order_id: orderId2,
    p_sandbox: sandbox
  });
  const toContract = (c) => ({
    order_id: c.order_id,
    studio_id: c.studio_id,
    env: c.env,
    tariff_code: c.tariff_code,
    checkout_mode: c.checkout_mode,
    contract_start: c.contract_start,
    first_paid_day: c.first_paid_day,
    min_term_end: c.min_term_end,
    cancel_by: c.cancel_by,
    billing_party: c.billing_party,
    customer: c.customer,
    status: c.status,
    end_date: c.end_date ?? null,
    collection_hold: c.collection_hold !== null && typeof c.collection_hold === "object",
    documents: c.documents ?? null,
    terms: c.terms,
    authorization_revoked: c.payment_authorization?.status === "revoked",
    // Der Aussteller stammt ausschließlich aus dem gespeicherten Vertrag; ohne Eintrag ist der Vertrag Bestand (ALIX).
    issuer_code: c.issuer?.code === "MM" ? "MM" : "ALIX"
  });
  return {
    settings: async () => await call("ea_ss_settings"),
    claimNonce: async (keyId, nonce) => await rpc("ea_ss_nonce", {
      p_key_id: keyId,
      p_nonce: nonce,
      p_sandbox: sandbox
    }) === true,
    resolveCustomer: async (a) => await call("ea_ss_resolve_customer", {
      p_event_id: a.event_id,
      p_studio_id: a.studio_id,
      p_party: a.party,
      p_checks: a.checks,
      p_sandbox: sandbox,
      p_issuer: a.issuer
    }),
    preflightStatus: async (id2) => {
      const s = await call("ea_ss_preflight_status", {
        p_event_id: id2,
        p_sandbox: sandbox
      });
      if (s.outcome === "allowed") return {
        outcome: "allowed",
        studio_id: s.studio_id,
        checks: s.checks,
        evaluated_at: s.evaluated_at,
        customer_id: s.customer_id,
        customer_number: s.customer_number,
        created: s.created === true,
        issuer_code: s.issuer ?? "ALIX"
      };
      if (s.outcome === "blocked") return {
        outcome: "blocked",
        studio_id: s.studio_id,
        checks: s.checks,
        evaluated_at: s.evaluated_at,
        reason: s.reason,
        review_id: s.review_id ?? null,
        issuer_code: s.issuer ?? "ALIX"
      };
      return {
        outcome: s.outcome === "disabled" ? "disabled" : "not_found"
      };
    },
    flag: async (id2, reason) => {
      await rpc("ea_ss_flag", {
        p_order_id: id2,
        p_reason: reason,
        p_sandbox: sandbox
      });
    },
    getEvent: async (id2) => await rpc("ea_ss_event", {
      p_event_id: id2,
      p_sandbox: sandbox
    }) ?? null,
    acceptContract: async (a) => await call("ea_ss_accept", {
      p_event_id: a.event_id,
      p_event_hash: a.event_hash,
      p_contract: a.contract,
      p_first_payment: a.first_payment,
      p_result: a.result,
      p_sandbox: sandbox
    }),
    getContract: async (id2) => {
      const s = await state(id2);
      return s.contract ? toContract(s.contract) : null;
    },
    contractIds: async (offset, size) => await rpc("ea_ss_contract_ids", {
      p_offset: offset,
      p_size: size,
      p_sandbox: sandbox
    }),
    periods: async (id2) => {
      const s = await state(id2);
      if (!s.contract) return [];
      return s.periods.map((m) => ({
        order_id: m.order_id,
        period_start: m.period_start,
        period_end: m.period_end,
        installment_no: m.installment_no,
        price: periodPrice(s.contract.tariff_code, s.contract.checkout_mode, m.installment_no - 1),
        invoice_id: m.invoice_id,
        number: m.number,
        invoice_date: m.invoice_date,
        payment: m.payment,
        payment_intent_id: m.payment_intent_id ?? null,
        paid_on: m.paid_on ?? null,
        collection: m.collection,
        delivery: m.delivery,
        review: m.review ?? []
      }));
    },
    hasParkedPayment: async (id2, start) => ((await state(id2)).parked ?? []).includes(start),
    issue: async (a) => await call("ea_ss_issue", {
      p_order_id: a.order_id,
      p_period_start: a.period_start,
      p_today: a.today,
      p_expected_gross_minor: a.expected_gross_minor,
      p_sandbox: sandbox
    }),
    recordPayment: async (a) => await call("ea_ss_record_payment", {
      p_event_id: a.event_id,
      p_event_hash: a.event_hash,
      p_order_id: a.order_id,
      p_period_start: a.period_start,
      p_period_end: a.period_end,
      p_payment_intent_id: a.payment_intent_id,
      p_result: a.result,
      p_amount_minor: a.amount_minor,
      p_currency: a.currency,
      p_occurred_at: a.occurred_at,
      p_failure_code: a.failure_code,
      p_collection_id: a.collection_id,
      p_invoice_id: a.invoice_id,
      p_action: a.action,
      p_sandbox: sandbox
    }),
    reserveCollection: async (id2, start) => await rpc("ea_ss_collection", {
      p_order_id: id2,
      p_period_start: start,
      p_action: "reserve",
      p_state: null,
      p_sandbox: sandbox
    }),
    finishCollection: async (id2, start, s) => {
      await rpc("ea_ss_collection", {
        p_order_id: id2,
        p_period_start: start,
        p_action: "finish",
        p_state: s,
        p_sandbox: sandbox
      });
    },
    reserveMail: async (invoiceId) => (await call("ea_ss_mail", {
      p_invoice_id: invoiceId,
      p_action: "reserve",
      p_state: null,
      p_provider_id: null,
      p_error: null,
      p_sandbox: sandbox
    })).outcome === "reserved",
    finishMail: async (invoiceId, s, info) => {
      await rpc("ea_ss_mail", {
        p_invoice_id: invoiceId,
        p_action: "finish",
        p_state: s,
        p_provider_id: info?.provider_id ?? null,
        p_error: info?.error ?? null,
        p_sandbox: sandbox
      });
    },
    document: async (invoiceId) => {
      const d = await rpc("ea_ss_document", {
        p_invoice_id: invoiceId,
        p_sandbox: sandbox
      });
      if (!d) return null;
      const pr = d.price;
      return {
        invoice_id: d.invoice_id,
        order_id: d.order_id,
        number: d.number,
        invoice_date: d.invoice_date,
        period_start: d.period_start,
        period_end: d.period_end,
        installment_no: d.installment_no,
        price: {
          tariff_code: "",
          sku: pr.sku,
          name: pr.name,
          installment_no: pr.installment_no,
          discounted: pr.discounted,
          list_net_minor: pr.list_net_minor,
          discount_net_minor: pr.discount_net_minor,
          net_minor: pr.net_minor,
          tax_minor: pr.tax_minor,
          gross_minor: pr.gross_minor
        },
        customer_name: d.customer_name,
        customer_number: d.customer_number,
        billing_address: d.billing_address,
        recipient: d.recipient ?? null,
        payment: d.payment,
        paid_on: d.paid_on ?? null,
        simulation: d.simulation === true,
        issuer_code: d.issuer_code === "MM" ? "MM" : "ALIX"
      };
    },
    reserveAction: async (id2, start, hash) => await call("ea_ss_action", {
      p_order_id: id2,
      p_period_start: start,
      p_hash: hash,
      p_action: "reserve",
      p_state: null,
      p_provider_id: null,
      p_sandbox: sandbox
    }),
    finishAction: async (id2, start, hash, s, providerId) => {
      await rpc("ea_ss_action", {
        p_order_id: id2,
        p_period_start: start,
        p_hash: hash,
        p_action: "finish",
        p_state: s,
        p_provider_id: providerId ?? null,
        p_sandbox: sandbox
      });
    },
    revoke: async (a) => await call("ea_ss_revoke", {
      p_event_id: a.event_id,
      p_event_hash: a.event_hash,
      p_order_id: a.order_id,
      p_revoked_at: a.revoked_at,
      p_result: a.result,
      p_sandbox: sandbox
    }),
    cancel: async (a) => await call("ea_ss_cancel", {
      p_event_id: a.event_id,
      p_event_hash: a.event_hash,
      p_order_id: a.order_id,
      p_end_date: a.end_date,
      p_result: a.result,
      p_sandbox: sandbox
    })
  };
}

// src/edge.ts
var berlinToday = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin"
}).format(/* @__PURE__ */ new Date());
function buildDeps(env, rpc, fetcher, mail, opts = {}) {
  const eaOrigin = env("EANAMNESE_SS_EA_ORIGIN") ?? "";
  const make = (sandbox) => {
    const store = rpcStore(rpc, sandbox);
    const keyId = sandbox ? "ss-out-sandbox-v1" : "ss-out-production-v1";
    return {
      store,
      eaOrigin,
      now: () => /* @__PURE__ */ new Date(),
      verify: opts.verify ?? viesVerifier(fetcher),
      out: liveOutbound({
        store,
        fetch: fetcher,
        mail: sandbox ? simulatedMail : mail,
        eaOrigin,
        keyId,
        secret: env(sandbox ? "EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET" : "EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET") ?? "",
        now: () => Math.floor(Date.now() / 1e3),
        nonce: () => crypto.randomUUID(),
        renderPdf: opts.renderPdf
      })
    };
  };
  return {
    origin: env("EANAMNESE_SS_OWN_ORIGIN") ?? "",
    now: () => Math.floor(Date.now() / 1e3),
    today: berlinToday,
    secret: env,
    env: {
      sandbox: make(true),
      production: make(false)
    }
  };
}

// testbranch/entry.ts
var TESTBRANCH_REF = "uyxxbimnwujctqdjjneg";
var LIVE_REF = "xmrmkgfgpoundfwhnxfs";
var TESTBRANCH_ORIGIN = `https://${TESTBRANCH_REF}.supabase.co`;
var MARKER_KEY = "ea_ss_testbranch";
var VIES_ORIGIN = "https://ec.europa.eu";
var SELF = "/eanamnese-api/v1/selfservice/";
var fixtureVerifier = {
  vat: (vatId) => {
    const v = vatId.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    return Promise.resolve(v === "DE999999999" ? "valid" : v === "DE000000000" ? "invalid" : "unavailable");
  }
};
function guardProblem(env) {
  let host = "";
  try {
    host = new URL(env("SUPABASE_URL") ?? "").host;
  } catch {
  }
  if (host.includes(LIVE_REF)) return "LIVE_PROJECT";
  if (host !== `${TESTBRANCH_REF}.supabase.co`) return "NOT_TESTBRANCH";
  if (env("EANAMNESE_SS_OWN_ORIGIN") !== TESTBRANCH_ORIGIN) return "OWN_ORIGIN";
  let ea;
  try {
    ea = new URL(env("EANAMNESE_SS_EA_ORIGIN") ?? "");
  } catch {
    return "EA_ORIGIN";
  }
  if (ea.protocol !== "https:" || ea.origin !== env("EANAMNESE_SS_EA_ORIGIN") || ea.host.includes(LIVE_REF) || ea.host.includes(TESTBRANCH_REF)) return "EA_ORIGIN";
  if ((env("CRON_SECRET") ?? "").length < 32) return "CRON_SECRET";
  return null;
}
var json2 = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  }
});
var same = (a, b) => {
  if (a.length !== b.length || !a) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
var berlinToday2 = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin"
}).format(/* @__PURE__ */ new Date());
function createTestbranchHandler(env, inject = {}) {
  const problem = guardProblem(env);
  if (problem) {
    return (req) => Promise.resolve(new URL(req.url).pathname.includes(SELF) ? json2(503, {
      ok: false,
      version: VERSION,
      error: {
        code: "TESTBRANCH_GUARD",
        fields: [
          problem
        ],
        retryable: false
      }
    }) : json2(404, {
      ok: false,
      error: {
        code: "NOT_FOUND"
      }
    }));
  }
  const log = inject.log ?? ((line) => console.log(line));
  const eaOrigin = env("EANAMNESE_SS_EA_ORIGIN");
  const viesLive = env("EA_SS_TESTBRANCH_VIES") === "live";
  const raw = inject.fetch ?? fetch;
  const guardedFetch = (input, init) => {
    const origin = new URL(input instanceof Request ? input.url : String(input)).origin;
    if (origin !== eaOrigin && !(viesLive && origin === VIES_ORIGIN)) return Promise.reject(new Error("TESTBRANCH_GUARD: ausgehender Aufruf gesperrt"));
    return raw(input, init);
  };
  const fakeMail = (mail) => {
    log(`[testbranch] Mail NICHT versendet (Attrappe): ${mail.subject}`);
    return Promise.resolve({
      id: `testbranch-fake-${crypto.randomUUID()}`
    });
  };
  let rpc = inject.rpc, marker = inject.marker;
  if (!rpc || !marker) {
    const client = createClient2(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: {
        persistSession: false
      }
    });
    rpc ??= async (fn, args) => {
      const { data, error: error2 } = await client.rpc(fn, args);
      if (error2) throw new Error(`rpc_failed:${fn}`);
      return data;
    };
    marker ??= async () => {
      const { data, error: error2 } = await client.from("app_settings").select("value").eq("key", MARKER_KEY).maybeSingle();
      if (error2 || !data) return false;
      try {
        return JSON.parse(String(data.value)).ref === TESTBRANCH_REF;
      } catch {
        return false;
      }
    };
  }
  const deps = buildDeps(env, rpc, guardedFetch, fakeMail, {
    verify: viesLive ? viesVerifier(guardedFetch) : fixtureVerifier,
    renderPdf: (d) => createCardInvoicePdf(d, {
      letterhead: null
    })
  });
  let marked = false;
  const cron = (req) => same((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""), env("CRON_SECRET") ?? "");
  return async (req) => {
    const path = new URL(req.url).pathname;
    if (!path.includes(SELF)) return json2(404, {
      ok: false,
      error: {
        code: "NOT_FOUND"
      }
    });
    if (!marked) {
      try {
        marked = await marker();
      } catch {
        marked = false;
      }
    }
    if (req.method === "GET" && path.endsWith(`${SELF}testbranch/health`)) {
      return json2(200, {
        ok: marked,
        testbranch: true,
        ref: TESTBRANCH_REF,
        version: VERSION,
        database_marker: marked,
        mail: "fake",
        stripe: "none",
        vat_check: viesLive ? "vies" : "fixture",
        new_contract_issuer: NEW_CONTRACT_ISSUER
      });
    }
    if (!marked) return json2(503, {
      ok: false,
      version: VERSION,
      error: {
        code: "TESTBRANCH_GUARD",
        fields: [
          "DATABASE_MARKER"
        ],
        retryable: false
      }
    });
    if (path.endsWith(`${SELF}internal/run`)) {
      if (req.method !== "POST" || !cron(req)) return json2(401, {
        ok: false
      });
      const body = await req.json().catch(() => ({}));
      if (body.today !== void 0 && !validDate(body.today)) return json2(400, {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          fields: [
            "today"
          ]
        }
      });
      return json2(200, await selfserviceRun(deps.env.production, body.today ?? berlinToday2(), body.dry_run !== false));
    }
    if (path.endsWith(`${SELF}internal/pdf`)) {
      if (req.method !== "POST" || !cron(req)) return json2(401, {
        ok: false
      });
      const body = await req.json().catch(() => ({}));
      if (typeof body.invoice_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.invoice_id)) return json2(400, {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          fields: [
            "invoice_id"
          ]
        }
      });
      const d = await deps.env.production.store.document(body.invoice_id).catch(() => null);
      if (!d) return json2(404, {
        ok: false,
        error: {
          code: "INVOICE_NOT_FOUND"
        }
      });
      const pdf = await createCardInvoicePdf(d, {
        letterhead: null
      });
      return new Response(pdf, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Cache-Control": "no-store",
          "Content-Disposition": `inline; filename="Rechnung_${d.number}.pdf"`
        }
      });
    }
    return handle(req, deps);
  };
}

// testbranch/serve.ts
Deno.serve(createTestbranchHandler((name) => Deno.env.get(name)));
