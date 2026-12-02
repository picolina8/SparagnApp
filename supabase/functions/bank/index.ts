// Funzioni bancarie chiamate dall'app (utente autenticato: il token viene verificato qui sotto).
import { admin, cors, eb, json, REDIRECT, syncLink } from "../_shared/eb.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = admin();
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(token);
  const user = u?.user;
  if (!user) return json({ error: "non autenticato" }, 401);
  let body: Record<string, string> = {};
  try { body = await req.json(); } catch { /* */ }
  const member = async (h: string) => {
    const { data } = await db.from("members").select("role").eq("household_id", h).eq("user_id", user.id).maybeSingle();
    return data;
  };
  try {
    switch (body.action) {
      case "aspsps": {
        const r = await eb("/aspsps?country=IT");
        // deno-lint-ignore no-explicit-any
        return json({ aspsps: (r.aspsps || []).map((a: any) => ({ name: a.name, logo: a.logo, psu: a.psu_types, max: a.maximum_consent_validity })) });
      }
      case "start": {
        if (!body.aspsp || !body.household_id || !(await member(body.household_id))) return json({ error: "non autorizzato" }, 403);
        const { data: h } = await db.from("households").select("pub_key").eq("id", body.household_id).single();
        if (!h?.pub_key) return json({ error: "chiave di famiglia mancante: riapri l'app e riprova" }, 400);
        const state = crypto.randomUUID() + crypto.randomUUID();
        const { data: l, error } = await db.from("bank_links").insert({ household_id: body.household_id, owner_id: user.id, aspsp: body.aspsp }).select().single();
        if (error) throw error;
        await db.from("bank_secrets").insert({ link_id: l.id, state, state_expires: new Date(Date.now() + 30 * 60e3).toISOString() });
        const r = await eb("/auth", {
          method: "POST",
          body: JSON.stringify({
            access: { valid_until: new Date(Date.now() + 179 * 864e5).toISOString() },
            aspsp: { name: body.aspsp, country: "IT" },
            state, redirect_url: REDIRECT, psu_type: "personal",
          }),
        });
        return json({ url: r.url, link_id: l.id });
      }
      case "sync": {
        if (!body.household_id || !(await member(body.household_id))) return json({ error: "non autorizzato" }, 403);
        const { data: links } = await db.from("bank_links").select("id").eq("household_id", body.household_id).eq("status", "active");
        let n = 0; const errors: string[] = [];
        for (const l of links || []) { try { n += (await syncLink(db, l.id)).n; } catch (e) { errors.push(String((e as Error).message)); } }
        return json({ n, errors });
      }
      case "remove": {
        const { data: l } = await db.from("bank_links").select("id,household_id,owner_id").eq("id", body.link_id).maybeSingle();
        const m = l && await member(l.household_id);
        if (!l || !m || (l.owner_id !== user.id && m.role !== "owner")) return json({ error: "non autorizzato" }, 403);
        const { data: s } = await db.from("bank_secrets").select("session_id").eq("link_id", l.id).maybeSingle();
        if (s?.session_id) { try { await eb(`/sessions/${encodeURIComponent(s.session_id)}`, { method: "DELETE" }); } catch { /* */ } }
        await db.from("bank_links").delete().eq("id", l.id);
        return json({ ok: true });
      }
      default:
        return json({ error: "azione sconosciuta" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 502);
  }
});
