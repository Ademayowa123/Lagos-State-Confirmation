// Edge Function: manage-candidate
// Only a logged-in admin can call it.
//   { action: "create", fullName }  -> creates a candidate login, returns { username, password }
//   { action: "reset",  userId, password? } -> sets the given password (min 8 chars) or a random one, returns { username, password }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const AUTH_DOMAIN = Deno.env.get("USERNAME_AUTH_DOMAIN") ?? "login.confirmation.internal";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization header." }, 401);

    const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: "Not authenticated." }, 401);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: me } = await admin.from("profiles").select("role").eq("user_id", user.id).maybeSingle();
    if (!me || me.role !== "admin") return json({ error: "Admins only." }, 403);

    const body = await req.json();

    if (body.action === "create") {
      const fullName = String(body.fullName ?? "").trim();
      if (!fullName) return json({ error: "A full name is required." }, 400);
      const base = usernameFrom(fullName);
      let username = base, n = 1;
      while (await taken(admin, username)) { n++; username = `${base}${n}`; }
      const password = tempPassword();
      const { data: created, error: e1 } = await admin.auth.admin.createUser({
        email: `${username}@${AUTH_DOMAIN}`, password, email_confirm: true });
      if (e1) throw e1;
      const { error: e2 } = await admin.from("profiles").insert({
        user_id: created.user.id, username, full_name: fullName.toUpperCase(), role: "candidate" });
      if (e2) { await admin.auth.admin.deleteUser(created.user.id); throw e2; }
      return json({ username, password });
    }

    if (body.action === "reset") {
      const { data: target } = await admin.from("profiles").select("user_id, username, role").eq("user_id", body.userId).maybeSingle();
      if (!target || target.role !== "candidate") return json({ error: "Candidate not found." }, 404);
      const requested = body.password ? String(body.password) : "";
      if (requested && requested.length < 8) return json({ error: "Password must be at least 8 characters." }, 400);
      const password = requested || tempPassword();
      const { error } = await admin.auth.admin.updateUserById(target.user_id, { password });
      if (error) throw error;
      return json({ username: target.username, password });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error(e);
    const msg = e instanceof Error ? e.message : (e as { message?: string })?.message ?? "Unexpected error.";
    return json({ error: msg }, 500);
  }
});

function usernameFrom(name: string) {
  const p = name.toLowerCase().replace(/[^a-z\s]/g, "").trim().split(/\s+/);
  return p.length === 1 ? p[0] : `${p[p.length - 1]}.${p[0]}`;
}
// deno-lint-ignore no-explicit-any
async function taken(admin: any, u: string) {
  const { data } = await admin.from("profiles").select("user_id").eq("username", u).maybeSingle();
  return Boolean(data);
}
function tempPassword() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const r = new Uint32Array(10); crypto.getRandomValues(r);
  return Array.from(r, (x) => chars[x % chars.length]).join("");
}