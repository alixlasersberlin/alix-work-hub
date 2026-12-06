import { assertEquals } from "jsr:@std/assert@1";
import { filterTerm, quoteFilterValue } from "./postgrest-filter.ts";

Deno.test("filterTerm entfernt Filtersyntax", () => {
  assertEquals(filterTerm("laser%,id.not.is.null)"), "laser id.not.is.null");
  assertEquals(filterTerm("Alexion AI"), "Alexion AI");
});
Deno.test("quoteFilterValue hält Kommas und Klammern im Literal", () => {
  assertEquals(quoteFilterValue('a,b)"c\\'), '"a,b)\\"c\\\\"');
});
