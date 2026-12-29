// Zugriff auf das Sicherungsziel (Hetzner Object Storage, S3-kompatibel).
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";
import { encodeKey } from "./rules.ts";

export interface StoredInfo { size: number; sha256: string | null }
export interface ReadOnlyStore {
  head(key: string): Promise<StoredInfo | null>;
  get(key: string): Promise<Uint8Array>;
}
export interface S3Store extends ReadOnlyStore {
  put(key: string, bytes: Uint8Array, contentType: string, sha256: string): Promise<void>;
}

/** Der Wiederherstellungstest erhält nur diese lesende Sicht; Schreiben ist darüber nicht erreichbar. */
export function readOnly(store: ReadOnlyStore): ReadOnlyStore {
  return { head: (k) => store.head(k), get: (k) => store.get(k) };
}

export function hetznerConfigured(): boolean {
  return ["HETZNER_S3_ENDPOINT", "HETZNER_S3_BUCKET", "HETZNER_S3_ACCESS_KEY", "HETZNER_S3_SECRET_KEY"].every((k) => !!Deno.env.get(k));
}

export function hetznerStore(): S3Store {
  const endpoint = Deno.env.get("HETZNER_S3_ENDPOINT")!;
  const bucket = Deno.env.get("HETZNER_S3_BUCKET")!;
  const aws = new AwsClient({
    accessKeyId: Deno.env.get("HETZNER_S3_ACCESS_KEY")!,
    secretAccessKey: Deno.env.get("HETZNER_S3_SECRET_KEY")!,
    service: "s3",
    region: Deno.env.get("HETZNER_S3_REGION") ?? "eu-central",
  });
  const base = (/^https?:\/\//i.test(endpoint) ? endpoint : `https://${endpoint}`).replace(/\/+$/, "");
  const url = (key: string) => `${base}/${bucket}/${encodeKey(key)}`;
  const fail = async (what: string, res: Response) => {
    const text = await res.text().catch(() => "");
    const code = text.match(/<Code>([^<]+)<\/Code>/i)?.[1] ?? "";
    return new Error(`Sicherungsziel ${what}: HTTP ${res.status}${code ? ` (${code})` : ""}`);
  };
  return {
    async head(key) {
      const res = await aws.fetch(url(key), { method: "HEAD" });
      if (res.status === 404) return null;
      if (!res.ok) throw await fail("HEAD", res);
      return { size: Number(res.headers.get("content-length") ?? -1), sha256: res.headers.get("x-amz-meta-sha256") };
    },
    async get(key) {
      const res = await aws.fetch(url(key), { method: "GET" });
      if (!res.ok) throw await fail("GET", res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async put(key, bytes, contentType, sha256) {
      const res = await aws.fetch(url(key), {
        method: "PUT",
        body: bytes as unknown as BodyInit,
        headers: { "Content-Type": contentType || "application/octet-stream", "x-amz-meta-sha256": sha256 },
      });
      if (!res.ok) throw await fail("PUT", res);
      await res.body?.cancel();
    },
  };
}
