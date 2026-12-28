import { adminClient } from "./_push.js";

// Iscrizioni dal server: prima la tabella iscrizioni; se grant/RLS
// la bloccano (come successo a Ezio), riserva in push_state id=3,
// tabella già concessa al server. L'elenco unisce entrambe.
async function readFallback(sb) {
  const { data, error } = await sb.from("push_state").select("seen").eq("id", 3).maybeSingle();
  if (error) throw error;
  return Array.isArray(data?.seen?.registrations) ? data.seen.registrations : [];
}
async function writeFallback(sb, registrations) {
  const { error } = await sb.from("push_state").upsert(
    { id: 3, seen: { registrations }, aggiornato_il: new Date().toISOString() },
    { onConflict: "id" },
  );
  if (error) throw error;
}
export async function listRegistrations() {
  const sb = adminClient();
  const byId = new Map();
  const { data, error } = await sb.from("iscrizioni").select("*").order("created_at");
  if (!error) for (const r of data || []) byId.set(r.id, r);
  for (const r of await readFallback(sb)) if (!byId.has(r.id)) byId.set(r.id, r);
  return [...byId.values()].sort((a,b)=>String(a.created_at||"").localeCompare(String(b.created_at||"")));
}
export async function insertRegistration(row) {
  const sb = adminClient();
  const { error } = await sb.from("iscrizioni").insert(row);
  if (!error) return { stored: "iscrizioni" };
  const all = await readFallback(sb);
  if (!all.some((r) => r.id === row.id)) { all.push(row); await writeFallback(sb, all); }
  return { stored: "riserva", tableError: error.message };
}
export async function updateRegistration(id, partecipanti) {
  const sb = adminClient();
  const { error, count } = await sb.from("iscrizioni").update({ partecipanti }, { count: "exact" }).eq("id", id);
  const all = await readFallback(sb);
  const hit = all.some((r) => r.id === id);
  if (hit) await writeFallback(sb, all.map((r) => r.id === id ? { ...r, partecipanti } : r));
  if (error && !hit) throw error;
  return { updated: Boolean(count || hit) };
}
export async function deleteRegistration(id) {
  const sb = adminClient();
  const { error } = await sb.from("iscrizioni").delete().eq("id", id);
  const all = await readFallback(sb);
  if (all.some((r) => r.id === id)) await writeFallback(sb, all.filter((r) => r.id !== id));
  else if (error) throw error;
  return { deleted: true };
}
