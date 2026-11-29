/* ==========================================================================
   admin.js - the admin portal

   1. State and start-up
   2. Talking to the edge function
   3. Candidates tab
   4. Questions tab
   5. Bulk import of questions
   6. Results tab
   7. Settings tab
   ========================================================================== */


/* ---------- 1. State and start-up ---------- */

let admin;                         // the logged-in admin's profile
const pane = $("pane");            // the area each tab draws into

// Shows an error message as a red paragraph
const errBox = (e) => `<p class="err">${esc(e.message || e)}</p>`;

(async () => {
  admin = await requireRole("admin");
  if (!admin) return;

  $("who").textContent = admin.full_name;

  // Tab buttons: highlight the clicked one and draw its tab
  $("tabs").addEventListener("click", (e) => {
    const t = e.target.dataset.t;
    if (!t) return;

    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b === e.target));
    ({ candidates, questions, results, settings })[t]();
  });

  candidates();
})();


/* ---------- 2. Talking to the edge function ---------- */

// Calls the function that creates candidates and resets their passwords.
// Its address ("smooth-service") is the name Supabase gave it.
async function callManage(body) {
  const { data, error } = await sb.functions.invoke("smooth-service", { body });

  if (error) {
    let m = error.message;
    try {
      m = (await error.context.json()).error || m;
    } catch (_) {
      // keep the generic message
    }
    throw new Error(m);
  }

  if (data && data.error) throw new Error(data.error);
  return data;
}


/* ---------- 3. Candidates tab ---------- */

let candList = [];                 // all candidate profiles
let candStats = {};                // { candidateId: { n: attempts, best: bestPercent } }

// Draws the tab: the add form, then the list
async function candidates() {
  pane.innerHTML = `
    <div class="card">
      <h3>Add candidates</h3>
      <label>Full names, one per line</label>
      <textarea id="names" rows="4" placeholder="Ade Bola Johnson&#10;Chioma Okafor"></textarea>
      <p><button id="add">Create accounts</button></p>
      <div id="out"></div>
    </div>

    <div class="card">
      <div class="list-head">
        <h3>Candidates <span class="badge" id="ccount"></span></h3>
        <input id="csearch" class="search" type="search" placeholder="Search by name or username">
      </div>
      <div id="clist"><p class="muted">Loading...</p></div>
    </div>`;

  $("add").onclick = createAccounts;
  $("csearch").oninput = renderCandidates;
  await loadCandidates();
}

// Fetches the candidates and their submitted attempts
async function loadCandidates() {
  const [{ data: list, error }, { data: att }] = await Promise.all([
    sb.from("profiles").select("*").eq("role", "candidate").order("created_at", { ascending: false }),
    sb.from("attempts").select("candidate_id,scores").not("submitted_at", "is", null),
  ]);

  if (error) {
    $("clist").innerHTML = errBox(error);
    return;
  }

  candList = list;
  candStats = {};

  // Count each candidate's attempts and remember their best score
  (att || []).forEach((a) => {
    const t = a.scores && a.scores.total;
    const p = t && t.total ? Math.round((t.correct / t.total) * 100) : 0;
    const s = candStats[a.candidate_id] || (candStats[a.candidate_id] = { n: 0, best: 0 });

    s.n++;
    s.best = Math.max(s.best, p);
  });

  renderCandidates();
}

// Draws the list, filtered by whatever is typed in the search box
function renderCandidates() {
  const q = (($("csearch") || {}).value || "").trim().toLowerCase();
  const rows = candList.filter(
    (c) => !q || c.full_name.toLowerCase().includes(q) || c.username.toLowerCase().includes(q)
  );

  $("ccount").textContent = q ? `${rows.length} of ${candList.length}` : candList.length;

  $("clist").innerHTML = rows.length
    ? rows.map((c) => {
        const s = candStats[c.user_id];
        return `
          <div class="crow">
            <div class="avatar">${esc(initials(c.full_name))}</div>

            <div class="cinfo">
              <strong>${esc(c.full_name)}</strong>
              <button class="chip cred" title="Click to copy username"
                onclick="copyText('${esc(c.username)}', this)">${esc(c.username)}</button>
            </div>

            <div class="cstat">${s
              ? `<b>${s.n}</b> attempt${s.n > 1 ? "s" : ""} &nbsp;<span class="badge done">Best ${s.best}%</span>`
              : `No attempts yet`}</div>

            <div class="cactions">
              <button class="ghost" onclick="resetPw('${c.user_id}')">Reset password</button>
              <button class="ghost del" onclick="deleteCandidate('${c.user_id}')">Delete</button>
            </div>
          </div>`;
      }).join("")
    : `<p class="muted empty">${candList.length ? "No candidates match your search." : "No candidates yet. Add some above."}</p>`;
}

// Copies text and briefly shows "Copied" on the button
function copyText(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    const o = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => (btn.textContent = o), 1200);
  });
}

// Creates one account per line of names, then shows the logins once
async function createAccounts() {
  const names = $("names").value.split("\n").map((s) => s.trim()).filter(Boolean);
  if (!names.length) return;

  $("add").disabled = true;
  const rows = [];   // table rows to display
  const made = [];   // plain text for "Copy all"

  for (const n of names) {
    try {
      const r = await callManage({ action: "create", fullName: n });
      made.push(`${n}\nUsername: ${r.username}\nPassword: ${r.password}`);
      rows.push(`
        <tr>
          <td>${esc(n)}</td>
          <td class="cred">${esc(r.username)}</td>
          <td class="cred">${esc(r.password)}</td>
        </tr>`);
    } catch (e) {
      rows.push(`
        <tr>
          <td>${esc(n)}</td>
          <td colspan="2" class="err">${esc(e.message)}</td>
        </tr>`);
    }
  }

  $("out").innerHTML = `
    <p>
      <strong>Copy these now. Passwords are not shown again.</strong>
      ${made.length ? ` <button class="ghost" id="copyall">Copy all</button>` : ""}
    </p>
    <div class="scroll">
      <table>
        <tr><th>Name</th><th>Username</th><th>Password</th></tr>
        ${rows.join("")}
      </table>
    </div>`;

  if (made.length) $("copyall").onclick = (e) => copyText(made.join("\n\n"), e.target);

  $("add").disabled = false;
  $("names").value = "";
  loadCandidates();
}

// Sets a candidate's password (typed by the admin, or generated if left blank)
async function resetPw(id) {
  const c = candList.find((x) => x.user_id === id) || {};

  // Step 1: ask for the new password
  const result = await showModal({
    title: "Change password",
    body: `
      <p>Set a new password for <b>${esc(c.full_name || "this candidate")}</b>. Their old password stops working straight away.</p>
      <label for="rp">New password</label>
      <input id="rp" type="text" autocomplete="off" placeholder="Leave blank to generate one automatically">
      <div id="rp-msg" class="err" style="display:none"></div>`,
    actions: [
      { label: "Cancel", value: false, cls: "ghost", cancel: true },
      {
        label: "Set password",
        keep: true,
        run: async (btn, close) => {
          const msg = (t) => {
            const m = $("rp-msg");
            m.textContent = t;
            m.style.display = "block";
          };

          const pw = $("rp").value.trim();
          if (pw && pw.length < 8) return msg("A password you type must be at least 8 characters.");

          btn.disabled = true;
          btn.textContent = "Saving...";

          try {
            close(await callManage({ action: "reset", userId: id, password: pw || undefined }));
          } catch (e) {
            btn.disabled = false;
            btn.textContent = "Set password";
            msg(e.message);
          }
        },
      },
    ],
  });

  if (!result) return;

  // Step 2: show the login to share with the candidate
  await showModal({
    title: "Password changed",
    body: `
      <p>Copy these and share them with the candidate. The password is not shown again.</p>
      <div class="cred-box">
        <div><span>Username</span><b class="cred">${esc(result.username)}</b></div>
        <div><span>Password</span><b class="cred">${esc(result.password)}</b></div>
      </div>`,
    actions: [
      {
        label: "Copy",
        cls: "ghost",
        keep: true,
        run: (btn) => {
          navigator.clipboard
            .writeText(`Username: ${result.username}\nPassword: ${result.password}`)
            .then(() => (btn.textContent = "Copied"));
        },
      },
      { label: "Done", value: true },
    ],
  });
}


// Deletes a candidate: their login, profile and every exam result
async function deleteCandidate(id) {
  const c = candList.find((x) => x.user_id === id) || {};

  const ok = await confirmBox(
    `Delete ${c.full_name || "this candidate"}? Their login and all of their exam results will be permanently deleted. This can't be undone.`,
    { title: "Delete candidate", confirmText: "Delete", danger: true }
  );
  if (!ok) return;

  try {
    await callManage({ action: "delete", userId: id });
  } catch (e) {
    await alertBox(e.message, { title: "Could not delete" });
    return;
  }

  loadCandidates();
}


/* ---------- 4. Questions tab ---------- */

let qFilter = SECTIONS[0].key;     // section currently shown in the list

async function questions() {
  const { data: list, error } = await sb
    .from("questions")
    .select("*")
    .eq("section", qFilter)
    .order("created_at", { ascending: false });
  if (error) return (pane.innerHTML = errBox(error));

  // <option> list of the four sections, with the current one selected
  const secOpts = SECTIONS
    .map((s) => `<option value="${s.key}" ${s.key === qFilter ? "selected" : ""}>${s.label}</option>`)
    .join("");

  pane.innerHTML = `
    <!-- Import from Excel / CSV -->
    <div class="card">
      <h3 style="margin-top:0">Import questions from Excel or CSV</h3>
      <p class="muted">Columns: section, question, option_a, option_b, option_c, option_d, correct (A, B, C or D), explanation (optional).</p>

      <label>Section for every row (use this if your file has no section column)</label>
      <select id="isec">
        <option value="">Use the section column in the file</option>
        ${secOpts}
      </select>

      <label>File (.xlsx, .xls or .csv)</label>
      <input id="ifile" type="file" accept=".xlsx,.xls,.csv">

      <p class="row"><button class="ghost" onclick="downloadTemplate()">Download template</button></p>
      <div id="ipreview"></div>
    </div>

    <!-- Add one question -->
    <div class="card">
      <h3 style="margin-top:0">Add a question</h3>

      <label>Section</label>
      <select id="qs">${secOpts}</select>

      <label>Question</label>
      <textarea id="qt" rows="3"></textarea>

      ${"ABCD".split("").map((l) => `
        <label>Option ${l}</label>
        <input id="o${l}">`).join("")}

      <label>Correct answer</label>
      <select id="qc">
        <option value="0">A</option>
        <option value="1">B</option>
        <option value="2">C</option>
        <option value="3">D</option>
      </select>

      <label>Explanation (optional, shown after submission)</label>
      <textarea id="qe" rows="2"></textarea>

      <p><button id="qadd">Save question</button></p>
      <div id="qmsg"></div>
    </div>

    <!-- Questions already in this section -->
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <h3 style="margin:0">Questions (${list.length})</h3>
        <select id="qf" style="width:auto">${secOpts}</select>
      </div>

      ${list.map((q, i) => `
        <div class="q">
          <strong>${i + 1}. ${esc(q.question)}</strong>
          <div class="muted">${q.options.map((o, j) =>
            `${j === q.correct_index ? "<b>" : ""}${"ABCD"[j]}. ${esc(o)}${j === q.correct_index ? "</b>" : ""}`
          ).join(" &nbsp; ")}</div>
          <div class="row" style="margin-top:6px">
            <button class="ghost" onclick="toggleQ('${q.id}',${!q.active})">${q.active ? "Disable" : "Enable"}</button>
            <button class="danger" onclick="delQ('${q.id}')">Delete</button>
            ${q.active ? "" : `<span class="badge">Disabled</span>`}
          </div>
        </div>`).join("") || `<p class="muted">No questions in this section yet.</p>`}
    </div>`;

  // Changing the filter reloads the list
  $("qf").onchange = (e) => {
    qFilter = e.target.value;
    questions();
  };

  // Choosing a file shows the import preview
  $("ifile").onchange = previewImport;

  // Saving a single question
  $("qadd").onclick = async () => {
    const opts = "ABCD".split("").map((l) => $("o" + l).value.trim());
    const text = $("qt").value.trim();

    if (!text || opts.some((o) => !o)) {
      $("qmsg").innerHTML = errBox("Enter the question and all four options.");
      return;
    }

    const sec = $("qs").value;
    const { error } = await sb.from("questions").insert({
      section: sec,
      question: text,
      options: opts,
      correct_index: +$("qc").value,
      explanation: $("qe").value.trim() || null,
    });

    if (error) {
      $("qmsg").innerHTML = errBox(error);
      return;
    }

    qFilter = sec;
    questions();
  };
}

// Enable or disable a question (disabled ones are not used in new exams)
async function toggleQ(id, active) {
  await sb.from("questions").update({ active }).eq("id", id);
  questions();
}

async function delQ(id) {
  const ok = await confirmBox("Delete this question? This can't be undone.", {
    title: "Delete question",
    confirmText: "Delete",
    danger: true,
  });
  if (!ok) return;

  await sb.from("questions").delete().eq("id", id);
  questions();
}


/* ---------- 5. Bulk import of questions ---------- */

let importRows = [];               // valid rows waiting to be imported

// Different ways a section may be written in a file -> the section key
const SECTION_ALIASES = {
  "public civil service rules": "civil_service_rules",
  "public service rules":       "civil_service_rules",
  "civil service rules":        "civil_service_rules",
  psr:                          "civil_service_rules",

  "financial regulations":      "financial_regulations",
  "financial regulation":       "financial_regulations",
  fr:                           "financial_regulations",

  "common law":                 "common_law",

  "local acts":                 "local_acts",
  "local act":                  "local_acts",
};

// Turns whatever is in the "section" column into a section key (or null)
function normSection(v) {
  const t = String(v || "").trim().toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (SECTION_ALIASES[t]) return SECTION_ALIASES[t];

  const k = t.replace(/ /g, "_");
  return SECTIONS.some((s) => s.key === k) ? k : null;
}

// Downloads an Excel file with the right columns and one example row
function downloadTemplate() {
  const ws = XLSX.utils.json_to_sheet([
    {
      section: "Public Civil Service Rules",
      question: "Example question?",
      option_a: "Option A",
      option_b: "Option B",
      option_c: "Option C",
      option_d: "Option D",
      correct: "B",
      explanation: "Why B is correct (optional)",
    },
  ]);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Questions");
  XLSX.writeFile(wb, "questions-template.xlsx");
}

// Reads the chosen file, checks every row, and shows a summary
async function previewImport(e) {
  const file = e.target.files[0];
  const box = $("ipreview");
  importRows = [];

  if (!file) {
    box.innerHTML = "";
    return;
  }

  // Read the first sheet of the file
  let rows;
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
  } catch (x) {
    box.innerHTML = errBox("Could not read that file.");
    return;
  }

  const forced = $("isec").value;   // section chosen for every row, if any
  const errors = [];                // problems found, shown to the admin
  const counts = {};                // valid questions per section

  rows.forEach((raw, i) => {
    // Lower-case the column names so "Option A" and "option_a" both work
    const r = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ""), String(v).trim()])
    );

    const line = i + 2;             // row number as seen in Excel (row 1 is the header)
    const sec = forced || normSection(r.section);
    const opts = [r.optiona, r.optionb, r.optionc, r.optiond];

    // Correct answer: A-D (or 1-4) -> 0-3
    const c = String(r.correct || r.answer || "").toUpperCase().replace(/[^A-D1-4]/g, "").slice(0, 1);
    const idx = "ABCD".indexOf(c) >= 0 ? "ABCD".indexOf(c) : "1234".indexOf(c);

    // Skip empty rows, report broken ones
    if (!r.question && opts.every((o) => !o)) return;
    if (!sec) return errors.push(`Row ${line}: section not recognised ("${r.section || ""}")`);
    if (!r.question) return errors.push(`Row ${line}: question is empty`);
    if (opts.some((o) => !o)) return errors.push(`Row ${line}: all four options are required`);
    if (idx < 0) return errors.push(`Row ${line}: correct answer must be A, B, C or D`);

    importRows.push({
      section: sec,
      question: r.question,
      options: opts,
      correct_index: idx,
      explanation: r.explanation || null,
    });
    counts[sec] = (counts[sec] || 0) + 1;
  });

  // Summary: how many are valid, per section, and which rows were skipped
  box.innerHTML = `
    <p>
      <strong>${importRows.length}</strong> valid question(s) found${errors.length
        ? `, <span class="err">${errors.length} row(s) skipped</span>`
        : ""}.
    </p>

    ${Object.keys(counts).map((k) => `<div class="muted">${sectionLabel(k)}: ${counts[k]}</div>`).join("")}

    ${errors.length
      ? `<div class="err" style="max-height:140px;overflow:auto">${errors.slice(0, 50).map(esc).join("<br>")}</div>`
      : ""}

    <p><button id="idoit" ${importRows.length ? "" : "disabled"}>Import ${importRows.length} question(s)</button></p>`;

  $("idoit").onclick = runImport;
}

// Saves the valid rows, 200 at a time
async function runImport() {
  const btn = $("idoit");
  btn.disabled = true;
  btn.textContent = "Importing...";

  for (let i = 0; i < importRows.length; i += 200) {
    const { error } = await sb.from("questions").insert(importRows.slice(i, i + 200));
    if (error) {
      $("ipreview").innerHTML = errBox(error);
      return;
    }
  }

  const first = importRows[0].section;
  importRows = [];
  qFilter = first;
  questions();
}


/* ---------- 6. Results tab ---------- */

let resList = [];                  // all submitted attempts

// Score object -> whole-number percentage
const pctOf = (s) => (s && s.total ? Math.round((s.correct / s.total) * 100) : 0);

// Colour band for bars and the total badge: 70%+ good, 50-69% middle, below 50% low
const level = (p) => (p >= 70 ? "good" : p >= 50 ? "mid" : "low");

const nameOf = (a) => (a.profiles ? a.profiles.full_name : "");

async function results() {
  const { data, error } = await sb
    .from("attempts")
    .select("id,submitted_at,scores,profiles(full_name,username)")
    .not("submitted_at", "is", null)
    .order("submitted_at", { ascending: false });
  if (error) return (pane.innerHTML = errBox(error));

  resList = data.filter((a) => a.scores && a.scores.total);

  // Summary figures across every submitted attempt
  const percents = resList.map((a) => pctOf(a.scores.total));
  const people = new Set(resList.map((a) => (a.profiles ? a.profiles.username : a.id)));
  const average = percents.length ? Math.round(percents.reduce((x, y) => x + y, 0) / percents.length) : 0;
  const highest = percents.length ? Math.max(...percents) : 0;

  pane.innerHTML = `
    <!-- Summary -->
    <div class="kpis">
      <div class="kpi"><span>Attempts</span><b>${resList.length}</b></div>
      <div class="kpi"><span>Candidates</span><b>${people.size}</b></div>
      <div class="kpi"><span>Average score</span><b>${average}%</b></div>
      <div class="kpi"><span>Highest score</span><b>${highest}%</b></div>
    </div>

    <!-- List with search and sort -->
    <div class="card">
      <div class="list-head">
        <h3>Submitted attempts <span class="badge" id="rcount"></span></h3>
        <div class="filters">
          <input id="rsearch" class="search" type="search" placeholder="Search by candidate">
          <select id="rsort">
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
            <option value="high">Highest score</option>
            <option value="low">Lowest score</option>
            <option value="name">Name A-Z</option>
          </select>
        </div>
      </div>
      <div id="rlist"></div>
    </div>`;

  $("rsearch").oninput = renderResults;
  $("rsort").onchange = renderResults;
  renderResults();
}

// Draws the list, filtered by the search box and ordered by the sort menu
function renderResults() {
  const q = $("rsearch").value.trim().toLowerCase();
  const sort = $("rsort").value;

  const rows = resList
    .filter((a) => !q || nameOf(a).toLowerCase().includes(q) || (a.profiles && a.profiles.username.toLowerCase().includes(q)))
    .sort((a, b) => {
      if (sort === "high") return pctOf(b.scores.total) - pctOf(a.scores.total);
      if (sort === "low") return pctOf(a.scores.total) - pctOf(b.scores.total);
      if (sort === "name") return nameOf(a).localeCompare(nameOf(b));
      if (sort === "old") return new Date(a.submitted_at) - new Date(b.submitted_at);
      return new Date(b.submitted_at) - new Date(a.submitted_at);
    });

  $("rcount").textContent = q ? `${rows.length} of ${resList.length}` : resList.length;

  $("rlist").innerHTML = rows.length
    ? rows.map((a) => {
        const total = a.scores.total;
        const p = pctOf(total);
        const when = new Date(a.submitted_at).toLocaleString(undefined, {
          day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
        });

        return `
          <div class="rrow">
            <div class="rwho">
              <div class="avatar">${esc(initials(nameOf(a) || "?"))}</div>
              <div class="rname">
                <strong>${esc(nameOf(a))}</strong>
                <span class="muted small">${when}</span>
              </div>
            </div>

            <div class="rsecs">
              ${SECTIONS.map((s) => {
                const sc = a.scores[s.key];
                const sp = pctOf(sc);
                return `
                  <div class="rsec">
                    <div class="rsec-top"><span>${s.label}</span><b>${sc ? sc.correct + "/" + sc.total : "-"}</b></div>
                    <div class="bar ${level(sp)}"><i style="width:${sp}%"></i></div>
                  </div>`;
              }).join("")}
            </div>

            <div class="rtotal ${level(p)}">
              <b>${p}%</b>
              <span>${total.correct}/${total.total}</span>
            </div>
          </div>`;
      }).join("")
    : `<p class="muted empty">${resList.length ? "No attempts match your search." : "No attempts have been submitted yet."}</p>`;
}


/* ---------- 7. Settings tab ---------- */

async function settings() {
  const { data: s, error } = await sb.from("settings").select("*").eq("id", 1).single();
  if (error) return (pane.innerHTML = errBox(error));

  pane.innerHTML = `
    <div class="card">
      <h3 style="margin-top:0">Exam settings</h3>

      <label>Questions per section</label>
      <input id="sq" type="number" min="1" value="${s.questions_per_section}">

      <label>Time allowed (minutes)</label>
      <input id="sd" type="number" min="1" value="${s.duration_minutes}">

      <p><button id="ss">Save</button> <span id="sm" class="muted"></span></p>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Your account</h3>
      <p class="muted">Change the password you use to log in as admin.</p>
      <button class="ghost" onclick="changePasswordModal()">Change my password</button>
    </div>`;

  $("ss").onclick = async () => {
    const { error } = await sb
      .from("settings")
      .update({ questions_per_section: +$("sq").value, duration_minutes: +$("sd").value })
      .eq("id", 1);

    $("sm").textContent = error ? error.message : "Saved. Applies to new attempts.";
  };
}