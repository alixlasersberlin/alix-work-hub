import { machineAuthorized } from '../_shared/job-auth.ts';
import { verifyMailPayload } from '../_shared/provider-auth.ts';

export function inboundMailPayload(
  req: Request,
  raw: string,
  credentials: { cronSecret: string; serviceKey: string; resendSecret: string },
): unknown {
  if (req.method !== 'POST') throw new Error('Method not allowed');
  // Legacy mail JSON is accepted only from existing private server callers.
  // Provider deliveries still require a signature over the untouched body.
  if (machineAuthorized(req, credentials.cronSecret, credentials.serviceKey)) {
    return JSON.parse(raw);
  }
  return verifyMailPayload(raw, req.headers, credentials.resendSecret);
}