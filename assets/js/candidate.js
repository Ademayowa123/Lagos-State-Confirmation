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

  const whoHtml = `
    <div class="avatar sm">${esc(initials(me.full_name))}</div>
    <strong>${esc(me.full_name)}</strong>`;
  $("who").innerHTML = whoHtml;
  $("examwho").innerHTML = whoHtml;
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

  // An exam that has not been submitted keeps the candidate on the exam page
  // (this is what happens after a refresh). An expired one is submitted for them.
  const open = rows.find((r) => !r.submitted_at);
  if (open) return openAttempt(open.id, true);

  leaveExam();
  const past = rows.filter((r) => r.submitted_at);

  view.innerHTML = `
    <div class="card">
      <h2 style="margin-top:0">Welcome, ${esc(me.full_name)}</h2>
      <p class="muted">The exam has four sections. Start any section, finish them in any order, then submit.</p>
      <div class="row">
        <button id="start">Start a new practice exam</button>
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

async function openAttempt(id, restore = false) {
  const { data, error } = await sb.rpc("get_attempt", { p_id: id });
  if (error) return fail(error);

  attempt = data;
  answers = data.answers || {};
  done = data.section_done || {};

  if (attempt.submitted) return showResult();

  enterExam();
  startTimer();

  // After a refresh, go back to the section and question the candidate was on
  const pos = restore ? readPos() : null;
  if (pos && pos.sec && SECTIONS.some((s) => s.key === pos.sec)) {
    showSection(pos.sec, pos.idx);
  } else {
    showSections();
  }
}

// While an exam is open the header keeps only the logo and the colour toggle
// (no name, no Log out). Name, progress and timer move to the bar under it.
function enterExam() {
  document.body.classList.add("in-exam");
  $("exambar").hidden = false;
  updateExamBar();
}

function leaveExam() {
  document.body.classList.remove("in-exam");
  $("exambar").hidden = true;
  $("timer").textContent = "";
}

// "34 / 200 answered" in the exam bar
function updateExamBar() {
  const total = SECTIONS.reduce((n, s) => n + qs(s.key).length, 0);
  const answered = SECTIONS.reduce((n, s) => n + answeredIn(s.key), 0);
  $("examcount").textContent = `${answered} / ${total} answered`;
}

// Remember which section and question is on screen, so a refresh can return to it
function savePos(sec, idx) {
  try {
    sessionStorage.setItem("exam-pos", JSON.stringify({ id: attempt.id, sec, idx }));
  } catch (e) {
    // storage not available: a refresh returns to the section cards instead
  }
}

function readPos() {
  try {
    const p = JSON.parse(sessionStorage.getItem("exam-pos"));
    return p && p.id === attempt.id ? p : null;
  } catch (e) {
    return null;
  }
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
  savePos(null, 0);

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
    if (await confirmSubmit()) finish(false);
  };
}

// Before submitting: answered and unanswered questions in each section
function confirmSubmit() {
  let answered = 0;
  let unanswered = 0;

  const rows = SECTIONS.map((s) => {
    const t = qs(s.key).length;
    const a = answeredIn(s.key);
    answered += a;
    unanswered += t - a;

    return `
      <div class="sum-row">
        <span>${s.label}</span>
        <span><b class="sum-ok">${a}</b> answered &middot; <b class="${t - a ? "sum-warn" : "sum-ok"}">${t - a}</b> unanswered</span>
      </div>`;
  }).join("");

  return showModal({
    title: "Submit your exam?",
    body: `
      <div class="sum">
        ${rows}
        <div class="sum-row sum-total">
          <span>Total</span>
          <span><b class="sum-ok">${answered}</b> answered &middot; <b class="${unanswered ? "sum-warn" : "sum-ok"}">${unanswered}</b> unanswered</span>
        </div>
      </div>
      <p style="margin-top:14px">${unanswered ? `You still have <b>${unanswered}</b> unanswered question(s). ` : ""}You can't change your answers after you submit.</p>`,
    actions: [
      { label: "Go back", value: false, cls: "ghost", cancel: true },
      { label: "Submit exam", value: true },
    ],
  });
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
  savePos(key, curIdx);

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
  updateExamBar();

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

let reviewOpen = false;            // is the detailed feedback showing?
let reviewSec = "all";             // section filter: "all" or a section key
let reviewStatus = "all";          // category filter: all | correct | wrong | unanswered

const ICON_DOC = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>`;
const ICON_CHEV = `<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;

function showResult() {
  leaveExam();
  const sc = attempt.scores;

  // Start every review collapsed, showing everything
  reviewOpen = false;
  reviewSec = "all";
  reviewStatus = "all";

  view.innerHTML = `
    <!-- Total score -->
    <div class="card hero-score">
      <div class="ring ${band(pct(sc.total))}" style="--p:${pct(sc.total)}"><div>${pct(sc.total)}%</div></div>
      <div class="big">${sc.total.correct} / ${sc.total.total}</div>
      <div class="muted">Your score</div>
    </div>

    <!-- Score for each section -->
    <div class="grid">
      ${SECTIONS.map((s) => `
        <div class="card">
          <h3 style="margin-top:0">${s.label}</h3>
          <div class="big" style="font-size:1.4rem">${sc[s.key] ? sc[s.key].correct + " / " + sc[s.key].total : "-"}</div>
          <div class="bar ${band(pct(sc[s.key]))}" style="margin-top:10px"><i style="width:${pct(sc[s.key])}%"></i></div>
        </div>`).join("")}
    </div>

    <div class="card"><button onclick="home()">Back to home</button></div>

    <!-- Detailed feedback: collapsed until the candidate opens it -->
    <div id="review"></div>`;

  renderReview();
  window.scrollTo(0, 0);
}

// Every question of the attempt, with how the candidate did on it
function reviewItems() {
  const items = [];

  SECTIONS.forEach((s) => {
    qs(s.key).forEach((q, i) => {
      const mine = answers[q.id];
      const status = mine === undefined ? "unanswered" : mine === q.correct_index ? "correct" : "wrong";
      items.push({ q, sec: s, n: i + 1, mine, status });
    });
  });

  return items;
}

// Draws the toggle button and, when open, the filters and the questions
function renderReview() {
  const all = reviewItems();

  let html = `
    <button class="review-toggle ${reviewOpen ? "open" : ""}" onclick="toggleReview()">
      ${ICON_DOC}
      <span>${reviewOpen ? "Collapse Detailed Feedback" : `Show All ${all.length} Questions Feedback`}</span>
      ${ICON_CHEV}
    </button>`;

  if (reviewOpen) {
    // Questions in the chosen section, then in the chosen category
    const inSec = all.filter((x) => reviewSec === "all" || x.sec.key === reviewSec);
    const count = (st) => inSec.filter((x) => x.status === st).length;
    const shown = inSec.filter((x) => reviewStatus === "all" || x.status === reviewStatus);

    const sectionChips = [["all", `All Sections (${all.length})`]].concat(
      SECTIONS.map((s) => [s.key, `${s.label} (${all.filter((x) => x.sec.key === s.key).length})`])
    );

    const statusChips = [
      ["all", `All Questions (${inSec.length})`],
      ["correct", `&#10003; Answered Correctly (${count("correct")})`],
      ["wrong", `&#10007; Missed / Incorrect (${count("wrong")})`],
      ["unanswered", `&#9888; Unanswered (${count("unanswered")})`],
    ];

    const label = { correct: "Correct", wrong: "Incorrect", unanswered: "Unanswered" };
    const badge = { correct: "done", wrong: "bad", unanswered: "prog" };

    html += `
      <div class="card review-card">
        <h3 style="margin-top:0">Complete Examination Question Feedback</h3>
        <p class="muted">Detailed breakdown of all ${all.length} questions. See what you answered correctly, what you missed with the correct choice, and what you left unanswered.</p>

        <div class="muted small">Section</div>
        <div class="fchips">
          ${sectionChips.map(([key, text]) => `
            <button class="fchip ${reviewSec === key ? "on" : ""}" onclick="setReviewSec('${key}')">${text}</button>`).join("")}
        </div>

        <div class="muted small">Category</div>
        <div class="fchips">
          ${statusChips.map(([key, text]) => `
            <button class="fchip ${reviewStatus === key ? "on" : ""}" onclick="setReviewStatus('${key}')">${text}</button>`).join("")}
        </div>

        ${shown.map((x) => `
          <div class="q">
            <div class="rv-meta">
              <span class="badge ${badge[x.status]}">${label[x.status]}</span>
              <span class="muted small">${x.sec.label} &middot; Question ${x.n}</span>
            </div>
            <strong>${esc(x.q.question)}</strong>
            ${x.q.options.map((o, j) => `
              <div class="opt ${j === x.q.correct_index ? "right" : j === x.mine ? "wrong" : ""}">
                <span>${"ABCD"[j]}. ${esc(o)}${j === x.mine ? " (your answer)" : ""}</span>
              </div>`).join("")}
            ${x.q.explanation ? `<div class="expl">${esc(x.q.explanation)}</div>` : ""}
          </div>`).join("") || `<p class="muted">No questions match this filter.</p>`}
      </div>`;
  }

  $("review").innerHTML = html;
}

function toggleReview() {
  reviewOpen = !reviewOpen;
  renderReview();
  if (reviewOpen) $("review").scrollIntoView({ behavior: "smooth", block: "start" });
}

function setReviewSec(key) {
  reviewSec = key;
  renderReview();
}

function setReviewStatus(st) {
  reviewStatus = st;
  renderReview();
}