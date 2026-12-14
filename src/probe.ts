/**
 * Standalone check: connect to Voicemeeter, dump the model, watch levels for a few seconds. No Stream Deck needed.
 * `npm run probe -- --unicode` instead runs the non-ASCII round-trip test (æ ø å device names, see unicodeCheck).
 */
import { deviceTypeName, fromWide } from "./vm/api";
import { Voicemeeter } from "./vm/state";

const log = { info: (m: string) => console.log(`[info] ${m}`), warn: (m: string) => console.log(`[warn] ${m}`) };
const vm = new Voicemeeter(log);
vm.start();

if (process.argv.includes("--unicode")) {
  setTimeout(() => {
    const failed = unicodeCheck();
    vm.stop();
    console.log(failed ? `FAIL (${failed})` : "PASS");
    process.exit(failed ? 1 : 0);
  }, 800);
} else {
  setTimeout(() => dump(), 500);
  vm.on("update", () => console.log("[update]"));
  const unsub = vm.subscribeLevels();
  vm.on("levels", () => console.log("levels", vm.strips.map((s) => `${s.label.slice(0, 8)}:${s.levelDb.toFixed(0)}`).join(" "), "|", vm.buses.map((b) => `${b.defaultName}:${b.levelDb.toFixed(0)}`).join(" ")));
  setTimeout(() => {
    unsub();
    vm.stop();
    console.log("done");
    process.exit(0);
  }, 6000);
}

/**
 * Proves names with æ ø å survive every text path the plugin uses. Offline: the UTF-16 decoder. Live (Voicemeeter
 * running): writes a Norwegian device name into the last virtual strip's label through SetParameterStringW and
 * through a SetParametersW script, reads it back through GetParameterStringW, then restores the original label.
 * A label is used because no æøå audio device exists on a non-Norwegian machine, and selecting a missing device
 * would unselect a real bus. Returns the number of failed checks.
 */
function unicodeCheck(): number {
  const NAME = "Høyttalere (Realtek(R) Audio)";
  let failed = 0;
  const check = (what: string, got: string, want: string) => {
    const ok = got === want;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${JSON.stringify(got)}`);
  };
  const MIXED = "Høyttalere æøå ÆØÅ 🎧"; // every Norwegian letter, plus a surrogate pair
  for (const t of [NAME, MIXED]) {
    const wide = Buffer.alloc(128);
    wide.write(t, "utf16le");
    check("UTF-16 decode", fromWide(wide), t);
  }
  // What the old code did: Windows-1252 bytes from the A functions decoded as UTF-8.
  console.log(`info old A-path decode would give: ${JSON.stringify(Buffer.from(NAME, "latin1").toString("utf8"))}`);
  if (!vm.connected || !vm.api) {
    console.log("skip live checks: Voicemeeter is not running");
    return failed;
  }
  const api = vm.api;
  const strip = vm.strips[vm.strips.length - 1];
  const p = `${vm.param(strip)}.Label`;
  const original = api.getString(p);
  if (original === null) {
    console.log(`FAIL cannot read ${p}; skipping live checks so the label is not lost`);
    return failed + 1;
  }
  const settle = () => {
    const until = Date.now() + 300;
    while (Date.now() < until) api.isDirty(); // Voicemeeter applies writes on its next tick
  };
  try {
    vm.setString(p, NAME);
    settle();
    check("SetParameterStringW → GetParameterStringW", api.getString(p) ?? "", NAME);
    vm.setString(p, "");
    settle();
    vm.script(`${p}="${NAME}";`);
    settle();
    check("SetParametersW script → GetParameterStringW", api.getString(p) ?? "", NAME);
    const LETTERS = "æøå ÆØÅ";
    vm.setString(p, LETTERS);
    settle();
    check("all six Norwegian letters", api.getString(p) ?? "", LETTERS);
  } finally {
    vm.setString(p, original);
    settle();
    check("label restored", api.getString(p) ?? "", original);
  }
  // Routing parameters for every bus of this edition must be readable (Standard needs A1/B1, not A/B).
  const l = vm.layout!;
  l.buses.forEach((b, i) => {
    const name = `${vm.param(vm.strips[0])}.${l.routeParams?.[i] ?? b}`;
    const v = api.getFloat(name);
    if (v === null) failed++;
    console.log(`${v === null ? "FAIL" : "ok  "} route param ${name} readable`);
  });
  const nonAscii = vm.outputDevices.filter((d) => /[^\x00-\x7f]/.test(d.name));
  console.log(`info ${vm.outputDevices.length} output devices, ${nonAscii.length} with non-ASCII names${nonAscii.length ? `: ${nonAscii.map((d) => d.name).join(" | ")}` : ""}`);
  return failed;
}

const dump = () => {
  if (!vm.connected) return console.log(vm.installed ? "Voicemeeter not running" : `not installed: ${vm.error}`);
  console.log(`${vm.layout!.name} ${vm.version}`);
  for (const s of vm.strips) console.log(`  strip ${s.index} ${JSON.stringify(s.label)} gain ${s.gain.toFixed(1)} mute ${s.mute} solo ${s.solo} routes [${vm.layout!.buses.filter((_, i) => s.routes[i]).join(",")}] ${s.physical ? `dev ${JSON.stringify(s.deviceName)}` : ""}`);
  for (const b of vm.buses) console.log(`  bus   ${b.index} ${b.defaultName} ${JSON.stringify(b.label)} gain ${b.gain.toFixed(1)} mute ${b.mute} ${b.physical ? `dev ${JSON.stringify(b.deviceName)}` : ""}`);
  console.log(`  macros on: [${[...vm.macros].filter(([, v]) => v).map(([k]) => k).join(",")}]`);
  console.log(`  output devices: ${vm.outputDevices.map((d) => `${deviceTypeName(d.type)}:${d.name}`).join(" | ")}`);
};
