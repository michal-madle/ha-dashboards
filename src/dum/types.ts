import type { LocalizedText } from "../core/config";
import type { PageLink } from "../core/page";
import type { HassEntity, HomeAssistant, Language, LanguageSetting } from "../core/types";

export type { HassEntity, HomeAssistant, Language, LanguageSetting };

export interface Named {
  name: LocalizedText;
  entity: string;
}

/** A device of the sections Světla, Zásuvky, Vysavače … with what its popup needs. */
export interface Device extends Named {
  /** A light: the input_number with the brightness after switching on (0 = unchanged); shown in the popup. */
  startupBrightness?: string;
  /** A vacuum: the camera or image entity with its map; shown in the popup. */
  map?: string;
  /** An input_boolean that switches a plan, not a device: the binary_sensor that says whether the plan runs now. */
  plan?: string;
}

export interface Battery {
  name: LocalizedText;
  /** binary_sensor: on = the battery is low; or a sensor that says the state of the battery in a word (Tado: Normal, Low,
   * Critical), low when Low or Critical. */
  low: string;
  /** sensor with the level in %. */
  level?: string;
  /** sensor with the battery type (CR2032 …). */
  type?: string;
}

/** The filter of an air conditioner (CURRENT_SPEC.md, Potřebuje tebe). */
export interface Filter {
  name: LocalizedText;
  /** sensor of the air conditioner: "wash" or "replace" is a task, anything else is not. */
  state: string;
  /** button of the air conditioner that starts the counting again after cleaning. */
  reset: string;
}

/** Maintenance of an appliance after a number of cycles (CURRENT_SPEC.md, úkoly ve frontě). */
export interface Maintenance {
  name: LocalizedText;
  /** What to do: „Vyčistit buben“. */
  task: LocalizedText;
  /** counter: cycles since the last maintenance (yaml/packages/udrzba.yaml in ha-config). */
  counter: string;
  /** After how many cycles. */
  every: number;
}

export interface Preset {
  name: LocalizedText;
  position: number;
  tilt: number;
}

/** The configuration after validation: every optional key has its default. */
export interface Settings {
  language: LanguageSetting;
  /** The bar at the bottom with the other cards (core/page); empty = the card is no page of its own. */
  navigation: PageLink[];
  houseMode?: string;
  summer: string;
  failedActions?: string;
  clearFailed?: string;
  /** The sensor with the postponed items and the script that postpones one. */
  snoozed?: string;
  snoozeScript?: string;
  batteries: Battery[];
  filters: Filter[];
  /** input_boolean per machine: on = the laundry waits in it (yaml/packages/pradlo.yaml in ha-config). */
  laundry: Named[];
  /** Water leak sensors (binary_sensor, on = water): a leak is the first row of „Potřebuje tebe“ while it lasts. */
  leaks: Named[];
  maintenance: Maintenance[];
  running: Named[];
  covers: {
    script: string;
    entities: string[];
    /** Names of the blinds for the detail; without one the friendly name of the entity. */
    names: Record<string, LocalizedText>;
    /** sensor.zaluzie_posledni_akce: who moved each blind last, when and where to (attribute polozky). */
    lastAction?: string;
    /** input_select with the choice for the next morning; its first option is the usual one. */
    morning?: string;
    presets: Preset[];
    tolerance: number;
  };
  ventilation: { mode?: string; fans: Named[] };
  heating: { resume?: string; rooms: Named[] };
  cooling: { rooms: Named[] };
  /** Further sections of tiles (Světla, Zásuvky, Vysavače …), each with its own heading, in this order. */
  devices: { name: LocalizedText; entities: Device[] }[];
  /** Zdraví: baterie čidel, připojení, systém, aktualizace. */
  health: {
    batteryLow: number;
    batteries: Named[];
    connections: Named[];
    /** A value above `max` is a problem (NAS obsazeno 85 %, teplota 60 °C). */
    system: (Named & { max?: number })[];
    updates: boolean;
  };
  guard: { holdMs: number; doubleTapMs: number; hintSeconds: number };
  /** The popup Topení / Klimatizace sends a change this long after the last one (or when it closes). */
  sendDelaySeconds: number;
}
