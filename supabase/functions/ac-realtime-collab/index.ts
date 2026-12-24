import { handleCollab } from "./handler.ts";

Deno.serve((req) => handleCollab(req));
