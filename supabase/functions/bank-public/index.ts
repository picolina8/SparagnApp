// Ritorno dalla banca (pagina banca.html) e controllo automatico giornaliero.
import { admin, cors, finish, json, syncLink } from "../_shared/eb.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = admin();
  let body: Record<string, string> = {};
  try { body = await req.json(); } catch { /* */ }
  try {
    if (body.action === "finish") {
      if (!body.code || !body.state || body.state.length < 60) return json({ error: "richiesta non valida" }, 400);
      return json(await finish(db, body.code, body.state));
    }
    if (body.action === "cron") {
      const { data: ok } = await db.rpc("check_cron_key", { k: body.key || "" });
      if (!ok) return json({ error: "non autorizzato" }, 403);
      await db.rpc("cleanup_bank_public");
      const { data: links } = await db.from("bank_links").select("id").eq("status", "active");
      let n = 0, err = 0;
      for (const l of links || []) { try { n += (await syncLink(db, l.id)).n; } catch { err++; } }
      return json({ links: (links || []).length, n, err });
    }
    return json({ error: "azione sconosciuta" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 502);
  }
});
