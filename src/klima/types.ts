import type { EntityId, LanguageSetting } from "../core/types";
import type { LocalizedText } from "../core/config";
import type { PageLink } from "../core/page";

/* Types shared with the other cards live in the core (core/types). */
export type { EntityId, HassEntity, HomeAssistant, Language, LanguageSetting } from "../core/types";

// ------------------------------------------------------------ configuration (YAML)

/** One window of a room in the YAML: an entity ID, or an entity with a name for the popup. */
export interface WindowInput {
  entity: EntityId;
  /** A text, or the texts by language ({cs: Okno, en: Window}). */
  name?: LocalizedText;
}

/** One blind preset in the YAML (CURRENT_SPEC.md, Žaluzie); without a name it is named after its icon. */
export interface PresetInput {
  name?: LocalizedText;
  position: number;
  tilt: number;
  icon?: string;
  description?: LocalizedText;
}

export interface RoomConfig {
  /** A text, or the texts by language ({cs: Ložnice, en: Bedroom}); the first one is the identity of the room. */
  name: LocalizedText;
  temperature?: EntityId;
  humidity?: EntityId;
  /** CO₂ sensor; `false` = the room has none (no row, not needed for the room status). */
  carbon_dioxide?: EntityId | false;
  pm25?: EntityId | false;
  /** One window, or a list of windows (entity IDs or `{ entity, name }`). */
  window?: EntityId | Array<EntityId | WindowInput>;
  cover?: EntityId;
  /** Blind presets of this room; without the key the shared `covers.presets` apply. */
  cover_presets?: PresetInput[];
  /** Thresholds of this room only, over the shared ones. */
  thresholds?: Partial<DashboardThresholds>;
  /** Topení: heating system (climate entity, overlay mode, target, heating intensity in %). */
  heating?: HeatingEntities;
  /** Klimatizace: air conditioner climate entity. */
  air_conditioner?: EntityId;
  /** Old keys of the illustration of a room: the card has none any more, they are skipped. */
  image?: unknown;
  scene?: unknown;
  /** Tap on the room name: a Home Assistant path (/lovelace/…) or a web address. */
  link?: string;
}

export interface HeatingEntities {
  climate?: EntityId;
  overlay?: EntityId;
  target?: EntityId;
  intensity?: EntityId;
}

export interface OutsideConfig {
  temperature?: EntityId;
  minimum?: EntityId;
  maximum?: EntityId;
  rain_probability?: EntityId;
  pm25?: EntityId;
  /** The weather entity: its state is the weather in words ("Zataženo"). */
  weather?: EntityId;
  /** Outdoor relative humidity (%). */
  humidity?: EntityId;
  /** The weather entity whose forecast gives the minimum, the maximum and the rain of the day and the next hours. */
  forecast?: EntityId;
  /** Outdoor illuminance (lx), the value the blinds close by; shown in the corner of the tile "Venku". */
  illuminance?: EntityId;
}

export interface DashboardThresholds {
  humidity_min: number;
  humidity_max: number;
  co2_warning: number;
  co2_critical: number;
  pm25_warning: number;
  pm25_critical: number;
  winter_min: number;
  winter_max: number;
  summer_min: number;
  summer_max: number;
  /** A room measurement not reported for this many minutes is stale (dimmed, never coloured). */
  stale_minutes: number;
  /** Heating intensity (%) from which two and three waves are shown; one wave is anything above 0. */
  heating_waves_2: number;
  heating_waves_3: number;
}

export interface TrendSettings {
  /** Length of the micro trends in minutes. */
  minutes: number;
  /** Number of samples of a micro trend. */
  samples: number;
  /** Step of the house-wide trend axis per quantity (°C, ppm, µg/m³). */
  temperature_step: number;
  co2_step: number;
  pm25_step: number;
}

export interface HistorySettings {
  /** Length of the room history popup in hours. */
  hours: number;
  /** Night shading of the history chart, whole hours. */
  /** Smallest range of the temperature axis (°C). */
  min_temperature_span: number;
}

export interface CoverSettings {
  /** Script of the presets (fields entity, pos, tilt). */
  script: EntityId;
  /** Tolerance (±, in %) within which a blind counts as being in a preset. */
  tolerance: number;
  /** A preset on its way stops pulsing after this many seconds without any change of the blind. */
  stall_seconds: number;
}


export interface DashboardConfig {
  type: string;
  /** Old key: the card follows the dark or light mode of Home Assistant, it is skipped. */
  theme?: unknown;
  language?: LanguageSetting;
  house_mode_entity?: EntityId;
  house_modes?: { winter?: string; summer?: string };
  /** Ventilation mode (CURRENT_SPEC.md, Větrací režim): no default; without it the chip and popup are not shown. */
  ventilation_entity?: EntityId;
  /** Timer of the ventilation mode (`finishes_at`); without it the "ends by" row is left out. */
  ventilation_timer_entity?: EntityId;
  /** CO₂ (ppm) at or below which the windows can be closed (default 450). */
  ventilation_co2_target?: number;
  /** CO₂ (ppm) at or below which the ventilation counts as complete (100 %). */
  ventilation_co2_full?: number;
  /** Minutes after the end of the ventilation mode at which the absolute humidity "settles" (default 25). */
  ventilation_settle_minutes?: number;
  send_delay_seconds?: number;
  outside?: OutsideConfig;
  rooms: RoomConfig[];
  thresholds?: Partial<DashboardThresholds>;
  trends?: Partial<TrendSettings>;
  history?: Partial<HistorySettings>;
  covers?: Partial<CoverSettings> & { presets?: PresetInput[] };
}

// ------------------------------------------------------- normalized configuration

export interface WindowConfig {
  entity: EntityId;
  /** Name in the "Okna" popup; without it "Okno 1", "Window 1", … in the card language. */
  name?: LocalizedText;
}

/** A room after `normalizeConfig`: every setting resolved (CURRENT_SPEC.md, Konfigurace). */
export interface Room {
  /** The identity of the room (keys, timers, chips): the name, or the first of the names by language. Never shown. */
  name: string;
  /** The name shown: a text or the texts by language (`roomLabel`). */
  label: LocalizedText;
  temperature?: EntityId;
  humidity?: EntityId;
  /** CO₂ sensor entity; undefined when it is missing from the configuration or the room has none. */
  carbon_dioxide?: EntityId;
  pm25?: EntityId;
  /** False when the configuration says the room has no such sensor (`carbon_dioxide: false`). */
  hasCo2: boolean;
  hasPm25: boolean;
  windows: WindowConfig[];
  cover?: EntityId;
  presets: BlindPreset[];
  thresholds: DashboardThresholds;
  heating?: HeatingEntities;
  air_conditioner?: EntityId;
  link?: string;
}

/** The card configuration after `normalizeConfig`. */
export interface Settings {
  language: LanguageSetting;
  /** The bar at the bottom with the other cards (core/page); empty = the card is no page of its own. */
  navigation: PageLink[];
  houseModeEntity: EntityId;
  houseModes: { winter: string; summer: string };
  ventilationEntity?: EntityId;
  ventilationTimerEntity?: EntityId;
  ventilationCo2Target: number;
  ventilationCo2Full: number;
  ventilationSettleMinutes: number;
  /** The popup Topení / Klimatizace sends a change this long after the last one (or when it closes). */
  sendDelaySeconds: number;
  outside?: OutsideConfig;
  /** Shared thresholds (outdoor air uses them; every room has its own merged copy). */
  thresholds: DashboardThresholds;
  trends: TrendSettings;
  history: HistorySettings;
  covers: CoverSettings;
  rooms: Room[];
}

// ------------------------------------------------------------------- runtime

/** Quantities that have a micro trend; each has one axis shared by the whole house. */
export type TrendKind = "temperature" | "co2" | "pm25";

export interface TrendAxis {
  min: number;
  max: number;
}

export interface Reading {
  value?: number;
  /** Not reported for longer than `stale_minutes`. */
  stale?: boolean;
  /** Minutes since the sensor last reported, when known. */
  ageMinutes?: number;
}

/** Room statuses in their order of precedence (CURRENT_SPEC.md, Stavový systém). */
export type RoomStatusId =
  | "noData"
  | "polluted"
  | "veryStuffy"
  | "stuffy"
  | "humid"
  | "dry"
  | "warm"
  | "cold"
  | "comfortable";

export interface RoomStatus {
  id: RoomStatusId;
  label: string;
  color: string;
  kind: "normal" | "warning" | "critical" | "unknown";
  /** The measurement that decided the status (it is drawn in the status colour); none for normal / unknown. */
  cause?: "temperature" | "humidity" | "co2" | "pm25";
}

export type ClimateMode =
  | "off"
  | "cool"
  | "wind_free"
  | "dry"
  | "fan"
  | "heat"
  | "auto"
  | "unknown";

/** Glyph of a blind preset button: raised (Den), lowered with open slats (Stín), closed (Tma). */
export const BLIND_ICONS = ["open", "shade", "dark"] as const;
export type BlindIcon = (typeof BLIND_ICONS)[number];

export interface BlindPreset {
  /** Unique within the room ("p0", "p1", …). */
  id: string;
  icon: BlindIcon;
  /**
   * Accessible name from the YAML; the button itself shows only an icon. Without it the
   * preset is named after its icon in the card language (Den / Day / Dag, …).
   */
  label?: LocalizedText;
  /** Description for screen readers from the YAML; see `presetDescription` for the default. */
  description?: LocalizedText;
  position: number;
  tilt: number;
}

/**
 * Popup of a room: controls of Topení or Klimatizace (opened from their rows), the room
 * history (opened from the temperature), the air quality, or the windows of a room with more than one.
 */
/** "ventilation" is the house-wide popup of the summary chip; its `room` is only the first room (unused). */
export type SheetKind = "heating" | "climate" | "history" | "ventilation" | "outside";

/** The part of the room detail the sheet opens at: a chart or the windows. */
export type DetailFocus = "temperature" | "air" | "windows";

/** What the room history popup draws (the segmented control switches it). */
export type HistoryMetric = "temperature" | "co2" | "pm25";

export interface SheetState {
  kind: SheetKind;
  /** Room detail only: the part it opens at (the temperature chart without it). */
  focus?: DetailFocus;
  /** The room the popup is about; for a group (a house summary chip) the first of `rooms`. */
  room: Room;
  /** Topení / Klimatizace popup opened from a summary chip: every room it sets, in card order. */
  rooms?: Room[];
}
