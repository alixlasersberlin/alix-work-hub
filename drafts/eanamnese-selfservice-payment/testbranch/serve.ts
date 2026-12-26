// NUR TESTBRANCH: Einstieg der gebündelten Funktion. Quelle der Logik: testbranch/entry.ts und src/*.
import { createTestbranchHandler } from './entry.ts';
Deno.serve(createTestbranchHandler((name) => Deno.env.get(name)));
