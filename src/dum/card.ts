import { LitElement, html, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import type { PropertyValues, TemplateResult } from "lit";
import { modeOf, presetKind } from "../core/climate";
import { pickText } from "../core/config";
import type { LocalizedText } from "../core/config";
import { hintStyles } from "../core/controls";
import type { TileState } from "../core/controls";
import { entityState, isNoValue, readNumber, readText } from "../core/entities";
import { fetchHistory } from "../core/history";
import { formatDuration } from "../core/i18n";
import { HoldOrDoubleTap } from "../core/gesture";
import { fitJoined, joined, joinedStyles, joinedText } from "../core/joined";
import { renderNav } from "../core/page";
import { Appearance } from "../core/palette";
import { RunStarts } from "../core/runstart";
import { Pending } from "../core/pending";
import type { PendingCommand } from "../core/pending";
import { normalizeConfig } from "./config";
import { cardLanguage, getI18n } from "./i18n";
import type { I18n } from "./i18n";
import { styles } from "./styles";
import type { Battery, Device, HassEntity, HomeAssistant, Named, Preset, Settings } from "./types";
import { logRows, logTime, shortNames } from "./log";
import type { LogEntry, LogItem, LogRow } from "./log";

type HealthPart = "batteries" | "connections" | "system" | "updates";

type BatteryWord = "normal" | "low" | "critical";

/** A battery as its entity says it: a level in %, or a word (Tado: Normal, Low, Critical; CURRENT_SPEC.md, Zdraví).
 * Anything else, missing or unavailable is no reading, never an alarm. */
function batteryReading(hass: HomeAssistant | undefined, entity: string | undefined): { level?: number; word?: BatteryWord } {
  const level = readNumber(hass, entity);
  if (level !== undefined) return { level };
  const word = readText(hass, entity)?.toLowerCase();
  return word === "normal" || word === "low" || word === "critical" ? { word } : {};
}

/** Low in the word of the device (Low, Critical). */
const weakWord = (word: BatteryWord | undefined): boolean => word === "low" || word === "critical";

const SEEN_KEY = "dum-dashboard.log-seen";

/** The choice of the next morning is shown from 18:00 until the blinds are up, at the latest until 12:30 (minutes of the day). */
const EVENING_FROM = 18 * 60;
const MORNING_TO = 12 * 60 + 30;

/** The time „Co se stalo“ was last closed on this device; 0 when unknown (storage blocked or empty). */
function readSeen(): number {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeSeen(value: number): void {
  try {
    localStorage.setItem(SEEN_KEY, String(value));
  } catch {
    /* no storage: the journal shows everything as new */
  }
}

/** One failed action of the automations (`polozky` of sensor.dum_nesplnene_akce). */
interface Failed {
  entita: string;
  akce?: string;
  duvod?: string;
  cas?: string;
  cil?: unknown;
}

const ICON_BATTERY = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="8" width="16" height="8" rx="2"></rect><path d="M21 11v2" stroke-linecap="round"></path><rect x="5" y="10" width="3" height="4" fill="currentColor" stroke="none"></rect></svg>`;

/** Zkusit znovu: a circular arrow. */
const ICON_RETRY = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"></path><path d="M20 4v5h-5"></path></svg>`;

/** Hotovo: a checkmark (SF Symbols „checkmark“). */
const ICON_DONE = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>`;

/** Odložit: a clock with its hands (as snoozing in Mail and Gmail). */
const ICON_SNOOZE = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path></svg>`;

const ICON_FILTER = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5"></rect><path d="M8 8v8M12 8v8M16 8v8"></path></svg>`;

const ICON_LAUNDRY = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2.5"></rect><circle cx="12" cy="13" r="4.5"></circle><path d="M7.5 6.5h2" stroke-linecap="round"></path></svg>`;
const ICON_LEAK = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3.5c3 4 5.5 7 5.5 10.2a5.5 5.5 0 0 1-11 0C6.5 10.5 9 7.5 12 3.5z" stroke-linejoin="round"></path></svg>`;

const ICON_MAINTENANCE = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.4 2.4-2.6-.6-.6-2.6z"></path></svg>`;

/**
 * Dům: the control centre of the house (CURRENT_SPEC.md of the card). The first screen: what needs the user, what
 * runs now, and the controls by group. Everything that switches something on this screen is protected against a tap
 * by mistake (hold or double tap); a tile with a chevron only opens the detail of its device.
 */
export class HaDumDashboard extends LitElement {
  static styles = [hintStyles, joinedStyles, styles];

  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: Settings;
  @state() private _error = "";
  @state() private _hint?: string;
  @state() private _now = Date.now();
  /** The open detail (a sheet from the bottom). */
  @state() private _detail?: "covers" | "heating" | "cooling" | "log" | "rules" | `health:${HealthPart}` | `device:${string}`;
  /** Kniha pravidel: each automation of Home Assistant with its description (loaded when opened). */
  @state() private _rules?: { id: string; name: string; description: string; on: boolean }[] | "failed";
  /** Today's entries of the logbook of Home Assistant for the entities of the card („Co se stalo“). */
  @state() private _log?: LogEntry[];
  /** Position and tilt of each blind through today (recorder), to say the preset of a row of the journal. */
  private coverHistory: Record<string, { time: number; position: number; tilt: number }[]> = {};
  /** When the person last saw „Co se stalo“ (this device); entries after it are new. */
  @state() private _seen = readSeen();
  private logTimer?: number;
  /** Commands on their way: the control pulses until Home Assistant reports the result (spec jádra, Odezva). */
  private readonly pending = new Pending(() => this.requestUpdate());
  /** Dark or light like Home Assistant (core/palette). */
  private readonly appearance = new Appearance(this, () => this.appearance.apply(this.hass));
  /** The rooms the popup Topení / Klimatizace opened with (the tile that was tapped). */
  @state() private _climateSelected: string[] = [];
  /** The row whose menu "Odložit" is open. */
  @state() private _menu?: string;

  private timer?: number;
  /** What moves the texts from parts: the width of the card and a loaded font (fitJoined). */
  @state() private _fit = "";
  private resize?: ResizeObserver;
  private hintTimer?: number;
  /** Since when the running things run: from the recorder, so a restart of Home Assistant does not start the durations again. */
  private readonly starts = new RunStarts(() => this.requestUpdate());
  private readonly gesture = new HoldOrDoubleTap(() => ({
    holdMs: this._config?.guard.holdMs ?? 550,
    doubleTapMs: this._config?.guard.doubleTapMs ?? 400,
  }));

  setConfig(config: unknown): void {
    this._config = normalizeConfig(config);
    this.toggleAttribute("data-page", this._config.navigation.length > 0);
  }

  getCardSize(): number {
    return 12;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.appearance.connect();
    // The durations ("Pračka 42 min") move without any change of an entity.
    this.timer = window.setInterval(() => (this._now = Date.now()), 30000);
    window.addEventListener("pointerdown", this.closeMenu);
    window.addEventListener("keydown", this.closeMenu);
    this.resize = new ResizeObserver(() => (this._fit = `${Math.round(this.getBoundingClientRect().width)}|${this._fit.split("|")[1] ?? ""}`));
    this.resize.observe(this);
    void document.fonts?.ready.then(() => (this._fit = `${this._fit.split("|")[0] ?? ""}|${document.fonts.size}`));
    // The logbook every 5 minutes (the count of the new entries on the first screen); at once when „Co se stalo“ opens.
    this.logTimer = window.setInterval(() => void this.loadLog(), 5 * 60000);
  }

  protected updated(changed: PropertyValues): void {
    fitJoined(this.renderRoot, this._fit);
    // The texts in a sheet are laid out only once the sheet has drawn its frame.
    if (changed.has("_detail") && this._detail) {
      const sheet = this.renderRoot.querySelector("hdk-sheet") as (Element & { updateComplete?: Promise<unknown> }) | null;
      void sheet?.updateComplete?.then(() => fitJoined(this.renderRoot, this._fit));
    }
  }

  /** A tap outside the open menu "Odložit", or Escape, closes it. */
  private closeMenu = (event: Event): void => {
    if (!this._menu) return;
    if (event instanceof KeyboardEvent ? event.key === "Escape" : !event.composedPath().some((node) => node instanceof Element && node.classList.contains("snooze"))) {
      this._menu = undefined;
    }
  };

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.appearance.disconnect();
    window.clearInterval(this.timer);
    window.clearInterval(this.logTimer);
    this.pending.clear();
    window.clearTimeout(this.hintTimer);
    window.removeEventListener("pointerdown", this.closeMenu);
    window.removeEventListener("keydown", this.closeMenu);
    this.resize?.disconnect();
    this.gesture.dispose();
  }

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has("hass")) {
      this.appearance.apply(this.hass);
      this._now = Date.now();
      if (!changed.get("hass")) void this.loadLog();
      this.pending.check(this.hass);
    }
  }

  private get i18n(): I18n {
    return getI18n(cardLanguage(this._config?.language ?? "auto", this.hass), this.hass);
  }

  private name(value: LocalizedText): string {
    return pickText(value, this.i18n.language) ?? "";
  }

  render(): TemplateResult | typeof nothing {
    const config = this._config;
    if (!config) return nothing;
    const i18n = this.i18n;
    const summer = config.houseMode !== undefined && readText(this.hass, config.houseMode) === config.summer;
    const climate = summer ? [this.renderCooling(config, i18n), this.renderHeating(config, i18n)] : [this.renderHeating(config, i18n), this.renderCooling(config, i18n)];
    return html`<ha-card>
      ${this.renderQueue(config, i18n)} ${this.renderRunning(config, i18n)} ${this.renderCovers(config, i18n)}
      ${this.renderVentilation(config, i18n)} ${climate} ${this.renderDevices(config, i18n)} ${this.renderHealth(config, i18n)} ${this.renderLogRow(config, i18n)}
      ${this._error ? html`<div class="error" role="alert">${this._error}</div>` : nothing}
    </ha-card>
    ${this.renderCoversDetail(config, i18n)} ${this.renderClimate(config, i18n)} ${this.renderLog(config, i18n)} ${this.renderHealthDetail(config, i18n)} ${this.renderRules(i18n)} ${this.renderDeviceDetail(config, i18n)}
    ${renderNav(config.navigation, i18n.language, i18n.t.navigation)}`;
  }

  /* ---------- Zdraví ---------- */

  /** A battery of the queue is low: its binary_sensor is on, or its sensor says Low or Critical. */
  private batteryWeak(battery: Battery): boolean {
    return battery.low.startsWith("binary_sensor.") ? readText(this.hass, battery.low) === "on" : weakWord(batteryReading(this.hass, battery.low).word);
  }

  /** „45 %“ or the word of the device („slabá“); undefined without a reading. */
  private batteryValue({ level, word }: { level?: number; word?: BatteryWord }, i18n: I18n): string | undefined {
    return level !== undefined ? i18n.percent(Math.round(level)) : word !== undefined ? i18n.t.batteryWord[word] : undefined;
  }

  /** The state of each part of Zdraví: what needs attention first, then one summary line per part. */
  private healthState(config: Settings, i18n: I18n) {
    const t = i18n.t;
    const h = config.health;
    // Weakest first: without a reading, then Critical, Low and the levels from the lowest; Normal last.
    const rank = ({ level, word }: { level?: number; word?: BatteryWord }) =>
      level ?? (word === "critical" ? -0.5 : word === "low" ? -0.25 : word === "normal" ? 1000 : -1);
    const batteries = h.batteries
      .map((item) => ({ item, ...batteryReading(this.hass, item.entity) }))
      .map((battery) => ({ ...battery, weak: battery.level !== undefined ? battery.level < h.batteryLow : weakWord(battery.word) }))
      .sort((a, b) => rank(a) - rank(b));
    const connections = h.connections.map((item) => ({ item, state: readText(this.hass, item.entity) }));
    const system = h.system.map((item) => {
      const entity = entityState(this.hass, item.entity);
      const binary = item.entity.startsWith("binary_sensor.");
      const hass = this.hass as (HomeAssistant & { formatEntityState?: (stateObj: unknown) => string }) | undefined;
      const value = !entity || isNoValue(entity.state) ? t.unavailable : binary ? (entity.state === "on" ? t.healthProblem : t.healthOk) : hass?.formatEntityState ? hass.formatEntityState(entity) : entity.state;
      // A binary sensor is a problem when on; a status (a NAS volume: normal, degraded, crashed …) when not normal.
      const status = !binary && item.entity.endsWith("_status") && entity !== undefined && !isNoValue(entity.state) && entity.state !== "normal";
      const over = item.max !== undefined && entity !== undefined && Number.isFinite(Number(entity.state)) && Number(entity.state) > item.max;
      return { item, value, problem: (binary && entity?.state === "on") || status || over };
    });
    const updates = h.updates
      ? Object.entries(this.hass?.states ?? {})
          .filter(([id, entity]) => id.startsWith("update.") && entity.state === "on")
          .map(([id, entity]) => ({ id, name: typeof entity.attributes.friendly_name === "string" ? entity.attributes.friendly_name : id, version: String(entity.attributes.latest_version ?? "") }))
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
    // What needs attention, each with its own „Odložit“ like the queue; what is snoozed is not here until its day.
    const snoozed = this.snoozed(config);
    const attention = [
      // A weak battery the queue „Potřebuje tebe“ already shows is not said twice.
      ...batteries
        .filter(({ item, weak }) => weak && !config.batteries.some((queued) => (queued.level === item.entity || queued.low === item.entity) && this.batteryWeak(queued)))
        .map((battery) => ({ entity: battery.item.entity, name: this.name(battery.item.name), detail: t.battery(this.batteryValue(battery, i18n)) })),
      ...connections.filter(({ state }) => state !== "on").map(({ item }) => ({ entity: item.entity, name: this.name(item.name), detail: t.healthOffline })),
      ...system.filter(({ problem }) => problem).map(({ item, value }) => ({ entity: item.entity, name: this.name(item.name), detail: value })),
    ].filter((item) => !snoozed.has(`health:${item.entity}`));
    return { batteries, connections, system, updates, attention };
  }

  private renderHealth(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    const h = config.health;
    if (!h.batteries.length && !h.connections.length && !h.system.length && !h.updates) return nothing;
    const t = i18n.t;
    const state = this.healthState(config, i18n);
    const lowest = state.batteries.find(({ level, word }) => level !== undefined || word !== undefined);
    const offline = state.connections.filter(({ state: value }) => value !== "on").length;
    const problems = state.system.filter(({ problem }) => problem).length;
    // Orange only for what is not snoozed.
    const open = (items: Named[]) => state.attention.some((item) => items.some((other) => other.entity === item.entity));
    const row = (part: HealthPart, title: string, detail: string, warn = false) => html`<button class="row link-row" type="button" aria-haspopup="dialog" data-health=${part} @click=${() => (this._detail = `health:${part}`)}>
      <span class="main">${title}<small class=${warn ? "warn" : ""}>${detail}</small></span>
      <span class="chevron-mark" aria-hidden="true">›</span>
    </button>`;
    return html`<h2><span>${t.health}</span></h2>
      <div class="group" data-part="health">
        ${state.attention.map(
          (item) => html`<div class="row" data-row="attention" data-entity=${item.entity}>
            <span class="mark warn" aria-hidden="true">!</span>
            <span class="main">${item.name}<small class="warn">${joined([t.healthAttention, item.detail])}</small></span>
            ${this.snoozeButton(config, `health:${item.entity}`, i18n, item.name)}
          </div>`,
        )}
        ${h.batteries.length
          ? lowest
            ? row("batteries", t.healthBatteries, t.healthLowest(`${this.name(lowest.item.name)} ${this.batteryValue(lowest, i18n)}`), lowest.weak)
            : row("batteries", t.healthBatteries, t.unavailable, true)
          : nothing}
        ${h.connections.length ? row("connections", t.healthConnections, offline ? t.healthOfflineCount(offline) : t.healthAllOnline, open(h.connections)) : nothing}
        ${h.system.length ? row("system", t.healthSystem, problems ? t.healthProblem : t.healthOk, open(h.system)) : nothing}
        ${h.updates ? row("updates", t.healthUpdates, state.updates.length ? t.healthUpdatesCount(state.updates.length) : t.healthUpToDate) : nothing}
      </div>`;
  }

  private renderHealthDetail(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    const t = i18n.t;
    const part = this._detail?.startsWith("health:") ? (this._detail.slice(7) as HealthPart) : undefined;
    const titles: Record<HealthPart, string> = { batteries: t.healthBatteries, connections: t.healthConnections, system: t.healthSystem, updates: t.healthUpdates };
    const state = part ? this.healthState(config, i18n) : undefined;
    const line = (name: string, value: string, warn: boolean, entity?: string) =>
      html`<div class="health-row ${entity ? "tap" : ""}" @click=${entity ? () => this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId: entity } })) : undefined}>
        <span class="main">${name}</span><span class="value ${warn ? "warn" : ""}">${value}</span>
      </div>`;
    const body = (): unknown => {
      if (!state || !part) return nothing;
      if (part === "batteries")
        return state.batteries.map((battery) => {
          const value = this.batteryValue(battery, i18n);
          return line(this.name(battery.item.name), value ? value.charAt(0).toLocaleUpperCase(i18n.language) + value.slice(1) : t.unavailable, battery.weak);
        });
      if (part === "connections") return state.connections.map(({ item, state: value }) => line(this.name(item.name), value === "on" ? t.healthOnline : t.healthOffline, value !== "on"));
      if (part === "system") return state.system.map(({ item, value, problem }) => line(this.name(item.name), value, problem));
      return state.updates.length ? state.updates.map((item) => line(item.name, item.version, false, item.id)) : html`<p class="log-empty">${t.healthUpToDate}</p>`;
    };
    return html`<hdk-sheet .open=${part !== undefined} .heading=${part ? titles[part] : ""} .closeLabel=${t.close} @hdk-close=${() => (this._detail = undefined)}>
      ${part ? html`<div class="detail" data-part="health-detail">${body()}</div>` : nothing}
    </hdk-sheet>`;
  }

  /* ---------- Co se stalo ---------- */

  /** The entities the card shows or switches: what happened to them today is the journal. */
  private logEntities(config: Settings): string[] {
    return [
      ...config.covers.entities,
      ...(config.ventilation.mode ? [config.ventilation.mode] : []),
      ...config.ventilation.fans.map((item) => item.entity),
      ...config.heating.rooms.map((item) => item.entity),
      ...config.cooling.rooms.map((item) => item.entity),
      ...config.running.map((item) => item.entity),
      ...config.laundry.map((item) => item.entity),
      ...config.leaks.map((item) => item.entity),
      ...config.devices.flatMap((group) => group.entities.map((item) => item.entity)),
    ];
  }

  private async loadLog(): Promise<void> {
    const config = this._config;
    const hass = this.hass;
    if (!config || !hass?.callWS) return;
    const entities = this.logEntities(config);
    if (!entities.length) return;
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    try {
      const rows = await hass.callWS<LogEntry[]>({ type: "logbook/get_events", start_time: midnight.toISOString(), entity_ids: entities });
      await this.loadCoverHistory(config, midnight);
      this._log = Array.isArray(rows) ? rows : [];
    } catch {
      // A failed refresh keeps what was loaded; only a journal that never loaded says so.
    }
  }

  private async loadCoverHistory(config: Settings, midnight: Date): Promise<void> {
    if (!config.covers.entities.length || !this.hass) return;
    try {
      // The positions are attributes; a row without them repeats the last ones (core/history).
      const answer = await fetchHistory(this.hass, config.covers.entities, midnight.getTime(), Date.now(), { attributes: true });
      const history: typeof this.coverHistory = {};
      for (const [id, points] of Object.entries(answer)) {
        history[id] = points.flatMap((point) => {
          const position = Number(point.attributes?.current_position);
          const tilt = Number(point.attributes?.current_tilt_position);
          if (!Number.isFinite(position) || !Number.isFinite(tilt)) return [];
          return [{ time: point.time, position, tilt }];
        });
      }
      this.coverHistory = history;
    } catch {
      // Without the recorder the journal says the state („Zavřeno“).
    }
  }

  /** The preset a blind was in at `time` (from the recorder), or undefined. */
  private presetAt(config: Settings, id: string, time: number): Preset | undefined {
    const rows = this.coverHistory[id] ?? [];
    let at: { position: number; tilt: number } | undefined;
    // Its position after the entry: the tilt can settle up to a minute after the end position.
    for (const row of rows) if (row.time <= time + 60000) at = row;
    if (!at) return undefined;
    return config.covers.presets.find((preset) => Math.abs(at!.position - preset.position) <= config.covers.tolerance && Math.abs(at!.tilt - preset.tilt) <= config.covers.tolerance);
  }

  /** Which entities are one kind: one action on several of them is one row. */
  private logKind(config: Settings): (entity: string) => string {
    const kinds = new Map<string, string>();
    config.covers.entities.forEach((entity) => kinds.set(entity, "covers"));
    // The fans; Větrací režim is a cause of its own, not one of them.
    config.ventilation.fans.forEach((item) => kinds.set(item.entity, "ventilation"));
    config.heating.rooms.forEach((item) => kinds.set(item.entity, "heating"));
    config.cooling.rooms.forEach((item) => kinds.set(item.entity, "cooling"));
    config.devices.forEach((group, index) => group.entities.forEach((item) => kinds.set(item.entity, `devices-${index}`)));
    return (entity) => kinds.get(entity) ?? "";
  }

  /** Pračka, sušička, myčka in words („Sušička · Doběhla“), not their helpers („Sušička běží · Vypnuto“). */
  private logTitle(config: Settings, entry: LogEntry, state: string, i18n: I18n): string {
    const t = i18n.t;
    const running = config.running.find((item) => item.entity === entry.entity_id);
    if (running) return `${this.name(running.name)} · ${state === "on" ? t.logRuns : t.logFinished}`;
    const laundry = config.laundry.find((item) => item.entity === entry.entity_id);
    if (laundry) return `${this.name(laundry.name)} · ${state === "on" ? t.logLaundryWaits : t.logLaundryOut}`;
    const leak = config.leaks.find((item) => item.entity === entry.entity_id);
    if (leak) return `${this.name(leak.name)} · ${state === "on" ? t.logLeak : t.logLeakOver}`;
    return `${this.logName(entry)} · ${this.logState(entry, state)}`;
  }

  /**
   * The reason of a blind when the logbook has none: the helper of the last action of each blind says who sent it
   * (the same source as the detail of the blinds), when its time is just before the entry.
   */
  private coverReason(config: Settings, row: LogItem, i18n: I18n): string {
    if (row.reason || row.kind !== "covers") return row.reason === "app" ? i18n.t.who.aplikace : row.reason;
    const items = entityState(this.hass, config.covers.lastAction)?.attributes.polozky as Record<string, { kdo?: unknown; cas?: unknown }> | undefined;
    const last = items && typeof items === "object" ? items[row.entry.entity_id] : undefined;
    const time = typeof last?.cas === "string" ? Date.parse(last.cas) : NaN;
    if (!last || typeof last.kdo !== "string" || !(time <= row.time && row.time - time <= 3 * 60000)) return "";
    return i18n.t.who[last.kdo] ?? last.kdo;
  }

  /** „Sušička - konec cyklu“ under „Sušička · Doběhla“ says the name twice: the reason without it („Konec cyklu“). */
  private withoutName(reason: string, row: LogItem, config: Settings): string {
    const entity = row.entry.entity_id;
    const item = [...config.running, ...config.laundry, ...config.leaks].find((other) => other.entity === entity);
    const name = item ? this.name(item.name) : this.logName(row.entry);
    if (!reason.toLocaleLowerCase().startsWith(name.toLocaleLowerCase())) return reason;
    const rest = reason.slice(name.length).replace(/^[\s\-–—·:]+/, "");
    return rest ? rest.charAt(0).toLocaleUpperCase() + rest.slice(1) : reason;
  }

  /** Where an entity is in the configuration (its section and its place in it), for the order of lists. */
  private configIndex(config: Settings, id: string): number {
    const lists = [
      config.covers.entities,
      [config.ventilation.mode ?? "", ...config.ventilation.fans.map((item) => item.entity)],
      config.heating.rooms.map((item) => item.entity),
      config.cooling.rooms.map((item) => item.entity),
      ...config.devices.map((group) => group.entities.map((item) => item.entity)),
    ];
    for (const list of lists) {
      const at = list.indexOf(id);
      if (at >= 0) return at;
    }
    return 999;
  }

  /** The name the card uses for an entity (Větrací režim, the room of a blind or a fan), else Home Assistant's. */
  private shortName(config: Settings, entry: LogEntry): string | undefined {
    const id = entry.entity_id;
    if (id === config.ventilation.mode) return this.i18n.t.ventilationMode;
    if (config.covers.names[id] !== undefined) return this.name(config.covers.names[id]);
    const named = [...config.ventilation.fans, ...config.heating.rooms, ...config.cooling.rooms, ...config.running, ...config.laundry, ...config.leaks, ...config.devices.flatMap((group) => group.entities)].find(
      (item) => item.entity === id,
    );
    return named ? this.name(named.name) : undefined;
  }

  private logName(entry: LogEntry): string {
    if (this._config && entry.entity_id === this._config.ventilation.mode) return this.i18n.t.ventilationMode;
    const entity = entityState(this.hass, entry.entity_id);
    return entry.name || (typeof entity?.attributes.friendly_name === "string" ? entity.attributes.friendly_name : entry.entity_id);
  }

  private logState(entry: LogEntry, state: string): string {
    const preset = state.startsWith("preset:") ? this._config?.covers.presets[Number(state.slice(7))] : undefined;
    if (preset) return this.name(preset.name);
    const hass = this.hass as (HomeAssistant & { formatEntityState?: (stateObj: unknown, state?: string) => string }) | undefined;
    const entity = entityState(this.hass, entry.entity_id);
    return entity && hass?.formatEntityState ? hass.formatEntityState(entity, state) : state;
  }

  /** A blind in the journal says its preset („Žaluzie · Tma“), else its state. */
  private logRows(config: Settings): LogRow[] {
    const entries = (this._log ?? []).map((entry) => {
      if (!config.covers.entities.includes(entry.entity_id) || ["opening", "closing"].includes(String(entry.state))) return entry;
      const preset = this.presetAt(config, entry.entity_id, logTime(entry));
      return preset ? { ...entry, state: `preset:${config.covers.presets.indexOf(preset)}` } : entry;
    });
    return logRows(entries, this.logKind(config));
  }

  private renderLogRow(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!this.logEntities(config).length) return nothing;
    const t = i18n.t;
    const fresh = this.logRows(config).filter((row) => row.time > this._seen).length;
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    // Seen before today (or never): the journal starts at midnight, so the count is of today.
    const today = this._seen < midnight.getTime();
    const detail = this._log === undefined ? "" : !fresh ? t.logNothingNew : today ? t.logToday(fresh) : t.logNew(fresh, i18n.time(this._seen));
    return html`<div class="group" data-part="log">
      <button class="row link-row" type="button" aria-haspopup="dialog" @click=${() => this.openLog()}>
        <span class="main">${t.log}${detail ? html`<small>${detail}</small>` : nothing}</span>
        <span class="chevron-mark" aria-hidden="true">›</span>
      </button>
      ${this.isAdmin
        ? html`<button class="row link-row" type="button" aria-haspopup="dialog" data-row="rules" @click=${() => this.openRules()}>
            <span class="main">${t.rules}</span>
            <span class="chevron-mark" aria-hidden="true">›</span>
          </button>`
        : nothing}
    </div>`;
  }

  /* ---------- Kniha pravidel ---------- */

  /** Only an administrator sees the rules (z popisů automatizací, jen pro správce). */
  private get isAdmin(): boolean {
    return (this.hass as (HomeAssistant & { user?: { is_admin?: boolean } }) | undefined)?.user?.is_admin === true;
  }

  private async openRules(): Promise<void> {
    this._detail = "rules";
    const hass = this.hass;
    if (!hass?.callWS) return;
    const automations = Object.entries(hass.states).filter(([id]) => id.startsWith("automation."));
    this._rules = undefined;
    let failures = 0;
    try {
      const rules = await Promise.all(
        automations.map(async ([id, entity]) => {
          const answer = await hass.callWS<{ config?: { alias?: string; description?: string } }>({ type: "automation/config", entity_id: id }).catch(() => {
            failures += 1;
            return undefined;
          });
          const name = answer?.config?.alias ?? (typeof entity.attributes.friendly_name === "string" ? entity.attributes.friendly_name : id);
          return { id, name, description: (answer?.config?.description ?? "").trim(), on: entity.state === "on" };
        }),
      );
      // Nothing came back: the rules could not be loaded (not „all without a description“).
      this._rules = automations.length && failures === automations.length ? "failed" : rules.sort((a, b) => a.name.localeCompare(b.name, this.i18n.language));
    } catch {
      this._rules = "failed";
    }
  }

  private renderRules(i18n: I18n): TemplateResult | typeof nothing {
    if (!this.isAdmin) return nothing;
    const t = i18n.t;
    const open = this._detail === "rules";
    const rules = this._rules;
    return html`<hdk-sheet .open=${open} .heading=${t.rules} .sub=${Array.isArray(rules) ? t.rulesCount(rules.length) : ""} .closeLabel=${t.close} @hdk-close=${() => (this._detail = undefined)}>
      ${open
        ? html`<div class="detail" data-part="rules-detail">
            ${rules === "failed"
              ? html`<p class="log-empty">${t.rulesFailed}</p>`
              : rules === undefined
                ? html`<p class="log-empty">${t.rulesLoading}</p>`
                : rules.map(
                    (rule) => html`<button type="button" class="rule" @click=${() => this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId: rule.id } }))}>
                      <span class="main">${rule.name}${rule.on ? nothing : html` <span class="rule-off">· ${t.off}</span>`}${rule.description ? html`<small>${rule.description}</small>` : nothing}</span>
                      <span class="chevron-mark" aria-hidden="true">›</span>
                    </button>`,
                  )}
          </div>`
        : nothing}
    </hdk-sheet>`;
  }

  private openLog(): void {
    this._detail = "log";
    void this.loadLog();
  }

  private closeLog(): void {
    this._detail = undefined;
    // What was open is seen now (this device).
    this._seen = Date.now();
    writeSeen(this._seen);
  }

  private renderLog(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!this.logEntities(config).length) return nothing;
    const t = i18n.t;
    const open = this._detail === "log";
    const entries = this.logRows(config);
    const fresh = entries.filter((row) => row.time > this._seen);
    const earlier = entries.filter((row) => row.time <= this._seen);
    const kinds: Record<string, string> = {
      covers: t.covers,
      ventilation: t.ventilation,
      heating: t.heating,
      cooling: t.cooling,
      ...Object.fromEntries(config.devices.map((group, index) => [`devices-${index}`, this.name(group.name)])),
    };
    // One row per moment: its cause, the reason, then what followed in smaller type, one line per kind and state.
    const rows = (list: LogRow[]) =>
      list.map((row) => {
        const head = row.head;
        const reason = this.withoutName(this.coverReason(config, head, i18n), head, config);
        const names = (unsorted: LogItem[]) => {
          // In the order of the configuration (the rooms always in one order across Home Assistant).
          const items = [...unsorted].sort((a, b) => this.configIndex(config, a.entry.entity_id) - this.configIndex(config, b.entry.entity_id));
          const short = items.map((item) => this.shortName(config, item.entry));
          return (short.every((name) => name !== undefined) ? (short as string[]) : shortNames(items.map((item) => this.logName(item.entry)))).join(", ");
        };
        // The cause and its kind together („Žaluzie · Tma“ with „Ložnice, Pracovna“ under it), not twice.
        const same = head.kind ? row.groups.find((group) => group.kind === head.kind && group.state === head.state) : undefined;
        const title = same ? `${kinds[head.kind] ?? ""} · ${this.logState(head.entry, head.state)}` : this.logTitle(config, head.entry, head.state, i18n);
        const lines = row.groups.map((group) => {
          if (group === same) return names([head, ...group.items]);
          const state = this.logState(group.items[0].entry, group.state);
          if (!group.kind) return `${this.logName(group.items[0].entry)} · ${state}`;
          return `${kinds[group.kind] ?? ""} · ${state}: ${names(group.items)}`;
        });
        return html`<div class="log-row"><span class="log-time">${i18n.time(row.time)}</span><span class="main"
            >${title}${reason ? html`<small>${reason}</small>` : nothing}${lines.map((line) => html`<span class="log-members">${line}</span>`)}</span
          ></div>`;
      });
    return html`<hdk-sheet .open=${open} .heading=${t.log} .closeLabel=${t.close} @hdk-close=${() => this.closeLog()}>
      ${open
        ? html`<div class="detail" data-part="log-detail">
            ${this._log === undefined
              ? html`<p class="log-empty">${t.logFailed}</p>`
              : entries.length
                ? html`${fresh.length ? html`<h3>${t.logSince}</h3>${rows(fresh)}` : nothing}${earlier.length ? html`<h3>${t.logEarlier}</h3>${rows(earlier)}` : nothing}`
                : html`<p class="log-empty">${t.logEmpty}</p>`}
          </div>`
        : nothing}
    </hdk-sheet>`;
  }

  /* ---------- Potřebuje tebe ---------- */

  private failed(config: Settings): Failed[] {
    const items = entityState(this.hass, config.failedActions)?.attributes.polozky;
    return Array.isArray(items) ? items.filter((item): item is Failed => typeof item === "object" && item !== null && typeof (item as Failed).entita === "string") : [];
  }

  private renderQueue(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!config.failedActions && !config.batteries.length && !config.filters.length && !config.laundry.length && !config.maintenance.length && !config.leaks.length) return nothing;
    const t = i18n.t;
    const failed = this.failed(config);
    const snoozed = this.snoozed(config);
    const low = config.batteries.filter((battery) => this.batteryWeak(battery) && !snoozed.has(`battery:${battery.low}`));
    const dirty = this.dirtyFilters(config).filter(({ filter }) => !snoozed.has(`filter:${filter.state}`));
    // Laundry cannot wait a week: only „Hotovo“, no „Odložit“.
    const waiting = config.laundry.filter((item) => readText(this.hass, item.entity) === "on");
    // Maintenance after its number of cycles; a counter without a value is no task.
    const due = config.maintenance.flatMap((item) => {
      const cycles = readNumber(this.hass, item.counter);
      return cycles !== undefined && cycles >= item.every && !snoozed.has(`maintenance:${item.counter}`) ? [{ item, cycles }] : [];
    });
    // Water where it should not be: the first
    // row, red, without a button: it goes away when the sensor is dry again.
    const leaking = config.leaks.filter((item) => readText(this.hass, item.entity) === "on");
    const count = leaking.length + failed.length + low.length + dirty.length + waiting.length + due.length;
    const rows = [
      ...leaking.map((item) => {
        const start = this.starts.of(this.hass, item.entity);
        const today = start !== undefined && new Date(start).toDateString() === new Date(this._now).toDateString();
        const since = start === undefined ? "" : today ? i18n.time(start) : `${i18n.day(start)} ${i18n.time(start)}`;
        return html`<div class="row" data-row="leak" role="alert">
          <span class="mark alert" aria-hidden="true">${ICON_LEAK}</span>
          <span class="main">${this.name(item.name)}<small class="alert">${joinedText(t.leak(since))}</small></span>
        </div>`;
      }),
      ...failed.map((item) => {
        // The whole name of Home Assistant („Žaluzie Maxík“); without it the name from the detail of the blinds, never the ID.
        const configured = config.covers.names[item.entita];
        const ha = entityState(this.hass, item.entita)?.attributes.friendly_name;
        const friendly = typeof ha === "string" ? ha : configured !== undefined ? this.name(configured) : undefined;
        const time = item.cas ? Date.parse(item.cas) : NaN;
        // The reason and the time; without a reason the action that failed.
        // The reason comes from Home Assistant in lower case; it starts the line like every other detail.
        // A blind that did not arrive says where it should have gone („Nedojela do Tma“, „Q219 A“); numbers only
        // when the target is no preset.
        const goal = this.failedGoal(config, item);
        const reason = goal ? t.notArrivedTo(this.name(goal.name)) : item.duvod || item.akce;
        const detail = joined([reason ? reason.charAt(0).toLocaleUpperCase(i18n.language) + reason.slice(1) : undefined, Number.isFinite(time) ? i18n.time(time) : undefined].filter(Boolean));
        const retry = this.retryOf(config, item);
        const name = typeof friendly === "string" ? friendly : item.entita;
        // „Hotovo“ always (a blind stopped on purpose is no task), and for
        // a blind with its target also „Zkusit znovu“.
        const done = config.clearFailed
          ? this.iconButton(ICON_DONE, t.done, name, () => this.call("script", config.clearFailed!.split(".")[1], { entita: item.entita }))
          : nothing;
        return html`<div class="row" data-row="failed">
          <span class="mark warn" aria-hidden="true">!</span>
          <span class="main">${name}<small>${detail}</small></span>
          ${retry
            ? html`<span class="actions">
                <button class="button icon ${this.pending.has(`retry:${item.entita}`) ? "pending" : ""}" type="button" title=${t.retry} aria-label=${`${t.retry}: ${name}`} aria-busy=${this.pending.has(`retry:${item.entita}`) ? "true" : nothing} @click=${retry}>${ICON_RETRY}</button>
                ${done}
              </span>`
            : done}
        </div>`;
      }),
      ...low.map((battery) => {
        // The level in %; without it the word of the device (Tado: „Baterie slabá“), else „Slabá baterie“.
        const reading = batteryReading(this.hass, battery.level);
        const value = this.batteryValue(reading.level !== undefined ? reading : batteryReading(this.hass, battery.low), i18n);
        const type = readText(this.hass, battery.type);
        const detail = joined([t.battery(value), type].filter(Boolean));
        return html`<div class="row" data-row="battery">
          <span class="mark">${ICON_BATTERY}</span>
          <span class="main">${this.name(battery.name)}<small>${detail}</small></span>
          ${this.snoozeButton(config, `battery:${battery.low}`, i18n, this.name(battery.name))}
        </div>`;
      }),
      ...dirty.map(({ filter, replace }) => html`<div class="row" data-row="filter">
        <span class="mark">${ICON_FILTER}</span>
        <span class="main">${this.name(filter.name)}<small>${replace ? t.filterReplace : t.filter}</small></span>
        <span class="actions">
          ${this.snoozeButton(config, `filter:${filter.state}`, i18n, this.name(filter.name))}
          ${this.iconButton(ICON_DONE, t.done, this.name(filter.name), () => this.call("button", "press", { entity_id: filter.reset }))}
        </span>
      </div>`),
      ...due.map(({ item, cycles }) => html`<div class="row" data-row="maintenance">
        <span class="mark">${ICON_MAINTENANCE}</span>
        <span class="main">${this.name(item.name)}<small>${joined([this.name(item.task), t.cycles(cycles, item.every)])}</small></span>
        <span class="actions">
          ${this.snoozeButton(config, `maintenance:${item.counter}`, i18n, this.name(item.name))}
          ${this.iconButton(ICON_DONE, t.done, this.name(item.name), () => this.call("counter", "reset", { entity_id: item.counter }))}
        </span>
      </div>`),
      ...waiting.map((item) => {
        // Since when it waits: from the recorder, so a restart of Home Assistant does not move it.
        const start = this.starts.of(this.hass, item.entity);
        const today = start !== undefined && new Date(start).toDateString() === new Date(this._now).toDateString();
        const since = start === undefined ? "" : today ? i18n.time(start) : i18n.day(start);
        return html`<div class="row" data-row="laundry">
          <span class="mark">${ICON_LAUNDRY}</span>
          <span class="main">${this.name(item.name)}<small>${joinedText(t.laundry(since))}</small></span>
          ${this.iconButton(ICON_DONE, t.done, this.name(item.name), () => this.call("input_boolean", "turn_off", { entity_id: item.entity }))}
        </div>`;
      }),
    ];
    return html`<h2><span>${count ? `${t.needsYou} · ${count}` : t.needsYou}</span></h2>
      <div class="group" data-part="queue">
        ${rows.length ? rows : html`<div class="row"><span class="main">${t.nothingWaits}</span></div>`}
      </div>`;
  }

  /** Air conditioners that ask for their filter ("wash" or "replace"); any other or missing state is no task. */
  private dirtyFilters(config: Settings): Array<{ filter: Settings["filters"][number]; replace: boolean }> {
    return config.filters.flatMap((filter) => {
      const state = readText(this.hass, filter.state);
      return state === "wash" || state === "replace" ? [{ filter, replace: state === "replace" }] : [];
    });
  }

  /* ---------- Odložit ---------- */

  private day(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  /** The keys of the items postponed to a later day than today. */
  private snoozed(config: Settings): Set<string> {
    const items = entityState(this.hass, config.snoozed)?.attributes.polozky;
    const today = this.day(new Date(this._now));
    const keys = new Set<string>();
    if (Array.isArray(items)) {
      for (const item of items as Array<{ klic?: unknown; do?: unknown }>) {
        if (typeof item?.klic === "string" && typeof item.do === "string" && item.do > today) keys.add(item.klic);
      }
    }
    return keys;
  }

  /** "Odložit" with its menu (a day, to the weekend, a week, a month; without a time, it is no alarm). The menu only covers what is under it. */
  /**
   * A 44 px round button with an icon: its word is the tooltip and, with the name of the item, what a screen reader says.
   */
  private iconButton(icon: TemplateResult, word: string, name: string, run: () => void, extra = ""): TemplateResult {
    return html`<button class="button icon ${extra}" type="button" title=${word} aria-label=${`${word}: ${name}`} @click=${run}>${icon}</button>`;
  }

  private snoozeButton(config: Settings, key: string, i18n: I18n, name: string): TemplateResult | typeof nothing {
    if (!config.snoozed || !config.snoozeScript) return nothing;
    const t = i18n.t;
    const now = new Date(this._now);
    const plus = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    const toSaturday = (6 - now.getDay() + 7) % 7 || 7;
    const month = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const choices: Array<[string, Date]> = [[t.snoozeFor.day, plus(1)], [t.snoozeFor.weekend, plus(toSaturday)], [t.snoozeFor.week, plus(7)], [t.snoozeFor.month, month]];
    const open = this._menu === key;
    const choose = (until: Date) => {
      this._menu = undefined;
      this.call("script", config.snoozeScript!.split(".")[1], { klic: key, do: this.day(until) });
    };
    return html`<span class="snooze">
      <button class="button icon" type="button" title=${t.snooze} aria-label=${`${t.snooze}: ${name}`} aria-haspopup="menu" aria-expanded=${open ? "true" : "false"} @click=${() => (this._menu = open ? undefined : key)}>${ICON_SNOOZE}</button>
      ${open
        ? html`<div class="menu" role="menu">
            ${choices.map(([label, until]) => html`<button type="button" role="menuitem" @click=${() => choose(until)}><span>${label}</span><span class="until">${i18n.day(until.getTime())}</span></button>`)}
          </div>`
        : nothing}
    </span>`;
  }

  /** The preset a blind did not arrive at (its target matches one), when it moved but stopped elsewhere. */
  private failedGoal(config: Settings, item: Failed): Preset | undefined {
    const target = item.cil as { pos?: unknown; tilt?: unknown } | undefined;
    if (!item.entita.startsWith("cover.") || !/^(nedojela|nepohnula)/i.test(item.duvod ?? "")) return undefined;
    return config.covers.presets.find((preset) => Math.abs(Number(target?.pos) - preset.position) <= config.covers.tolerance && Math.abs(Number(target?.tilt) - preset.tilt) <= config.covers.tolerance);
  }

  /** A failed command of a blind can be sent again when the sensor kept its target. */
  private retryOf(config: Settings, item: Failed): (() => void) | undefined {
    const target = item.cil as { pos?: unknown; tilt?: unknown } | undefined;
    if (!item.entita.startsWith("cover.") || !target || target.pos === undefined || target.tilt === undefined) return undefined;
    const pos = Number(target.pos);
    const tilt = Number(target.tilt);
    if (!Number.isFinite(pos) || !Number.isFinite(tilt)) return undefined;
    const preset = { name: "", position: pos, tilt } as Preset;
    return () =>
      this.send(
        `retry:${item.entita}`,
        { entities: [item.entita], done: () => this.coverDone(config, item.entita, preset) },
        "script",
        config.covers.script.split(".")[1],
        { entity: item.entita, pos, tilt },
      );
  }

  /* ---------- Teď běží ---------- */

  private duration(entityId: string): string {
    const start = this.starts.of(this.hass, entityId);
    if (start === undefined) return "";
    return formatDuration((this._now - start) / 60000);
  }

  private renderRunning(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!config.running.length) return nothing;
    // Only what has no tile of its own (spec: „Teď běží ukazuje jen to, co nemá vlastní dlaždici“).
    const tiled = new Set(config.devices.flatMap((group) => group.entities.map((item) => item.entity)));
    const active = config.running.filter((item) => !tiled.has(item.entity) && ["on", "cleaning", "returning"].includes(readText(this.hass, item.entity) ?? ""));
    const parts = active.map((item) => i18n.t.runningFor(this.name(item.name), this.duration(item.entity)).trim());
    return html`<h2><span>${i18n.t.running}</span></h2>
      <div class="group" data-part="running"><div class="row now ${active.length ? "" : "none"}"><span class="main" style="font-size:inherit;line-height:inherit">${parts.length ? joined(parts) : i18n.t.nothingRuns}</span></div></div>`;
  }

  /* ---------- Žaluzie ---------- */

  /** Whether one blind is in the preset: undefined when it does not report its position. */
  private coverIn(config: Settings, id: string, preset: Preset): boolean | undefined {
    const entity = entityState(this.hass, id);
    if (!entity || isNoValue(entity.state)) return undefined;
    const position = Number(entity.attributes.current_position);
    const tilt = Number(entity.attributes.current_tilt_position);
    if (!Number.isFinite(position) || !Number.isFinite(tilt)) return undefined;
    return Math.abs(position - preset.position) <= config.covers.tolerance && Math.abs(tilt - preset.tilt) <= config.covers.tolerance;
  }

  /** How many blinds are in the preset, and how many report their position at all. */
  private inPreset(config: Settings, preset: Preset): { count: number; known: number } {
    let count = 0;
    let known = 0;
    for (const id of config.covers.entities) {
      const inside = this.coverIn(config, id, preset);
      if (inside === undefined) continue;
      known += 1;
      if (inside) count += 1;
    }
    return { count, known };
  }

  private renderCovers(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!config.covers.entities.length) return nothing;
    const last = config.covers.presets.length - 1;
    return html`<h2 class="opens">
        <span>${i18n.t.covers}</span>
        <button class="chevron" type="button" data-open="covers" aria-haspopup="dialog" aria-label=${i18n.t.coversDetail} @click=${() => (this._detail = "covers")}>
          <span aria-hidden="true">›</span>
        </button>
      </h2>
      <div class="tiles" data-part="covers">
        ${config.covers.presets.map((preset, index) => {
          const { count, known } = this.inPreset(config, preset);
          // A blind without data is in no preset, so the preset is not the state of all of them.
          const all = known === config.covers.entities.length && count === known;
          const tileState: TileState = all ? "on" : count > 0 ? "mixed" : "idle";
          return html`<hdk-tile
            kind="action"
            centered
            guarded
            .name=${this.name(preset.name)}
            .state=${tileState}
            .count=${count > 0 && !all ? count : undefined}
            .hint=${i18n.t.hint}
            .hintAlign=${index === 0 ? "start" : index === last ? "end" : "center"}
            .holdMs=${config.guard.holdMs}
            .doubleTapMs=${config.guard.doubleTapMs}
            .hintSeconds=${config.guard.hintSeconds}
            .pending=${this.pending.has(`covers:${index}`)}
            @hdk-press=${() => this.setCovers(config, preset, `covers:${index}`)}
          ></hdk-tile>`;
        })}
      </div>
      ${this.renderMorning(config, i18n)}`;
  }

  /**
   * When the blinds go up the next morning (`covers.morning`): from the evening until they are up. The first option is the
   * usual one, any other is for one morning only; Home Assistant sets it back.
   */
  private renderMorning(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    const t = i18n.t;
    const id = config.covers.morning;
    const entity = entityState(this.hass, id);
    const options = entity && !isNoValue(entity.state) && Array.isArray(entity.attributes.options) ? entity.attributes.options.map(String) : [];
    if (!id || !entity || options.length < 2) return nothing;
    const now = new Date(this._now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const evening = minutes >= EVENING_FROM;
    const down = config.covers.entities.some((cover) => Number(entityState(this.hass, cover)?.attributes.current_position) < 50);
    if (!evening && (minutes >= MORNING_TO || !down)) return nothing;
    const heading = evening ? t.morningTomorrow : t.morningToday;
    return html`<div class="group" data-part="morning">
      <div class="setting">
        <span class="main">${heading}<small>${entity.state === options[0] ? t.morningUsual : t.morningOnce(options[0])}</small></span>
        <hdk-segmented
          .options=${options.map((value) => ({ value, label: value }))}
          .value=${entity.state}
          .pending=${this.pending.has("morning")}
          compact
          label=${heading}
          @hdk-select=${(event: CustomEvent<{ value: string }>) => {
            const option = event.detail.value;
            this.send("morning", { entities: [id], done: () => readText(this.hass, id) === option }, "input_select", "select_option", { entity_id: id, option });
          }}
        ></hdk-segmented>
      </div>
    </div>`;
  }

  /** When something happened: the time today, else the day. */
  private when(ms: number, i18n: I18n): string {
    return new Date(ms).toDateString() === new Date(this._now).toDateString() ? i18n.time(ms) : i18n.day(ms);
  }

  /** The last action of one blind: a failed command first (warning), else who moved it and when. */
  private coverAction(config: Settings, id: string, i18n: I18n): { text: string; warn: boolean } | undefined {
    const t = i18n.t;
    const failed = this.failed(config).find((item) => item.entita === id);
    if (failed) {
      const time = failed.cas ? Date.parse(failed.cas) : NaN;
      const goal = this.failedGoal(config, failed);
      if (goal) return { text: [t.notArrivedTo(this.name(goal.name)), Number.isFinite(time) ? this.when(time, i18n) : ""].filter(Boolean).join("\u00a0"), warn: true };
      return { text: [Number.isFinite(time) ? t.notArrived(this.when(time, i18n)) : t.notArrived("").trim(), failed.duvod].filter(Boolean).join(" · "), warn: true };
    }
    const items = entityState(this.hass, config.covers.lastAction)?.attributes.polozky as Record<string, { kdo?: unknown; cas?: unknown }> | undefined;
    const last = items && typeof items === "object" ? items[id] : undefined;
    if (!last || typeof last.kdo !== "string") return undefined;
    const time = typeof last.cas === "string" ? Date.parse(last.cas) : NaN;
    // The time stays with its word on a narrow screen ("Večerní fáze 16:40").
    return { text: [t.who[last.kdo] ?? last.kdo, Number.isFinite(time) ? this.when(time, i18n) : ""].filter(Boolean).join("\u00a0"), warn: false };
  }

  /** Detail of the blinds: every room with its last action and the three presets just for it (one tap: the sheet was opened on purpose). */
  private renderCoversDetail(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!config.covers.entities.length) return nothing;
    const t = i18n.t;
    const open = this._detail === "covers";
    return html`<hdk-sheet .open=${open} .heading=${t.covers} .closeLabel=${t.close} @hdk-close=${() => (this._detail = undefined)}>
      ${open
        ? html`<div class="detail" data-part="covers-detail">
            ${config.covers.entities.map((id) => {
              const entity = entityState(this.hass, id);
              const configured = config.covers.names[id];
              const friendly = entity?.attributes.friendly_name;
              const name = configured !== undefined ? this.name(configured) : typeof friendly === "string" ? friendly : id;
              const action = this.coverAction(config, id, i18n);
              return html`<div class="cover-row" data-cover=${id}>
                <span class="main">${name}${action ? html`<small class=${action.warn ? "warn" : ""}>${joinedText(action.text)}</small>` : nothing}</span>
                <span class="presets">
                  ${config.covers.presets.map(
                    (preset, index) => html`<hdk-tile
                      kind="action"
                      centered
                      .name=${this.name(preset.name)}
                      .label=${`${name}: ${this.name(preset.name)}`}
                      .state=${(this.coverIn(config, id, preset) ? "on" : "idle") as TileState}
                      .pending=${this.pending.has(`cover:${id}:${index}`)}
                      @hdk-press=${() =>
                        this.send(`cover:${id}:${index}`, { entities: [id], done: () => this.coverDone(config, id, preset) }, "script", config.covers.script.split(".")[1], {
                          entity: id,
                          pos: preset.position,
                          tilt: preset.tilt,
                        })}
                    ></hdk-tile>`,
                  )}
                </span>
              </div>`;
            })}
          </div>`
        : nothing}
    </hdk-sheet>`;
  }

  private setCovers(config: Settings, preset: Preset, key: string): void {
    const script = config.covers.script.split(".")[1];
    if (this.pending.has(key)) return;
    this.pending.start(key, this.hass, { entities: config.covers.entities, done: () => config.covers.entities.every((id) => this.coverDone(config, id, preset)) });
    for (const entity of config.covers.entities) {
      this.call("script", script, { entity, pos: preset.position, tilt: preset.tilt }, key);
    }
  }

  /* ---------- Větrání ---------- */

  private align(index: number): "start" | "center" | "end" {
    return index % 3 === 0 ? "start" : index % 3 === 2 ? "end" : "center";
  }

  private renderVentilation(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    const t = i18n.t;
    const items: Named[] = [...(config.ventilation.mode ? [{ name: t.ventilationMode, entity: config.ventilation.mode }] : []), ...config.ventilation.fans];
    if (!items.length) return nothing;
    return html`<h2><span>${t.ventilation}</span></h2>
      <div class="tiles" data-part="ventilation">
        ${items.map((item, index) => {
          const entity = entityState(this.hass, item.entity);
          const missing = !entity || isNoValue(entity.state);
          const on = entity?.state === "on";
          return html`<hdk-tile
            kind="toggle"
            guarded
            data-entity=${item.entity}
            .name=${this.name(item.name)}
            .text=${missing ? t.unavailable : on ? t.runs(this.duration(item.entity)).trim() : t.off}
            .state=${(on ? "on" : "off") as TileState}
            .tone=${item.entity === config.ventilation.mode ? "fresh" : undefined}
            .disabled=${missing}
            .hint=${t.hint}
            .hintAlign=${this.align(index)}
            .holdMs=${config.guard.holdMs}
            .doubleTapMs=${config.guard.doubleTapMs}
            .hintSeconds=${config.guard.hintSeconds}
            .pending=${this.pending.has(`toggle:${item.entity}`)}
            @hdk-toggle=${(event: CustomEvent<{ checked: boolean }>) => {
              const want = event.detail.checked ? "on" : "off";
              this.send(`toggle:${item.entity}`, { entities: [item.entity], done: () => readText(this.hass, item.entity) === want }, "homeassistant", event.detail.checked ? "turn_on" : "turn_off", {
                entity_id: item.entity,
              });
            }}
          ></hdk-tile>`;
        })}
      </div>`;
  }

  /* ---------- Další zařízení (Světla, Zásuvky, Vysavače …) ---------- */

  /**
   * One section per kind from the configuration („Q218 zatím A“). A switch, a fan and a light that only switches are a
   * guarded toggle like a fan of Větrání; a vacuum and a light with brightness or colour open their popup.
   */
  private renderDevices(config: Settings, i18n: I18n): TemplateResult[] {
    const t = i18n.t;
    return config.devices
      .filter((group) => group.entities.length)
      .map(
        (group, at) => html`<h2><span>${this.name(group.name)}</span></h2>
          <div class="tiles" data-part=${`devices-${at}`}>
            ${group.entities.map((item, index) => {
              const entity = entityState(this.hass, item.entity);
              const missing = !entity || isNoValue(entity.state);
              // A vacuum and a light with more than on and off open their popup; this replaces the
              // double tap of a vacuum („Q221 A“). Opening changes nothing, so it is one tap.
              if (item.entity.startsWith("vacuum.") || this.lightOptions(item, entity) !== undefined) {
                const vacuum = item.entity.startsWith("vacuum.");
                const active = vacuum ? entity?.state === "cleaning" : entity?.state === "on";
                const text = missing ? t.unavailable : vacuum ? this.vacuumText(item, entity!, i18n) : this.lightText(entity!, i18n);
                return html`<hdk-tile
                  kind="open"
                  data-entity=${item.entity}
                  .name=${this.name(item.name)}
                  .text=${text}
                  .label=${`${this.name(item.name)}. ${text}`}
                  .state=${(active ? "on" : missing ? "off" : vacuum ? "idle" : "off") as TileState}
                  @hdk-open=${() => (this._detail = `device:${item.entity}`)}
                ></hdk-tile>`;
              }
              const on = entity?.state === "on";
              // A plan that is on and rests now looks like the heating on its plan; it is not a device that runs.
              const runs = !item.plan || readText(this.hass, item.plan) === "on";
              return html`<hdk-tile
                kind="toggle"
                guarded
                data-entity=${item.entity}
                .name=${this.name(item.name)}
                .text=${missing ? t.unavailable : !on ? t.off : !item.plan ? t.on : `${t.schedule} · ${runs ? t.planRuns : t.planRests}`}
                .state=${(on ? (runs ? "on" : "idle") : "off") as TileState}
                .checked=${on}
                .disabled=${missing}
                .hint=${t.hint}
                .hintAlign=${this.align(index)}
                .holdMs=${config.guard.holdMs}
                .doubleTapMs=${config.guard.doubleTapMs}
                .hintSeconds=${config.guard.hintSeconds}
                .pending=${this.pending.has(`toggle:${item.entity}`)}
                @hdk-toggle=${(event: CustomEvent<{ checked: boolean }>) => {
                  const want = event.detail.checked ? "on" : "off";
                  this.send(`toggle:${item.entity}`, { entities: [item.entity], done: () => readText(this.hass, item.entity) === want }, "homeassistant", event.detail.checked ? "turn_on" : "turn_off", {
                    entity_id: item.entity,
                  });
                }}
              ></hdk-tile>`;
            })}
          </div>`,
      );
  }

  /* ---------- Popupy zařízení: světlo a vysavač ---------- */

  /** What a light can do besides on and off (its colour modes); undefined when it only switches and has no startup brightness. */
  private lightOptions(item: Device, entity: HassEntity | undefined): { brightness: boolean; hue: boolean; temperature: boolean } | undefined {
    if (!item.entity.startsWith("light.")) return undefined;
    const modes = entity?.attributes.supported_color_modes;
    const list = Array.isArray(modes) ? modes.map(String) : [];
    const hue = list.some((mode) => ["hs", "rgb", "rgbw", "rgbww", "xy"].includes(mode));
    const temperature = list.includes("color_temp");
    const brightness = hue || temperature || list.includes("brightness") || list.includes("white");
    if (!brightness && !item.startupBrightness) return undefined;
    return { brightness, hue, temperature };
  }

  /** Brightness of a light in % (Home Assistant keeps 0–255). */
  private lightPercent(entity: HassEntity | undefined): number | undefined {
    const value = Number(entity?.attributes.brightness);
    return entity?.state === "on" && Number.isFinite(value) ? Math.max(1, Math.round((value / 255) * 100)) : undefined;
  }

  private lightText(entity: HassEntity, i18n: I18n): string {
    const percent = this.lightPercent(entity);
    if (entity.state !== "on") return i18n.t.off;
    return percent === undefined ? i18n.t.on : `${i18n.t.on} · ${i18n.percent(percent)}`;
  }

  /** The vacuum in words as Home Assistant says it, with the time it cleans; the battery when it is not full and not cleaning. */
  private vacuumText(item: Device, entity: HassEntity, i18n: I18n): string {
    const hass = this.hass as (HomeAssistant & { formatEntityState?: (stateObj: unknown) => string }) | undefined;
    const words = hass?.formatEntityState ? hass.formatEntityState(entity) : entity.state;
    if (entity.state === "cleaning") return [words, this.duration(item.entity)].filter(Boolean).join(" · ");
    return words;
  }

  private findDevice(config: Settings, entity: string): Device | undefined {
    for (const group of config.devices) for (const item of group.entities) if (item.entity === entity) return item;
    return undefined;
  }

  /** The popup of a light or a vacuum (one tap everywhere in it: the popup was opened on purpose, „Q188“). */
  private renderDeviceDetail(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    const id = this._detail?.startsWith("device:") ? this._detail.slice(7) : undefined;
    const item = id ? this.findDevice(config, id) : undefined;
    const entity = item ? entityState(this.hass, item.entity) : undefined;
    const missing = !entity || isNoValue(entity.state);
    const sub = !item ? "" : missing ? i18n.t.unavailable : item.entity.startsWith("vacuum.") ? this.vacuumText(item, entity!, i18n) : this.lightText(entity!, i18n);
    return html`<hdk-sheet .open=${item !== undefined} .heading=${item ? this.name(item.name) : ""} .sub=${sub} .closeLabel=${i18n.t.close} @hdk-close=${() => (this._detail = undefined)}>
      ${item
        ? html`<div class="detail device-detail" data-part="device-detail" data-entity=${item.entity}>
            ${item.entity.startsWith("vacuum.") ? this.renderVacuum(item, entity, missing, i18n) : this.renderLight(item, entity, missing, i18n)}
          </div>`
        : nothing}
    </hdk-sheet>`;
  }

  /** One setting of a popup: its name and value above, the slider of the core under it. */
  private setting(name: string, value: string | TemplateResult, slider: TemplateResult, note?: string, apart = false): TemplateResult {
    return html`<div class="setting ${apart ? "apart" : ""}">
      <div class="setting-head"><span>${name}</span><span class="setting-value">${value}</span></div>
      ${slider}
      ${note ? html`<small>${note}</small>` : nothing}
    </div>`;
  }

  /**
   * The light: on and off, brightness, colour (a rainbow bar), colour temperature (warm to cold) and the brightness after
   * switching on, which an automation of Home Assistant applies (`startup_brightness`, 0 = unchanged).
   */
  private renderLight(item: Device, entity: HassEntity | undefined, missing: boolean, i18n: I18n): TemplateResult {
    const t = i18n.t;
    const options = this.lightOptions(item, entity) ?? { brightness: false, hue: false, temperature: false };
    const on = entity?.state === "on";
    const percent = this.lightPercent(entity);
    const hs = entity?.attributes.hs_color;
    const hue = Array.isArray(hs) && Number.isFinite(Number(hs[0])) ? Math.round(Number(hs[0])) : undefined;
    // Home Assistant reports null in a colour mode: that is no temperature, not 0 K.
    const rawKelvin = entity?.attributes.color_temp_kelvin;
    const kelvin = typeof rawKelvin === "number" && rawKelvin > 0 ? rawKelvin : NaN;
    const minK = Number(entity?.attributes.min_color_temp_kelvin) || 2700;
    const maxK = Number(entity?.attributes.max_color_temp_kelvin) || 6500;
    const mode = String(entity?.attributes.color_mode ?? "");
    const kelvinText = (value: number) => `${i18n.whole(value)}\u00a0K`;
    const turnOn = (data: Record<string, unknown>) => this.call("light", "turn_on", { entity_id: item.entity, ...data });
    const startup = item.startupBrightness ? readNumber(this.hass, item.startupBrightness) : undefined;
    // A light shines either in shades of white or in a colour, never both: a choice Bílá | Barevná and only the slider
    // of that mode. Off, the light reports no mode: Bílá is chosen until it shines in a colour.
    const colourModes = ["hs", "rgb", "rgbw", "rgbww", "xy"];
    const shown: "white" | "colour" = options.hue && (colourModes.includes(mode) || !options.temperature) ? "colour" : "white";
    const both = options.hue && options.temperature;
    const modeKey = `light-mode:${item.entity}`;
    return html`<div class="setting-row">
        <span>${t.device.light}</span>
        <hdk-switch
          .checked=${on}
          .disabled=${missing}
          .label=${`${this.name(item.name)}: ${t.device.light}`}
          .pending=${this.pending.has(`toggle:${item.entity}`)}
          @hdk-toggle=${(event: CustomEvent<{ checked: boolean }>) => {
            const want = event.detail.checked ? "on" : "off";
            // Switched on here, the light comes on at once at its startup brightness: the automation of Home Assistant only
            // takes the button and the app, so it never overrides a brightness set in this popup.
            const at = event.detail.checked && startup !== undefined && startup > 0 ? { brightness_pct: Math.round(startup) } : {};
            this.send(`toggle:${item.entity}`, { entities: [item.entity], done: () => readText(this.hass, item.entity) === want }, "light", event.detail.checked ? "turn_on" : "turn_off", { entity_id: item.entity, ...at });
          }}
        ></hdk-switch>
      </div>
      ${options.brightness
        ? this.setting(
            t.device.brightness,
            percent === undefined ? t.off : i18n.percent(percent),
            html`<hdk-slider
              min="5"
              max="100"
              step="5"
              .value=${percent ?? 5}
              .disabled=${missing}
              .label=${t.device.brightness}
              .valueText=${percent === undefined ? t.off : i18n.percent(percent)}
              .minLabel=${i18n.percent(5)}
              .maxLabel=${i18n.percent(100)}
              @hdk-change=${(event: CustomEvent<{ value: number }>) => turnOn({ brightness_pct: event.detail.value })}
            ></hdk-slider>`,
          )
        : nothing}
      ${both
        ? html`<hdk-segmented
            .label=${t.device.lightMode}
            .value=${shown}
            .disabled=${missing}
            .pending=${this.pending.has(modeKey)}
            .options=${[
              { value: "white", label: t.device.white },
              { value: "colour", label: t.device.coloured },
            ]}
            @hdk-select=${(event: CustomEvent<{ value: string }>) => {
              const colour = event.detail.value === "colour";
              const done = () => {
                const now = String(entityState(this.hass, item.entity)?.attributes.color_mode ?? "");
                return colour ? colourModes.includes(now) : now === "color_temp";
              };
              // White comes back at its colour temperature, else the warmest; a colour at the hue it had, at full saturation.
              const data = colour ? { hs_color: [hue ?? 30, 100] } : { color_temp_kelvin: Number.isFinite(kelvin) ? kelvin : minK };
              this.send(modeKey, { entities: [item.entity], done }, "light", "turn_on", { entity_id: item.entity, ...data });
            }}
          ></hdk-segmented>`
        : nothing}
      ${options.hue && shown === "colour"
        ? this.setting(
            t.device.colour,
            // The colour as a dot of that colour, not a number of degrees (a number would mean nothing here).
            hue === undefined || !on ? "" : html`<span class="swatch" style=${`background: hsl(${hue} 100% 50%)`}></span>`,
            html`<hdk-slider
              min="0"
              max="360"
              step="5"
              .value=${hue ?? 0}
              .disabled=${missing}
              .label=${t.device.colour}
              .valueText=${hue === undefined ? "" : `${hue}°`}
              .track=${"linear-gradient(to right, hsl(0 100% 50%), hsl(60 100% 50%), hsl(120 100% 50%), hsl(180 100% 50%), hsl(240 100% 50%), hsl(300 100% 50%), hsl(360 100% 50%))"}
              @hdk-change=${(event: CustomEvent<{ value: number }>) => turnOn({ hs_color: [event.detail.value, 100] })}
            ></hdk-slider>`,
          )
        : nothing}
      ${options.temperature && shown === "white"
        ? this.setting(
            t.device.temperature,
            Number.isFinite(kelvin) && on ? kelvinText(kelvin) : "",
            html`<hdk-slider
              min=${minK}
              max=${maxK}
              step="100"
              .value=${Number.isFinite(kelvin) ? kelvin : minK}
              .disabled=${missing}
              .label=${t.device.temperature}
              .valueText=${Number.isFinite(kelvin) ? kelvinText(kelvin) : ""}
              .minLabel=${""}
              .maxLabel=${""}
              .track=${"linear-gradient(to right, #ff9f3a, #ffd9a8, #ffffff, #cddcff)"}
              @hdk-change=${(event: CustomEvent<{ value: number }>) => turnOn({ color_temp_kelvin: event.detail.value })}
            ></hdk-slider>`,
          )
        : nothing}
      ${item.startupBrightness
        ? this.setting(
            t.device.startup,
            startup === undefined ? t.unavailable : startup > 0 ? i18n.percent(Math.round(startup)) : t.device.unchanged,
            html`<hdk-slider
              min="0"
              max="100"
              step="5"
              .value=${startup ?? 0}
              .disabled=${startup === undefined}
              .label=${t.device.startup}
              .valueText=${startup === undefined ? t.unavailable : startup > 0 ? i18n.percent(Math.round(startup)) : t.device.unchanged}
              .minLabel=${t.device.unchanged}
              .maxLabel=${i18n.percent(100)}
              @hdk-change=${(event: CustomEvent<{ value: number }>) => this.call("input_number", "set_value", { entity_id: item.startupBrightness, value: event.detail.value })}
            ></hdk-slider>`,
            t.device.startupNote,
            true,
          )
        : nothing}`;
  }

  /**
   * The vacuum: its map (`map`, a camera
   * or an image entity), the state, the battery, the last cleaning, suction and the actions start or pause and dock.
   */
  private renderVacuum(item: Device, entity: HassEntity | undefined, missing: boolean, i18n: I18n): TemplateResult {
    const t = i18n.t;
    const attributes = entity?.attributes ?? {};
    const cleaning = entity?.state === "cleaning";
    const map = item.map ? entityState(this.hass, item.map) : undefined;
    const picture = map && !isNoValue(map.state) && typeof map.attributes.entity_picture === "string" ? map.attributes.entity_picture : undefined;
    const battery = Number(attributes.battery_level);
    const area = Number(attributes.clean_area);
    const minutes = Number(attributes.clean_time);
    const speeds = Array.isArray(attributes.fan_speed_list) ? attributes.fan_speed_list.map(String) : [];
    const speed = typeof attributes.fan_speed === "string" ? attributes.fan_speed : "";
    const rows: Array<[string, string]> = [];
    // A vacuum that reports no battery (the integration reports an error) shows „––“, never hides the row.
    rows.push([t.device.battery, Number.isFinite(battery) ? i18n.percent(Math.round(battery)) : "––"]);
    if (!cleaning && Number.isFinite(area) && Number.isFinite(minutes) && (area > 0 || minutes > 0)) rows.push([t.device.lastClean, `${i18n.whole(area)}\u00a0m² · ${formatDuration(Math.round(minutes))}`]);
    const run = `vacuum:${item.entity}`;
    const home = `vacuum-home:${item.entity}`;
    return html`${item.map
        ? picture
          ? html`<img class="vacuum-map" src=${picture} alt=${t.device.map} />`
          : html`<p class="vacuum-map empty">${t.device.noMap}</p>`
        : nothing}
      <div class="vacuum-actions">
        <hdk-tile
          kind="action"
          centered
          .name=${cleaning ? t.device.pause : t.device.clean}
          .disabled=${missing}
          .pending=${this.pending.has(run)}
          @hdk-press=${() =>
            cleaning
              ? this.send(run, { entities: [item.entity], done: () => readText(this.hass, item.entity) !== "cleaning" }, "vacuum", "pause", { entity_id: item.entity })
              : this.send(run, { entities: [item.entity], done: () => readText(this.hass, item.entity) === "cleaning" }, "vacuum", "start", { entity_id: item.entity })}
        ></hdk-tile>
        <hdk-tile
          kind="action"
          centered
          .name=${t.device.dock}
          .disabled=${missing || entity?.state === "docked"}
          .pending=${this.pending.has(home)}
          @hdk-press=${() => this.send(home, { entities: [item.entity], done: () => ["returning", "docked"].includes(readText(this.hass, item.entity) ?? "") }, "vacuum", "return_to_base", { entity_id: item.entity })}
        ></hdk-tile>
      </div>
      ${speeds.length
        ? html`<div class="setting">
            <div class="setting-head"><span>${t.device.suction}</span></div>
            <hdk-segmented
              wrap
              .label=${t.device.suction}
              .value=${speed}
              .disabled=${missing}
              .pending=${this.pending.has(`speed:${item.entity}`)}
              .options=${speeds.map((value) => ({ value, label: t.device.speeds[value] ?? value }))}
              @hdk-select=${(event: CustomEvent<{ value: string }>) =>
                this.send(`speed:${item.entity}`, { entities: [item.entity], done: () => entityState(this.hass, item.entity)?.attributes.fan_speed === event.detail.value }, "vacuum", "set_fan_speed", { entity_id: item.entity, fan_speed: event.detail.value })}
            ></hdk-segmented>
          </div>`
        : nothing}
      ${rows.length
        ? html`<div class="group">${rows.map(([label, value]) => html`<div class="health-row"><span class="main">${label}</span><span class="value">${value}</span></div>`)}</div>`
        : nothing}`;
  }

  /* ---------- Topení a Klimatizace ---------- */

  private target(id: string, i18n: I18n, half: boolean): string {
    const value = Number(entityState(this.hass, id)?.attributes.temperature);
    return Number.isFinite(value) ? `${half ? i18n.half(value) : i18n.whole(value)}°` : "";
  }

  private renderHeating(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!config.heating.rooms.length) return nothing;
    const t = i18n.t;
    // Tado cannot be switched off for a time, so that is a manual target of 5 °C: it reads and looks as Vypnuto everywhere
    // (`modeOf` of the core).
    const modeOfRoom = (room: Named) => modeOf("heating", entityState(this.hass, room.entity));
    const overridden = (room: Named) => ["manual", "boost"].includes(modeOfRoom(room) ?? "");
    const manual = config.heating.rooms.filter(overridden).length;
    return html`<h2>
        <span>${t.heating}</span>
        ${manual && config.heating.resume
          ? this.link("resume", html`<span class="count">${t.manualCount(manual)} · </span>${t.resume}`, () =>
              this.send(
                "resume",
                { entities: config.heating.rooms.map((room) => room.entity), done: () => !config.heating.rooms.some(overridden) },
                "button",
                "press",
                { entity_id: config.heating.resume },
              ),
            )
          : nothing}
      </h2>
      <div class="tiles" data-part="heating">
        ${config.heating.rooms.map((room) => {
          const mode = modeOfRoom(room);
          const text = mode === undefined ? t.unavailable : mode === "off" ? t.off : [mode === "plan" ? t.schedule : t.manual, this.target(room.entity, i18n, true)].filter(Boolean).join(" · ");
          const tileState: TileState = mode === undefined || mode === "off" ? "off" : mode === "plan" ? "idle" : "on";
          return this.openTile("heating", room, text, tileState, mode === undefined);
        })}
      </div>`;
  }

  private renderCooling(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    if (!config.cooling.rooms.length) return nothing;
    const t = i18n.t;
    const running = config.cooling.rooms.filter((room) => !["off", undefined].includes(readText(this.hass, room.entity)));
    return html`<h2>
        <span>${t.cooling}</span>
        ${running.length
          ? this.link("alloff", t.allOff, () =>
              this.send(
                "alloff",
                { entities: running.map((room) => room.entity), done: () => running.every((room) => ["off", undefined].includes(readText(this.hass, room.entity))) },
                "climate",
                "turn_off",
                { entity_id: running.map((room) => room.entity) },
              ),
            )
          : nothing}
      </h2>
      <div class="tiles" data-part="cooling">
        ${config.cooling.rooms.map((room) => {
          const mode = readText(this.hass, room.entity);
          const preset = presetKind(entityState(this.hass, room.entity)?.attributes.preset_mode);
          const key = mode === "cool" && preset === "wind_free" ? "wind_free" : mode === "heat_cool" ? "auto" : (mode ?? "");
          const text = mode === undefined ? t.unavailable : mode === "off" ? t.off : [t.mode[key] ?? t.on, mode === "fan_only" ? "" : this.target(room.entity, i18n, false)].filter(Boolean).join(" · ");
          return this.openTile("cooling", room, text, mode === undefined || mode === "off" ? "off" : "on", mode === undefined);
        })}
      </div>`;
  }

  /** A tile that opens the popup Topení / Klimatizace with its room selected: one tap, it changes nothing by itself. */
  private openTile(system: "heating" | "cooling", room: Named, text: string, tileState: TileState, missing: boolean): TemplateResult {
    return html`<hdk-tile
      kind="open"
      .tone=${system === "heating" ? "warning" : undefined}
      data-entity=${room.entity}
      .name=${this.name(room.name)}
      .text=${text}
      .state=${tileState}
      .disabled=${missing}
      @hdk-open=${() => {
        this._climateSelected = [room.entity];
        this._detail = system;
      }}
    ></hdk-tile>`;
  }

  /** The shared popup of the core for one system (spec of the core: in the card Dům only one system, no switch). */
  private renderClimate(config: Settings, i18n: I18n): TemplateResult | typeof nothing {
    const system = this._detail === "heating" || this._detail === "cooling" ? this._detail : undefined;
    const rooms = (system ?? "heating") === "heating" ? config.heating.rooms : config.cooling.rooms;
    if (!config.heating.rooms.length && !config.cooling.rooms.length) return nothing;
    const close = async () => {
      // What waits goes now (spec: „odešle se při zavření nebo po 2s od změny“).
      await (this.renderRoot.querySelector("hdk-climate") as (Element & { flush(): Promise<void> }) | null)?.flush();
      this._detail = undefined;
    };
    return html`<hdk-sheet .open=${system !== undefined} .heading=${system === "cooling" ? i18n.t.cooling : i18n.t.heating} .closeLabel=${i18n.t.close} @hdk-close=${close}>
      ${system
        ? html`<hdk-climate
            .hass=${this.hass}
            .i18n=${i18n}
            .texts=${i18n.t.climate}
            .system=${system}
            .rooms=${rooms.map((room) => ({ name: this.name(room.name), entity: room.entity }))}
            .selected=${this._climateSelected}
            .delayMs=${config.sendDelaySeconds * 1000}
            @hdk-select-rooms=${(event: CustomEvent<{ selected: string[] }>) => (this._climateSelected = event.detail.selected)}
            @hdk-error=${(event: CustomEvent<{ message: string }>) => (this._error = event.detail.message)}
            @hdk-more-info=${async (event: CustomEvent<{ entityId: string }>) => {
              // „Detail a historie“: the popup sends what waits, closes and the detail of Home Assistant opens.
              await close();
              this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: event.detail.entityId }, bubbles: true, composed: true }));
            }}
          ></hdk-climate>`
        : nothing}
    </hdk-sheet>`;
  }

  /* ---------- Chráněný odkaz v nadpisu oddílu ---------- */

  private link(key: string, label: unknown, run: () => void): TemplateResult {
    const tap = (event: MouseEvent) => {
      // Keyboard and screen readers click without a pointer: deliberate, so at once.
      if (event.detail === 0) {
        this.gesture.cancel();
        run();
        return;
      }
      const kind = this.gesture.tap(key, event.timeStamp);
      if (kind === "double") {
        this._hint = undefined;
        run();
      } else if (kind === "single") {
        this._hint = key;
        window.clearTimeout(this.hintTimer);
        this.hintTimer = window.setTimeout(() => (this._hint = undefined), (this._config?.guard.hintSeconds ?? 3) * 1000);
      }
    };
    const down = (event: PointerEvent) => {
      if (event.button > 0) return;
      this.gesture.start(() => {
        this._hint = undefined;
        run();
      });
    };
    const release = () => this.gesture.release();
    return html`<button class="link ${this.pending.has(key) ? "pending" : ""}" type="button" data-link=${key} aria-busy=${this.pending.has(key) ? "true" : nothing} @click=${tap} @pointerdown=${down} @pointerup=${release} @pointerleave=${release} @pointercancel=${release} @contextmenu=${(event: Event) => event.preventDefault()}>
      ${label}${this._hint === key ? html`<div class="hint above end" aria-hidden="true"><i></i><span style="position: relative">${this.i18n.t.hint}</span></div>` : nothing}
    </button>`;
  }

  /* ---------- Volání Home Assistantu ---------- */

  private call(domain: string, service: string, data: Record<string, unknown>, key?: string): void {
    this._error = "";
    this.hass?.callService(domain, service, data).catch((error: unknown) => {
      if (key) this.pending.stop(key);
      this._error = `${this.i18n.t.failed}: ${error instanceof Error ? error.message : String(error)}`;
    });
  }

  /** Sends and pulses the control `key` until `command` is done (or nothing changes for a while, or the call fails). */
  private send(key: string, command: PendingCommand, domain: string, service: string, data: Record<string, unknown>): void {
    // A second press while it is on its way sends nothing again.
    if (this.pending.has(key)) return;
    this.pending.start(key, this.hass, command);
    this.call(domain, service, data, key);
  }

  /** A blind in a preset and still (its way is over). */
  private coverDone(config: Settings, id: string, preset: Preset): boolean {
    const state = entityState(this.hass, id)?.state;
    return state === undefined || isNoValue(state) || (this.coverIn(config, id, preset) === true && state !== "opening" && state !== "closing");
  }
}
