// Test scenarios of the Dům Dashboard card: the configuration of examples/dum.yaml and a fake `hass` object.
// Open /tests/dum/harness.html?s=<scenario> (&theme=light for Home Assistant's light mode, &lang=en|sv).
import "/dist/ha-dashboards.js";
import { parse } from "/node_modules/yaml/browser/index.js";

const params = new URLSearchParams(location.search);
const scenario = params.get("s") ?? "evening";
const light = params.get("theme") === "light";
const lang = params.get("lang") ?? "cs";
const config = parse(await (await fetch("/examples/dum.yaml")).text());
// &nav=1: the card as a page with the bar; the first view is this harness itself.
if (params.get("nav") === "1") {
  config.navigation = [
    { name: { cs: "Dům", en: "Home", sv: "Hem" }, path: location.pathname, icon: "home" },
    { name: { cs: "Klima", en: "Climate", sv: "Klimat" }, path: "/dashboard-dum/klima", icon: "climate" },
    { name: { cs: "Energie", en: "Energy", sv: "Energi" }, path: "/dashboard-dum/energie", icon: "energy" },
  ];
}
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const secondsAgo = (minutes) => (Date.now() - minutes * 60000) / 1000;
/** The rows of the recorder (`history/history_during_period`, minimal response) by entity. */
const history = {};
const entity = (state, attributes = {}, minutes = 600) => ({ state, attributes, last_changed: ago(minutes), last_updated: ago(minutes) });
// The attributes the climate entities have in Home Assistant (ha-config, větev data, ha/entities.json): Tado CE and LocalThings (Samsung, WindFree is "nano").
const TADO = { min_temp: 5, max_temp: 25, target_temp_step: 0.5, hvac_modes: ["heat", "off", "auto"], preset_modes: ["home", "away"], current_temperature: 21.6 };
const AC = { min_temp: 16, max_temp: 30, hvac_modes: ["off", "cool", "dry", "fan_only", "auto", "heat"], preset_modes: ["none", "sleep", "quiet", "smart", "speed", "nano", "nanosleep"], fan_modes: ["auto", "low", "medium", "high", "turbo"], swing_modes: ["off", "both", "vertical", "horizontal"], fan_mode: "auto", swing_mode: "off", current_temperature: 23.4 };
const tado = (state, attributes) => entity(state, { ...TADO, ...attributes });
const ac = (state, attributes) => entity(state, { ...AC, preset_mode: "none", ...attributes });

const states = { "input_select.house_mode": entity("Zima") };
for (const battery of config.batteries) {
  // A battery that says its state in a word (Tado: Normal, Low, Critical) is fine with Normal.
  states[battery.low] = entity(battery.low.startsWith("sensor.") ? "Normal" : "off");
  states[battery.level] = entity("78");
  states[battery.type] = entity("CR2032");
}
for (const filter of config.filters) {
  states[filter.state] = entity("normal");
}
for (const item of config.laundry) states[item.entity] = entity("off");
for (const item of config.leaks ?? []) states[item.entity] = entity("off");
for (const item of config.maintenance) states[item.counter] = entity("3");
for (const item of config.running) states[item.entity] = entity("off");
const coverIds = config.covers.entities.map((item) => (typeof item === "string" ? item : item.entity));
for (const id of coverIds) states[id] = entity("closed", { current_position: 0, current_tilt_position: 0, friendly_name: id });
states[config.covers.last_action] = entity(ago(100), { polozky: Object.fromEntries(coverIds.map((id) => [id, { kdo: "evening", cas: ago(100), pos: 0, tilt: 0 }])) });
states[config.covers.morning] = entity("Po probuzení", { options: ["Po probuzení", "9:30", "Ručně"] });
states[config.ventilation.mode] = entity("off");
for (const fan of config.ventilation.fans) states[fan.entity] = entity("off");
const targets = { obyvak: 21, loznice: 19, maxik: 20, mikulas: 20, pracovna: 22.5, garaz: 8 };
for (const room of config.heating.rooms) states[room.entity] = tado("auto", { temperature: targets[room.entity.split(".")[1].split("_")[0]] ?? 20 });
for (const room of config.cooling.rooms) states[room.entity] = ac("off", { temperature: 22 });
for (const group of config.devices ?? []) for (const item of group.entities) states[item.entity] = entity(item.entity.startsWith("vacuum.") ? "docked" : "off");
states["switch.kuchyne_osvetleni_kuchyne"] = entity("on");
states["input_boolean.vanocni_svetylka"] = entity("on");
states["binary_sensor.vanocni_svetylka_maji_svitit"] = entity("off");
// The lamp and the vacuums with the attributes they have in Home Assistant (xiaomi_miot; ha-config, větev data, ha/entities.json).
states["light.yeelink_bslamp2_cd35_light"] = entity("off", { supported_color_modes: ["color_temp", "hs"], min_color_temp_kelvin: 1700, max_color_temp_kelvin: 6500, friendly_name: "Mi Bedside Lamp 2 Light" });
states["input_number.lampa_pracovna_jas_po_zapnuti"] = entity("40", { min: 0, max: 100, step: 5 });
const VACUUM = { fan_speed_list: ["Silent", "Basic", "Strong", "Full Speed"], fan_speed: "Basic", battery_level: 100, clean_area: 42, clean_time: 38 };
states["vacuum.roborock_s5_ea9e_robot_cleaner"] = entity("docked", VACUUM);
states["vacuum.technicka_mistnost_roborock_prizemi_robot_cleaner"] = entity("cleaning", { ...VACUUM, battery_level: 64, fan_speed: "Strong" }, 12);
// A map for the upper floor: in Home Assistant a camera (Xiaomi Cloud Map Extractor) or an image entity.
const patro = config.devices?.flatMap((group) => group.entities).find((item) => item.entity === "vacuum.roborock_s5_ea9e_robot_cleaner");
if (patro) patro.map = "camera.roborock_patro_mapa";
states["camera.roborock_patro_mapa"] = entity("idle", {
  entity_picture: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220"><rect width="320" height="220" fill="#2c2c2e"/><path d="M30 30h160v80h100v90H30z" fill="#3a6ea5"/><circle cx="120" cy="150" r="8" fill="#fff"/></svg>'),
});
if (config.health) {
  config.health.batteries.forEach((item, index) => (states[item.entity] = entity(item.entity.includes("_tado_ce_") ? "Normal" : String([90, 15, 64, 77, 100, 55, 81][index] ?? 80))));
  for (const item of config.health.connections) states[item.entity] = entity("on");
  for (const item of config.health.system) states[item.entity] = entity(item.entity.startsWith("binary_sensor.") ? "off" : item.entity.endsWith("_used") ? "63" : item.entity.endsWith("temperature") ? "41" : "normal");
  states["update.madlovi_dsm_update"] = entity("on", { friendly_name: "madlovi Aktualizace DSM", latest_version: "7.2.2" });
  states["update.shelly_koupelna_update"] = entity("off", { friendly_name: "Shelly Koupelna" });
}
// Automations (Kniha pravidel): their configuration comes from automation/config.
states["automation.vetrani_zapnuti"] = entity("on", { friendly_name: "Ventilation mode - on", id: "1" });
states["automation.zaluzie_vecer"] = entity("off", { friendly_name: "Žaluzie večer", id: "2" });
const automations = {
  "automation.vetrani_zapnuti": { alias: "Ventilation mode - on", description: "Spustí časovač, zapne větráky a stojanový ventilátor." },
  "automation.zaluzie_vecer": { alias: "Žaluzie večer" },
};
states[config.failed_actions] = entity("0", { polozky: [] });
states[config.snoozed] = entity("0", { polozky: [] });

if (scenario === "evening") {
  // 18:42 in winter: one blind did not arrive, one battery is low, the washing machine and the dishwasher run.
  states["cover.maxik_zaluzie_maxik"] = entity("unavailable", { friendly_name: "Žaluzie Maxík" });
  states[config.failed_actions] = entity("1", { polozky: [{ entita: "cover.maxik_zaluzie_maxik", akce: "poloha 0 %, lamely 0 %", duvod: "žaluzie nedostupná", cas: ago(122), cil: { pos: "0", tilt: "0" } }] });
  states["binary_sensor.loznice_okno_loznice_battery"] = entity("on");
  states["sensor.loznice_okno_loznice_battery"] = entity("8");
  states["input_boolean.technicka_mistnost_pracka_bezi"] = entity("on", {}, 42);
  states["input_boolean.kuchyne_mycka_bezi"] = entity("on", {}, 65);
  states["switch.koupelna_vetrak_zachod_patro"] = entity("on", {}, 8);
  states["climate.pracovna_tado_ce_pracovna"] = tado("heat", { temperature: 22.5 });
  states["climate.garaz_tado_ce_garaz"] = tado("off", { temperature: 8 });
  states["climate.obyvak_ac_obyvak"] = ac("heat", { temperature: 23, preset_mode: "none" });
}
if (scenario === "summer") {
  states["input_select.house_mode"] = entity("Léto");
  states["cover.loznice_zaluzie_loznice"] = entity("open", { current_position: 100, current_tilt_position: 100 });
  states["climate.obyvak_ac_obyvak"] = ac("cool", { temperature: 22, preset_mode: "none" });
  states["climate.loznice_ac_loznice"] = ac("cool", { temperature: 24, preset_mode: "nano" });
  states["climate.maxik_ac_maxik"] = entity("unavailable");
}
if (scenario === "day") {
  for (const id of coverIds) states[id] = entity("open", { current_position: 100, current_tilt_position: 97 });
}

if (scenario === "restart") {
  // Home Assistant restarted 2 minutes ago: the helpers came back "on" with the time of the restart (last_changed),
  // but the recorder knows that the washing machine began 30 minutes and the vent 25 minutes ago. The dishwasher has no history.
  states["input_boolean.technicka_mistnost_pracka_bezi"] = entity("on", {}, 2);
  states["input_boolean.kuchyne_mycka_bezi"] = entity("on", {}, 2);
  states["switch.koupelna_vetrak_zachod_patro"] = entity("on", {}, 2);
  history["input_boolean.technicka_mistnost_pracka_bezi"] = [{ s: "off", lu: secondsAgo(180) }, { s: "on", lu: secondsAgo(30) }, { s: "on", lu: secondsAgo(2) }];
  history["switch.koupelna_vetrak_zachod_patro"] = [{ s: "on", lu: secondsAgo(2) }, { s: "unavailable", lu: secondsAgo(2.5) }, { s: "on", lu: secondsAgo(25) }].sort((a, b) => a.lu - b.lu);
}

if (light) {
  document.documentElement.style.background = "#f2f2f7";
  document.body.style.background = "#f2f2f7";
  document.body.style.color = "#000";
}

// The logbook of today (Co se stalo): a phase moved the blinds 10 min ago, the app switched the AC 2 h ago.
const nowSec = Date.now() / 1000;
const logbook = [
  // Bulk: the phase closes two blinds; the end position comes without a reason (the device reports it).
  { entity_id: "cover.loznice_zaluzie_loznice", state: "closed", name: "Žaluzie Ložnice", when: nowSec - 585 },
  { entity_id: "cover.pracovna_zaluzie_pracovna", state: "closing", name: "Žaluzie Pracovna", when: nowSec - 630, context_name: "Večerní fáze" },
  { entity_id: "cover.pracovna_zaluzie_pracovna", state: "closed", name: "Žaluzie Pracovna", when: nowSec - 590 },
  { entity_id: "climate.obyvak_ac_obyvak", state: "heat", name: "Klimatizace Obývák", when: nowSec - 7200, context_user_id: "u1" },
  { entity_id: "cover.loznice_zaluzie_loznice", state: "closing", name: "Žaluzie Ložnice", when: nowSec - 640, context_name: "Večerní fáze" },
  // No reason in the logbook: the last action of the blind says the evening phase (100 min ago).
  { entity_id: "cover.maxik_zaluzie_maxik", state: "closed", name: "Žaluzie Maxík", when: nowSec - 5970 },
  { entity_id: "input_boolean.technicka_mistnost_susicka_bezi", state: "off", name: "Sušička běží", when: nowSec - 3000, context_name: "Sušička - konec cyklu" },
  { entity_id: "climate.obyvak_ac_obyvak", state: "unavailable", name: "Klimatizace Obývák", when: nowSec - 7300 },
];
// The recorder: both blinds of the evening phase stopped in Tma (position and tilt 0).
for (const id of ["cover.loznice_zaluzie_loznice", "cover.pracovna_zaluzie_pracovna"]) history[id] ??= [{ s: "closed", a: { current_position: 0, current_tilt_position: 0 }, lu: nowSec - 600 }];
// One moment (Q: zapnutí Větracího režimu): the app switches the mode on, the automation turns the fans on and moves
// the slats of a blind (closed, then open again), all within a minute; 30 min ago.
logbook.push(
  { entity_id: "input_boolean.ventilation_mode", state: "on", name: "Ventilation mode", when: nowSec - 1800, context_user_id: "u1" },
  { entity_id: "switch.koupelna_vetrak_koupelna_prizemi", state: "on", name: "Větrák koupelna přízemí", when: nowSec - 1798, context_name: "Ventilation mode - on" },
  { entity_id: "switch.koupelna_vetrak_koupelna_patro", state: "on", name: "Větrák koupelna patro", when: nowSec - 1797, context_name: "Ventilation mode - on" },
  { entity_id: "cover.mikulas_zaluzie_mikulas", state: "closed", name: "Žaluzie Mikuláš", when: nowSec - 1790 },
  { entity_id: "cover.mikulas_zaluzie_mikulas", state: "open", name: "Žaluzie Mikuláš", when: nowSec - 1770 },
);
const test = (window.__test = { config, calls: [], fail: false, history, lookups: 0, logbook, logQueries: [] });
const card = document.createElement("ha-dum-dashboard");
card.setConfig(config);
let current = {
  states,
  themes: { darkMode: !light },
  // &admin=0: a user who is not an administrator (no Kniha pravidel).
  user: { is_admin: params.get("admin") !== "0" },
  language: lang,
  locale: { language: lang },
  callService: async (domain, service, data) => {
    test.calls.push({ domain, service, data });
    if (test.fail) throw new Error("offline");
  },
  // &tado=1: Home Assistant offers the timer action of Tado CE (Boost, Ručně platí).
  services: params.get("tado") ? { tado_ce: { set_climate_timer: {} } } : {},
  // The words of Home Assistant for a state (the real frontend translates every state).
  formatEntityState: (stateObj, state) => ({ closed: "Zavřeno", open: "Otevřeno", cool: "Chlazení", heat: "Topení", off: "Vypnuto", on: "Zapnuto", docked: "V doku", cleaning: "Uklízí" })[state ?? stateObj.state] ?? state ?? stateObj.state,
  callWS: async (message) => {
    if (message.type === "automation/config") return { config: automations[message.entity_id] };
    if (message.type === "logbook/get_events") {
      test.logQueries.push(message);
      if (test.fail) throw new Error("offline");
      return test.logbook.filter((entry) => message.entity_ids.includes(entry.entity_id));
    }
    if (message.type !== "history/history_during_period") return {};
    test.lookups += 1;
    return Object.fromEntries(message.entity_ids.filter((id) => history[id]).map((id) => [id, history[id]]));
  },
};
card.hass = current;
test.card = card;
document.querySelector("main").append(card);
/** Home Assistant reporting new states. */
test.update = (changes) => {
  current = { ...current, states: { ...current.states, ...Object.fromEntries(Object.entries(changes).map(([id, value]) => [id, { ...current.states[id], ...value }])) } };
  card.hass = current;
};
window.addEventListener("hass-more-info", (event) => test.calls.push({ moreInfo: event.detail.entityId }));
test.ready = true;
