const $ = (id) => document.getElementById(id);

const esc = (s) => {
  const d = document.createElement("div");
  d.textContent = String(s ?? "");
  return d.innerHTML;
};

const safe = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");

// Attach a listener only if the element exists
const on = (id, evt, fn) => { const el = $(id); if (el) el.addEventListener(evt, fn); };

let lastList = [];
let pending = { institutions: [], topics: [] };

function say(text, cls = "bot") {
  const el = document.createElement("div");
  el.className = "m " + cls;
  el.textContent = text;
  $("msgs").appendChild(el);
  $("msgs").scrollTop = 1e9;
  return el;
}

async function post(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  let data = null;
  try { data = await r.json(); } catch {}

  if (!r.ok) {
    const e = new Error(data?.error || "Request failed");
    e.status = r.status;
    e.data = data;
    throw e;
  }

  return data;
}

/* ---------- RESULTS ---------- */

function show(list) {
  lastList = list;
  $("n").textContent = list.length ? `(${list.length})` : "";

  if (!list.length) {
    $("out").innerHTML = '<p class="sub">No matches. Try broader topics.</p>';
    return;
  }

  $("out").innerHTML = list.map((p, i) => {
    const papers = (p.papers || []).map((x) =>
      `<li><a href="${esc(safe(x.doi))}" target="_blank" rel="noopener">${esc(x.title || "Untitled")}</a> (${esc(x.year)})</li>`
    ).join("");

    return `<article class="card">
      <h3>${esc(p.name)}</h3>
      <div class="sub">${esc(p.institution)} · ${esc(p.paperCount)} matching paper${p.paperCount === 1 ? "" : "s"}</div>
      <ul>${papers}</ul>
      <button type="button" data-d="${i}" style="padding:8px 14px;margin-right:8px">View details</button>
      <button type="button" data-i="${i}" style="padding:8px 14px">✉ Write email</button>
    </article>`;
  }).join("");
}

/* ---------- CHAT SEARCH ---------- */

on("f", "submit", async (e) => {
  e.preventDefault();

  const text = $("q").value.trim();
  if (!text) return;

  say(text, "user");
  $("q").value = "";
  $("b").disabled = true;

  const bot = say("Reading that…");

  try {
        let query;

        try {
          query = await post("/api/parse-query", { text });
        } catch (err) {
          // One automatic retry for temporary AI or gateway failures
          if ([502, 503, 504].includes(err.status)) {
            bot.textContent = "AI is slow, retrying…";
            query = await post("/api/parse-query", { text });
          } else {
            throw err;
          }
        }

    pending.institutions = [...new Set([...pending.institutions, ...query.institutions])];
    pending.topics = [...new Set([...pending.topics, ...query.topics])];

    if (!pending.institutions.length) {
      bot.textContent = "Which schools should I search?";
      return;
    }

    if (!pending.topics.length) {
      bot.textContent = "Which research topics are you interested in?";
      return;
    }

    bot.textContent = `Searching ${pending.institutions.join(", ")} for ${pending.topics.join(", ")}…`;

    const res = await post("/api/search-professors", {
      institutions: pending.institutions,
      topics: pending.topics
    });

    pending = { institutions: [], topics: [] };

    show(res.professors);

    const schools = res.institutions.map((s) => s.name).join(" and ");
    bot.textContent = res.professors.length
      ? `Found ${res.professors.length} researchers at ${schools}. Seniority is estimated from last-author position on recent papers.`
      : `No matches at ${schools}. Try broader topics.`;

    if (res.unresolved?.length) {
      bot.textContent += ` Couldn't find: ${res.unresolved.join(", ")}.`;
    }
  } catch (err) {
    console.error(err);
    bot.className = "m err";
    bot.textContent = [503, 504].includes(err.status)
      ? "The AI is busy. Try again in a minute."
      : "Something went wrong. Try rephrasing.";
  } finally {
    $("b").disabled = false;
    $("q").focus();
  }
});

say('Hi! Try: "Find professors at UNC or NC State studying AI or environment."');

/* ---------- PROFILE (saved in this browser) ---------- */

const PROFILE_KEY = "rp_profile";

function getProfile() {
  return {
    name: ($("pn")?.value || "").trim(),
    intro: ($("pi")?.value || "").trim(),
    project: ($("pp")?.value || "").trim()
  };
}

try {
  const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}");
  if ($("pn")) $("pn").value = saved.name || "";
  if ($("pi")) $("pi").value = saved.intro || "";
  if ($("pp")) $("pp").value = saved.project || "";
} catch {}

["pn", "pi", "pp"].forEach((id) =>
  on(id, "input", () => {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(getProfile())); } catch {}
  })
);

/* ---------- CARD BUTTONS (email + details) ---------- */

on("out", "click", async (e) => {
  /* Write email */
  const emailBtn = e.target.closest("[data-i]");

  if (emailBtn) {
    const prof = lastList[emailBtn.dataset.i];
    const profile = getProfile();

    if (!profile.name || !profile.project) {
      if ($("prof")) $("prof").open = true;
      say("Fill in your name and project first (Your profile), then click Write email again.", "err");
      return;
    }

    emailBtn.disabled = true;
    emailBtn.textContent = "Writing…";

    try {
      const r = await post("/api/draft-email", {
        profile,
        professor: { name: prof.name, institution: prof.institution },
        paper: prof.papers[0]
      });

      $("draft").value = r.email;
      $("modal").style.display = "flex";
    } catch (err) {
      console.error(err);
      say("Couldn't write that email. Try again in a moment.", "err");
    } finally {
      emailBtn.disabled = false;
      emailBtn.textContent = "✉ Write email";
    }

    return;
  }

  /* View details */
  const detailBtn = e.target.closest("[data-d]");
  if (!detailBtn) return;

  const prof = lastList[detailBtn.dataset.d];
  $("pmb").innerHTML = '<p class="sub">Loading…</p>';
  $("pm").style.display = "flex";

  try {
    const d = await post("/api/professor", { authorId: prof.authorId });

    const papers = d.papers.map((p) =>
      `<div style="margin:10px 0"><b>${esc(p.title)}</b> <span class="sub">(${esc(p.year)} · ${esc(p.citations)} citations)</span>
       <div class="sub" style="margin-top:4px">${esc(p.abstract)}</div></div>`
    ).join("");

    $("pmb").innerHTML = `
      <h2 style="margin:0">${esc(d.name)}</h2>
      <div class="sub">${esc(d.institution)}${d.orcid ? " · ORCID " + esc(d.orcid.split("/").pop()) : ""}</div>
      <p class="sub">${esc(d.stats.works)} papers · ${esc(d.stats.citations)} citations · h-index ${esc(d.stats.hIndex)}</p>
      ${d.summary ? `<h4>What they study</h4><p>${esc(d.summary)}</p>` : ""}
      <h4>Main topics</h4><p>${d.topics.map((t) => esc(t)).join(" · ")}</p>
      <h4>Often publishes with</h4><p>${d.coauthors.map((c) => esc(c.name) + " (" + c.count + ")").join(", ")}</p>
      <h4>Recent papers</h4>${papers}`;
  } catch (err) {
    console.error(err);
    $("pmb").innerHTML = '<p class="m err">Couldn\'t load details. Try again.</p>';
  }
});

/* ---------- MODALS ---------- */

on("copy", "click", async () => {
  try {
    await navigator.clipboard.writeText($("draft").value);
    $("copy").textContent = "Copied!";
  } catch {
    // Clipboard blocked: select the text so the student can press Ctrl+C
    $("draft").select();
    $("copy").textContent = "Press Ctrl+C";
  }
  setTimeout(() => ($("copy").textContent = "Copy"), 1500);
});

on("close", "click", () => ($("modal").style.display = "none"));
on("pmx", "click", () => ($("pm").style.display = "none"));

/* ---------- TABS ---------- */

function showTab(which) {
  const opp = which === "opp";
  $("tProf").classList.toggle("on", !opp);
  $("tOpp").classList.toggle("on", opp);
  $("tProf").setAttribute("aria-selected", String(!opp));
  $("tOpp").setAttribute("aria-selected", String(opp));
  $("out").hidden = opp;
  $("opp").hidden = !opp;
  if (opp) renderOpps();
}

on("tProf", "click", () => showTab("prof"));
on("tOpp", "click", () => showTab("opp"));

/* ---------- OPPORTUNITIES ---------- */

const OPPS = window.OPPORTUNITIES || [];
const DAY = 86400000;

// Days from today (local) to an ISO date; negative once it has passed
function daysUntil(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - today) / DAY);
}

function dueBadge(o) {
  const n = daysUntil(o.deadline);
  if (n < 0) return '<span class="due shut">Closed for 2027</span>';
  if (o.approx) return '<span class="due">Date TBA</span>';
  if (n === 0) return '<span class="due soon">Due today</span>';
  return `<span class="due${n <= 21 ? " soon" : ""}">${n} day${n === 1 ? "" : "s"} left</span>`;
}

const COST_TAG = {
  free: '<span class="tag money">Free</span>',
  stipend: '<span class="tag money">Pays you</span>',
  paid: '<span class="tag pay">Tuition</span>'
};

const gradeText = (g) => g.length === 1 ? `Grade ${g[0]} now` : `Grades ${g[0]}–${g[g.length - 1]} now`;

// Fill the subject filter from the data
if ($("os")) {
  [...new Set(OPPS.flatMap((o) => o.subjects))].sort().forEach((s) => {
    const opt = document.createElement("option");
    opt.value = opt.textContent = s;
    $("os").appendChild(opt);
  });
}

function renderOpps() {
  if (!$("olist")) return;

  const q = ($("oq").value || "").trim().toLowerCase();
  const subject = $("os").value;
  const grade = Number($("og").value) || 0;
  const cost = $("oc").value;
  const showClosed = $("ox").checked;

  const open = OPPS.filter((o) => daysUntil(o.deadline) >= 0).length;
  $("ocount").textContent = `(${open} open)`;

  const list = OPPS.filter((o) => {
    if (!showClosed && daysUntil(o.deadline) < 0) return false;
    if (subject && !o.subjects.includes(subject)) return false;
    if (grade && !o.grades.includes(grade)) return false;
    // "Free" includes programs that pay you
    if (cost === "free" && o.cost === "paid") return false;
    if (cost && cost !== "free" && o.cost !== cost) return false;
    if (q) {
      const hay = [o.name, o.host, o.location, o.blurb, o.eligibility, ...o.subjects].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    // Open programs first, soonest deadline first; closed ones at the end
    const ca = daysUntil(a.deadline) < 0, cb = daysUntil(b.deadline) < 0;
    if (ca !== cb) return ca ? 1 : -1;
    return a.deadline.localeCompare(b.deadline);
  });

  $("onote").textContent =
    `${list.length} program${list.length === 1 ? "" : "s"}, soonest deadline first. ` +
    `Checked against each official site in ${window.OPPORTUNITIES_CHECKED || "2026"}; confirm there before you apply.`;

  if (!list.length) {
    $("olist").innerHTML = '<p class="sub">No programs match. Try clearing a filter.</p>';
    return;
  }

  $("olist").innerHTML = list.map((o) => {
    const closed = daysUntil(o.deadline) < 0;
    return `<article class="card${closed ? " closed" : ""}">
      <div class="ohead">
        <div>
          <h3>${esc(o.name)}</h3>
          <div class="sub">${esc(o.host)} · ${esc(o.location)}</div>
        </div>
        ${dueBadge(o)}
      </div>
      <div class="tags">${COST_TAG[o.cost] || ""}<span class="tag">${esc(gradeText(o.grades))}</span>${o.subjects.map((s) => `<span class="tag">${esc(s)}</span>`).join("")}</div>
      <p style="margin:6px 0;font-size:14px;line-height:1.5">${esc(o.blurb)}</p>
      <dl class="facts">
        <dt>Deadline</dt><dd>${esc(o.deadlineText)}</dd>
        <dt>Dates</dt><dd>${esc(o.dates)}</dd>
        <dt>Who</dt><dd>${esc(o.eligibility)}</dd>
        <dt>Cost</dt><dd>${esc(o.costText)}</dd>
      </dl>
      <a href="${esc(safe(o.url))}" target="_blank" rel="noopener">Official page ↗</a>
    </article>`;
  }).join("");
}

["oq", "os", "og", "oc", "ox"].forEach((id) => {
  on(id, "input", renderOpps);
  on(id, "change", renderOpps);
});

renderOpps();
