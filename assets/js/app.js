/* ==========================================================================
   app.js - shared setup used by every page

   1. Supabase connection
   2. Exam sections
   3. Small helpers
   4. Sign-in guard
   5. Modals (replace the browser's alert / confirm)
   6. Change password
   7. Log out
   ========================================================================== */


/* ---------- 1. Supabase connection ---------- */

const SUPABASE_URL = "https://tbkamrywaeckiuxicfei.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_lSZF82pr8TmfzrBKBOfP9g_tHo5vrid";
const AUTH_DOMAIN = "login.confirmation.internal"; // must match USERNAME_AUTH_DOMAIN on the edge function

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);


/* ---------- 2. Exam sections ---------- */

const SECTIONS = [
  { key: "civil_service_rules",   label: "Public Civil Service Rules" },
  { key: "financial_regulations", label: "Financial Regulations" },
  { key: "common_law",            label: "Common Law" },
  { key: "local_acts",            label: "Local Acts" },
];

const sectionLabel = (k) => (SECTIONS.find((s) => s.key === k) || {}).label || k;


/* ---------- 3. Small helpers ---------- */

// Shortcut for document.getElementById
const $ = (id) => document.getElementById(id);

// Makes text safe to place inside HTML
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

// "ade.bola" -> "ade.bola@login.confirmation.internal"
const toEmail = (id) => {
  id = id.trim().toLowerCase();
  return id.includes("@") ? id : `${id}@${AUTH_DOMAIN}`;
};

// "Ade Bola Johnson" -> "AB"
const initials = (n) =>
  n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// Colour band for a percentage score: red, yellow, almost green, green
const band = (p) => (p >= 75 ? "green" : p >= 60 ? "lime" : p >= 40 ? "yellow" : "red");

const homeFor = (role) => (role === "admin" ? "admin.html" : "candidate.html");


/* ---------- 4. Sign-in guard ---------- */

// Returns the logged-in user's profile row, or null if nobody is logged in.
async function getProfile() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;

  const { data } = await sb
    .from("profiles")
    .select("*")
    .eq("user_id", session.user.id)
    .maybeSingle();

  return data;
}

// Call at the top of a protected page. Returns the profile, or redirects away.
async function requireRole(role) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    location.href = "login.html";
    return null;
  }

  const p = await getProfile();
  if (!p) {
    await sb.auth.signOut();
    location.href = "login.html";
    return null;
  }

  if (p.role !== role) {
    location.href = homeFor(p.role);
    return null;
  }

  return p;
}


/* ---------- 5. Modals (replace the browser's alert / confirm) ---------- */

// Turns plain text into a paragraph, keeping line breaks
const para = (m) => `<p>${esc(m).replace(/\n/g, "<br>")}</p>`;

/*
  showModal({ title, body, actions }) -> Promise
  Each action: { label, value, cls, cancel, keep, run }
    value  what the promise resolves to when the button is clicked
    cls    extra button class ("ghost" or "danger")
    cancel marks the button used for Esc / clicking outside
    keep   keep the modal open after the click
    run    function(button, close) run on click
*/
function showModal({ title = "", body = "", actions = [{ label: "OK", value: true }] }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;

    // Build the overlay and the dialog box
    const ov = document.createElement("div");
    ov.className = "modal-overlay";
    ov.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <h3 id="modal-title">${esc(title)}</h3>
        <div class="modal-body">${body}</div>
        <div class="modal-actions">
          ${actions.map((a, i) => `<button data-i="${i}" class="${a.cls || ""}">${esc(a.label)}</button>`).join("")}
        </div>
      </div>`;

    const btns = () => [...ov.querySelectorAll("button")];
    const dismissAction = actions.find((a) => a.cancel) || actions[actions.length - 1];

    // Closing: remove the dialog, give focus back, hand the value to the caller
    const close = (v) => {
      document.removeEventListener("keydown", onKey);
      ov.remove();
      if (opener && opener.focus) opener.focus();
      resolve(v);
    };

    // Keyboard: Esc cancels, Enter submits, Tab stays inside the dialog
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(dismissAction.value);
      }

      if (e.key === "Enter" && e.target.tagName === "INPUT") {
        e.preventDefault();
        btns().pop().click();
      }

      if (e.key === "Tab") {
        const b = btns();
        const first = b[0];
        const last = b[b.length - 1];

        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    // Clicking the dark area outside the dialog cancels
    ov.addEventListener("mousedown", (e) => {
      if (e.target === ov) close(dismissAction.value);
    });

    // Clicking a button
    ov.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;

      const a = actions[+btn.dataset.i];
      if (a.run) a.run(btn, close);
      if (!a.keep) close(a.value);
    });

    document.addEventListener("keydown", onKey);
    document.body.appendChild(ov);
    (ov.querySelector("input") || btns().pop()).focus();
  });
}

// Yes / no question. Resolves to true or false.
const confirmBox = (message, o = {}) =>
  showModal({
    title: o.title || "Please confirm",
    body: para(message),
    actions: [
      { label: o.cancelText || "Cancel", value: false, cls: "ghost", cancel: true },
      { label: o.confirmText || "Confirm", value: true, cls: o.danger ? "danger" : "" },
    ],
  });

// Message with a single OK button.
const alertBox = (message, o = {}) =>
  showModal({
    title: o.title || "Notice",
    body: para(message),
    actions: [{ label: "OK", value: true }],
  });


/* ---------- 6. Change password ---------- */

// Lets the logged-in user (candidate or admin) change their own password.
function changePasswordModal() {
  return showModal({
    title: "Change password",
    body: `
      <label for="cp-old">Current password</label>
      <input id="cp-old" type="password" autocomplete="current-password">

      <label for="cp-new">New password (at least 8 characters)</label>
      <input id="cp-new" type="password" autocomplete="new-password">

      <label for="cp-new2">Confirm new password</label>
      <input id="cp-new2" type="password" autocomplete="new-password">

      <div id="cp-msg" class="err" style="display:none"></div>`,
    actions: [
      { label: "Cancel", value: false, cls: "ghost", cancel: true },
      {
        label: "Change password",
        keep: true,
        run: async (btn, close) => {
          const msg = (t) => {
            const m = $("cp-msg");
            m.textContent = t;
            m.style.display = "block";
          };
          const reset = () => {
            btn.disabled = false;
            btn.textContent = "Change password";
          };

          const o = $("cp-old").value;
          const n = $("cp-new").value;
          const n2 = $("cp-new2").value;

          // Check what was typed
          if (!o || !n || !n2) return msg("Fill in all the fields.");
          if (n.length < 8) return msg("The new password must be at least 8 characters.");
          if (n !== n2) return msg("The new passwords do not match.");
          if (n === o) return msg("The new password must be different from the current one.");

          btn.disabled = true;
          btn.textContent = "Saving...";

          // Confirm the current password by signing in with it
          const { data: { session } } = await sb.auth.getSession();
          const check = await sb.auth.signInWithPassword({ email: session.user.email, password: o });
          if (check.error) {
            reset();
            return msg("Your current password is not right.");
          }

          // Save the new password
          const up = await sb.auth.updateUser({ password: n });
          if (up.error) {
            reset();
            return msg(up.error.message);
          }

          close(true);
          alertBox("Your password has been changed. Use the new one next time you log in.", {
            title: "Password changed",
          });
        },
      },
    ],
  });
}


/* ---------- 7. Log out ---------- */

async function logout() {
  const ok = await confirmBox("Are you sure you want to log out?", {
    title: "Log out",
    confirmText: "Log out",
  });
  if (!ok) return;

  // The candidate page saves any unsaved answers first
  if (typeof beforeLogout === "function") await beforeLogout();

  await sb.auth.signOut();
  location.href = "login.html";
}