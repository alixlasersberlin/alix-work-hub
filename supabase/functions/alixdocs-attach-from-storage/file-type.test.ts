import { assertEquals } from "jsr:@std/assert@1";
import { allowedContentType } from "./file-type.ts";

Deno.test("übliche Aktenformate sind zugelassen", () => {
  assertEquals(allowedContentType("Auftrag.PDF"), "application/pdf");
  assertEquals(allowedContentType("foto.jpeg"), "image/jpeg");
});
Deno.test("aktive oder unbekannte Inhalte werden abgelehnt", () => {
  for (const n of ["seite.html", "bild.svg", "tool.exe", "ohne-endung", "x.pdf.js"]) assertEquals(allowedContentType(n), null);
});
