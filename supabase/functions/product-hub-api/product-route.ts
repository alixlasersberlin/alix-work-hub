/** Decode the URL segment once; stored hub identities must remain unchanged. */
export function productRoute(pathname: string): { productId?: string; sub?: string } {
  const parts = pathname.split("/").filter(Boolean);
  const index = parts.indexOf("products");
  const segment = index >= 0 ? parts[index + 1] : undefined;
  return {
    productId: segment === undefined ? undefined : decodeURIComponent(segment),
    sub: index >= 0 ? parts[index + 2] : undefined,
  };
}

/** Legacy channel parameter: case-insensitive, AE/UAE aliases resolve to the stored "dubai" code. */
export function legacyChannel(raw: string | null): string | null {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return null;
  if (value === "ae" || value === "uae") return "dubai";
  if (value === "smart_ki" || value === "smartki") return null;
  return value;
}
