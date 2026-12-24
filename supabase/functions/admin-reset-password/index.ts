import { handleResetPassword } from './handler.ts';

Deno.serve((req) => handleResetPassword(req));
