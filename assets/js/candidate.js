/* ==========================================================================
   candidate.js - the candidate's pages

   Flow: home -> exam (4 sections, any order) -> submit -> result

   1. State and start-up
   2. Home screen
   3. Opening an attempt and the timer
   4. Section cards
   5. One question per page
   6. Saving answers
   7. Submitting
   8. Result and review
   ========================================================================== */


/* ---------- 1. State and start-up ---------- */

let me;                // the logged-in candidate's profile
let attempt;           // the exam attempt being worked on
let answers = {};      // { questionId: chosenOptionIndex }
let done = {};         // { sectionKey: true } for sections marked completed
let timerId;
let saveT;

const view = $("view");

(async () => {
  me = await requireRole("candidate");
  if (!me) return;

  $("who").textContent = me.full_name;
  home();
})();

// Shows an error message with a Back button
function fail(e) {
  view.innerHTML = `
    <div class="card">
      <p class="err">${esc(e.message || e)}</p>
      <button onclick="home()">Back</button>
    </div>`;
}

// Score object -> whole-number percentage
const pct = (s) => (s && s.total ? Math.round((s.correct / s.total) * 100) : 0);


/* ---------- 2. Home screen ---------- */

async function home() {
  clearInterval(timerId);
  $("timer").textContent = "";

  const { data: rows, error } = await sb
    .from("attempts")
    .select("id,submitted_at,deadline,scores,started_at")
    .eq("candidate_id", me.user_id)
    .order("started_at", { ascending: false });
  if (error) return fail(error);

  const open = rows.find((r) => !r.submitted_at && new Date(r.deadline) > new Date());
  const past = rows.filter((r) => r.submitted_at);

  view.innerHTML = `
    <div class="card">
      <h2 style="margin-top:0">Welcome, ${esc(me.full_name)}</h2>
      <p class="muted">The exam has four sections. Start any section, finish them in any order, then submit.</p>
      <div class="row">
        <button id="start">${open ? "Resume your exam" : "Start a new practice exam"}</button>
        <button class="ghost" onclick="changePasswordModal()">Change password</button>
      </div>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Past attempts</h3>
      ${past.length
        ? `<div class="scroll">
            <table>
              <tr><th>Date</th><th>Score</th><th></th></tr>
              ${past.map((r) => `
                <tr>
                  <td>${new Date(r.submitted_at).toLocaleString()}</td>
                  <td>${r.scores.total.correct}/${r.scores.total.total} (${pct(r.scores.total)}%)</td>
                  <td><button class="ghost" onclick="openAttempt('${r.id}')">Review</button></td>
                </tr>`).join("")}
            </table>
          </div>`
        : `<p class="muted">None yet.</p>`}
    </div>`;

  $("start").onclick = async () => {
    $("start").disabled = true;

    const { data, error } = await sb.rpc("start_attempt");
    if (error) return fail(error);

    openAttempt(data);
  };
}


/* ---------- 3. Opening an attempt and the timer ---------- */

async function openAttempt(id) {
  const { data, error } = await sb.rpc("get_attempt", { p_id: id });
  if (error) return fail(error);

  attempt = data;
  answers = data.answers || {};
  done = data.section_done || {};

  if (attempt.submitted) return showResult();

  startTimer();
  showSections();
}

// Counts down to the attempt's deadline and submits automatically at zero
function startTimer() {
  clearInterval(timerId);
  const el = $("timer");

  const tick = () => {
    const left = Math.max(0, Math.floor((new Date(attempt.deadline) - Date.now()) / 1000));
    const h = Math.floor(left / 3600);
    const m = Math.floor((left % 3600) / 60);
    const s = left % 60;

    el.textContent = `${h ? h + ":" : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
    el.classList.toggle("low", left < 300); // turns red in the last 5 minutes

    if (left === 0) {
      clearInterval(timerId);
      finish(true);
    }
  };

  tick();
  timerId = setInterval(tick, 1000);
}

// Helpers for the current attempt
const qs = (k) => attempt.questions[k] || [];
const answeredIn = (k) => qs(k).filter((q) => answers[q.id] !== undefined).length;


/* ---------- 4. Section cards ---------- */

function showSections() {
  // Submit unlocks once every section that has questions is marked completed
  const all = SECTIONS.every((s) => done[s.key] || !qs(s.key).length);

  view.innerHTML = `
    <div class="grid">
      ${SECTIONS.map((s, i) => {
        const t = qs(s.key).length;
        const a = answeredIn(s.key);
        const st = done[s.key]
          ? `<span class="badge done">Completed</span>`
          : a
            ? `<span class="badge prog">In progress</span>`
            : `<span class="badge">Not started</span>`;

        return `
          <div class="card sec" onclick="openSection('${s.key}')">
            <div class="sec-top">
              <span class="num">${i + 1}</span>
              ${st}
            </div>
            <h3>${s.label}</h3>
            <div class="bar"><i style="width:${t ? Math.round((a / t) * 100) : 0}%"></i></div>
            <p class="muted small">${a} of ${t} answered</p>
          </div>`;
      }).join("")}
    </div>

    <div class="card">
      <button id="sub" ${all ? "" : "disabled"}>Submit exam</button>
      <span class="muted"> ${all ? "" : "Complete all four sections to submit."}</span>
    </div>`;

  $("sub").onclick = async () => {
    const ok = await confirmBox("Submit your exam? You can't change your answers afterwards.", {
      title: "Submit exam",
      confirmText: "Submit",
    });
    if (ok) finish(false);
  };
}

// Opens a section at its first unanswered question
function openSection(key) {
  const i = qs(key).findIndex((q) => answers[q.id] === undefined);
  showSection(key, i < 0 ? 0 : i);
}


/* ---------- 5. One question per page ---------- */

let curSec = null;     // section being answered
let curIdx = 0;        // index of the question on screen

function showSection(key, idx = 0) {
  const list = qs(key);
  curSec = key;
  curIdx = Math.min(Math.max(idx, 0), Math.max(list.length - 1, 0));

  const head = `
    <div class="row sec-head">
      <button class="ghost" onclick="showSections()">&larr; Sections</button>
      <strong>${sectionLabel(key)}</strong>
    </div>`;

  // A section with no questions yet
  if (!list.length) {
    view.innerHTML = head + `
      <div class="card">
        <p class="muted">No questions in this section yet.</p>
        <button onclick="markDone('${key}')">${done[key] ? "Back to sections" : "Mark section as completed"}</button>
      </div>`;
    return;
  }

  const q = list[curIdx];
  const last = curIdx === list.length - 1;

  view.innerHTML = head + `
    <div class="qmeta">
      <span>Question ${curIdx + 1} of ${list.length}</span>
      <span class="muted" id="qans">${answeredIn(key)} answered</span>
    </div>
    <div class="bar"><i style="width:${((curIdx + 1) / list.length) * 100}%"></i></div>

    <div class="card qcard">
      <div class="q">
        <strong class="qtext">${esc(q.question)}</strong>
        ${q.options.map((o, j) => `
          <label class="opt ${answers[q.id] === j ? "sel" : ""}">
            <input type="radio" name="q" ${answers[q.id] === j ? "checked" : ""}
              onchange="pick('${q.id}',${j},this)">
            <span><b>${"ABCD"[j]}.</b> ${esc(o)}</span>
          </label>`).join("")}
      </div>
    </div>

    <div class="qnav">
      <button class="ghost" ${curIdx === 0 ? "disabled" : ""}
        onclick="showSection('${key}',${curIdx - 1})">&larr; Previous</button>
      ${last
        ? `<button onclick="markDone('${key}')">${done[key] ? "Save and go back" : "Finish section"}</button>`
        : `<button onclick="showSection('${key}',${curIdx + 1})">Next &rarr;</button>`}
    </div>

    <div class="card palette">
      <div class="muted small" style="margin:0">Jump to a question</div>
      <div class="dots">
        ${list.map((x, i) => `
          <button class="dot ${answers[x.id] !== undefined ? "ans" : ""} ${i === curIdx ? "cur" : ""}"
            onclick="showSection('${key}',${i})">${i + 1}</button>`).join("")}
      </div>
    </div>`;

  window.scrollTo(0, 0);
}

// Called when an option is tapped
function pick(qid, j, input) {
  answers[qid] = j;

  // Highlight the chosen option
  const group = input.closest(".q");
  group.querySelectorAll(".opt").forEach((l) => l.classList.remove("sel"));
  input.closest(".opt").classList.add("sel");

  // Mark the question as answered in the number buttons and the counter
  const dot = document.querySelectorAll(".dot")[curIdx];
  if (dot) dot.classList.add("ans");
  if ($("qans")) $("qans").textContent = `${answeredIn(curSec)} answered`;

  queueSave();
}

// Marks a section completed (asks first if questions are unanswered)
async function markDone(key) {
  const left = qs(key).length - answeredIn(key);

  if (left) {
    const ok = await confirmBox(`${left} question(s) in this section are unanswered. Mark it completed anyway?`, {
      title: "Unanswered questions",
      confirmText: "Mark completed",
    });
    if (!ok) return;
  }

  done[key] = true;
  await save();
  showSections();
}


/* ---------- 6. Saving answers ---------- */

// Waits 0.7s after the last tap, then saves
function queueSave() {
  clearTimeout(saveT);
  saveT = setTimeout(save, 700);
}

async function save() {
  clearTimeout(saveT);

  if (attempt && !attempt.submitted) {
    await sb.rpc("save_progress", { p_id: attempt.id, p_answers: answers, p_done: done });
  }
}

// Called by logout() in app.js so no answer is lost
async function beforeLogout() {
  await save();
}


/* ---------- 7. Submitting ---------- */

async function finish(timeUp) {
  clearInterval(timerId);
  if (!timeUp) await save();

  view.innerHTML = `
    <div class="card">
      <p>${timeUp ? "Time is up. Submitting your exam..." : "Submitting..."}</p>
    </div>`;

  const { error } = await sb.rpc("submit_attempt", { p_id: attempt.id });
  if (error) return fail(error);

  openAttempt(attempt.id);
}


/* ---------- 8. Result and review ---------- */

function showResult() {
  $("timer").textContent = "";
  const sc = attempt.scores;

  view.innerHTML = `
    <!-- Total score -->
    <div class="card hero-score">
      <div class="ring" style="--p:${pct(sc.total)}"><div>${pct(sc.total)}%</div></div>
      <div class="big">${sc.total.correct} / ${sc.total.total}</div>
      <div class="muted">Your score</div>
    </div>

    <!-- Score for each section -->
    <div class="grid">
      ${SECTIONS.map((s) => `
        <div class="card">
          <h3 style="margin-top:0">${s.label}</h3>
          <div class="big" style="font-size:1.4rem">${sc[s.key] ? sc[s.key].correct + " / " + sc[s.key].total : "-"}</div>
          <div class="bar" style="margin-top:10px"><i style="width:${pct(sc[s.key])}%"></i></div>
        </div>`).join("")}
    </div>

    <div class="card"><button onclick="home()">Back to home</button></div>

    <!-- Every question with the correct answer -->
    ${SECTIONS.map((s) => `
      <div class="card">
        <h3 style="margin-top:0">${s.label}: review</h3>
        ${qs(s.key).map((q, i) => {
          const mine = answers[q.id];
          return `
            <div class="q">
              <strong>${i + 1}. ${esc(q.question)}</strong>
              ${q.options.map((o, j) => `
                <div class="opt ${j === q.correct_index ? "right" : j === mine ? "wrong" : ""}">
                  <span>${"ABCD"[j]}. ${esc(o)}${j === mine ? " (your answer)" : ""}</span>
                </div>`).join("")}
              ${mine === undefined ? `<div class="expl">Not answered.</div>` : ""}
              ${q.explanation ? `<div class="expl">${esc(q.explanation)}</div>` : ""}
            </div>`;
        }).join("") || `<p class="muted">No questions.</p>`}
      </div>`).join("")}`;

  window.scrollTo(0, 0);
}