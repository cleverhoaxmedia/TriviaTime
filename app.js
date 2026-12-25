// ===== Phone/app.js — Trivia Engine phone app (2026-12-15, Phone Plan Phase 2) =====
//
// A dumb terminal: the game on the big screen (Engine/live.js) owns everything. This page mirrors games/{GAME_ID},
// creates the player's own doc on join, and writes one vote per question. Scoring, places and ties all come from
// the display. Started from LPS Minicon's Players/app.js.
//
// What the phone shows, by the game's phase:
//   lobby · hub      → Holding Screen / "Picking a genre…"           upcoming → Round N + the genre, in its colour
//   question         → "Eyes up!" (read it on the big screen)      answers  → A–D in the big screen's order; tap to lock
//   reveal           → ✓ / ✗ (+1)                                   results  → Smartest In The Room (top 5 + you)
//   end              → top 3 + you, "Thanks for playing!", survey button      (stays up until the next night)
//   hub + ballot     → Audience Genre Vote (2026-12-23): 2 × 4 genre buttons; "Votes are in!" once the host closes it
//
// No sign-in (2026-12-17): Firebase caps new anonymous sign-ins at 100 an hour per Wi-Fi network, too few for a big
// bar night. Each phone instead makes a long random key the first time (kept in the browser) and uses it as its
// player id. The rules let anyone open a record whose key they hold, but only the game laptop can list them, so
// nobody can learn another phone's key. Each player gets a random emoji + a hidden 4-digit tag (names.js) so two
// "Sam"s can tell themselves apart; hateful names get a fake "Connection Error 13" and a random name.
//
// Testing several phones in one browser: add ?test to the URL — each tab is then its own player (kept through a
// reload of that tab, like a real phone).

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { initializeFirestore, doc, getDoc, setDoc, onSnapshot, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, GAME_ID } from "./config.js";
import { nameOk, randomName, randomEmoji, randomTag, label } from "./names.js";

const TEST = new URLSearchParams(location.search).has("test");
const app  = initializeApp(firebaseConfig);
// iPhone / iPad (every browser there is Safari underneath): Firebase's default streaming can hold an update back until the
// next one arrives — the iPad ran "a step behind" in the 2026-12-16 device test. Plain long-polling delivers each at once.
const APPLE = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const db   = initializeFirestore(app, APPLE ? { experimentalForceLongPolling: true } : {});
const gameRef   = doc(db, "games", GAME_ID);
const playerRef = uid => doc(db, "games", GAME_ID, "players", uid);
const store = TEST ? sessionStorage : localStorage;
function myKey() {                                    // this phone's player id: 24 random characters, made once
  let k = store.getItem("te.key");
  if (!k || !/^[A-Za-z0-9_-]{20,40}$/.test(k)) {
    const b = crypto.getRandomValues(new Uint8Array(18));
    k = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    store.setItem("te.key", k);
  }
  return k;
}

const $ = id => document.getElementById(id);
const views = { join: $("join"), play: $("play"), end: $("end") };
const nameEl = $("name"), joinBtn = $("joinBtn"), joinHint = $("joinHint");
const answersEl = $("answers"), buttons = [...answersEl.querySelectorAll(".ans")];
const statusEl = $("status"), msgEl = $("msg"), ballotEl = $("ballot");

let uid = null, me = null, joined = false, game = null, sending = false;
let unsubMe = null, endHold = false;   // endHold: our player was wiped while the final screen was up — keep showing it
let myChoice = null, lastQ = null, sawOpen = false, scored = new Set();
let lastScore = null;
let removed = false;                   // the host removed this player (2026-12-19): no rejoining until the next night

const SIT_OUT = ["You'll get the next one!", "Take a breather!", "Just vibing this round 😎", "Recharging… ⚡", "No worries, next one!"];
const rand = a => a[Math.floor(Math.random() * a.length)];
let sitOutMsg = rand(SIT_OUT);
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const placeText = (place, tied) => (tied ? "T-" : "") + ord(place);
const ptsText = n => n === 1 ? "1 point" : (n || 0) + " points";
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ===== round tally (kept across a reload): { round, right: { qIndex: true|false } } =====
function tally() { try { return JSON.parse(store.getItem("te.tally") || "null") || { round: 0, right: {} }; } catch { return { round: 0, right: {} }; } }
function setTally(t) { store.setItem("te.tally", JSON.stringify(t)); }
function roundRight(r) { const t = tally(); return t.round === r ? Object.values(t.right).filter(Boolean).length : 0; }

// ===== text fitting: grow each answer to fill its box =====
function fitText(btn) {
  const box = btn.querySelector(".atext"), fit = box.querySelector(".fit");
  if (!fit.textContent) return;
  const bw = box.clientWidth, bh = box.clientHeight; if (!bw || !bh) return;
  const over = () => fit.scrollWidth > bw + 0.5 || fit.scrollHeight > bh + 0.5;
  let lo = 12, hi = 60; box.style.fontSize = hi + "px";
  if (over()) { while (hi - lo > 0.5) { const mid = (lo + hi) / 2; box.style.fontSize = mid + "px"; if (over()) hi = mid; else lo = mid; } box.style.fontSize = lo + "px"; }
}
const fitAll = () => buttons.forEach(fitText);
let fitRAF = 0; addEventListener("resize", () => { cancelAnimationFrame(fitRAF); fitRAF = requestAnimationFrame(fitAll); });

// ===== chrome =====
function show(v) { Object.entries(views).forEach(([k, el]) => el.classList.toggle("on", k === v)); }
let toastT = 0;
function toast(m) { const t = $("toast"); t.textContent = m; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2800); }
function setStatus(text, tone) { statusEl.textContent = text; statusEl.className = "status" + (tone ? " " + tone : ""); }
function setCat(color) { document.documentElement.style.setProperty("--cat", color || "#6c7bff"); }
const rBoard = $("rBoard");
const boardRow = (r, mine, noRank) => `<div class="row${r.place === 1 ? " p1" : ""}${mine ? " me" : ""}">${noRank ? "" : `<span class="rk">${r.place <= 3 ? ["🥇", "🥈", "🥉"][r.place - 1] : placeText(r.place, r.tied)}</span>`}` +
  `<span class="nm">${esc(r.name)}</span><span class="pt">${r.points}</span></div>`;
function message(icon, title, line, catTitle, logo) {
  rBoard.classList.add("gone");
  $("mLogo").classList.toggle("gone", !logo); msgEl.classList.toggle("hold", logo === "hold");
  answersEl.classList.add("gone"); ballotEl.classList.add("gone"); statusEl.classList.add("gone"); msgEl.classList.remove("gone");
  $("mIcon").textContent = icon; $("mIcon").classList.toggle("gone", !icon);
  $("mTitle").innerHTML = title; $("mTitle").classList.toggle("cat", !!catTitle);
  $("mLine").innerHTML = line || "";
}
async function keepAwake() { try { await navigator.wakeLock?.request("screen"); } catch {} }   // phones lock after ~30 s otherwise
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && joined) keepAwake(); });
const setOffline = off => $("offline").classList.toggle("gone", !off);
addEventListener("offline", () => setOffline(true)); addEventListener("online", () => setOffline(false));

// ===== join =====
nameEl.value = store.getItem("te.name") || "";
const canJoin = () => { joinBtn.disabled = removed || !uid || !nameEl.value.trim(); };
nameEl.addEventListener("input", canJoin);
nameEl.addEventListener("keydown", e => { if (e.key === "Enter" && !joinBtn.disabled) joinBtn.click(); });
joinBtn.addEventListener("click", async () => {
  let chosen = nameEl.value.trim().replace(/\s+/g, " ").slice(0, 16);
  if (!chosen || !uid) return;
  joinBtn.disabled = true; joinBtn.textContent = "Joining…";
  if (!nameOk(chosen)) {                                   // hateful name → a believable glitch + a random name (host)
    chosen = randomName(); nameEl.value = chosen;
    joinHint.innerHTML = `<span class="err">Sorry! Connection Error 13. Could not connect to naming server, assigning random name</span>`;
    await new Promise(r => setTimeout(r, 2600));
  }
  try {
    await setDoc(playerRef(uid), { name: chosen, score: 0, joinedAt: serverTimestamp(), emoji: randomEmoji(), tag: randomTag() });
    store.setItem("te.name", chosen); joinHint.textContent = "";
    enterGame();
  } catch (err) {
    console.error(err); joinBtn.textContent = "Join"; canJoin(); toast("Couldn't join. Check your connection.");
  }
});
function enterGame() {
  joined = true; keepAwake(); watchMe(); render();
  $("who").classList.remove("pop"); void $("who").offsetWidth; $("who").classList.add("pop");
}
function leaveGame(hint) {
  joined = false; me = null; lastScore = null; if (unsubMe) { unsubMe(); unsubMe = null; }
  setTally({ round: 0, right: {} }); store.removeItem("te.vote");
  joinBtn.textContent = "Join"; canJoin(); if (hint) joinHint.textContent = hint;
  setCat(null); show("join");
}

// My own player doc: points, place. If it disappears the night was reset → join again (unless the end screen is up).
function watchMe() {
  if (unsubMe) unsubMe();
  unsubMe = onSnapshot(playerRef(uid), snap => {
    if (!snap.exists()) {
      if (removed) { removed = false; joinHint.textContent = ""; canJoin(); return; }   // a new night wiped it: free to join again
      if (!joined) return;
      if (views.end.classList.contains("on")) { joined = false; endHold = true; if (unsubMe) { unsubMe(); unsubMe = null; } return; }   // keep the final screen up
      leaveGame("A new game night has started. Join again!");
      return;
    }
    if (snap.data().removed) {                                   // removed by the host
      if (!removed) {
        removed = true; joined = false; me = null; lastScore = null;
        setTally({ round: 0, right: {} }); store.removeItem("te.vote");
        joinBtn.textContent = "Join"; joinHint.textContent = "You've been removed from tonight's game.";
        canJoin(); setCat(null); show("join");
      }
      return;
    }
    me = snap.data();
    $("who").textContent = label(me); $("tag").textContent = me.tag ? "#" + me.tag : "";
    const pts = me.score || 0, chip = $("pts");
    chip.textContent = pts === 1 ? "1 pt" : pts + " pts";
    if (lastScore !== null && pts > lastScore) { chip.classList.remove("bump"); void chip.offsetWidth; chip.classList.add("bump"); }
    lastScore = pts;
    const pl = $("place");
    pl.classList.toggle("gone", !me.place || !pts);
    if (me.place) pl.textContent = ord(me.place);        // no "T-": a tie is more fun as a surprise (host)
    if (views.end.classList.contains("on")) renderEnd();
    else if (game?.phase === "results" || game?.phase === "lobby") render();   // Smartest In The Room marks you · the Holding Screen has your name
    else if (game?.phase === "answers" || game?.phase === "reveal") render();   // badges land a moment after the reveal
    else paintBadges();
  }, err => console.warn(err));
}

// ===== voting =====
// Wagers (2026-12-25, host): a tap answers; HOLD an answer to bet on it — 1.5 s = half your points, 3 s = all in. A gold
// fill sweeps across the button while you hold (with a buzz at each step on phones that can). Any plain tap afterwards
// (another answer or the same one) answers with no bet. With 0 points there's nothing to bet: holding just answers.
const HOLD_HALF = 1500, HOLD_ALL = 3000;
let myWager = 0, hold = null;
const canBet = () => (me?.score || 0) > 0;
const betOf = w => Math.floor((me?.score || 0) * w);
const WTAG = w => w === 1 ? "💰 ALL IN" : w === 0.5 ? "💰 HALF" : "";
buttons.forEach(b => {
  b.addEventListener("contextmenu", e => e.preventDefault());              // no long-press menu
  b.addEventListener("pointerdown", e => {
    if (sending || !game || !game.accepting || game.correct) return;
    if (hold) finishHold(false);
    hold = { b, choice: Number(b.dataset.choice), t0: performance.now(), level: 0, raf: 0, timers: [] };
    b.classList.add("holding");
    if (!canBet()) return;                                       // nothing to bet: it's a plain tap on release
    const step = lvl => () => { if (hold && hold.b === b) { hold.level = lvl; b.querySelector(".wtag").textContent = WTAG(lvl); navigator.vibrate?.(lvl === 1 ? [40, 60, 40] : 40); } };
    hold.timers.push(setTimeout(step(0.5), HOLD_HALF), setTimeout(step(1), HOLD_ALL));
    const tick = () => {                                         // the gold fill (looks only; the timers + release decide the bet)
      if (!hold || hold.b !== b) return;
      const t = performance.now() - hold.t0;
      b.style.setProperty("--hold", Math.min(1, t / HOLD_ALL));
      if (t < HOLD_ALL + 50) hold.raf = requestAnimationFrame(tick);
    };
    hold.raf = requestAnimationFrame(tick);
  });
  const up = () => { if (hold && hold.b === b) finishHold(true); };
  b.addEventListener("pointerup", up);
  b.addEventListener("pointercancel", () => { if (hold && hold.b === b) finishHold(hold.level > 0); });   // a scroll mid-hold: keep a bet that was reached
  b.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); vote(Number(b.dataset.choice), 0); } });
});
function finishHold(send) {
  const h = hold; hold = null; if (!h) return;
  cancelAnimationFrame(h.raf); h.timers.forEach(clearTimeout);
  const t = performance.now() - h.t0;                            // the release decides, even if a timer ran late
  if (canBet()) h.level = Math.max(h.level, t >= HOLD_ALL ? 1 : t >= HOLD_HALF ? 0.5 : 0); h.b.classList.remove("holding"); h.b.style.removeProperty("--hold");
  if (send) vote(h.choice, h.level); else paintChoice();
}
async function vote(choice, wager = 0) {
  if (sending || !game || !game.accepting || game.correct) return;
  if (!canBet()) wager = 0;
  const prev = myChoice, prevW = myWager; myChoice = choice; myWager = wager; sending = true;
  paintChoice(); render();                                     // the tap must feel instant
  try {
    const v = { choice, name: me ? label(me) : nameEl.value.trim(), at: serverTimestamp() };
    if (wager) v.wager = wager;                                // only bets carry the field (plain answers work under the old rules too)
    await setDoc(doc(db, "games", GAME_ID, "rounds", String(game.qIndex), "votes", uid), v);
    store.setItem("te.vote", JSON.stringify({ q: game.qIndex, choice, wager }));
  } catch (err) {
    myChoice = prev; myWager = prevW; paintChoice(); render();
    toast(game?.accepting ? "That didn't send. Tap again!" : "Too late, answers are closed!");
  } finally { sending = false; }
}
function paintChoice() {
  buttons.forEach((b, i) => {
    b.classList.toggle("picked", i === myChoice); b.classList.toggle("wagered", i === myChoice && myWager > 0);
    if (!b.classList.contains("holding")) b.querySelector(".wtag").textContent = i === myChoice ? WTAG(myWager) : "";
  });
}
function resetQuestion(q) {
  lastQ = q; sawOpen = false; sitOutMsg = rand(SIT_OUT);
  try { const v = JSON.parse(store.getItem("te.vote") || "null"); myChoice = v && v.q === q ? v.choice : null; myWager = v && v.q === q ? v.wager || 0 : 0; } catch { myChoice = null; myWager = 0; }
  answersEl.classList.remove("locked", "show");
  buttons.forEach(b => { b.classList.remove("picked", "right", "wrong"); b.querySelector(".verdict").textContent = ""; });
  paintChoice();
}

// ===== Badges (Point System, 2026-12-25) =====
// The display writes what each player just earned: lastBadges = { q, list } after every question, roundBadges =
// { round, list } at the round results; list = [{ e: emoji, n: name, p: points }]. The reveal only adds their emojis
// to "Correct!" (a box there would push the answers off small screens); the full box is on the next "Eyes up!" and
// on the round results. The phone needs no badge table of its own.
const badgesEl = $("badges");
// Medallions (2026-12-25, host's mock-up): a starburst in the badge's colour, the big emoji, the name arched over the
// top and a points pill. Tap one → a bubble with what it means (host's words). [X] = how many in a row (🔥).
const BADGE_INFO = {
  quick:  { c: "#ff8a1f", t: "Answer in First 5 Seconds.", q: "Nice Reflexes!" },
  sniper: { c: "#2f9bf0", t: "Answer in Last 5 Seconds.", q: "Slow & Steady." },
  told:   { c: "#e8b10c", t: "Smarter than Half the Room.", q: "You're gonna go far, kid." },
  streak: { c: "#f0461d", t: "[X] Right in a Row.", q: "You're on fire!" },
  stand:  { c: "#8a5cf6", t: "3 Wrong in a Row.", q: "Down, but not out." },
  bounty: { c: "#d81e4a", t: "Knocked someone out of the Top 3.", q: "Let's do this Texas Style!" },
  down:   { c: "#ef5fa7", t: "Fell out of the Top 3.", q: "You're just gonna take that?!" },
  hero:   { c: "#27b864", t: "", q: "I took a calculated risk, but man, I'm bad at math…" },   // 💸 Hero to Zero (waits on Wagers)
};
const KEY_BY_NAME = { "Quickshot": "quick", "Sniper": "sniper", "Told You So": "told", "Streak": "streak", "Last Stand": "stand",
  "Bounty Hunter": "bounty", "Down, Not Out": "down", "Hero to Zero": "hero" };   // older records had no k
const burst = (cx, cy, R, r, n) => Array.from({ length: n * 2 }, (_, i) => { const a = i / (n * 2) * Math.PI * 2 - Math.PI / 2, d = i % 2 ? r : R;
  return (cx + d * Math.cos(a)).toFixed(1) + "," + (cy + d * Math.sin(a)).toFixed(1); }).join(" ");
const BURST_BACK = burst(70, 90, 52, 42, 14), BURST_FRONT = burst(70, 90, 47, 37, 12);
function medal(b, i) {
  const k = b.k || KEY_BY_NAME[b.n] || "", info = BADGE_INFO[k] || { c: "#d81e4a", t: "", q: "" };
  const name = esc(String(b.n || "").toUpperCase()), fs = name.length > 12 ? 15 : name.length > 9 ? 17 : 19;
  return `<button class="bmedal" type="button" data-i="${i}" style="--d:${i * 120}ms" aria-label="${esc(b.n)}, plus ${b.p}">
    <svg viewBox="0 0 140 150" aria-hidden="true">
      <defs><path id="arc${i}" d="M 16 84 A 54 54 0 0 1 124 84"/></defs>
      <polygon points="${BURST_BACK}" fill="${info.c}" opacity=".45" transform="rotate(8 70 90)"/>
      <polygon points="${BURST_FRONT}" fill="${info.c}"/>
      <text class="mname" font-size="${fs}"><textPath href="#arc${i}" startOffset="50%" text-anchor="middle">${name}</textPath></text>
      <text x="70" y="109" text-anchor="middle" font-size="54">${esc(b.e)}</text>
      <rect x="34" y="122" width="72" height="27" rx="13.5" fill="#f06a9b"/>
      <text class="mpts" x="70" y="141.5" text-anchor="middle">+${b.p}</text>
    </svg></button>`;
}
let badgeList = [];
function paintBadges() {
  let list = [];
  if (joined && me && game) {
    const lb = me.lastBadges, rb = me.roundBadges;
    // Last question of a round → its badges show on the round results instead (host, 2026-12-25), with the round badges
    if (game.phase === "question" && game.qNum > 1 && lb && lb.q === game.qIndex - 1) list = lb.list || [];
    else if (game.phase === "results") list = [...(lb && lb.q === game.qIndex ? lb.list || [] : []), ...(rb && rb.round === game.round ? rb.list || [] : [])];
  }
  const html = list.map(medal).join("");
  document.body.classList.toggle("has-badges", !!html && game?.phase === "results");
  if (badgesEl.dataset.html === html) return;
  badgesEl.dataset.html = html; badgeList = list;
  badgesEl.innerHTML = html ? `<div class="bh">🏆 Badges</div><div class="medals">${html}<div class="bubble gone" id="bubble"></div></div>` : "";
  badgesEl.classList.toggle("gone", !html);
  document.body.classList.toggle("has-badges", !!html && game?.phase === "results");   // results + badges: no logo, room for the board
}
// Tap a medallion → its bubble (tap it again, or anywhere else, to close)
badgesEl.addEventListener("click", e => {
  const m = e.target.closest(".bmedal"), bub = $("bubble"); if (!bub) return;
  if (!m || bub.dataset.i === m.dataset.i) { bub.classList.add("gone"); bub.dataset.i = ""; badgesEl.querySelectorAll(".bmedal").forEach(x => x.classList.remove("on")); return; }
  const b = badgeList[+m.dataset.i] || {}, info = BADGE_INFO[b.k || KEY_BY_NAME[b.n]] || {};
  const fact = (info.t || "").replace("[X]", b.x || 3);
  bub.innerHTML = `<div class="bt">${esc(b.e)} ${esc(b.n)} <span>+${b.p}</span></div>` + (fact ? `<div class="bf">${esc(fact)}</div>` : "") + (info.q ? `<div class="bq">${esc(info.q)}</div>` : "");
  bub.style.setProperty("--c", info.c || "#d81e4a");
  bub.dataset.i = m.dataset.i; bub.classList.remove("gone");
  const br = bub.parentElement.getBoundingClientRect(), mr = m.getBoundingClientRect();   // the bubble floats above the row
  bub.style.setProperty("--ax", (mr.left + mr.width / 2 - br.left) + "px");   // the arrow points at the tapped badge
  badgesEl.querySelectorAll(".bmedal").forEach(x => x.classList.toggle("on", x === m));
});
document.addEventListener("click", e => { if (!badgesEl.contains(e.target)) { const bub = $("bubble"); if (bub && !bub.classList.contains("gone")) { bub.classList.add("gone"); bub.dataset.i = ""; badgesEl.querySelectorAll(".bmedal").forEach(x => x.classList.remove("on")); } } });

// ===== render =====
const ROUND_PHASES = new Set(["upcoming", "question", "answers", "reveal", "results"]);
function render() { renderView(); paintBadges(); }
function renderView() {
  if (!joined) {
    if (endHold && game && (game.phase === "end" || game.phase === "closed")) return;            // still the same night's end
    if (endHold) { endHold = false; leaveGame("A new game night has started. Join again!"); return; }
    show("join"); return;
  }
  if (!game) { show("play"); message("📡", "Connecting…", ""); return; }
  if (game.phase === "end" || game.phase === "closed") { renderEnd(); return; }
  show("play");

  const inRound = ROUND_PHASES.has(game.phase) && game.round > 0;
  setCat(inRound ? game.color : null);
  $("round").classList.toggle("gone", !inRound);
  if (inRound) {
    $("rGenre").textContent = `Round ${game.round} · ${game.genre || ""}`;
    $("rQ").textContent = game.qNum && game.phase !== "results" ? `Q ${game.qNum} of ${game.qTotal}` : "";
  }
  const t = tally(); if (inRound && t.round !== game.round) setTally({ round: game.round, right: {} });

  switch (game.phase) {
    case "lobby":    return message("", `You're in, ${esc(label(me))}!`, `Hang tight! The game starts soon.<div class="dots"><i></i><i></i><i></i></div>`, false, "hold");   // Holding Screen
    case "hub":      if (game.ballot && game.ballot.genres) return renderBallot();
                     return message("🎲", "Picking a genre…", game.round ? `You've got <b>${ptsText(me?.score)}</b> so far.` : "The first round is about to be picked.");
    case "upcoming": return message("", esc(game.genre || "Next round"), `Round ${game.round} · get ready!`, true);
    case "question":
      if (game.qIndex !== lastQ) resetQuestion(game.qIndex);
      return message("👀", "Eyes up!", `Read Question ${game.qNum} on the big screen.<br>Answers pop up here.`);
    case "answers": case "reveal": return renderAnswers();
    case "results": {                                                // the leaderboard so far (top 5 + you)
      message("", "Smartest In The Room", `After round ${game.round}`, false, "logo");
      const rows = game.leaderboard || [], myPts = me?.score || 0;
      const top = rows.slice(0, 5), meOnTop = !!me && top.some(r => r.name === label(me) && r.points === myPts);
      let html = top.map(r => boardRow(r, me && r.name === label(me) && r.points === myPts, true)).join("");   // no place numbers mid-game (host)
      if (me && !meOnTop && me.place) html += `<div class="gap">⋮</div>` + boardRow({ name: label(me) + " (you)", points: myPts, place: me.place, tied: me.tied }, true, true);
      rBoard.innerHTML = html; rBoard.classList.toggle("gone", !html);
      return;
    }
    default: return message("👀", "Eyes up!", "");
  }
}

// ===== Audience Genre Vote (2026-12-23) =====
// One vote per phone, kept in the browser by ballot number so a reload still shows your pick; tap another to change it.
let ballotPick = null, ballotShown = 0, ballotSending = false;
function renderBallot() {
  const b = game.ballot, n = b.n;
  msgEl.classList.add("gone"); rBoard.classList.add("gone"); answersEl.classList.add("gone");
  statusEl.classList.remove("gone"); ballotEl.classList.remove("gone");
  if (ballotShown !== n) {
    ballotShown = n;
    try { const v = JSON.parse(store.getItem("te.ballot") || "null"); ballotPick = v && v.n === n ? v.choice : null; } catch { ballotPick = null; }
    ballotEl.innerHTML = b.genres.map((g, i) => `<button class="gv" data-i="${i}" style="--g:${esc(g.color || "#6c7bff")}">${esc(g.name)}</button>`).join("");
    ballotEl.querySelectorAll(".gv").forEach(el => el.addEventListener("click", () => voteGenre(Number(el.dataset.i))));
  }
  ballotEl.classList.toggle("closed", !b.open);
  ballotEl.querySelectorAll(".gv").forEach((el, i) => { el.disabled = !b.open; el.classList.toggle("picked", i === ballotPick); });
  if (b.open) setStatus(ballotPick === null ? "🗳 Vote for the next genre!" : "Voted! Tap another to change");
  else setStatus("Votes are in! 🗳 Watch the big screen", "wait");
}
async function voteGenre(i) {
  const b = game?.ballot;
  if (ballotSending || !b || !b.open || !joined) return;
  const prev = ballotPick; ballotPick = i; ballotSending = true;
  renderBallot();                                              // the tap must feel instant
  try {
    await setDoc(doc(db, "games", GAME_ID, "ballots", String(b.n), "votes", uid), { choice: i, at: serverTimestamp() });
    store.setItem("te.ballot", JSON.stringify({ n: b.n, choice: i }));
  } catch (err) {
    ballotPick = prev; if (game?.ballot) renderBallot();
    toast(game?.ballot?.open ? "That didn't send. Tap again!" : "Too late, voting's closed!");
  } finally { ballotSending = false; }
}

function renderAnswers() {
  ballotEl.classList.add("gone");
  if (game.qIndex !== lastQ) resetQuestion(game.qIndex);
  if (game.accepting) sawOpen = true;
  msgEl.classList.add("gone"); rBoard.classList.add("gone"); statusEl.classList.remove("gone");
  const firstShow = answersEl.classList.contains("gone");
  answersEl.classList.remove("gone");
  if (firstShow) answersEl.classList.add("show");
  const correct = Array.isArray(game.correct) ? game.correct : null;
  const open = game.accepting && !correct;
  const opts = game.options || [];
  buttons.forEach((b, i) => { b.querySelector(".fit").textContent = opts[i] || ""; b.disabled = !open; b.classList.toggle("gone", !opts[i]); });
  answersEl.classList.toggle("locked", !open);
  if (firstShow) { requestAnimationFrame(fitAll); document.fonts?.ready.then(fitAll); }

  if (correct) {
    buttons.forEach((b, i) => { if (correct.includes(i)) { b.classList.add("right"); b.querySelector(".verdict").textContent = "✓"; } });
    if (!answersEl.dataset.fitQ || answersEl.dataset.fitQ !== String(game.qIndex)) { answersEl.dataset.fitQ = game.qIndex; requestAnimationFrame(fitAll); }   // the ✓ / ✗ take room → refit once
    const right = myChoice !== null && correct.includes(myChoice);
    if (!scored.has(game.qIndex)) {                               // count it once toward this round's tally
      scored.add(game.qIndex); const t = tally();
      if (t.round === game.round) { t.right[game.qIndex] = right; setTally(t); }
    }
    if (myChoice === null) setStatus(sitOutMsg, "wait");
    else if (right) {
      const lb = me && me.lastBadges, mine = lb && lb.q === game.qIndex, got = mine ? (lb.list || []).map(b => b.e).join("") : "";
      const w = mine && lb.net > 0 ? ` · 💰 +${lb.net}` : "";
      setStatus((game.trick ? "Trick question, everyone's right! +100 🎉" : "Correct! +100 🎉") + w + (got ? " " + got : ""), "good");
    }
    else { const b = buttons[myChoice]; b.classList.add("wrong"); b.querySelector(".verdict").textContent = "✗";
      const lb = me && me.lastBadges, mine = lb && lb.q === game.qIndex, got = mine ? (lb.list || []).map(x => x.e).join("") : "";   // 👊 Last Stand, 💸
      setStatus("Not this time!" + (mine && lb.net < 0 ? ` · 💰 −${-lb.net}` : "") + (got ? " " + got : ""), "bad"); }
  } else if (open) {
    setStatus(myChoice === null ? (canBet() ? "Tap your answer! Hold to wager 💰" : "Tap your answer!")
      : myWager ? `💰 ${betOf(myWager)} wagered! Tap to cancel` : "Locked in! Tap another to change");
  } else {
    setStatus(myChoice === null ? (sawOpen ? "Time's up!" : "Get ready…") : "Locked in! Drumroll… 🥁", "wait");
  }
}

// ===== end of the night: top 3 + you, thanks, survey =====
let fighterShown = "";                         // "team|state" on screen now — a change to "lose" flips the card
function showFighter(team, state) {
  const box = $("eFighter"), img = $("eCard");
  if (!team) { box.classList.add("gone"); fighterShown = ""; return; }
  const key = team + "|" + state; if (key === fighterShown) return;
  const prev = fighterShown; fighterShown = key;
  box.classList.remove("gone");
  $("eFLbl").textContent = state === "win" ? "Your Champion:" : "Your Fighter:";
  const src = "cards/" + encodeURIComponent(team) + (state === "lose" ? "_Lose" : "") + ".svg";
  if (prev && prev.startsWith(team + "|") && state === "lose") {          // knocked out: flip over to the Lose card
    img.classList.remove("flip"); void img.offsetWidth; img.classList.add("flip");
    setTimeout(() => { img.src = src; }, 250);
  } else img.src = src;
}
function renderEnd() {
  show("end"); setCat(null);
  const rows = game?.leaderboard || [];
  const myPlace = me?.place, myPts = me?.score || 0;
  const top = rows.filter((r, i) => i < 3 || r.place <= 3).slice(0, 6);    // ties at 3rd can add a row or two
  const myName = me ? label(me) : "";                       // boards + tiebreaker show "Name 🦊"
  const meOnTop = !!me && top.some(r => r.name === myName && r.points === myPts);
  const medal = $("eMedal"), banner = $("eBanner");
  banner.className = "banner";
  const tb = game?.tb, mine = tb && me ? (tb.fighters || []).find(f => f && f.name === myName) : null;
  // Final tiebreaker: your card from the moment you pick it ("Your Fighter:"), flipped to its Lose card if you're out
  const cardState = mine && mine.team ? (tb.winner === myName ? "win" : mine.out || (tb.winner && tb.winner !== myName) ? "lose" : "fighter") : "";
  showFighter(mine && mine.team, cardState);
  if (cardState) medal.classList.add("gone");
  if (cardState === "win") { banner.textContent = "YOU WIN!"; banner.classList.add("win", "ping"); }
  else if (cardState === "lose") { banner.textContent = "Better Luck Next Time!"; banner.classList.add("lose", "ping"); }
  else if (cardState === "fighter") { banner.textContent = "Ready to fight! Watch the big screen!"; banner.classList.add("tie"); }
  else if (mine && !tb.winner) {                                            // tied, card not picked yet
    const next = (tb.fighters || []).find(f => f && !f.team);
    banner.textContent = next && next.name === myName ? `${me.name.toUpperCase()}, pick a mascot on the big screen!`
      : "You're up soon!";
    const myTurn = !!next && next.name === myName;
    if (myTurn) banner.classList.add("win", "ping"); else banner.classList.add("tie");
    medal.textContent = myTurn ? "👉" : "⏳"; medal.classList.remove("gone");
  }
  else if (tb && tb.winner) { medal.classList.add("gone"); banner.textContent = `${tb.winner} wins the tiebreaker!`; banner.classList.add("win"); }
  else if (game?.phase === "closed" || !rows.length) { medal.classList.add("gone"); banner.textContent = "That's a wrap!"; }
  else if (game.tie && myPlace === 1) { medal.textContent = "🤝"; medal.classList.remove("gone"); banner.textContent = "Tied for 1st! Watch the big screen for the tiebreaker!"; banner.classList.add("tie"); }
  else if (myPlace >= 1 && myPlace <= 3 && myPts > 0) {
    medal.textContent = ["🥇", "🥈", "🥉"][myPlace - 1]; medal.classList.remove("gone");
    banner.textContent = myPlace === 1 ? "You win!" : `${placeText(myPlace, me.tied)} place!`; banner.classList.add("win");
  } else if (game.tie) { medal.classList.add("gone"); banner.textContent = "Tie for 1st! Tiebreaker on the big screen!"; banner.classList.add("tie"); }
  else { medal.classList.add("gone"); banner.textContent = "Final Scores"; }

  const row = boardRow;
  let html = top.map(r => row(r, me && r.name === myName && r.points === myPts)).join("");
  if (me && !meOnTop && myPlace) html += `<div class="gap">⋮</div>` + row({ name: myName + " (you)", points: myPts, place: myPlace, tied: me.tied }, true);
  $("eBoard").innerHTML = html;
  $("eBoard").classList.toggle("gone", !!(mine && !tb.winner));             // mid-tiebreaker: the card / pick prompt, not the scores
  const midTb = !!(mine && !tb.winner);
  document.querySelector("#end .thanks")?.classList.toggle("gone", midTb);

  const s = $("survey"), url = game?.survey;
  s.classList.toggle("gone", !url || midTb); if (url) s.href = url;      // the survey waits for the tiebreaker's result
}

// ===== boot =====
let watching = false;
function watchGame() {
  if (watching) return; watching = true;
  onSnapshot(gameRef, snap => { game = snap.data() || null; setOffline(false); render(); },
    err => { console.error(err); setOffline(true); });
}
uid = myKey(); joinBtn.textContent = "Join"; canJoin(); watchGame();
getDoc(playerRef(uid)).then(s => { if (s.exists()) enterGame(); })       // back after a reload: still in
  .catch(err => { console.warn(err); joinHint.textContent = "Can't reach the game. Check your signal and reload."; });
