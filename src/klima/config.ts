import { allTexts, checkKeys, entityId as kitEntityId, fail, isRecord, languageSetting, localizedText, section, text, withCardName } from "../core/config";
import { navigation } from "../core/page";
import { BLIND_ICONS } from "./types";
import type {
  BlindIcon,
  BlindPreset,
  CoverSettings,
  DashboardConfig,
  DashboardThresholds,
  HistorySettings,
  PresetInput,
  Room,
  RoomConfig,
  Settings,
  TrendSettings,
  WindowConfig,
} from "./types";
import { ICON_POSITIONS } from "./utils";

/*
 * Card configuration (CURRENT_SPEC.md, Konfigurace): every key is optional and falls back to
 * the defaults below, so an older configuration keeps working. A key without a value (`link:`
 * in YAML, i.e. null) is the same as no key, so the example can list every setting. A wrong
 * value stops the card with an error that names the key; nothing is silently ignored.
 */

export const HOUSE_MODE_ENTITY = "input_select.house_mode";
/** CO₂ (ppm) at or below which the windows can be closed after ventilating (CURRENT_SPEC.md, Větrací režim). */
export const DEFAULT_VENTILATION_CO2_TARGET = 500;
/** CO₂ (ppm) at or below which the ventilation is 100 % done (CURRENT_SPEC.md, Větrací režim). */
export const DEFAULT_VENTILATION_CO2_FULL = 420;
/** Minutes after the end of the ventilation mode at which the absolute humidity counts as settled (CURRENT_SPEC.md, Větrací režim). */
export const DEFAULT_VENTILATION_SETTLE_MINUTES = 25;

export const DEFAULT_THRESHOLDS: DashboardThresholds = {
  humidity_min: 35,
  humidity_max: 70,
  co2_warning: 1000,
  co2_critical: 1500,
  pm25_warning: 15,
  pm25_critical: 35,
  winter_min: 20,
  winter_max: 24,
  summer_min: 21,
  summer_max: 25,
  stale_minutes: 30,
  heating_waves_2: 35,
  heating_waves_3: 68,
};

export const DEFAULT_TRENDS: TrendSettings = {
  minutes: 120,
  samples: 12,
  temperature_step: 1,
  co2_step: 100,
  pm25_step: 5,
};

export const DEFAULT_HISTORY: HistorySettings = {
  hours: 24,
  min_temperature_span: 1.5,
};

export const DEFAULT_COVERS: CoverSettings = {
  script: "script.zaluzie_posun",
  tolerance: 5,
  stall_seconds: 5,
};

/**
 * Position / tilt: 0 = closed (down / vertical slats), 100 = open (up / horizontal slats).
 * The order is the order of the buttons from top to bottom: raised first, closed last. Without
 * a name and a description the card names them in its language (Den, Stín, Tma; i18n.ts).
 */
export const DEFAULT_PRESETS: PresetInput[] = BLIND_ICONS.map((icon) => ({ icon, ...ICON_POSITIONS[icon] }));

export const DEFAULT_HOUSE_MODES = { winter: "Zima", summer: "Léto" };

const MAX_PRESETS = 3;

const ROOM_KEYS = [
  "name",
  "temperature",
  "humidity",
  "carbon_dioxide",
  "pm25",
  "window",
  "cover",
  "cover_presets",
  "thresholds",
  "heating",
  "air_conditioner",
  "image",
  "scene",
  "link",
];
const HEATING_KEYS = ["climate", "overlay", "target", "intensity"];
const OUTSIDE_KEYS = ["temperature", "minimum", "maximum", "rain_probability", "pm25", "weather", "humidity", "forecast", "illuminance"];
const PRESET_KEYS = ["name", "position", "tilt", "icon", "description"];
const WINDOW_KEYS = ["entity", "name"];

/** Lower case without diacritics and extra spaces: "Léto" = "leto", "Obývací  pokoj" = "obyvaci pokoj". */
export function plainText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/** Home Assistant entity ID; the error message names a sample entity of this card. */
function entityId(value: unknown, where: string): string | undefined {
  return kitEntityId(value, where, { example: "sensor.loznice_teplota" });
}

/** Numbers of a section over their defaults; each must be finite and within [min, max]. */
function numbers<T extends object>(
  input: Record<string, unknown>,
  defaults: T,
  where: string,
  limits: Partial<Record<keyof T, [number, number, "integer"?]>> = {},
): T {
  checkKeys(input, Object.keys(defaults), where);
  const result = { ...defaults } as Record<string, number>;
  for (const [key, value] of Object.entries(input)) {
    if (value === null) {
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      fail(`${where}.${key} must be a number.`);
    }
    const limit = limits[key as keyof T];
    if (limit) {
      const [min, max, integer] = limit;
      if (value < min || value > max || (integer && !Number.isInteger(value))) {
        fail(`${where}.${key} must be ${integer ? "a whole number " : ""}from ${min} to ${max}.`);
      }
    }
    result[key] = value;
  }
  return result as T;
}

function checkThresholds(thresholds: DashboardThresholds, where: string): void {
  const pairs: Array<[keyof DashboardThresholds, keyof DashboardThresholds, boolean]> = [
    ["humidity_min", "humidity_max", true],
    ["co2_warning", "co2_critical", true],
    ["pm25_warning", "pm25_critical", true],
    ["winter_min", "winter_max", false],
    ["summer_min", "summer_max", false],
    ["heating_waves_2", "heating_waves_3", true],
  ];
  for (const [low, high, strict] of pairs) {
    if (strict ? thresholds[low] >= thresholds[high] : thresholds[low] > thresholds[high]) {
      fail(`${where}: ${low} (${thresholds[low]}) must be ${strict ? "below" : "at most"} ${high} (${thresholds[high]}).`);
    }
  }
  if (thresholds.stale_minutes <= 0) {
    fail(`${where}.stale_minutes must be greater than 0.`);
  }
  if (thresholds.heating_waves_2 < 1 || thresholds.heating_waves_3 > 100) {
    fail(`${where}: heating_waves_2 and heating_waves_3 must be from 1 to 100 %.`);
  }
}

/** Icon of a preset without one: raised → Den, else open slats → Stín, else Tma. */
function presetIcon(position: number, tilt: number): BlindIcon {
  return position > 50 ? "open" : tilt > 50 ? "shade" : "dark";
}

function presets(input: unknown, where: string): BlindPreset[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_PRESETS) {
    fail(`${where} must be a list of 1 to ${MAX_PRESETS} presets.`);
  }
  return input.map((item: unknown, index) => {
    const at = `${where}[${index + 1}]`;
    if (!isRecord(item)) {
      fail(`${at} must have a position and a tilt.`);
    }
    checkKeys(item, PRESET_KEYS, at);
    // Without a name (and a description) the card names the preset after its icon, in its language.
    const label = localizedText(item.name, `${at}.name`);
    const value = (key: "position" | "tilt"): number => {
      const number = item[key];
      if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 100) {
        fail(`${at}.${key} must be a number from 0 to 100.`);
      }
      return number;
    };
    const position = value("position");
    const tilt = value("tilt");
    let icon = presetIcon(position, tilt);
    if (item.icon != null) {
      if (!BLIND_ICONS.includes(item.icon as BlindIcon)) {
        fail(`${at}.icon must be one of ${BLIND_ICONS.join(", ")}.`);
      }
      icon = item.icon as BlindIcon;
    }
    const description = localizedText(item.description, `${at}.description`);
    return { id: `p${index}`, icon, label, description, position, tilt };
  });
}

function windows(room: RoomConfig, where: string): WindowConfig[] {
  const input = room.window as unknown;
  if (input === undefined || input === null) {
    return [];
  }
  const list = Array.isArray(input) ? input : [input];
  if (list.length === 0) {
    fail(`${where}.window must not be an empty list.`);
  }
  const result = list.map((item: unknown, index): WindowConfig => {
    const at = `${where}.window${Array.isArray(input) ? `[${index + 1}]` : ""}`;
    if (isRecord(item)) {
      checkKeys(item, WINDOW_KEYS, at);
      const entity = entityId(item.entity, `${at}.entity`);
      if (!entity) {
        fail(`${at}.entity is required.`);
      }
      // Without a name the "Okna" popup numbers the window in the card language ("Okno 1").
      return { entity, name: localizedText(item.name, `${at}.name`) };
    }
    const entity = entityId(item, at);
    if (!entity) {
      fail(`${at} must be an entity ID.`);
    }
    return { entity };
  });
  const seen = new Set<string>();
  for (const window of result) {
    if (seen.has(window.entity)) {
      fail(`${where}.window lists ${window.entity} twice.`);
    }
    seen.add(window.entity);
  }
  return result;
}

/** CO₂ / PM2.5 sensor: an entity, nothing (missing → "––" and "Bez dat"), or false (the room has none). */
function airSensor(value: unknown, where: string): { entity?: string; present: boolean } {
  if (value === false) {
    return { present: false };
  }
  return { entity: entityId(value, where), present: true };
}

function link(value: unknown, where: string): string | undefined {
  const target = text(value, `${where}.link`);
  if (target !== undefined && !/^(\/|https?:\/\/)/i.test(target)) {
    fail(`${where}.link must be a Home Assistant path (/lovelace/…) or a web address (https://…).`);
  }
  return target;
}

function normalizeRoom(
  room: RoomConfig,
  index: number,
  shared: { thresholds: DashboardThresholds; presets: BlindPreset[] },
): Room {
  if (!isRecord(room)) {
    fail(`room ${index + 1} must be a mapping with at least a name.`);
  }
  // A name is a text, or the texts by language; the first one is the identity of the room (keys, timers).
  const label = isRecord(room) && room.name != null ? localizedText(room.name, `room ${index + 1} name`) : undefined;
  const name = label === undefined ? "" : allTexts(label)[0];
  if (!name || label === undefined) {
    fail(`room ${index + 1} requires a name.`);
  }
  const where = `room "${name}"`;
  const keys = room as unknown as Record<string, unknown>;
  // Keys of the previous configuration contract fail loudly instead of being ignored.
  for (const [oldKey, newKey] of [
    ["tado", "heating"],
    ["samsung", "air_conditioner"],
  ]) {
    if (oldKey in keys) {
      fail(`${where}: key "${oldKey}" was renamed to "${newKey}".`);
    }
  }
  if ("windows" in keys) {
    fail(`${where}: the key is "window" (one entity or a list of them), not "windows".`);
  }
  checkKeys(keys, ROOM_KEYS, where);

  const heatingInput = section(room.heating, `${where}.heating`);
  if ("heating" in heatingInput) {
    fail(`${where}: key "heating.heating" was renamed to "heating.intensity".`);
  }
  checkKeys(heatingInput, HEATING_KEYS, `${where}.heating`);
  const heating =
    room.heating == null
      ? undefined
      : {
          climate: entityId(heatingInput.climate, `${where}.heating.climate`),
          overlay: entityId(heatingInput.overlay, `${where}.heating.overlay`),
          target: entityId(heatingInput.target, `${where}.heating.target`),
          intensity: entityId(heatingInput.intensity, `${where}.heating.intensity`),
        };

  const thresholds = numbers(section(room.thresholds, `${where}.thresholds`), shared.thresholds, `${where}.thresholds`);
  checkThresholds(thresholds, `${where}.thresholds`);

  const co2 = airSensor(room.carbon_dioxide, `${where}.carbon_dioxide`);
  const pm25 = airSensor(room.pm25, `${where}.pm25`);
  return {
    name,
    label,
    temperature: entityId(room.temperature, `${where}.temperature`),
    humidity: entityId(room.humidity, `${where}.humidity`),
    carbon_dioxide: co2.entity,
    hasCo2: co2.present,
    pm25: pm25.entity,
    hasPm25: pm25.present,
    windows: windows(room, where),
    cover: entityId(room.cover, `${where}.cover`),
    presets: room.cover_presets == null ? shared.presets : presets(room.cover_presets, `${where}.cover_presets`),
    thresholds,
    heating,
    air_conditioner: entityId(room.air_conditioner, `${where}.air_conditioner`),
    link: link(room.link, where),
  };
}

export function normalizeConfig(config: DashboardConfig): Settings {
  return withCardName("Klima Dashboard", () => normalize(config));
}

function normalize(config: DashboardConfig): Settings {
  if (!isRecord(config) || !Array.isArray(config.rooms) || config.rooms.length === 0) {
    fail("the configuration requires a non-empty rooms list.");
  }
  const language = languageSetting(config.language);
  const houseModeEntity = entityId(config.house_mode_entity, "house_mode_entity") ?? HOUSE_MODE_ENTITY;
  const ventilationEntity = entityId(config.ventilation_entity, "ventilation_entity");
  const ventilationTimerEntity = entityId(config.ventilation_timer_entity, "ventilation_timer_entity");
  const ventilationCo2Target = config.ventilation_co2_target ?? DEFAULT_VENTILATION_CO2_TARGET;
  if (typeof ventilationCo2Target !== "number" || !Number.isFinite(ventilationCo2Target) || ventilationCo2Target < 300 || ventilationCo2Target > 2000) {
    fail("ventilation_co2_target must be a number of ppm between 300 and 2000.");
  }
  const ventilationCo2Full = config.ventilation_co2_full ?? DEFAULT_VENTILATION_CO2_FULL;
  if (typeof ventilationCo2Full !== "number" || !Number.isFinite(ventilationCo2Full) || ventilationCo2Full < 300 || ventilationCo2Full > ventilationCo2Target) {
    fail("ventilation_co2_full must be a number of ppm between 300 and ventilation_co2_target.");
  }
  const ventilationSettleMinutes = config.ventilation_settle_minutes ?? DEFAULT_VENTILATION_SETTLE_MINUTES;
  if (
    typeof ventilationSettleMinutes !== "number" ||
    !Number.isInteger(ventilationSettleMinutes) ||
    ventilationSettleMinutes < 1 ||
    ventilationSettleMinutes > 180
  ) {
    fail("ventilation_settle_minutes must be a whole number of minutes between 1 and 180.");
  }
  const sendDelaySeconds = config.send_delay_seconds ?? 2;
  if (typeof sendDelaySeconds !== "number" || !Number.isFinite(sendDelaySeconds) || sendDelaySeconds < 0 || sendDelaySeconds > 30) {
    fail("send_delay_seconds must be a number of seconds between 0 and 30.");
  }
  const modesInput = section(config.house_modes, "house_modes");
  checkKeys(modesInput, ["winter", "summer"], "house_modes");
  const houseModes = {
    winter: text(modesInput.winter, "house_modes.winter") ?? DEFAULT_HOUSE_MODES.winter,
    summer: text(modesInput.summer, "house_modes.summer") ?? DEFAULT_HOUSE_MODES.summer,
  };
  if (plainText(houseModes.winter) === plainText(houseModes.summer)) {
    fail("house_modes.winter and house_modes.summer must differ.");
  }
  const outside = config.outside == null ? undefined : section(config.outside, "outside");
  if (outside) {
    checkKeys(outside, OUTSIDE_KEYS, "outside");
    for (const key of OUTSIDE_KEYS) {
      entityId(outside[key], `outside.${key}`);
    }
  }

  const thresholds = numbers(section(config.thresholds, "thresholds"), DEFAULT_THRESHOLDS, "thresholds");
  checkThresholds(thresholds, "thresholds");
  const trends = numbers(section(config.trends, "trends"), DEFAULT_TRENDS, "trends", {
    minutes: [10, 1440, "integer"],
    samples: [2, 120, "integer"],
    temperature_step: [0.1, 10],
    co2_step: [1, 1000],
    pm25_step: [0.5, 100],
  });
  // The night is no longer drawn: its old keys are skipped, not an error.
  const historyInput = { ...section(config.history, "history") };
  delete historyInput.night_start;
  delete historyInput.night_end;
  const history = numbers(historyInput, DEFAULT_HISTORY, "history", {
    hours: [1, 168, "integer"],
    min_temperature_span: [0.5, 20],
  });
  const coversInput = { ...section(config.covers, "covers") };
  const presetInput = coversInput.presets;
  delete coversInput.presets;
  const scriptInput = coversInput.script;
  delete coversInput.script;
  const covers = {
    ...numbers(coversInput, { tolerance: DEFAULT_COVERS.tolerance, stall_seconds: DEFAULT_COVERS.stall_seconds }, "covers", {
      tolerance: [0, 25],
      stall_seconds: [1, 120],
    }),
    script: DEFAULT_COVERS.script,
  };
  if (scriptInput != null) {
    if (typeof scriptInput !== "string" || !/^script\.[a-z0-9_]+$/.test(scriptInput.trim())) {
      fail("covers.script must be a script entity such as script.zaluzie_posun.");
    }
    covers.script = scriptInput.trim();
  }
  const sharedPresets = presetInput == null ? presets(DEFAULT_PRESETS, "covers.presets") : presets(presetInput, "covers.presets");

  const rooms = config.rooms.map((room, index) => normalizeRoom(room, index, { thresholds, presets: sharedPresets }));
  const names = new Set<string>();
  for (const room of rooms) {
    if (names.has(room.name)) {
      fail(`room name "${room.name}" is used twice; room names must be unique.`);
    }
    names.add(room.name);
  }

  return {
    language,
    navigation: navigation(config.navigation),
    houseModeEntity,
    houseModes,
    ventilationEntity,
    ventilationTimerEntity,
    ventilationCo2Target,
    ventilationCo2Full,
    ventilationSettleMinutes,
    sendDelaySeconds,
    outside: outside as Settings["outside"],
    thresholds,
    trends,
    history,
    covers,
    rooms,
  };
}
