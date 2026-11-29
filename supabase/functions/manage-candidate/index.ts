/* ==========================================================================
   Edge Function: manage-candidate
   (on the dashboard it is deployed under the address "smooth-service")

   Only a logged-in ADMIN can call it. It does three things:

     { action: "create", fullName }
         Creates a candidate login.
         Returns { username, password }.

     { action: "reset", userId, password? }
         Sets the candidate's password to the one given (at least 8 characters),
         or to a random one if none is given.
         Returns { username, password }.

     { action: "delete", userId }
         Deletes the candidate's login. Their profile and every exam attempt
         are removed with it. Returns { ok: true }.
   ========================================================================== */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";


/* ---------- Settings and small helpers ---------- */

// Candidates log in with a username; behind the scenes it becomes username@AUTH_DOMAIN
const AUTH_DOMAIN = Deno.env.get("USERNAME_AUTH_DOMAIN") ?? "login.confirmation.internal";

// Lets the website call this function from the browser
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Sends a JSON reply
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });


/* ---------- The function ---------- */

Deno.serve(async (req) => {
  // Browsers send an OPTIONS "permission check" first
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    /* Step 1: who is calling? */
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization header." }, 401);

    const caller = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: "Not authenticated." }, 401);

    /* Step 2: are they an admin? (uses the service key, so it can see every profile) */
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: me } = await admin
      .from("profiles")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!me || me.role !== "admin") return json({ error: "Admins only." }, 403);

    const body = await req.json();

    /* Action: create a candidate */
    if (body.action === "create") {
      const fullName = String(body.fullName ?? "").trim();
      if (!fullName) return json({ error: "A full name is required." }, 400);

      // Pick a username that is not taken yet: surname.firstname, then ...2, ...3
      const base = usernameFrom(fullName);
      let username = base;
      let n = 1;
      while (await taken(admin, username)) {
        n++;
        username = `${base}${n}`;
      }

      // Create the login
      const password = tempPassword();
      const { data: created, error: e1 } = await admin.auth.admin.createUser({
        email: `${username}@${AUTH_DOMAIN}`,
        password,
        email_confirm: true,
      });
      if (e1) throw e1;

      // Create the profile (if this fails, undo the login)
      const { error: e2 } = await admin.from("profiles").insert({
        user_id: created.user.id,
        username,
        full_name: fullName.toUpperCase(),
        role: "candidate",
      });
      if (e2) {
        await admin.auth.admin.deleteUser(created.user.id);
        throw e2;
      }

      return json({ username, password });
    }

    /* Action: set or reset a candidate's password */
    if (body.action === "reset") {
      const { data: target } = await admin
        .from("profiles")
        .select("user_id, username, role")
        .eq("user_id", body.userId)
        .maybeSingle();
      if (!target || target.role !== "candidate") return json({ error: "Candidate not found." }, 404);

      // Use the typed password if there is one, otherwise make a random one
      const requested = body.password ? String(body.password) : "";
      if (requested && requested.length < 8) {
        return json({ error: "Password must be at least 8 characters." }, 400);
      }
      const password = requested || tempPassword();

      const { error } = await admin.auth.admin.updateUserById(target.user_id, { password });
      if (error) throw error;

      return json({ username: target.username, password });
    }

    /* Action: delete a candidate */
    if (body.action === "delete") {
      const { data: target } = await admin
        .from("profiles")
        .select("user_id, role")
        .eq("user_id", body.userId)
        .maybeSingle();
      if (!target || target.role !== "candidate") return json({ error: "Candidate not found." }, 404);

      // Deleting the login also removes the profile and all attempts (they cascade)
      const { error } = await admin.auth.admin.deleteUser(target.user_id);
      if (error) throw error;

      return json({ ok: true });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error(e);
    const msg = e instanceof Error ? e.message : (e as { message?: string })?.message ?? "Unexpected error.";
    return json({ error: msg }, 500);
  }
});


/* ---------- Helpers used by the function above ---------- */

// "Ade Bola Johnson" -> "johnson.ade"   (one name only -> "ade")
function usernameFrom(name: string) {
  const p = name.toLowerCase().replace(/[^a-z\s]/g, "").trim().split(/\s+/);
  return p.length === 1 ? p[0] : `${p[p.length - 1]}.${p[0]}`;
}

// Is this username already used?
// deno-lint-ignore no-explicit-any
async function taken(admin: any, u: string) {
  const { data } = await admin
    .from("profiles")
    .select("user_id")
    .eq("username", u)
    .maybeSingle();
  return Boolean(data);
}

// Random 10-character password (no look-alike characters such as 0/O or 1/l)
function tempPassword() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const r = new Uint32Array(10);
  crypto.getRandomValues(r);
  return Array.from(r, (x) => chars[x % chars.length]).join("");
}