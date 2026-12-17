// ===== names.js — screen names, emoji IDs, the hate filter (2026-12-17) =====
//
// TWO IDENTICAL COPIES: Phone/names.js (the phone app; GitHub Pages needs its own copy) and Engine/names.js (the game
// laptop, which double-checks every name as players join and quietly renames anyone who slipped past a phone).
// Change one → copy it over the other.
//
// House rules (host, 2026-12-17): adult crowd, so swears, obscenities and the suggestive emoji are FINE.
// Prejudiced / hateful terms and hate symbols (the Unicode swastika etc.) are NOT: that name is swapped for a random
// AdjectiveNoun## name behind a fake "Connection Error 13".
//
// Players aren't told apart by name: each gets a random emoji (no re-roll, fewer duplicates) and a hidden 4-digit tag.

// ---- Emoji IDs: hand-picked. No flags, religious or political symbols, people / hands / skin tones, weapons.
// Only emoji that draw as one picture on older phones too (no ZWJ combos, no ones needing a variation selector).
export const EMOJI = [
  "🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🐔","🐧","🐤","🦆","🦉",
  "🦇","🐺","🐗","🐴","🦄","🐝","🐛","🦋","🐌","🐞","🐢","🐍","🦎","🐙","🦑","🦐","🦀","🐡","🐠","🐬",
  "🐳","🦈","🐊","🐘","🦒","🦓","🦏","🐪","🦘","🦔","🦚","🦜","🦝","🦙","🦛","🦡",
  "🍎","🍌","🍉","🍇","🍓","🍒","🍑","🍍","🥥","🥝","🍅","🍆","🥑","🌽","🥕","🥦","🍄","🥨","🧀","🍔",
  "🍟","🍕","🌭","🌮","🌯","🍿","🍩","🍪","🎂","🧁","🍭","🍦","🍺","🍷","🍸","🍹","☕","🍣","🥐","🥞",
  "🥓","💦",
  "⚽","🏀","🏈","⚾","🎾","🏐","🎱","🏓","🎯","🎳","🎸","🎺","🎷","🥁","🎻","🎹","🎲","🧩","🎮","🎩",
  "👑","💎","🔔","🎈","🎁","🏆","🚀","🛸","🚗","🚲","🛹","⛵","🚂","🚁","🔑","🔦","💡","📷","📺","⏰",
  "🧲","🎃","👻","👽","🤖","💩","🌵","🌻","🌈","⭐","🌙","🔥","🌊","🍀","🌸","🌴","🍁"
];

const ADJ = ["Sneaky","Funky","Grumpy","Soggy","Wobbly","Spicy","Sleepy","Cosmic","Fuzzy","Jolly","Rowdy","Salty","Sassy",
  "Zesty","Crispy","Dizzy","Moody","Mighty","Lucky","Turbo","Breezy","Cheesy","Goofy","Snazzy","Clumsy","Bouncy","Thirsty",
  "Sweaty","Feisty","Wacky"];
const NOUN = ["Walrus","Pickle","Noodle","Badger","Waffle","Goose","Taco","Muffin","Llama","Otter","Potato","Biscuit",
  "Pretzel","Weasel","Narwhal","Gopher","Burrito","Hamster","Nugget","Toaster","Penguin","Moose","Yeti","Raccoon","Turnip",
  "Pigeon","Possum","Lobster"];

const pick = a => a[Math.floor(Math.random() * a.length)];
export const randomEmoji = () => pick(EMOJI);
export const randomTag   = () => String(Math.floor(Math.random() * 10000)).padStart(4, "0");          // "0042"
export const randomName  = () => pick(ADJ) + pick(NOUN) + (10 + Math.floor(Math.random() * 90));    // "SoggyWalrus42" (≤ 16)
export const label = p => p && p.emoji ? `${p.name} ${p.emoji}` : (p && p.name) || "";               // how a player shows on boards

// ---- The hate filter ----
// Kept in rot13 so this file isn't a wall of slurs (the phone's copy is public). To block another word without
// decoding anything, add it in plain lowercase to EXTRA_ANY (blocked anywhere in a name) or EXTRA_WORD (only as a
// whole word, for short ones that hide inside normal words). Then copy this file over the other copy.
const EXTRA_ANY  = [];
const EXTRA_WORD = [];

const rot13 = s => s.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 97 + 13) % 26 + 97));
// Each word becomes a pattern that also catches stretched spellings ("niiiggger") but never shorter ones ("Nigel")
const stretch = w => w.replace(/(.)\1*/g, (m, c) => c + "{" + m.length + ",}");
const ANY  = ["avtt", "avtyrg", "avtabt", "snttbg", "sntbg", "genaal", "genaavr", "jrgonpx", "ornare", "enturnq", "gbjryurnq", "cbepuzbaxrl", "whatyrohaal", "mvccreurnq", "wvtnobb", "xvxr", "xlxr", "puvax", "ergneq", "erqfxva", "pnzrywbpxrl", "fynagrlr", "tbyyvjbt", "cvpxnavaal", "gneonol", "qbgurnq", "zbatbybvq", "uvgyre", "anmv", "fvrturvy", "urvyuvgyre", "juvgrcbjre", "juvgrcevqr", "tnfgurwrjf", "xvyynyywrjf", "ubybubnk"].map(rot13).concat(EXTRA_ANY).map(w => new RegExp(stretch(w)));
const WORD = ["fcvp", "fcvpx", "fcvpf", "tbbx", "tbbxf", "cnxv", "cnxvf", "pbba", "pbbaf", "qlxr", "qlxrf", "snt", "sntf", "ubzb", "ubzbf", "fdhnj", "jbc", "jbcf", "qntb", "qntbf", "wnc", "wncf", "ulzvr", "urro", "lvq", "lvqf", "qnexvr", "qnexl", "xxx", "arteb", "artebvq"].map(rot13).concat(EXTRA_WORD).map(w => new RegExp("^" + stretch(w) + "s*$"));   // + plurals

// Hate symbols: swastikas (CJK, Tibetan), Sowilo / koppa "SS" runes
const SYMBOLS = /[卐卍࿕-࿘ᛋϞϟ]/;
const HATE_NUMBERS = ["1488"];                                       // read off the digits alone: "14/88", "14-88"

const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g", "@": "a", "$": "s", "!": "i", "|": "i", "+": "t" };
const LOOKALIKE = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "к": "k", "ѕ": "s",
                    "α": "a", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u", "χ": "x" };
const base = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/./gu, c => LOOKALIKE[c] || c);
const squash = s => base(s).replace(/./g, c => LEET[c] || c).replace(/[^a-z]/g, "");     // "N1 gg-3r" → "nigger"

// true = OK to show. false = hateful → swap for randomName().
export function nameOk(name) {
  const raw = String(name || "");
  if (SYMBOLS.test(raw)) return false;
  const digits = raw.replace(/\D/g, "");
  if (HATE_NUMBERS.some(n => digits.includes(n))) return false;
  const flat = squash(raw);
  if (ANY.some(re => re.test(flat))) return false;
  // whole words: split on spaces / punctuation / camelCase, trim digits ("Fag69"); then the whole name as one ("K K K")
  const words = raw.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^\p{L}\p{N}@$!|+]+/u)
    .map(w => squash(w.replace(/^\d+|\d+$/g, ""))).filter(Boolean);
  if (words.concat(flat).some(w => WORD.some(re => re.test(w)))) return false;
  return true;
}
