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
  }, err => console.warn(err));
}

// ===== voting =====
buttons.forEach(b => b.addEventListener("click", () => vote(Number(b.dataset.choice))));
async function vote(choice) {
  if (sending || !game || !game.accepting || game.correct) return;
  const prev = myChoice; myChoice = choice; sending = true;
  paintChoice(); render();                                     // the tap must feel instant
  try {
    await setDoc(doc(db, "games", GAME_ID, "rounds", String(game.qIndex), "votes", uid), { choice, name: me ? label(me) : nameEl.value.trim(), at: serverTimestamp() });
    store.setItem("te.vote", JSON.stringify({ q: game.qIndex, choice }));
  } catch (err) {
    myChoice = prev; paintChoice(); render();
    toast(game?.accepting ? "That didn't send. Tap again!" : "Too late, answers are closed!");
  } finally { sending = false; }
}
function paintChoice() { buttons.forEach((b, i) => b.classList.toggle("picked", i === myChoice)); }
function resetQuestion(q) {
  lastQ = q; sawOpen = false; sitOutMsg = rand(SIT_OUT);
  try { const v = JSON.parse(store.getItem("te.vote") || "null"); myChoice = v && v.q === q ? v.choice : null; } catch { myChoice = null; }
  answersEl.classList.remove("locked", "show");
  buttons.forEach(b => { b.classList.remove("picked", "right", "wrong"); b.querySelector(".verdict").textContent = ""; });
  paintChoice();
}

// ===== render =====
const ROUND_PHASES = new Set(["upcoming", "question", "answers", "reveal", "results"]);
function render() {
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
    else if (right) setStatus(game.trick ? "Trick question, everyone's right! +1 🎉" : "Correct! +1 🎉", "good");
    else { const b = buttons[myChoice]; b.classList.add("wrong"); b.querySelector(".verdict").textContent = "✗"; setStatus("Not this time!", "bad"); }
  } else if (open) {
    setStatus(myChoice === null ? "Tap your answer!" : "Locked in! Tap another to change");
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
