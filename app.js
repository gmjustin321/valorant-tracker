"use strict";
const main = document.getElementById("main"), tip = document.getElementById("tip");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const day = ms => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const pct = (a, b) => b ? Math.round(100 * a / b) + "%" : "–";
const link = (m, r) => `#/match/${encodeURIComponent(m)}${r ? "/" + r : ""}`;
let state, poll, visit = 0;

const site = window.SITE;       // set only in the hosted demo, which has no server
async function api(path, options) {
  if (site) {
    const [name, query] = path.split("?");
    const body = name === "/api/state" ? site.state : name === "/api/trends" ? site.trends
      : site.matches[new URLSearchParams(query).get("id")];
    if (!body) throw new Error("That match isn't in the demo.");
    return structuredClone(body);
  }
  let res;
  try { res = await fetch(path, options); }
  catch { throw new Error("The app isn't running. Start it again in the terminal, then reload this page."); }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

// ---------- matches ----------
function matchesPage() {
  const p = state.player, regions = { "": "Detect automatically", na: "North America", eu: "Europe", ap: "Asia Pacific", kr: "Korea", br: "Brazil", latam: "Latin America" };
  const canImport = state.hasKey && !state.demo;
  main.innerHTML = `
    <h1>Your matches</h1>
    ${canImport ? `<form id="import">
      <label>Riot ID<input name="riotId" required placeholder="Name#TAG" autocomplete="off" spellcheck="false" value="${p ? esc(p.name + "#" + p.tag) : ""}"></label>
      <label>Region<select name="region">${Object.entries(regions).map(([k, v]) => `<option value="${k}" ${p?.region === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label>Recent matches<select name="count"><option>10</option><option selected>20</option><option>50</option></select></label>
      <button class="primary">Import matches</button>
      <p id="status" role="status"></p></form>`
    : state.demo ? "" : `<p class="muted">You opened the app without an API key, so you can only view saved matches. Restart it with a key to import more.</p>`}
    ${state.matches.length ? `<div class="scroll"><table>
      <thead><tr><th>Map</th><th>Result</th><th>Score</th><th>Agent</th><th>K / D / A</th><th>Combat score</th><th>Headshots</th><th>Rank</th><th>Date</th></tr></thead>
      <tbody>${state.matches.map(m => `<tr class="go" data-go="${link(m.id)}">
        <td><a href="${link(m.id)}">${esc(m.map)}</a></td><td><span class="res ${m.result}">${m.result}</span></td><td>${m.us}–${m.them}</td>
        <td>${esc(m.agent)}</td><td>${m.kills} / ${m.deaths} / ${m.assists}</td><td>${m.acs}</td><td>${m.hs == null ? "–" : m.hs + "%"}</td><td>${esc(m.rank)}</td><td>${day(m.started)}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="muted">No matches yet.${canImport ? " Enter your Riot ID above to import your recent competitive matches." : ""}</p>`}`;
  main.querySelectorAll("[data-go]").forEach(row => row.onclick = () => location.hash = row.dataset.go);
  const form = document.getElementById("import");
  if (!form) return;
  showJob();
  form.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(form);
    try {
      await api("/api/import", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ riotId: f.get("riotId"), region: f.get("region"), count: +f.get("count") }) });
      state.job = { running: true, message: "Starting" };
      showJob();
    } catch (err) { showJob(err.message); }
  };
}

function showJob(error) {
  const box = document.getElementById("status");
  if (!box) return;
  const j = state.job;
  error = error || j.error;
  box.className = error ? "error" : "muted";
  box.textContent = error || (j.message && j.running ? `${j.message}${j.total ? ` (${j.done} of ${j.total})` : ""}…` : j.message || "");
  document.querySelector("#import button").disabled = j.running;
  clearTimeout(poll);
  if (j.running) poll = setTimeout(async () => {
    try { state = await api("/api/state"); } catch (err) { return showJob(err.message); }
    if (!document.getElementById("import")) return;
    if (state.job.running || state.job.error) showJob(); else { header(); matchesPage(); }
  }, 1000);
}

// ---------- match review ----------
const person = p => p ? `<span class="${p.side}">${p.side === "me" ? "You" : esc(p.agent)}</span>` : `<span class="muted">Unknown</span>`;
const buy = n => (n / 1000).toFixed(1) + "k";
function explain(flag, r) {
  return {
    first_death: "<b>You died first.</b> Your team had to play the round a player down.",
    untraded: "<b>Your death wasn't traded.</b> No teammate got your killer within 5 seconds.",
    lost_lead: `<b>Your team lost with a player lead.</b> You were up ${r.lead?.[0]} against ${r.lead?.[1]}.`,
    cheap_loss: `<b>Your team lost to a cheaper buy.</b> Team loadouts were ${buy(r.loadout[0])} against ${buy(r.loadout[1])}.`,
  }[flag];
}
const mapBox = (image, dots) => `<div class="map">${image ? `<img src="${esc(image)}" alt="">` : ""}${dots}</div>`;
const legend = `<div class="key"><span class="Attack">Died on attack</span><span class="Defense">Died on defense</span></div>`;
const at = p => `left:${p[0] * 100}%;top:${p[1] * 100}%`;

async function matchPage(id, wanted, token) {
  const d = await api("/api/match?id=" + encodeURIComponent(id));
  if (token !== visit) return;
  const s = d.summary;
  let current = d.rounds.find(r => r.n === +wanted) ? +wanted : d.worst[0] || 1;
  main.innerHTML = `
    <h1>${s.result} on ${esc(s.map)}, ${s.us}–${s.them}</h1>
    <p class="muted">${esc(s.agent)} · ${s.kills} / ${s.deaths} / ${s.assists} · ${s.acs} combat score${s.hs == null ? "" : ` · ${s.hs}% headshots`} · ${day(s.started)}</p>
    ${d.worst.length ? `<div class="worst"><b>Rounds to review first</b>${d.worst.map(n => `<button data-round="${n}">Round ${n}</button>`).join("")}</div>` : `<p>No costly rounds stood out in this match.</p>`}
    <div class="rounds" role="group" aria-label="Rounds">${d.rounds.map((r, i) => `<button data-round="${r.n}" class="${r.won ? "" : "lost"} ${i && r.side !== d.rounds[i - 1].side ? "half" : ""}"
      aria-label="Round ${r.n}, ${r.won ? "won" : "lost"}, ${r.side}${r.flags.length ? ", " + r.flags.length + " problems" : ""}"><span>${r.n}</span><small>${r.won ? "W" : "L"}</small><small class="mark">${"•".repeat(r.flags.length)}</small></button>`).join("")}</div>
    <p class="muted" style="margin:0;font-size:13px">Dots show how many problems were found in a lost round.</p>
    <div class="split"><section id="round" aria-live="polite"></section>
      <section><h3>Where you died</h3>${legend}${mapBox(d.mapImage, d.rounds.filter(r => r.spot).map(r =>
        `<button class="dot ${r.side}" data-round="${r.n}" style="${at(r.spot)}" data-tip="Round ${r.n}, ${r.side.toLowerCase()}, ${r.won ? "won" : "lost"}" aria-label="Death in round ${r.n}"></button>`).join(""))}</section></div>`;
  const show = n => {
    current = n;
    const r = d.rounds.find(x => x.n === n);
    main.querySelectorAll(".rounds button").forEach(b => b.setAttribute("aria-pressed", +b.dataset.round === n));
    main.querySelectorAll(".dot").forEach(b => b.classList.toggle("on", +b.dataset.round === n));
    const events = r.feed.map(k => ({ t: k.t, k }));
    if (r.plant) events.push({ t: r.plant, text: `Spike planted${r.site ? " at " + esc(r.site) : ""}` });
    if (r.defuse) events.push({ t: r.defuse, text: "Spike defused" });
    events.sort((a, b) => a.t - b.t);
    document.getElementById("round").innerHTML = `
      <h2 style="margin-top:0">Round ${r.n}: ${r.won ? "won" : "lost"} on ${r.side.toLowerCase()}</h2>
      <p class="muted">Score after the round ${r.us}–${r.them}${r.how ? " · " + esc(r.how) : ""} · Team loadouts ${buy(r.loadout[0])} against ${buy(r.loadout[1])}</p>
      ${r.flags.length ? `<ul class="flags">${r.flags.map(f => `<li>${explain(f, r)}</li>`).join("")}</ul>` : r.won ? "" : `<p>Nothing specific stood out in this loss.</p>`}
      <ol class="feed">${events.map(e => e.k
        ? `<li class="${e.k.victim?.side === "me" ? "mine" : ""}"><span class="muted">${clock(e.t)}</span><span>${person(e.k.killer)} killed ${person(e.k.victim)} <span class="muted">${esc(e.k.weapon)}</span></span><span title="Players alive, yours first">${e.k.us}v${e.k.them}</span></li>`
        : `<li class="event"><span>${clock(e.t)}</span><span>${e.text}</span><span></span></li>`).join("")}</ol>`;
  };
  main.querySelectorAll("[data-round]").forEach(b => b.onclick = () => {
    show(+b.dataset.round);
    history.replaceState(null, "", link(id, current));
  });
  show(current);
}

// ---------- trends ----------
function habitCard(h) {
  const heads = h.key === "headshots";
  return `<article class="habit"><h3>${h.title}</h3>
    <p class="muted">${h.strength} · based on ${h.n} ${h.unit}</p>
    <div class="bars" role="img" aria-label="${h.rate}% against ${h.baseline}% for ${h.versus}">
      <span>${h.key === "lead" || h.key === "cheap" ? "Your team" : "You"}</span><div><div class="bar" style="width:${h.rate}%"></div></div><b>${h.rate}%</b>
      <span>${h.versus[0].toUpperCase() + h.versus.slice(1)}</span><div><div class="bar base" style="width:${h.baseline}%"></div></div><span>${h.baseline}%</span></div>
    <p class="muted">${heads ? "Share of hits that were headshots (higher is better)" : `How often this happened, as a share of ${h.unit}`}, in these same matches.</p>
    ${h.lost ? `<p>Your team lost ${h.lost[0]} of the ${h.lost[1]} rounds where this happened.</p>` : ""}
    <p><b>Practice:</b> ${h.practice}</p>
    ${h.rounds.length ? `<div class="links"><span class="muted">Rounds to rewatch</span>${h.rounds.map(r => `<a href="${link(r.match, r.round)}">${esc(r.map)}, round ${r.round}</a>`).join("")}</div>` : ""}</article>`;
}

async function trendsPage(token) {
  const d = await api("/api/trends");
  if (token !== visit) return;
  if (!d.matches) { main.innerHTML = `<h1>Trends</h1><p class="muted">Import some matches first, and patterns will show up here.</p>`; return; }
  const side = k => `${pct(d.sides[k].won, d.sides[k].played)} of ${k.toLowerCase()} rounds`;
  main.innerHTML = `<h1>Trends across ${d.matches} match${d.matches === 1 ? "" : "es"}</h1>
    <p class="muted">Won ${d.wins} of ${d.matches} · Won ${side("Attack")} and ${side("Defense")}</p>
    <h2>Habits to work on</h2>
    ${d.matches < d.needed ? `<p>Import ${d.needed - d.matches} more to see habits. With fewer than ${d.needed} matches, a pattern is often just luck.</p>`
      : d.habits.length ? d.habits.map(habitCard).join("") : `<p>Nothing stands out against the other players in these matches.</p>`}
    <h2>Where you die</h2>
    <div class="split" style="margin-top:0"><div><div class="filters">
      <label>Map<select id="fmap">${d.maps.map(m => `<option>${esc(m.name)}</option>`).join("")}</select></label>
      <label>Side<select id="fside"><option value="">Both sides</option><option>Attack</option><option>Defense</option></select></label></div>
      ${legend}<div id="deaths"></div></div>
      <div class="scroll"><h3>By map</h3><table><thead><tr><th>Map</th><th>Won</th><th>Deaths on attack</th><th>On defense</th></tr></thead><tbody>${d.maps.map(m => {
        const n = s => d.deaths.filter(x => x.map === m.name && x.side === s).length;
        return `<tr><td>${esc(m.name)}</td><td>${m.wins} of ${m.matches}</td><td>${n("Attack")}</td><td>${n("Defense")}</td></tr>`; }).join("")}</tbody></table></div></div>`;
  const fmap = document.getElementById("fmap"), fside = document.getElementById("fside");
  const draw = () => {
    const spots = d.deaths.filter(x => x.map === fmap.value && (!fside.value || x.side === fside.value));
    document.getElementById("deaths").innerHTML = mapBox(d.maps.find(m => m.name === fmap.value).image, spots.map(x =>
      `<a class="dot ${x.side}" href="${link(x.match, x.round)}" style="${at([x.x, x.y])}" data-tip="Round ${x.round}, ${x.won ? "won" : "lost"}${x.first ? ", you died first" : ""}. Click to review." aria-label="Death in round ${x.round}"></a>`).join(""))
      + `<p class="muted">${spots.length} death${spots.length === 1 ? "" : "s"} shown</p>`;
  };
  fmap.onchange = fside.onchange = draw;
  draw();
}

// ---------- account linking (mockup, demo only) ----------
const LINK = "match-review-demo-linked";
const linked = () => { try { return localStorage.getItem(LINK) === "yes"; } catch { return linked.memory; } };
const setLinked = on => { linked.memory = on; try { on ? localStorage.setItem(LINK, "yes") : localStorage.removeItem(LINK); } catch { /* private window */ } };
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
let notice = "";

const steps = n => `<p class="muted">Step ${n} of 2 · Mockup</p>`;
const flow = {
  welcome() {
    const said = notice; notice = "";
    main.innerHTML = `<div class="page">${said ? `<p class="note" role="status">${said}</p>` : ""}
      <h1>Find out why you're losing rounds</h1>
      <p>Match Review goes through your finished VALORANT matches round by round. It shows the rounds worth rewatching, the habits behind them and what to practice.</p>
      <p><a class="button primary" href="#/signin">Sign in with Riot</a></p>
      <ul><li><b>After the match only.</b> Nothing runs during a game.</li>
      <li><b>Your matches only.</b> You can't look up other players, and they appear by agent name.</li>
      <li><b>Free.</b> No ads and no paid features.</li></ul></div>`;
  },
  signin() {
    main.innerHTML = `<div class="page">${steps(1)}<h1>Sign in on Riot's website</h1>
      <p>On the live site, this step opens Riot's own sign-in page. You enter your password there, and Match Review never sees it. Riot then sends you back here.</p>
      <p>This demo skips Riot's page and continues as a made-up player.</p>
      <p class="actions"><button class="primary" id="next">Continue as sample player</button><a class="button" href="#/welcome">Cancel</a></p></div>`;
    document.getElementById("next").onclick = () => go("#/consent");
  },
  consent() {
    main.innerHTML = `<div class="page">${steps(2)}<h1>Choose whether to share your match data</h1>
      <p>Signed in as <b>${esc(state.player.name)}#${esc(state.player.tag)}</b>. Nothing is imported until you agree.</p>
      <h2>What Match Review will read</h2>
      <ul><li>Your Riot ID and region</li><li>Your competitive match history</li>
      <li>Details of those matches, such as kills, deaths, positions, economy and rank</li></ul>
      <h2>How it's used</h2>
      <ul><li>To build your match reviews and trends</li><li>Other players' names are removed before a match is saved</li><li>It's never sold</li></ul>
      <p class="note"><b>Linking your account makes your player data public.</b> By linking, you allow Match Review to show your player data. Today only you can see your reviews, and we'll ask you again before that changes.</p>
      <label class="check"><input type="checkbox" id="agree"> <span>I agree to link my Riot account and share this data with Match Review</span></label>
      <p class="actions"><button class="primary" id="yes" disabled>Agree and link account</button><button id="no">Don't link</button></p>
      <p class="muted">You can unlink and delete your data at any time. See <a class="text" href="#/privacy">Privacy</a>.</p></div>`;
    const yes = document.getElementById("yes");
    document.getElementById("agree").onchange = e => yes.disabled = !e.target.checked;
    yes.onclick = () => { setLinked(true); go("#/"); };
    document.getElementById("no").onclick = () => { notice = "Your account wasn't linked, and nothing was saved."; go("#/welcome"); };
  },
  account() {
    main.innerHTML = `<div class="page"><h1>Your account</h1>
      <p><b>${esc(state.player.name)}#${esc(state.player.tag)}</b> is linked. ${state.matches.length} matches are saved.</p>
      <h2>Unlink and delete</h2>
      <p>This disconnects your Riot account and deletes your saved matches, reviews and trends from Match Review. Your Riot account isn't affected.</p>
      <p class="actions" id="ask"><button id="unlink">Unlink and delete my data</button></p></div>`;
    document.getElementById("unlink").onclick = () => {
      document.getElementById("ask").innerHTML = `<button class="danger" id="sure">Yes, delete my data</button><button id="keep">Keep my account linked</button>`;
      document.getElementById("keep").onclick = flow.account;
      document.getElementById("keep").focus();
      document.getElementById("sure").onclick = () => { setLinked(false); notice = "Your account is unlinked and your data is deleted. In this demo, that only resets the sample."; go("#/welcome"); };
    };
  },
};

// Drafts: add a private contact and the hosting provider before launch.
const docs = {
  privacy: `<div class="page"><h1>Privacy</h1><p class="note">Draft for the planned public version. This demo doesn't collect or send any player data.</p>
    <p>Match Review is run by gmjustin321. For questions or requests, use our <a class="text" href="https://github.com/gmjustin321/valorant-tracker/issues">GitHub Issues page</a>. Posts there are public, so don't include personal details. We'll add a private contact before launch.</p>
    <h2>What we collect</h2><p>If you link your Riot account and agree, we get these from Riot:</p>
    <ul><li>Your Riot ID, account identifier and region</li><li>Your competitive match history</li><li>Match details, including kills, deaths, positions, economy and rank</li></ul>
    <p>You sign in on Riot's website. We never see or store your password.</p>
    <h2>How we use it</h2><p>Only to create your match reviews and trends. We don't sell it, use it for ads, or rank players with it.</p>
    <h2>Other players</h2><p>Matches include people who haven't agreed to share data with us. We remove their names before saving a match and show them only by agent. You can't search for them.</p>
    <h2>Who can see your data</h2><p>Linking makes your player data public in the sense that you allow Match Review to show it. Today only you can see your reviews. We'll ask for your agreement before changing that.</p>
    <h2>Deleting your data</h2><p>Choose <b>Unlink and delete my data</b> on your account page at any time. We delete your saved matches, reviews and trends, and stop requesting new data from Riot.</p>
    <h2>Storage</h2><p>We'll name our hosting provider and its country here before launch, and before any player data is saved. We keep your data until you unlink.</p>
    <h2>Map images</h2><p>Map images load from media.valorant-api.com, so that site receives your IP address when you view a map.</p></div>`,
  terms: `<div class="page"><h1>Terms</h1><p class="note">Draft for the planned public version.</p>
    <p>Match Review is a free tool run by gmjustin321 that helps VALORANT players learn from finished matches.</p>
    <ul><li>Link only your own Riot account.</li><li>Don't use Match Review to identify, track or harass other players.</li>
    <li>Reviews are automated estimates and can be wrong. They aren't an official rank or skill rating.</li>
    <li>The service depends on Riot's data and may change, pause or stop.</li><li>You can stop using it and delete your data at any time.</li></ul>
    <p>Contact: <a class="text" href="https://github.com/gmjustin321/valorant-tracker/issues">GitHub Issues page</a> (posts are public)</p></div>`,
};

// ---------- shell ----------
function header() {
  document.getElementById("demo").hidden = !state.demo;
  document.getElementById("who").textContent = state.player && (!state.demo || linked()) ? `${state.player.name}#${state.player.tag}` : "";
  document.querySelector("nav").hidden = state.demo && !linked();
}
async function route() {
  const token = ++visit, [page, id, round] = location.hash.replace(/^#\//, "").split("/").map(decodeURIComponent);
  clearTimeout(poll);
  tip.hidden = true;
  document.querySelectorAll("nav a").forEach((a, i) => (page === "trends") === !!i ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  try {
    if (!state) state = await api("/api/state");
    if (token !== visit) return;
    header();
    if (docs[page]) main.innerHTML = docs[page];
    else if (state.demo && ["welcome", "signin", "consent"].includes(page)) linked() ? go("#/") : flow[page]();
    else if (state.demo && !linked()) go("#/welcome");
    else if (state.demo && page === "account") flow.account();
    else if (page === "match") await matchPage(id, round, token);
    else if (page === "trends") await trendsPage(token);
    else { const fresh = await api("/api/state"); if (token !== visit) return; state = fresh; header(); matchesPage(); }
    window.scrollTo(0, 0);
  } catch (err) {
    if (token === visit) main.innerHTML = `<h1>Something went wrong</h1><p class="error">${esc(err.message)}</p>`;
  }
}
const showTip = e => {
  const el = e.target.closest?.("[data-tip]");
  tip.hidden = !el;
  if (!el) return;
  tip.textContent = el.dataset.tip;
  const b = el.getBoundingClientRect(), w = tip.offsetWidth;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.left + b.width / 2 - w / 2)) + "px";
  tip.style.top = (b.top > 50 ? b.top - tip.offsetHeight - 4 : b.bottom + 4) + "px";
};
document.addEventListener("mouseover", showTip);
document.addEventListener("focusin", showTip);
window.addEventListener("hashchange", route);
route();
