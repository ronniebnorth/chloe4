// The log of what sounded, and Chloe saying what it was (Ronnie 2026-12-05).
//
// Everything the world rings in Chloe (sky events, satellites, planes, birds, quakes) goes in one
// list, newest first, kept in this browser only (the last 300, through reloads, cleared at the day's
// end). "What was that?" says the newest one aloud; "what's up now?" says the sky as it stands; and
// "say each" announces them as they come, no more than one every 20 seconds, merging a run of the same
// kind ("3 planes, nearest ..."). The voice is the browser's own (speechSynthesis): free, and nothing
// is sent anywhere. It can't be placed left or right like Chloe's sounds (it doesn't pass through
// them), so Chloe dips the music while it speaks.

export const skylog = { list: [], say: false, queue: [], nextSay: 0, speaking: false, onDuck: null };
if (typeof window !== "undefined") window.__chloeLog = skylog;   // console / tests
const KEY = "chloe-sky-log", today = () => new Date().toDateString();
try {
  const j = JSON.parse(localStorage.getItem(KEY) || "null");
  if (j && j.day === today()) skylog.list = j.list || [];
  skylog.say = localStorage.getItem("chloe-sky-say") === "1";
} catch { /* private mode */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ day: today(), list: skylog.list.slice(0, 300) })); } catch { /* full or private */ } };
export const setSay = (on) => { skylog.say = !!on; if (!on) { skylog.queue = []; try { speechSynthesis.cancel(); } catch { /* no voice */ } } try { localStorage.setItem("chloe-sky-say", on ? "1" : "0"); } catch { /* private mode */ } };
export const clearLog = () => { skylog.list = []; save(); };

// One entry: { at (ms), kind, label (written), say (spoken), link?, km?, az?, quiet? }
export function logEvent(e) {
  const x = { at: Date.now(), ...e };
  skylog.list.unshift(x);
  if (skylog.list.length > 300) skylog.list.length = 300;
  save();
  if (skylog.say && !e.quiet) skylog.queue.push(x);   // quiet: logged, not announced (previews you pressed yourself)
  return x;
}

const deg360 = (az) => ((az % 360) + 360) % 360;   // planes give −180..180
export const compass8 = (az) => ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(deg360(az) / 45) % 8];
export const NSEW = (az) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg360(az) / 45) % 8];
export const minutesSay = (n) => `${n} minute${n === 1 ? "" : "s"}`;
export const where = (km, az) => km == null ? "" : `${km < 10 ? km.toFixed(1) : Math.round(km)} km ${NSEW(az)}`;
export const whereSay = (km, az) => km == null ? "" : `${km < 10 ? km.toFixed(1) : Math.round(km)} kilometres ${compass8(az)}`;

// ---------------------------------------------------------- planes: spoken names
// ICAO type designators → names (the commonest; others are spelled out)
const TYPES = {
  A19N: "Airbus A319neo", A20N: "Airbus A320neo", A21N: "Airbus A321neo", A318: "Airbus A318", A319: "Airbus A319", A320: "Airbus A320", A321: "Airbus A321",
  A332: "Airbus A330", A333: "Airbus A330", A338: "Airbus A330neo", A339: "Airbus A330neo", A359: "Airbus A350", A35K: "Airbus A350-1000", A388: "Airbus A380", BCS1: "Airbus A220", BCS3: "Airbus A220",
  B712: "Boeing 717", B733: "Boeing 737", B734: "Boeing 737", B737: "Boeing 737", B738: "Boeing 737-800", B739: "Boeing 737-900", B37M: "Boeing 737 MAX", B38M: "Boeing 737 MAX 8", B39M: "Boeing 737 MAX 9",
  B744: "Boeing 747", B748: "Boeing 747-8", B752: "Boeing 757", B753: "Boeing 757", B762: "Boeing 767", B763: "Boeing 767", B764: "Boeing 767", B772: "Boeing 777", B77L: "Boeing 777", B77W: "Boeing 777", B788: "Boeing 787", B789: "Boeing 787", B78X: "Boeing 787",
  E170: "Embraer 170", E75L: "Embraer 175", E75S: "Embraer 175", E190: "Embraer 190", E195: "Embraer 195", E290: "Embraer E2", E295: "Embraer E2", E135: "Embraer regional jet", E145: "Embraer regional jet", E55P: "Phenom 300", E50P: "Phenom 100",
  CRJ2: "Bombardier CRJ", CRJ7: "Bombardier CRJ-700", CRJ9: "Bombardier CRJ-900", CRJX: "Bombardier CRJ-1000", DH8D: "Dash 8", DH8C: "Dash 8", AT72: "ATR 72", AT76: "ATR 72", AT75: "ATR 72", AT45: "ATR 42",
  C172: "Cessna 172", C152: "Cessna 152", C182: "Cessna 182", C206: "Cessna 206", C208: "Cessna Caravan", C25A: "Citation jet", C25B: "Citation jet", C560: "Citation", C56X: "Citation Excel", C680: "Citation Sovereign", C68A: "Citation Latitude", C700: "Citation Longitude",
  PA28: "Piper Cherokee", PA32: "Piper", P28A: "Piper Cherokee", SR20: "Cirrus SR20", SR22: "Cirrus SR22", SF50: "Cirrus jet", BE20: "King Air", BE9L: "King Air", BE36: "Bonanza", PC12: "Pilatus PC-12", PC24: "Pilatus PC-24", DA40: "Diamond DA40", DA42: "Diamond twin",
  CL30: "Challenger 300", CL35: "Challenger 350", CL60: "Challenger 600", GLEX: "Global Express", GL5T: "Global 5000", GL7T: "Global 7500", GLF4: "Gulfstream IV", GLF5: "Gulfstream V", GLF6: "Gulfstream G650", G280: "Gulfstream G280", LJ45: "Learjet", LJ75: "Learjet", F2TH: "Falcon 2000", F900: "Falcon 900", FA7X: "Falcon 7X",
  H60: "Black Hawk helicopter", EC35: "helicopter", EC45: "helicopter", EC30: "helicopter", AS50: "helicopter", A109: "helicopter", A139: "helicopter", B06: "helicopter", B407: "helicopter", B429: "helicopter", R44: "Robinson helicopter", R22: "Robinson helicopter", S76: "helicopter", H145: "helicopter",
  C130: "Hercules", C17: "C-17", K35R: "tanker", B52: "B-52", F16: "F-16", F18S: "F-18", A10: "A-10", P8: "P-8", E3TF: "AWACS",
};
// Airline ICAO prefixes → names, so "DAL1142" is said "Delta 1142"
const AIRLINES = {
  AAL: "American", DAL: "Delta", UAL: "United", SWA: "Southwest", JBU: "JetBlue", ASA: "Alaska", NKS: "Spirit", FFT: "Frontier", HAL: "Hawaiian", SKW: "SkyWest", RPA: "Republic", ENY: "Envoy", EDV: "Endeavor", JIA: "PSA", ASH: "Mesa", GJS: "GoJet", PDT: "Piedmont", AAY: "Allegiant", SCX: "Sun Country", MXY: "Breeze",
  ACA: "Air Canada", JZA: "Jazz", WJA: "WestJet", ROU: "Air Canada Rouge", POE: "Porter", TSC: "Air Transat", AMX: "Aeromexico", VOI: "Volaris",
  BAW: "Speedbird", VIR: "Virgin", EZY: "easyJet", RYR: "Ryanair", DLH: "Lufthansa", AFR: "Air France", KLM: "KLM", IBE: "Iberia", SAS: "Scandinavian", FIN: "Finnair", EIN: "Aer Lingus", TAP: "TAP", SWR: "Swiss", AUA: "Austrian", THY: "Turkish", UAE: "Emirates", QTR: "Qatar", ETD: "Etihad", ICE: "Icelandair", WZZ: "Wizz", LOG: "Loganair", TOM: "TUI", EXS: "Jet2",
  FDX: "FedEx", UPS: "UPS", GTI: "Atlas", ABX: "ABX", ATN: "Air Transport", CKS: "Kalitta", PAC: "Polar", CLX: "Cargolux", NCA: "Nippon Cargo",
  CPA: "Cathay", JAL: "Japan Air", ANA: "All Nippon", KAL: "Korean Air", SIA: "Singapore", QFA: "Qantas", ANZ: "Air New Zealand", CCA: "Air China", CES: "China Eastern", CSN: "China Southern", EVA: "EVA", AIC: "Air India",
};
export const planeType = (t) => TYPES[t] || (t ? t.split("").join(" ") : "a plane");
export const flightSay = (f) => {
  const m = /^([A-Z]{3})(\d+[A-Z]?)$/.exec(f || "");
  if (m && AIRLINES[m[1]]) return `${AIRLINES[m[1]]} ${m[2]}`;
  return (f || "").split("").join(" ");   // a registration or unknown callsign, spelled
};

// ---------------------------------------------------------- the voice
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
export function speak(text, { interrupt = true } = {}) {
  if (!canSpeak() || !text) return;
  if (interrupt) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95; u.pitch = 1; u.volume = 0.9;
  u.onstart = () => { skylog.speaking = true; skylog.onDuck?.(true); };
  u.onend = u.onerror = () => { skylog.speaking = false; skylog.onDuck?.(false); };
  speechSynthesis.speak(u);
}

// The announcer's step (each second while a live sky plays): at most one every 20 s; a run of the
// same kind merged; anything over a minute old dropped
export function announceStep() {
  const now = Date.now();
  skylog.queue = skylog.queue.filter(x => now - x.at < 60000);
  if (!skylog.say || !skylog.queue.length || now < skylog.nextSay || skylog.speaking) return;
  const first = skylog.queue[0], same = skylog.queue.filter(x => x.kind === first.kind);
  skylog.queue = skylog.queue.filter(x => x.kind !== first.kind);
  const plural = { plane: "planes", bird: "birds", quake: "quake arrivals", station: "station passes", satellite: "satellites", ground: "ground", sky: "sky events" }[first.kind] || "things";
  const text = same.length > 1 ? `${same.length} ${plural}. Latest: ${same.at(-1).say}` : first.say;
  speak(text, { interrupt: false });
  skylog.nextSay = now + 20000;
}

// The log as a text file (tab-separated: time, kind, what, link)
export function logFile() {
  const rows = [["time", "kind", "what", "link"], ...[...skylog.list].reverse().map(x => [new Date(x.at).toLocaleString(), x.kind, x.label, x.link || ""])];
  return rows.map(r => r.join("\t")).join("\n");
}
