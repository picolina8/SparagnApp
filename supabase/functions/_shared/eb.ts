// Enable Banking (PSD2, sola lettura) + cifratura per la famiglia.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const EB = "https://api.enablebanking.com";
export const APP = "https://picolina8.github.io/SparagnApp/";
export const REDIRECT = APP + "banca.html";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

export function admin(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!key) { try { key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || ""; } catch { /* */ } }
  return createClient(url, key, { auth: { persistSession: false } });
}

function b64u(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// accetta chiavi PKCS#8 ("BEGIN PRIVATE KEY") e PKCS#1 ("BEGIN RSA PRIVATE KEY")
function pkcs1to8(d: Uint8Array): Uint8Array {
  const len = (n: number) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const oct = [0x04, ...len(d.length), ...d];
  const body = [0x02, 0x01, 0x00, ...algo, ...oct];
  return new Uint8Array([0x30, ...len(body.length), ...body]);
}
let keyP: Promise<CryptoKey> | null = null;
function signKey(): Promise<CryptoKey> {
  if (!keyP) {
    const pem = (Deno.env.get("EB_PRIVATE_KEY") || "").replace(/\\n/g, "\n");
    if (!pem.includes("PRIVATE KEY")) throw new Error("EB_PRIVATE_KEY mancante o non valida");
    const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
    keyP = crypto.subtle.importKey("pkcs8", /BEGIN RSA PRIVATE KEY/.test(pem) ? pkcs1to8(der) : der,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  }
  return keyP;
}
async function ebJwt(): Promise<string> {
  const kid = Deno.env.get("EB_APP_ID");
  if (!kid) throw new Error("EB_APP_ID mancante");
  const te = new TextEncoder();
  const enc = (o: unknown) => b64u(te.encode(JSON.stringify(o)));
  const now = Math.floor(Date.now() / 1000);
  const h = enc({ typ: "JWT", alg: "RS256", kid });
  const p = enc({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 });
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signKey(), te.encode(h + "." + p)));
  return h + "." + p + "." + b64u(sig);
}
export class EbError extends Error { constructor(public status: number, msg: string) { super(msg); } }
// deno-lint-ignore no-explicit-any
export async function eb(path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(EB + path, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: "Bearer " + await ebJwt(), "Content-Type": "application/json" },
  });
  const t = await r.text();
  let j: any = null;
  try { j = JSON.parse(t); } catch { /* */ }
  if (!r.ok) throw new EbError(r.status, `Enable Banking ${r.status}: ${(j && (j.message || j.detail || j.error)) || t.slice(0, 200)}`);
  return j;
}

async function sha(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(d.subarray(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

// cifra per la famiglia: AES-GCM casuale, chiave avvolta con la chiave pubblica RSA-OAEP della famiglia
export async function sealFor(pubJwk: string, obj: unknown) {
  const pub = await crypto.subtle.importKey("jwk", JSON.parse(pubJwk), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const ak = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, ak, new TextEncoder().encode(JSON.stringify(obj))));
  const ek = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, raw));
  return { ek: b64u(ek), iv: b64u(iv), data: b64u(ct) };
}

// legge i movimenti nuovi di un collegamento e li deposita cifrati
export async function syncLink(db: SupabaseClient, linkId: string): Promise<{ n: number }> {
  const { data: l } = await db.from("bank_links").select("*").eq("id", linkId).single();
  if (!l || l.status !== "active") return { n: 0 };
  const { data: s } = await db.from("bank_secrets").select("*").eq("link_id", linkId).single();
  const { data: h } = await db.from("households").select("pub_key").eq("id", l.household_id).single();
  if (!s || !h?.pub_key) throw new Error("chiave di famiglia mancante");
  const back = l.last_sync ? Math.ceil((Date.now() - new Date(l.last_sync).getTime()) / 864e5) + 5 : 90;
  const df = new Date(Date.now() - Math.min(back, 90) * 864e5).toISOString().slice(0, 10);
  const seen = new Set<string>(s.seen || []);
  const out: unknown[] = [];
  try {
    for (const a of s.accounts || []) {
      let ck: string | undefined, guard = 0;
      do {
        const q = new URLSearchParams({ date_from: df });
        if (ck) q.set("continuation_key", ck);
        const r = await eb(`/accounts/${encodeURIComponent(a.uid)}/transactions?` + q);
        for (const t of r.transactions || []) {
          if (t.status && t.status !== "BOOK") continue;
          const amt = Math.abs(parseFloat(t.transaction_amount?.amount || "0"));
          if (!amt) continue;
          const d = t.booking_date || t.value_date || t.transaction_date;
          const desc = [t.creditor?.name, t.debtor?.name, ...(t.remittance_information || []), t.bank_transaction_code?.description]
            .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
          const hid = await sha(a.uid + "|" + (t.entry_reference || t.transaction_id || `${d}|${amt}|${desc}`));
          if (seen.has(hid)) continue;
          seen.add(hid);
          out.push({ d, amt, dir: t.credit_debit_indicator === "CRDT" ? "in" : "out", desc: desc || "Movimento", iban: a.iban || "", cur: t.transaction_amount?.currency || "EUR" });
        }
        ck = r.continuation_key || undefined;
      } while (ck && ++guard < 20);
    }
  } catch (e) {
    const exp = e instanceof EbError && (e.status === 401 || e.status === 403);
    await db.from("bank_links").update({ status: exp ? "expired" : "active", last_error: String((e as Error).message).slice(0, 300) }).eq("id", linkId);
    throw e;
  }
  if (out.length) {
    const sealed = await sealFor(h.pub_key, { txs: out });
    await db.from("bank_tx").insert({ household_id: l.household_id, link_id: l.id, ...sealed });
  }
  await db.from("bank_secrets").update({ seen: [...seen].slice(-4000) }).eq("link_id", linkId);
  await db.from("bank_links").update({ last_sync: new Date().toISOString(), last_error: null }).eq("id", linkId);
  return { n: out.length };
}

// completa il collegamento con il codice restituito dalla banca
export async function finish(db: SupabaseClient, code: string, state: string) {
  const { data: s } = await db.from("bank_secrets").select("link_id,state_expires").eq("state", state).maybeSingle();
  if (!s || new Date(s.state_expires) < new Date()) throw new Error("Collegamento scaduto: riprova dall'app");
  const r = await eb("/sessions", { method: "POST", body: JSON.stringify({ code }) });
  // deno-lint-ignore no-explicit-any
  const accs = (r.accounts || []).map((a: any) => ({ uid: a.uid, iban: a.account_id?.iban || "", name: a.name || a.product || "", cur: a.currency || "EUR" }));
  await db.from("bank_secrets").update({ session_id: r.session_id, accounts: accs, state: null }).eq("link_id", s.link_id);
  await db.from("bank_links").update({
    status: "active",
    valid_until: r.access?.valid_until || null,
    accounts: accs.map((a: { uid: string; iban: string; name: string; cur: string }) => ({ uid: a.uid, mask: a.iban ? "…" + a.iban.slice(-4) : "", name: a.name, cur: a.cur })),
  }).eq("id", s.link_id);
  let n = 0;
  try { n = (await syncLink(db, s.link_id)).n; } catch { /* il primo scarico verrà ritentato */ }
  return { link_id: s.link_id, accounts: accs.length, n };
}
