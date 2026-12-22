import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { dropInternalNotes } from "./internal.ts";

Deno.test("Redaktionsnotizen und Importherkunft werden nie ausgeliefert, öffentliche Angaben bleiben", () => {
  const row: Record<string, any> = {
    name: "Alix O2", notes: "Feld außerhalb der freien Angaben bleibt Sache der Spaltenauswahl",
    smart_ki: { summary: "Sauerstoff", notes: "intern: Text noch prüfen", faq: [{ q: "Wie?", a: "So.", notes: "intern" }] },
    tech_specs: { Leistung: "2000 W", source_hash: "abc", source_project: "alt", gruppe: { source_hash: "x", Gewicht: "40 kg" } },
  };
  const out = dropInternalNotes(row);
  assertEquals(out.smart_ki, { summary: "Sauerstoff", faq: [{ q: "Wie?", a: "So." }] });
  assertEquals(out.tech_specs, { Leistung: "2000 W", gruppe: { Gewicht: "40 kg" } });
  assertEquals(out.name, "Alix O2");
  assertEquals(row.smart_ki.notes, "intern: Text noch prüfen"); // Eingabe bleibt unverändert
});

Deno.test("fehlende oder einfache Angaben bleiben wie sie sind", () => {
  assertEquals(dropInternalNotes({ smart_ki: null, tech_specs: "frei" }), { smart_ki: null, tech_specs: "frei" });
});
