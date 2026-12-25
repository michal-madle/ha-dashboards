import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { axeViolations as kitAxeViolations, joinedLines } from "../support/helpers";
import { expect, test } from "../support/fixtures";
import type { Page } from "../support/fixtures";
import { CONFIG_KEYS } from "../../src/energie/config-schema";

// Browser tests of the Energie Dashboard card against tests/harness.html (fake hass data).
// Every case names the spec section it guards. `npm test` builds the card first;
// `npm run coverage` shows which code of src/ the tests execute.

const WIDTHS = [320, 360, 375, 393, 430, 768];
const LANDSCAPE = [852, 393] as const;
const TILES = ["sun", "bat", "grid", "house", "car", "boil", "batIn", "gridOut"];
const CARD = "ha-energie-dashboard";
/** A popup of a tile or of the heading: the sheet from the bottom of the core with this title (its content is slotted in). */
const popup = (page: Page, name: string | RegExp) => page.locator("hdk-sheet").filter({ has: page.getByRole("dialog", { name }) });
/** A tap on the dimmed area above the sheet closes it. */
const tapOutside = (page: Page) => page.mouse.click(5, 5);

// ------------------------------------------------------------------ helpers

async function open(page: Page, scenario = "full", width = 393, height = 852, theme: "dark" | "light" = "dark", lang = "cs", extra = ""): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`/tests/energie/harness.html?s=${scenario}${theme === "light" ? "&theme=light" : ""}&lang=${lang}${extra}`);
  await page.locator(".tile").first().waitFor();
  // The web font arrives after the first drawing; measuring before it moved the mixing switch by 3,6 px in CI.
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

const example = () => parse(readFileSync(new URL("../../examples/energie.yaml", import.meta.url), "utf8"));

/** setConfig of a fresh card with the example configuration and `patch` over its top-level keys; "" = accepted. */
const configError = (page: Page, patch: Record<string, unknown>, replace = false) =>
  page.evaluate(
    ([value, whole]) => {
      // @ts-expect-error test hook
      const config = whole ? value : { ...structuredClone(window.__test.config), ...value };
      try {
        (document.createElement("ha-energie-dashboard") as unknown as { setConfig(value: unknown): void }).setConfig(config);
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    },
    [patch, replace] as const,
  );

/** setConfig of the shown card with `patch` over the example configuration. */
const reconfigure = (page: Page, patch: Record<string, unknown>) =>
  page.evaluate((value) => {
    // @ts-expect-error test hook
    const { card, config } = window.__test;
    card.setConfig({ ...config, ...value });
  }, patch);

/** Waits until every finite animation (also inside shadow roots) has finished. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const roots = [document, ...[...document.querySelectorAll("*")].flatMap((node) => (node.shadowRoot ? [node.shadowRoot] : []))];
    const finite = roots.flatMap((root) => root.getAnimations()).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
}

/** axe-core on the whole harness page; `skip` turns off rules that judge the page, not the card. */
async function axeViolations(page: Page, skip: string[] = []): Promise<string[]> {
  await settle(page);
  // The card has no title (the name of the dashboard is in Home Assistant's toolbar), so the test page has no h1.
  return kitAxeViolations(page, ["page-has-heading-one", ...skip]);
}

/** What every tile shows: key, visible value and the label a screen reader gets. */
const readTiles = (page: Page) =>
  page.evaluate((tag) => {
    const root = document.querySelector(tag)!.shadowRoot!;
    return [...root.querySelectorAll<HTMLElement>(".tile")].map((tile) => ({
      key: tile.dataset.tile!,
      name: tile.querySelector(".name")?.textContent?.trim(),
      value: tile.querySelector(".value")?.textContent?.trim(),
      aria: tile.getAttribute("aria-label"),
      on: tile.classList.contains("on"),
      style: tile.getAttribute("style") ?? "",
    }));
  }, CARD);

const tile = async (page: Page, key: string) => (await readTiles(page)).find((item) => item.key === key)!;
const tileKeys = async (page: Page) => (await readTiles(page)).map((item) => item.key);

/** Service calls the card made on the fake hass. */
const calls = (page: Page) =>
  page.evaluate(() => {
    // @ts-expect-error test hook
    return window.__test.calls as Array<{ domain: string; service: string; data: Record<string, unknown> }>;
  });

/** Opens a detail (fold) by the title of its row button and waits for the animation. */
async function expand(page: Page, title: string): Promise<void> {
  const row = page.locator(".row-btn, .rowbtn").filter({ hasText: title }).first();
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  await settle(page);
}

const expandAll = async (page: Page) => {
  for (const title of ["Wallbox", "Cílové teploty", "Teplota"]) {
    const row = page.locator(".row-btn, .rowbtn").filter({ hasText: title }).first();
    if ((await row.count()) && (await row.getAttribute("aria-expanded")) !== "true") await row.click();
  }
  await settle(page);
};

/** The sentence of the n-th state line (0 Elektřina, 1 auto, 2 voda). */
const stateLine = (page: Page, index: number) => page.locator(".state").nth(index);

const update = (page: Page, changes: Record<string, string | { state: string; attributes?: Record<string, unknown>; last_changed?: string }>) =>
  page.evaluate((value) => {
    // @ts-expect-error test hook
    window.__test.update(value);
  }, changes);

/** Hold a protected control for longer than ui.hold_ms. */
const hold = (locator: ReturnType<Page["locator"]>) => locator.click({ delay: 700 });

const alertTitles = (page: Page) => page.locator(".alert .row-title").allTextContents();

// ------------------------------------------------------------- configuration

test.describe("konfigurace (CURRENT_SPEC.md, Konfigurace)", () => {
  test("příklad YAML obsahuje úplně všechna nastavení a výchozí hodnoty jsou přesně ty v příkladu", async ({ page }) => {
    // A text by language ({cs, en, sv}) is one setting, not three.
    const isTexts = (value: object) => Object.keys(value).length > 0 && Object.keys(value).every((key) => ["cs", "en", "sv"].includes(key));
    const leaves = (value: unknown, path = ""): string[] =>
      value && typeof value === "object" && !Array.isArray(value) && !isTexts(value)
        ? Object.entries(value).flatMap(([key, item]) => leaves(item, path ? `${path}.${key}` : key))
        : [path];
    const found = leaves(example());
    expect(CONFIG_KEYS.filter((key) => !found.includes(key)), "chybí v příkladu").toEqual([]);
    expect(found.filter((key) => !CONFIG_KEYS.includes(key)), "neznámé klíče").toEqual([]);

    await open(page, "full");
    const [explicit, implicit, titleLanguages] = await page.evaluate((config) => {
      const normalized = (value: unknown) => {
        const card = document.createElement("ha-energie-dashboard") as unknown as { setConfig(value: unknown): void; _config: unknown };
        card.setConfig(value);
        return JSON.stringify(card._config);
      };
      // Without title, titles, numbers, colours and the scale: the defaults must be the values of the example.
      const bare = structuredClone(config);
      for (const key of ["titles", "flows", "scale", "ui", "colors", "water"]) delete bare[key];
      for (const [section, keys] of Object.entries({
        battery: ["reserve", "reserve_margin", "full", "rest_power"], car: ["image_scale"],
        wallbox: ["phases", "power_min", "power_max", "power_step", "start_min", "start_max", "boost_grace"],
        boiler: ["show", "target_min", "target_max", "target_step", "hold_minutes", "hot_margin"],
        tank: ["temp_min", "temp_max", "temp_step"],
      })) for (const key of keys) delete bare[section][key];
      // The title and the headings of the panels are in the example in all three languages; without them the card
      // names the panels by its language, so they are compared apart from the rest.
      const plain = structuredClone(config);
      const languages = Object.values(plain.titles ?? {}).map((texts) => Object.keys((texts as object) ?? {}));
      delete plain.titles;
      return [normalized(plain), normalized(bare), languages];
    }, example());
    expect(explicit).toEqual(implicit);
    expect(titleLanguages).toEqual([["cs", "en", "sv"], ["cs", "en", "sv"], ["cs", "en", "sv"]]);
    const settings = JSON.parse(explicit);
    expect(settings.entities.boiler.boost_target_temperature).toBe("number.tuv_2_2_boost_target_temperature");
    expect(settings.entities.daily.pv_generation).toBe("sensor.energie_fve_dnes");
    expect(settings.num.wallbox.power_max).toBe(11100);
    expect(settings.num.flows.idle_threshold).toBe(15); // práh toků 15 W
    expect(settings.num.ui).toEqual({ revert_after: 6, hold_ms: 550, double_tap_ms: 400, hint_seconds: 3 });
    expect(settings.tempScale).toHaveLength(5);
    expect(settings.boilerShow).toBe("heating");
  });

  test("konfigurace: chybné hodnoty, čísla, nadpisy, barvy a limity", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("chybná hodnota zastaví kartu srozumitelnou chybou s názvem klíče; prázdná hodnota = výchozí", async () => {
      await open(page, "full");
      const cases: Array<[Record<string, unknown>, RegExp]> = [
        [{ wallbox: { boots: "switch.wallbox_boost" } }, /^Energie Dashboard: wallbox: unknown key "boots" \(allowed: power, status, boost, block_charging, block_by_automation, charging_power, mode, target_auto, target_boost, step, priority, shadow, last_end, solar_start, block_solar, window, window_start, window_end, phases, /],
        [{ wallbox: { boost: "sensor.wallbox_boost" } }, /wallbox\.boost must be a switch entity \(switch\.…\), not sensor\.wallbox_boost/],
        [{ wallbox: { charging_power: "sensor.wallbox_power" } }, /wallbox\.charging_power must be a number entity/],
        [{ boiler: { boost: "input_boolean.tuv_boost" } }, /boiler\.boost must be a switch entity/],
        [{ boiler: { target_temperature: "sensor.tuv_cil" } }, /boiler\.target_temperature must be a number entity/],
        [{ boiler: { show: "sometimes" } }, /boiler\.show must be one of/],
        [{ tank: { water_heater: "climate.tepla_voda" } }, /tank\.water_heater must be a water_heater entity/],
        [{ car: { image: "sensor.obrazek" } }, /car\.image must be a image entity/],
        [{ mixing: { valve_c1: "switch.ventil", valve_c2: "switch.ventil" } }, /mixing\.valve_c1 and mixing\.valve_c2 must be two different valves/],
        [{ daily: { car: "Sensor Auto" } }, /daily\.car must be an entity ID/],
        [{ language: "de" }, /language must be one of auto, cs, en, sv/],
        [{ pv: "sensor.goodwe_pv_power" }, /"pv" must be a mapping of keys/],
        [{ pv: { power: "Sensor.GoodWe PV" } }, /pv\.power must be an entity ID/],
        [{ battery: { power: 351 } }, /battery\.power must be an entity ID/],
        [{ car: { soc: "sensor.vin_stav_nabiti_predikce_integrace" } }, /car: unknown key "soc" \(allowed: state_of_charge, range, capacity, image, last_message, image_scale, link\)/],
        [{ car: { image_scale: 5 } }, /car\.image_scale must be a number from 0\.5 to 3/],
        [{ titles: { car: "" } }, /titles\.car must be a text or a mapping/],
        [{ titles: { auto: "Auto" } }, /titles: unknown key "auto"/],
        [{ battery: { reserve: "20" } }, /battery\.reserve must be a number \(% battery reserve\)/],
        [{ battery: { reserve: 120 } }, /battery\.reserve must be a number from 0 to 100 \(% battery reserve\), not 120/],
        [{ wallbox: { phases: 2.5 } }, /wallbox\.phases must be a whole number from 1 to 3/],
        [{ wallbox: { power_min: 12000, power_max: 4000 } }, /wallbox\.power_min \(12000\) must be below wallbox\.power_max \(4000\)/],
        [{ water: { gauge_min: 60, gauge_max: 30 } }, /water\.gauge_min \(60\) must be below water\.gauge_max \(30\)/],
        [{ ui: { hold_ms: 10 } }, /ui\.hold_ms must be a whole number from 200 to 3000/],
        [{ flows: { idle: 5 } }, /flows: unknown key "idle"/],
        [{ house: { appliances: [{ name: "Pračka", running: "sensor.pracka_bezi" }] } }, /house\.appliances\[0\]\.running must be an input_boolean or a binary_sensor entity, not sensor\.pracka_bezi/],
        [{ house: { groups: [{ name: "Kuchyně", appliances: [{ name: "Trouba", power: "sensor.kuchyne_trouba", running: "switch.trouba" }] }] } }, /house\.groups\[0\]\.appliances\[0\]\.running must be an input_boolean or a binary_sensor entity, not switch\.trouba/],
        [{ house: { groups: [{ name: "Kuchyně", appliances: [{ name: "Trouba", power: "sensor.kuchyne_trouba", warn_after: 0 }] }] } }, /house\.groups\[0\]\.appliances\[0\]\.warn_after must be a whole number of minutes from 1 to 1440, not 0/],
        [{ house: { appliances: [{ name: "Pračka", warn_after: "2 h" }] } }, /house\.appliances\[0\]\.warn_after must be a whole number of minutes from 1 to 1440, not "2 h"/],
        [{ scale: { sun: 0 } }, /scale\.sun must be a number from 100/],
        [{ colors: { sun: "yellow" } }, /colors\.sun must be a colour like #FFD60A/],
        [{ colors: { button: "#FFFFFF" } }, /colors: unknown key "button"/],
        [{ colors: { temp_scale: [{ temp: 20, color: "#0A84FF" }] } }, /colors\.temp_scale must be a list of at least two points/],
        [{ colors: { temp_scale: [{ temp: 50, color: "#0A84FF" }, { temp: 20, color: "#FF453A" }] } }, /colors\.temp_scale: temperatures must rise/],
      ];
      for (const [patch, message] of cases) {
        expect(await configError(page, patch), JSON.stringify(patch)).toMatch(message);
      }
      expect(await configError(page, ["pv"] as unknown as Record<string, unknown>, true)).toMatch(/configuration must be a mapping/);
      const accepted: Array<[Record<string, unknown>, boolean]> = [
        [{ pv: null, battery: { power: null, state_of_charge: null, reserve: null }, mixing: { valve_c1: null }, colors: null, flows: { kw_from: null }, daily: null }, false],
        [{ theme: "light", grid_options: { columns: 12 }, view_layout: { position: "main" } }, false],
        [{ battery: { reserve: 0 }, colors: { sun: "#ff0000" } }, false],
        // The helper "running" is an input_boolean (cycles) or a binary_sensor (the oven, the cooktop); for a member of a group too.
        [{ house: { appliances: [{ name: "Pračka", running: "input_boolean.pracka_bezi" }, { name: "Trouba", running: "binary_sensor.trouba_bezi" }], groups: [{ name: "Kuchyně", appliances: [{ name: "Trouba", power: "sensor.kuchyne_trouba", running: "binary_sensor.trouba_bezi" }] }] } }, false],
        [{ type: "custom:ha-energie-dashboard" }, true],
      ];
      for (const [patch, whole] of accepted) {
        expect(await configError(page, patch, whole), JSON.stringify(patch)).toBe("");
      }
      // No title: the name of the dashboard is at the top of Home Assistant.
      await reconfigure(page, { pv: { power: null } });
      await expect(page.locator("h1")).toHaveCount(0);
      await reconfigure(page, { title: "Energie" }); // an old key: ignored, nothing is drawn
      await expect(page.locator("h1")).toHaveCount(0);
      await expect(page.locator(".tile")).toHaveCount(TILES.length);
    });
    await test.step("čísla, nadpisy a barvy z konfigurace se projeví na kartě", async () => {
      await open(page, "day");
      const config = example();
      await reconfigure(page, {
        titles: { electricity: "Proud", car: "Moje auto", water: "Voda" },
        flows: { ...config.flows, kw_from: 100000 },
        colors: { ...config.colors, sun: "#FF0000" },
      });
      await expect(page.locator(".panel h2")).toHaveText(["Proud", "Moje auto", "Voda"]);
      // The marker is the „Nabít do“ of the active mode (car.charge_limit is gone, CURRENT_SPEC.md, Wallbox).
      await update(page, { "input_select.nabijeni_auta_rezim": "Auto", "input_number.nabijeni_auta_cil_auto": "90.0" });
      await expect(page.locator(".meter .limit")).toHaveAttribute("style", /calc\(.*\* 0\.9 \+ 16px\)/);
      // The target is only the marker; „cíl 90 %“ is in the line under the charge, not under the meter.
      await expect(page.locator(".meter-label")).toHaveCount(0);
      await expect(page.locator(".eta")).toHaveText("→ cíl 90 %");
      await expect(page.locator(".page")).toHaveAttribute("style", /--ed-sun:#FF0000/);
      expect((await tile(page, "sun")).value).toMatch(/^6\s800 W$/);
    });
    await test.step("flows.decimals: 2 a auto: kW na dvě desetinná místa, nebo aspoň tři číslice (11,3 · 6,43 · 1,36), v diagramu, autu i bojleru; W zůstanou celé; vejde se na 320 px", async () => {
      await open(page, "day");
      const config = example();
      await reconfigure(page, { flows: { ...config.flows, decimals: 1 } });
      expect((await tile(page, "sun")).value).toBe("6,8 kW");
      await reconfigure(page, { flows: { ...config.flows, decimals: 2 } });
      const values = await Promise.all(["sun", "grid", "house", "car", "boil"].map(async (key) => (await tile(page, key)).value));
      for (const value of values.filter((text) => text?.includes("kW"))) expect(value).toMatch(/^\d+[,.]\d{2} kW$/);
      expect((await tile(page, "sun")).value).toBe("6,80 kW");
      expect((await tile(page, "car")).aria).toMatch(/\d,\d{2} kW/);
      await page.setViewportSize({ width: 320, height: 852 });
      await settle(page);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      const cut = await page.evaluate((tag) => {
        const root = document.querySelector(tag)!.shadowRoot!;
        return [...root.querySelectorAll<HTMLElement>(".tile .text")].map((text) => text.scrollWidth > text.clientWidth + 0.5 || text.getBoundingClientRect().right > text.closest(".tile")!.getBoundingClientRect().right + 0.5);
      }, CARD);
      expect(cut).not.toContain(true);
      await reconfigure(page, { flows: { ...config.flows, decimals: "auto" } });
      for (const [watts, shown] of [["11340", "11,3 kW"], ["6430", "6,43 kW"], ["1360", "1,36 kW"], ["9996", "10,0 kW"]]) {
        await update(page, { "sensor.goodwe_pv_power": watts });
        expect((await tile(page, "sun")).value, `auto ${watts} W`).toBe(shown);
      }
      await update(page, { "sensor.goodwe_pv_power": "6800" });
      await reconfigure(page, { flows: { ...config.flows, decimals: 2, kw_from: 100000 } });
      expect((await tile(page, "sun")).value).toMatch(/^6\s800 W$/);
      await expect(reconfigure(page, { flows: { ...config.flows, decimals: 3 } })).rejects.toThrow();
    });
    await test.step("limit nabíjení 100 % se v měřiči nekreslí; práh toků 15 W: tokem je výkon od 15 W, klíč flows.idle_threshold ho mění", async () => {
      await open(page, "day");
      await expect(page.locator(".meter .limit")).toHaveCount(0);
      await update(page, { "sensor.goodwe_battery_power": "-14" }); // expect((await tile(page, "batIn")).on).toBe(false);
      await update(page, { "sensor.goodwe_battery_power": "-15" });
      expect((await tile(page, "batIn")).on).toBe(true);
      await update(page, { "sensor.goodwe_battery_power": "0" });
      expect((await tile(page, "batIn")).on).toBe(false);
      expect(await configError(page, { flows: { idle_threshold: 100 } })).toBe("");
      expect(await configError(page, { flows: { idle_threshold: 1001 } })).toContain("flows.idle_threshold");
      expect(await configError(page, { flows: { idle_threshold: -1 } })).toContain("flows.idle_threshold");
    });
  });
});

// ------------------------------------------------------------------ flows

test.describe("toky energie (CURRENT_SPEC.md, Karta Elektřina = Sankey)", () => {
  test("pořadí dlaždic je stálé: Dům nad Baterií, Slunce nad Sítí, vždy stejně", async ({ page }) => {
    await open(page, "mix");
    const tops = Object.fromEntries((await readTiles(page)).map((item) => [item.key, Number(/top:([\d.]+)px/.exec(item.style)?.[1])]));
    expect(tops.house).toBeLessThan(tops.batIn);
    expect(tops.sun).toBeLessThan(tops.bat);
    expect(tops.bat).toBeLessThan(tops.grid);
    await expect(page.locator(".flow > svg > path")).toHaveCount(3);
  });
  test("grafy: 6 až 10 svislých dělení s časem pod nimi a vodorovné čáry ve stejném rastru, všude", async ({ page }) => {
    test.setTimeout(240000);
    /** The guide lines of every chart of the open view: the divisions across, the lines across the height and the pitch of both. */
    const grids = (name: string) =>
      page.locator(".bat-chart svg, .house-micro svg, .sun-pairs").evaluateAll((svgs) =>
        svgs.map((svg) => {
          const lines = [...svg.querySelectorAll("line")].filter((line) => /grid|axis/.test(line.getAttribute("class") ?? "") || line.getAttribute("style")?.includes("--ed-bar") || line.getAttribute("style")?.includes("--ed-tick"));
          // The edges of the plot count as lines: the first and the last cell may be cut by the edge.
          // The plot ends where the horizontal lines end (the strip to the right of it holds the labels of the values).
          const edge = Math.max(0, ...lines.filter((line) => line.getAttribute("y1") === line.getAttribute("y2")).map((line) => Number(line.getAttribute("x2"))));
          // The plot of Slunce starts 2 units from the edge: its first line is the edge, not a division of its own.
          const xs = [...new Set([0, edge, ...lines.filter((line) => line.getAttribute("x1") === line.getAttribute("x2")).map((line) => Number(line.getAttribute("x1"))).map((x) => (x <= 2 ? 0 : x))])].sort((a, b) => a - b);
          const ys = [...new Set(lines.filter((line) => line.getAttribute("y1") === line.getAttribute("y2")).map((line) => Number(line.getAttribute("y1"))))].sort((a, b) => a - b);
          const median = (values: number[]) => {
            const gaps = values.slice(1).map((value, i) => value - values[i]).sort((a, b) => a - b);
            return gaps[Math.floor(gaps.length / 2)] ?? 0;
          };
          return { id: svg.closest(".bat-chart")?.getAttribute("style") ?? svg.getAttribute("class") ?? "", divisions: xs.length - 1, down: ys.length - 1, cell: [median(xs), median(ys)] };
        }),
      );
    const check = async (name: string, minDivisions = 6) => {
      await settle(page);
      const list = await grids(name);
      expect(list.length, `${name}: graf`).toBeGreaterThan(0);
      for (const chart of list) {
        expect(chart.divisions, `${name}: svislá dělení`).toBeGreaterThanOrEqual(minDivisions);
        expect(chart.divisions, `${name}: svislá dělení`).toBeLessThanOrEqual(10);
        // The cells are about square: the distance of the horizontal lines is 0,5 to 2,2 times the distance of the vertical ones.
        if (chart.down >= 1) {
          const ratio = chart.cell[1] / chart.cell[0];
          expect(ratio, `${name}: poměr buňky ${JSON.stringify(chart)}`).toBeGreaterThan(0.5);
          expect(ratio, `${name}: poměr buňky ${JSON.stringify(chart)}`).toBeLessThan(2.2);
        }
        expect(chart.down, `${name}: vodorovné čáry`).toBeGreaterThanOrEqual(1);
      }
    };
    const segment = (index: number) => page.locator("hdk-segmented").first().getByRole("radio").nth(index);
    await open(page, "full");
    await page.locator('.tile[data-tile="bat"]').click();
    await page.locator(".bat-open").click();
    await check("baterie Dnes 24 h");
    await page.locator(".bat-detail hdk-segmented").nth(1).getByRole("radio", { name: "6 h" }).click();
    await check("baterie Dnes 6 h");
    await segment(1).click();
    for (const range of ["1 den", "7 dní", "30 dní"]) {
      await page.getByRole("radio", { name: range, exact: true }).click();
      await check(`baterie Historie ${range}`);
    }
    await segment(2).click();
    for (const row of await page.locator(".bat-detail .bat-row:not([disabled])").all()) await row.click();
    await check("baterie Zdraví");
    await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
    await page.locator('.tile[data-tile="house"]').click();
    await page.locator(".house-pop .bat-open").click();
    for (const row of await page.locator(".house-detail .house-item > button, .house-detail button.row-btn").all()) await row.click().catch(() => undefined);
    await check("Dům Dnes (mikrograf)");
    await page.getByRole("radio", { name: "Historie" }).click();
    for (const range of ["1 den", "7 dní", "30 dní"]) {
      await page.getByRole("radio", { name: range, exact: true }).click();
      await check(`Dům Historie ${range}`);
    }
    await open(page, "day");
    await page.locator('.tile[data-tile="sun"]').click();
    await page.locator(".sun-pop .bat-open").click();
    await check("Slunce Dnes", 5);
    await segment(1).click();
    for (const range of ["7 dní", "30 dní"]) {
      await page.getByRole("radio", { name: range, exact: true }).click();
      await check(`Slunce Historie ${range}`, 6);
    }
  });
  test("pásy: bez teček a animace, šířka podle odmocniny výkonu, jednotka v dlaždici zvlášť", async ({ page }) => {
    await open(page, "day");
    // Tečky a animace jsou pryč: žádná cesta nemá animaci a nic nemá třídu .dots.
    await expect(page.locator(".flow .dots")).toHaveCount(0);
    const animated = await page.locator(".flow > svg > path").evaluateAll((paths) => paths.filter((path) => getComputedStyle(path).animationName !== "none").length);
    expect(animated).toBe(0);
    // Šířka pásu = tloušťka v obrysu (b − a z cesty M xa a C … xa b Z); dvojnásobný výkon je √2× tlustší (dokud pásy nenarazí na strop nebo minimum).
    const thick = await page.locator(".flow > svg > path").evaluateAll((paths) =>
      paths.map((path) => {
        const n = (path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)!.map(Number);
        return n[15] - n[1];
      }),
    );
    expect(thick).toHaveLength(5);
    // Slunce → Dům (0,5 kW) je tenčí než Slunce → Auto (4,1 kW), ale ne 8× (to by bylo lineárně), poměr je blízko √8.
    const sorted = [...thick].sort((a, b) => a - b);
    const ratio = sorted[sorted.length - 1] / sorted[0];
    expect(ratio).toBeGreaterThan(1.5);
    expect(ratio).toBeLessThan(5);
    // Číslo a jednotka v aktivní dlaždici: jednotka je zvláštní prvek, menší a šedá, text zůstává „6,80 kW“.
    const sun = page.locator('.tile[data-tile="sun"] .value');
    await expect(sun).toHaveText("6,80 kW");
    const parts = await sun.evaluate((el) => {
      const unit = el.querySelector("small")!;
      return { unit: unit.textContent, number: parseFloat(getComputedStyle(el).fontSize), small: parseFloat(getComputedStyle(unit).fontSize), weight: getComputedStyle(el).fontWeight };
    });
    expect(parts.unit).toBe("kW");
    expect(parts.number).toBe(17);
    expect(parts.small).toBe(12);
    expect(Number(parts.weight)).toBeGreaterThanOrEqual(700);
  });
  test("pásy ve světlém režimu mají tmavší barvu než zdroj (kontrast aspoň 3 : 1 na bílé kartě)", async ({ page }) => {
    const contrast = (rgb: number[]) => {
      const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const lum = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
      return 1.05 / (lum + 0.05);
    };
    for (const [theme, source] of [["light", "sun"], ["light", "bat"], ["light", "grid"]] as const) {
      await open(page, source === "sun" ? "day" : source === "bat" ? "full" : "grid", 393, 852, theme);
      const color = await page.evaluate((key) => {
        const stop = document.querySelector("ha-energie-dashboard")!.shadowRoot!.querySelector(`#rg-${key} stop:nth-child(2)`)!;
        // A canvas turns any computed colour (also color-mix) into plain RGB.
        const context = document.createElement("canvas").getContext("2d")!;
        context.fillStyle = getComputedStyle(stop).stopColor;
        context.fillRect(0, 0, 1, 1);
        return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
      }, source);
      expect(contrast(color), `${theme} ${source}`).toBeGreaterThanOrEqual(3);
    }
  });
  test("ikony běžících dlaždic mají ve světlém režimu na své barevné výplni aspoň 3 : 1", async ({ page }) => {
    const seen = new Set<string>();
    for (const scenario of ["day", "full", "grid"]) {
      await open(page, scenario, 393, 852, "light");
      const icons = await page.evaluate(() => {
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        // Paints the colours over each other and returns the luminance of the result.
        const luminance = (...colours: string[]) => {
          context.fillStyle = "#fff";
          context.fillRect(0, 0, 1, 1);
          for (const colour of colours) {
            context.fillStyle = colour;
            context.fillRect(0, 0, 1, 1);
          }
          const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data).map((c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        return [...document.querySelector("ha-energie-dashboard")!.shadowRoot!.querySelectorAll<HTMLElement>(".tile.on")].map((tile) => {
          const style = getComputedStyle(tile);
          // The icon stands at the left edge, so on the first colour of the fill.
          const fill = style.backgroundImage.match(/(?:rgba?|color)\([^)]*\)/)?.[0] ?? "transparent";
          const [icon, back] = [luminance(getComputedStyle(tile.querySelector(".icon")!).fill), luminance(style.backgroundColor, fill)].sort((a, b) => b - a);
          return { key: tile.dataset.tile!, ratio: (icon + 0.05) / (back + 0.05) };
        });
      });
      for (const { key, ratio } of icons) {
        seen.add(key);
        expect(ratio, `${scenario} ${key}`).toBeGreaterThanOrEqual(3);
      }
    }
    for (const key of ["sun", "bat", "grid"]) expect(seen, key).toContain(key);
  });
  test("věta o stavu jmenuje spotřebiče, které berou nejvíc, ne vždy Dům", async ({ page }) => {
    const sentence = async (patch: Record<string, string>, lang = "cs") => {
      await open(page, "day", 393, 852, "dark", lang);
      await update(page, { "sensor.goodwe_pv_power": "370", "sensor.goodwe_battery_power": "0", ...patch });
      return (await stateLine(page, 0).innerText()).trim();
    };
    const grid = { "sensor.goodwe_meter_active_power_total": "-4040" };
    // Jen bojler z 4 kW ze sítě, dům nic: dřív „Dům jede ze sítě“.
    expect(await sentence({ ...grid, "sensor.goodwe_house_consumption": "4000", "sensor.tuv_power_total": "4000", "sensor.wallbox_total_power": "0" })).toBe("Bojler bere ze sítě");
    // Auto a bojler po 4 kW, dům 1 kW (pod 15 % poptávky): jmenují se jen auto a bojler.
    expect(await sentence({ ...grid, "sensor.goodwe_house_consumption": "9000", "sensor.tuv_power_total": "4000", "sensor.wallbox_total_power": "4000" })).toBe("Auto a bojler berou ze sítě");
    // Dům 3 kW (aspoň 15 %): jmenují se všechny tři, největší první.
    expect(await sentence({ ...grid, "sensor.goodwe_house_consumption": "11000", "sensor.tuv_power_total": "4000", "sensor.wallbox_total_power": "4000" })).toBe("Auto, bojler a dům berou ze sítě");
    // Jen dům: věta jako dřív.
    expect(await sentence({ ...grid, "sensor.goodwe_house_consumption": "3000", "sensor.tuv_power_total": "0", "sensor.wallbox_total_power": "0" })).toBe("Dům jede ze sítě");
    // en a sv: stejná logika, vlastní gramatika.
    const two = { ...grid, "sensor.goodwe_house_consumption": "9000", "sensor.tuv_power_total": "4000", "sensor.wallbox_total_power": "4000" };
    expect(await sentence(two, "en")).toBe("The car and the boiler take energy from the grid");
    expect(await sentence(two, "sv")).toBe("Bilen och beredaren tar energi från nätet");
  });
  test("neaktivní dlaždice se šedou výplní (baterie, připojené auto): slovo stavu v barvě textu, kontrast aspoň 4,5 : 1", async ({ page }) => {
    for (const theme of ["dark", "light"] as const) {
      await open(page, "full", 393, 852, theme);
      const read = await page.locator(".tile.idle.fill").evaluateAll((tiles) =>
        tiles.map((tile) => {
          const value = tile.querySelector(".value") as HTMLElement;
          const text = getComputedStyle(tile).getPropertyValue("--ed-text").trim();
          return { key: (tile as HTMLElement).dataset.tile, color: getComputedStyle(value).color, text, bg: getComputedStyle(tile).getPropertyValue("--ed-fill-idle").trim() };
        }),
      );
      expect(read.map((item) => item.key).sort(), theme).toEqual(["batIn", "car"]);
      // Barva slova = barva textu (bílá / černá), ne sekundární šedá.
      for (const item of read) expect(item.color, `${theme} ${item.key}`).toBe(theme === "dark" ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
    }
  });
  test("Bojler: čím větší výkon, tím sytější dlaždice, při plném výkonu (scale.boiler 4 kW) nejsytější", async ({ page }) => {
    await open(page, "grid");
    const strength = async (key: string) => {
      const style = (await tile(page, key)).style;
      return { filled: Number(/--ed-(?:boiler|car)\) (\d+)%, var\(--ed-tint-base/.exec(style)?.[1]), rest: Number(/--ed-(?:boiler|car)\) (\d+)%, transparent/.exec(style)?.[1]) };
    };
    // Bojler 4,0 kW = plný výkon, teplota pod minimem stupnice (prázdná výplň, jako na iPhonu): celá dlaždice 48 % barvy (dřív 14 %).
    expect(await strength("boil")).toEqual({ filled: NaN, rest: 48 });
    // Auto se nemění (světlá azurová by na sytější barvě ztratila kontrast názvu): výplň 50 %, nevyplněná část 14 %.
    expect(await strength("car")).toEqual({ filled: 50, rest: 14 });
    // Poloviční výkon bojleru: slabší.
    await update(page, { "sensor.tuv_power_total": "2000" });
    expect((await strength("boil")).rest).toBe(31);
  });
  test("toky: poledne, večer, boost ze sítě a práh 15 W", async ({ page }) => {
    test.setTimeout(120000);
    await test.step("poledne: hodnoty ve všech dlaždicích v jedné jednotce, pásy podle zdrojů, věta o stavu", async () => {
      await open(page, "day");
      const tiles = await readTiles(page);
      expect(tiles.map((item) => item.key)).toEqual(TILES);
      const shown = Object.fromEntries(tiles.map((item) => [item.key, item.value]));
      // Dům = spotřeba bez auta (4,1 kW) a bojleru (1,2 kW): 5,8 − 5,3 = 0,5 kW; všude kW s aspoň třemi číslicemi (flows.decimals: auto).
      expect(shown).toMatchObject({ sun: "6,80 kW", car: "4,10 kW", boil: "1,20 kW", house: "0,50 kW", batIn: "0,80 kW", gridOut: "0,20 kW" });
      expect(shown.bat).toBe("nevybíjí");
      expect(shown.grid).toBe("neodebírá");
      await expect(stateLine(page, 0)).toContainText("Slunce nabíjí baterii i auto");
      await expect(page.locator(".flow > svg > path")).toHaveCount(5);
      const fills = await page.locator(".flow > svg > path").evaluateAll((paths) => paths.map((path) => path.getAttribute("fill")));
      expect(new Set(fills)).toEqual(new Set(["url(#rg-sun)"]));
    });
    await test.step("večer: dům z baterie a sítě, bez slunce; malé hodnoty ve W; Auto jen připojené", async () => {
      await open(page, "full");
      const shown = Object.fromEntries((await readTiles(page)).map((item) => [item.key, item.value]));
      expect(shown).toMatchObject({ sun: "bez výroby", bat: "351 W", grid: "148 W", house: "459 W", car: "připojeno", boil: "bez ohřevu", batIn: "nenabíjí", gridOut: "nedodává" });
      await expect(stateLine(page, 0)).toContainText("Dům bere z baterie a sítě");
      // Dům: barva největšího zdroje a pruh s podíly zdrojů dole (žádný duhový přechod).
      const house = (await tile(page, "house")).style;
      expect(house).toContain("bottom / 100% 4px");
      expect(house).toContain("--ed-battery");
      expect(house).toContain("--ed-grid");
      expect(house).not.toContain("135deg");
      const fills = await page.locator(".flow > svg > path").evaluateAll((paths) => paths.map((path) => path.getAttribute("fill")));
      expect(new Set(fills)).toEqual(new Set(["url(#rg-bat)", "url(#rg-grid)"]));
    });
    await test.step("boost ze sítě: auto a bojler berou ze sítě (dům má jen asi 10 %), pásy ze sítě k autu a bojleru", async () => {
      await open(page, "grid");
      await expect(stateLine(page, 0)).toContainText("Auto a bojler berou ze sítě");
      expect((await tile(page, "grid")).value).toBe("10,3 kW");
      expect((await tile(page, "car")).aria).toBe("Auto 5,30 kW, nabíjí, nabití 50 %");
      const fills = await page.locator(".flow > svg > path").evaluateAll((paths) => paths.map((path) => path.getAttribute("fill")));
      expect(fills.filter((fill) => fill === "url(#rg-grid)").length).toBe(3);
    });
    await test.step("zdroje plní spotřebiče popořadě, pásy se nekříží: Slunce → Dům a Auto, Baterie → Auto, Síť → Auto; totéž v Odkud auto nabíjí", async () => {
      await open(page, "day");
      await update(page, { "sensor.goodwe_pv_power": "1870", "sensor.goodwe_battery_power": "2490", "sensor.goodwe_meter_active_power_total": "-230", "sensor.goodwe_house_consumption": "4650", "sensor.tuv_power_total": "0" });
      // Dům má jen 0,55 kW z 4,65 (pod 15 %), takže věta jmenuje auto, které bere skoro všechno.
      await expect(stateLine(page, 0)).toContainText("Auto bere z baterie a slunce");
      const bands = await page.locator(".flow > svg > path").evaluateAll((paths) => paths.map((path) => path.getAttribute("fill")));
      expect(bands.sort()).toEqual(["url(#rg-bat)", "url(#rg-grid)", "url(#rg-sun)", "url(#rg-sun)"]);
      // Barva dlaždice Dům = zdroje toku do Domu (jen slunce), ne celkový mix.
      const house = (await tile(page, "house")).style;
      expect(house).toContain("--ed-sun");
      expect(house).not.toContain("--ed-battery");
      expect(house).not.toContain("--ed-grid");
      const mix = page.locator(".mix-legend");
      await expect(mix).toContainText("Slunce");
      await expect(mix).toContainText("Baterie");
      await expect(mix).toContainText("Síť");
    });
    await test.step("baterie se nabíjí ze zdroje, který na ni zbyl, a pásy se nekříží", async () => {
      await open(page, "full");
      const none = { "sensor.wallbox_total_power": "0", "sensor.tuv_power_total": "0" };
      // Bez slunce: dům i nabíjení baterie jdou ze sítě, ze Slunce nevede nic.
      await update(page, { ...none, "sensor.goodwe_pv_power": "0", "sensor.goodwe_battery_power": "-20", "sensor.goodwe_meter_active_power_total": "-1040", "sensor.goodwe_house_consumption": "1020" });
      const fills = () => page.locator(".flow > svg > path").evaluateAll((paths) => paths.map((path) => path.getAttribute("fill")).sort());
      expect(await fills()).toEqual(["url(#rg-grid)", "url(#rg-grid)"]);
      expect((await tile(page, "batIn")).on).toBe(true);
      // Slunce nestačí na dům i baterii: slunce jde celé do Domu (nahoře), síť do baterie (dole), dva pásy bez křížení.
      await update(page, { ...none, "sensor.goodwe_pv_power": "2000", "sensor.goodwe_battery_power": "-1000", "sensor.goodwe_meter_active_power_total": "-1000", "sensor.goodwe_house_consumption": "2000" });
      expect(await fills()).toEqual(["url(#rg-grid)", "url(#rg-sun)"]);
      const ends = await page.locator(".flow > svg > path").evaluateAll((paths) =>
        paths.map((path) => (path.getAttribute("d") ?? "").match(/^M[\d.]+ ([\d.]+) C[\d.]+ [\d.]+ [\d.]+ ([\d.]+)/)!.slice(1).map(Number)));
      for (const a of ends) for (const b of ends) expect((a[0] - b[0]) * (a[1] - b[1]), "pásy se nekříží").toBeGreaterThanOrEqual(0);
    });
    await test.step("práh 15 W: nulový výkon a výkon pod prahem není tok, od 15 W ano", async () => {
      await open(page, "full");
      const zero = { "sensor.goodwe_pv_power": "0", "sensor.goodwe_battery_power": "0", "sensor.goodwe_meter_active_power_total": "0", "sensor.goodwe_house_consumption": "0", "sensor.wallbox_total_power": "0", "sensor.tuv_power_total": "0" };
      await update(page, zero);
      await expect(page.locator(".flow > svg > path")).toHaveCount(0);
      for (const item of await readTiles(page)) expect(item.on, item.key).toBe(false);
      await update(page, { ...zero, "sensor.goodwe_battery_power": "14", "sensor.goodwe_house_consumption": "14" });
      expect((await tile(page, "bat")).on).toBe(false);
      expect((await tile(page, "house")).on).toBe(false);
      await update(page, { ...zero, "sensor.goodwe_battery_power": "15", "sensor.goodwe_house_consumption": "15" });
      expect((await tile(page, "bat")).on).toBe(true);
      expect((await tile(page, "house")).on).toBe(true);
    });
  });

  test("dlaždice: hladina, rezerva baterie a barva Domu", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("hladina v dlaždici: baterie, auto a bojler jako výplň pozadí; baterie na rezervě oranžově", async () => {
      await open(page, "day");
      const bat = await tile(page, "batIn");
      expect(bat.style).toMatch(/linear-gradient\(90deg.*88\.0%/);
      expect(bat.style).not.toContain("--ed-warning");
      expect((await tile(page, "bat")).style).toContain("var(--ed-fill-idle)"); // nevybíjí: šedá výplň
      expect((await tile(page, "car")).style).toMatch(/--ed-car.*62\.0%|62\.0%.*--ed-car/);
      expect((await tile(page, "boil")).style).toMatch(/linear-gradient\(90deg/);
      await update(page, { "sensor.goodwe_battery_state_of_charge": "15" });
      expect((await tile(page, "batIn")).style).toContain("var(--ed-warning)");
      expect((await tile(page, "bat")).style).toContain("15.0%");
      // Na rezervě (20 %), ne „pod“: střídač pod rezervu nevybije.
      await update(page, { "sensor.goodwe_battery_state_of_charge": "20" });
      await page.locator('.tile[data-tile="batIn"]').click();
      const pop = popup(page, "Baterie");
      await expect(pop).toContainText("na rezervě");
      await expect(pop).not.toContainText("pod rezervou");
      await page.keyboard.press("Escape");
    });
    await test.step("na rezervě = nejvýš rezerva + 2 % a už se nevybíjí", async () => {
      await open(page, "full");
      await update(page, { "sensor.goodwe_battery_state_of_charge": "23" });
      expect((await tile(page, "bat")).style).not.toContain("var(--ed-warning)");
      await page.locator('.tile[data-tile="bat"]').click();
      const pop = popup(page, "Baterie");
      await expect(pop).toContainText("Vydrží asi 20 min");
      await expect(pop).not.toContainText("na rezervě");
      await update(page, { "sensor.goodwe_battery_state_of_charge": "22" }); // 22 %, ale vybíjí 351 W
      await expect(pop).toContainText("vybíjí 351 W");
      await expect(pop).not.toContainText("na rezervě");
      await update(page, { "sensor.goodwe_battery_power": "-8" }); // zastavila se
      await expect(pop).toContainText("na rezervě");
      await expect(pop).not.toContainText("Vydrží");
      await update(page, { "number.goodwe_depth_of_discharge_on_grid": "50", "sensor.goodwe_battery_state_of_charge": "53" });
      await expect(pop).not.toContainText("na rezervě");
      await update(page, { "sensor.goodwe_battery_state_of_charge": "52" });
      await expect(pop).toContainText("na rezervě");
      // Pod rezervou (bez sítě) je na rezervě, i když vybíjí.
      await update(page, { "sensor.goodwe_battery_state_of_charge": "45", "sensor.goodwe_battery_power": "351" });
      await expect(pop).toContainText("na rezervě");
      await page.keyboard.press("Escape");
      expect((await tile(page, "bat")).style).toContain("var(--ed-warning)");
    });
    await test.step("rezerva baterie se bere z nastavení střídače (100 − hloubka vybití), jinak z battery.reserve", async () => {
      await open(page, "day");
      await update(page, { "sensor.goodwe_battery_state_of_charge": "35" });
      expect((await tile(page, "batIn")).style).not.toContain("var(--ed-warning)"); // hloubka 80 % → rezerva 20 %
      await update(page, { "number.goodwe_depth_of_discharge_on_grid": "50" }); // rezerva 50 %
      expect((await tile(page, "batIn")).style).toContain("var(--ed-warning)");
      await update(page, { "number.goodwe_depth_of_discharge_on_grid": "unavailable" }); // záloha: battery.reserve 20 %
      expect((await tile(page, "batIn")).style).not.toContain("var(--ed-warning)");
    });
    await test.step("dlaždice Dům má barvu podle podílů zdrojů", async () => {
      await open(page, "full");
      const house = (await tile(page, "house")).style;
      expect(house).toContain("--ed-battery");
      expect(house).toContain("--ed-grid");
      expect(house).not.toContain("--ed-sun");
    });
  });

  test("Auto a Bojler v diagramu: skrývání a hold po ohřevu", async ({ page }) => {
    test.setTimeout(60000);
    await test.step("Auto jen když je připojené; Bojler při show: heating jen při ohřevu a hold_minutes po něm", async () => {
      await open(page, "full");
      expect(await tileKeys(page)).toEqual(TILES);
      await update(page, { "sensor.wallbox_charge_status": "Disconnected" });
      expect(await tileKeys(page)).toEqual(TILES.filter((key) => key !== "car"));
      await expect(page.locator(".flow")).toHaveAttribute("style", /height:\d+px/);
      await update(page, { "sensor.wallbox_charge_status": "Charging", "sensor.wallbox_total_power": "2000" });
      expect(await tileKeys(page)).toContain("car");
      // Disconnected, ale wallbox ještě dodává: dlaždice zůstane.
      await update(page, { "sensor.wallbox_charge_status": "Disconnected" });
      expect(await tileKeys(page)).toContain("car");

      // Výchozí nastavení z příkladu (boiler.show: heating): Bojler bez ohřevu a bez nedávného ohřevu zmizí.
      await reconfigure(page, { boiler: example().boiler });
      expect(await tileKeys(page)).not.toContain("boil");
      await update(page, { "sensor.tuv_power_total": "1500" });
      expect(await tileKeys(page)).toContain("boil");
      await reconfigure(page, { boiler: { ...example().boiler, show: "always" } });
      expect(await tileKeys(page)).toContain("boil");
      await update(page, { "sensor.tuv_power_total": "0" });

      // Bojler: show heating, ohřev dávno skončil.
      await page.addInitScript(() => localStorage.setItem("ha-energie-dashboard:boiler-heating", String(Date.now() - 3_600_000)));
      await open(page, "full");
      await reconfigure(page, { boiler: { ...example().boiler, show: "heating" } });
      expect(await tileKeys(page)).not.toContain("boil");
      await update(page, { "sensor.tuv_power_total": "1500" });
      expect(await tileKeys(page)).toContain("boil");
      await update(page, { "sensor.tuv_power_total": "0" });
      expect(await tileKeys(page), "po ohřevu ještě hold").toContain("boil");
      // Bez dat se dlaždice neschovává.
      await open(page, "unavailable");
      await reconfigure(page, { boiler: { ...example().boiler, show: "heating" } });
      expect(await tileKeys(page)).toContain("boil");
    });
    await test.step("hold po ohřevu přežije načtení stránky (localStorage), pozdě po ohřevu dlaždice zmizí", async () => {
      await page.addInitScript(() => localStorage.setItem("ha-energie-dashboard:boiler-heating", String(Date.now() - 5 * 60_000)));
      await open(page, "full");
      await reconfigure(page, { boiler: { ...example().boiler, show: "heating" } });
      expect(await tileKeys(page)).toContain("boil");
      await reconfigure(page, { boiler: { ...example().boiler, show: "heating", hold_minutes: 3 } });
      await page.evaluate(() => {
        // @ts-expect-error test hook
        window.__test.card.requestUpdate();
      });
      await expect.poll(async () => (await tileKeys(page)).includes("boil")).toBe(false);
    });
  });

  test("popovery: dlaždice a záhlaví", async ({ page }) => {
    test.setTimeout(60000);
    await test.step("popover dlaždice: dnešní součty, hladina; zavře se Escapem i klepnutím mimo", async () => {
      await open(page, "day", 393, 852, "dark", "cs", "&stats=none");
      const sun = page.locator('.tile[data-tile="sun"]');
      await sun.click();
      const pop = popup(page, "Slunce");
      await expect(pop).toBeVisible();
      await expect(pop).toContainText("Dnes zatím");
      await expect(pop).toContainText("18,4 kWh");
      await expect(sun).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(pop).toHaveCount(0);
      await page.locator('.tile[data-tile="batIn"]').click();
      const battery = popup(page, "Baterie");
      await expect(battery).toContainText("88 %");
      await expect(battery).toContainText("Dnes nabito");
      await expect(battery).toContainText("5,20 kWh");
      // Jen směr dlaždice: Do baterie ukáže nabito, ne vybito (a obráceně u Baterie).
      await expect(battery).not.toContainText("Dnes vybito");
      await tapOutside(page);
      await page.locator('.tile[data-tile="bat"]').click();
      const discharge = popup(page, "Baterie");
      await expect(discharge).toContainText("Dnes vybito");
      await expect(discharge).not.toContainText("Dnes nabito");
      await tapOutside(page);
      await expect(discharge).toHaveCount(0);
      await page.locator('.tile[data-tile="grid"]').click();
      const grid = popup(page, "Síť");
      await expect(grid).toContainText("Dnes odebráno");
      await expect(grid).not.toContainText("Dnes dodáno");
      await page.keyboard.press("Escape");
      await page.locator('.tile[data-tile="gridOut"]').click();
      const feedIn = popup(page, "Do sítě");
      await expect(feedIn).toContainText("Dnes dodáno");
      await expect(feedIn).not.toContainText("Dnes odebráno");
      await page.keyboard.press("Escape");
      // Auto bez čítače: „––“, ne vymyšlené číslo.
      await page.locator('.tile[data-tile="car"]').click();
      await expect(popup(page, "Auto")).toContainText("––");
    });
    await test.step("klepnutí na záhlaví: Dnes, každá hodnota s kWh a dvěma desetinnými místy, Zdroje a Spotřeba; Dům je zbytek; bez čítačů auta a bojleru „––“", async () => {
      await open(page, "day", 393, 852, "dark", "cs", "&stats=none");
      await page.locator("#h-el .title-btn").click();
      const day = popup(page, /Dnes/);
      await expect(day).toBeVisible();
      await expect(day.getByRole("list", { name: "Zdroje" })).toContainText("18,40\u00a0kWh");
      await expect(day.getByRole("list", { name: "Spotřeba" })).toContainText("––");
      await page.keyboard.press("Escape");
      const config = example();
      await reconfigure(page, { daily: { ...config.daily, car: "sensor.test_auto_dnes", boiler: "sensor.test_bojler_dnes" } });
      await page.locator("#h-el .title-btn").click();
      // 18,4 + 2,6 + 3,1 − 4,9 − 5,2 − 6,0 − 2,5 = 5,5 kWh; zdroje i spotřeba dají 24,1.
      const use = day.getByRole("list", { name: "Spotřeba" });
      await expect(use).toContainText("24,10\u00a0kWh");
      await expect(use.getByRole("listitem").first()).toContainText("5,50\u00a0kWh");
      await expect(day.getByRole("list", { name: "Zdroje" })).toContainText("24,10\u00a0kWh");
      // Stejný počet desetinných míst u všech hodnot.
      const values = await day.locator(".day-item b, .day-total b").allInnerTexts();
      expect(values.every((value) => /^\d+,\d\d\u00a0kWh$/.test(value)), values.join(" | ")).toBe(true);
    });
  });
});

// ------------------------------------------------------------------ the house

test.describe("dům (CURRENT_SPEC.md, Dům: popup a detail)", () => {
  test("popup Dům, upozornění na závadu zásuvky a detail se seznamem a grafem", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("popup: běžící spotřebiče i členové skupin od největšího výkonu, doba jen s pomocným senzorem, vše ve W, Dnes dole; bez „Ostatní“", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
      await page.locator('.tile[data-tile="house"]').click();
      const pop = popup(page, "Dům");
      await expect(pop).toBeVisible();
      // The oven is a member of the group Kuchyně: its helper has been on since 55 minutes ago (the restart of Home Assistant in between is not a start);
      // the washing machine is a cycle; the refrigerator (80 W) is above the threshold of 25 W and has no helper, so no duration.
      const rows = pop.locator(".house-app");
      await expect(rows).toHaveCount(3);
      await expect(rows.nth(0)).toContainText("Trouba · 55 min");
      await expect(rows.nth(0)).toContainText(/1\s100\sW/);
      await expect(rows.nth(1)).toContainText("Pračka · 31 min");
      await expect(rows.nth(1)).toContainText("112 W");
      await expect(rows.nth(2)).toContainText("Lednice");
      await expect(rows.nth(2)).toContainText("80 W");
      await expect(rows.nth(2)).not.toContainText("min");
      for (const name of ["Sušička", "Myčka", "Roborock", "Ostatní", "Varná deska", "Digestoř", "Mikrovlnka"]) await expect(pop).not.toContainText(name);
      // Watts in the whole popup, the header too; "Dnes spotřebováno" under the rows, then the button.
      expect(await pop.innerText()).not.toMatch(/kW(?!h)/);
      await expect(pop.locator(".pop-row")).toContainText("Dnes spotřebováno");
      await expect(pop.getByRole("button", { name: /Detail domu/ })).toBeVisible();
    });
    await test.step("popup: nejvýš pět řádků, běžící cykly v nich vždy, řazení podle výkonu", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
      // Six appliances draw more than the washing machine (112 W): the cycle still has its place, the smallest of the others gives way.
      await update(page, {
        "sensor.kuchyne_trouba": "1100", "sensor.kuchyne_varna_deska": "2200", "sensor.kuchyne_ostruvek": "300", "sensor.kuchyne_mikrovlnka": "900", "sensor.kuchyne_digestor": "150",
        "sensor.kuchyne_lednice": "60", "binary_sensor.kuchyne_varna_deska_bezi": "on",
      });
      await page.locator('.tile[data-tile="house"]').click();
      const pop = popup(page, "Dům");
      const rows = pop.locator(".house-app");
      await expect(rows).toHaveCount(5);
      const names = await rows.locator(".ell").allInnerTexts();
      expect(names.map((name) => name.replace(/ · .*/, "").trim())).toEqual(["Varná deska", "Trouba", "Mikrovlnka", "Ostrůvek", "Pračka"]);
      await expect(pop).not.toContainText("Digestoř");
      await expect(pop).not.toContainText("Lednice");
      // The narrowest phone: the value never wraps and never overlaps the name (a long name is cut with an ellipsis).
      await page.setViewportSize({ width: 320, height: 852 });
      await page.locator(".house-app .ell").first().evaluate((el) => { el.lastChild!.textContent = "Varná deska s dlouhým názvem · 1 h 40 min"; });
      const popBox = (await pop.getByRole("dialog").boundingBox())!;
      for (const row of await rows.all()) {
        const name = (await row.locator(".ell").boundingBox())!;
        const value = (await row.locator("b").boundingBox())!;
        expect(name.x + name.width, "název nepřekrývá hodnotu").toBeLessThanOrEqual(value.x);
        expect(value.x + value.width, "hodnota je v popupu").toBeLessThanOrEqual(popBox.x + popBox.width);
        expect(value.height, "hodnota se nezalamuje").toBeLessThan(26);
      }
    });
    await test.step("závada zásuvky je řádek Upozornění: název spotřebiče a text", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1&fault=1");
      await expect(page.locator(".alert").filter({ hasText: "Sušička" })).toContainText("Zásuvka hlásí přehřátí");
    });
    await test.step("detail: seznam spotřebičů s rozklikem, přepínač období, graf Co se dělo; Zpět a Escape ho zavřou", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
      await page.locator('.tile[data-tile="house"]').click();
      await page.getByRole("button", { name: /Detail domu/ }).click();
      const detail = page.getByRole("dialog", { name: "Detail domu" });
      await expect(detail).toBeVisible();
      // Every number has a caption: the big number of the house says what it is.
      await expect(detail.locator(".house-hero").locator("xpath=preceding-sibling::*[1]")).toHaveText("Spotřeba domu teď");
      await expect(detail).toContainText("Pračka");
      // The icon the user gave to the device stands before the name.
      await expect(detail.locator("ha-icon.house-icon")).toHaveCount(4);
      await expect(detail.locator("ha-icon.house-icon").first()).toHaveAttribute("icon", /^mdi:/);
      // The order: what runs first, from the largest power (the group Kuchyně 1 180 W, the washing machine 112 W), then the others by name.
      await expect(detail.locator(".house-item .bat-label")).toHaveText(["Kuchyně", "Pračka", "Myčka", "Sušička"]);
      // Digestoř, a member of the group, is not listed a second time; the idle appliances are not folded away.
      await expect(detail.locator(".house-item")).toHaveCount(4);
      await expect(detail).toContainText("Běží · 31 min");
      // The cycle ended when the gap of the restart began (1 h 40 min ago), not when the helper changed (40 min ago).
      await expect(detail).toContainText("Skončilo · před 1 h 40 min");
      await expect(detail).not.toContainText("před 40 min");
      await expect(detail).not.toContainText("Roborock");
      // The symbol of an appliance that draws no power is as readable as the text: white in the dark mode.
      expect(await detail.locator(".house-idle svg").first().evaluate((element) => getComputedStyle(element).fill)).toBe("rgb(255, 255, 255)");
      // Both cards open at once; the day is counted from midnight.
      await detail.getByRole("button", { name: /Pračka/ }).click();
      await detail.getByRole("button", { name: /Sušička/ }).click();
      await expect(detail.locator(".house-body")).toHaveCount(2);
      await expect(detail.locator(".house-cook")).toHaveCount(0);
      // "Poslední cyklus: 12:49 – 14:27 (1 h 38 min) · 0,60 kWh" and the strip of the cycles of today under it.
      await expect(detail).toContainText("Poslední cyklus");
      // without the length, and a chart of today by hours instead of the strip of the cycles
      await expect(detail).not.toContainText("1 h 38 min");
      await expect(detail).toContainText("0,60\u00a0kWh");
      await expect(detail.locator(".house-micro-cap").first()).toHaveText("Dnes od půlnoci po hodinách · kWh");
      await expect(detail.locator(".house-micro svg").first()).toBeVisible();
      await expect(detail).toContainText(/Dnes/);
      await expect(detail).not.toContainText(/Za 1 den/);
      await expect(detail).toContainText(/cykl/);
      // A group (house.groups) sums its appliances: the power now and the energy of today; opened, each appliance has both.
      const cooking = detail.getByRole("button", { name: /Kuchyně/ });
      await expect(cooking).toContainText("Dnes");
      await expect(cooking).toContainText(/1\s180\sW/);
      await cooking.click();
      for (const name of ["Digestoř", "Lednice", "Trouba", "Mikrovlnka", "Varná deska", "Ostrůvek", "Pracovní linka"]) await expect(detail.locator(".house-cook")).toContainText(name);
      // The table of the group from the largest power, the ones that draw nothing in the order of the configuration.
      await expect(detail.locator(".house-cook-name")).toHaveText(["Trouba", "Lednice", "Digestoř", "Mikrovlnka", "Varná deska", "Ostrůvek", "Pracovní linka"]);
      await expect(detail.locator(".house-cook")).toContainText("Teď");
      await expect(detail.locator(".house-cook")).toContainText("Celkem dnes");
      await expect(detail.locator(".house-cook")).toContainText(/1\s100\sW/);
      // No threshold and no power symbol: what the appliance draws is shown as it is.
      await expect(detail.locator(".house-cook")).toContainText("80 W");
      // Všechny výkony na stránce ve W, žádný kW: jen kWh u energií.
      expect(await detail.innerText()).not.toMatch(/kW(?!h)/);
      await expect(detail.locator(".house-cook .house-idle")).toHaveCount(0);
      // The icons of the rows take the colour of the secondary text, never black (dark mode).
      const iconColors = await detail.locator("ha-icon.house-icon").evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
      for (const color of iconColors) expect(color).toBe("rgb(152, 152, 159)");
      // The group has the trend too (its appliances stacked, a legend names them).
      await expect(detail.locator(".house-micro-legend span")).toHaveCount(7);
      // Nine colours of the palette: the seven appliances of the group each have their own.
      expect(new Set(await detail.locator(".house-micro-legend i").evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor))).size).toBe(7);
      // Sdílené s Baterií a Sluncem: the track of the control of the detail is visible in the dark mode, the unit stays "kWh" in the caption.
      expect(await detail.locator("hdk-segmented").first().evaluate((el) => getComputedStyle(el).getPropertyValue("--hdk-track").trim())).toBe("#2c2c2e");
      await detail.getByRole("radio", { name: "Historie" }).click();
      await expect(detail.locator(".bat-chart")).toBeVisible();
      // 1 den is today from midnight: the axis 0 to 24 by 3 hours; until a bar is picked there is no cursor and the panel reads the whole day,
      // the parts from the largest energy (the "Top dnes").
      await expect(detail.locator(".bat-chart line.cursor")).toHaveCount(0);
      await expect(detail.locator(".house-panel-head")).toContainText("Dnes");
      await expect(detail.locator(".house-panel-head")).toContainText("Celkem");
      // The unit of the caption is "kWh", not "KWH".
      expect(await detail.locator(".bat-cap .unit").first().evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
      const whole = await detail.locator(".house-panel-row b").allInnerTexts();
      const kwh = whole.slice(0, -1).map((text) => Number(text.replace(/\s?kWh/, "").replace(",", ".").replace(/\s/g, "")));
      expect([...kwh].sort((a, b) => b - a)).toEqual(kwh);
      expect((await detail.locator(".bat-axis.ticks span").allInnerTexts()).filter(Boolean)).toEqual(["03", "06", "09", "12", "15", "18", "21"]);
      await detail.getByRole("radio", { name: "7 dní" }).click();
      await expect(detail.locator(".bat-chart line.cursor")).toHaveCount(0);
      // A click lands on the bar it touches, not on its neighbour (the bars start to the right of the labels of the axis).
      const centres = await detail.locator(".bat-chart svg rect[style]").evaluateAll((els) => [...new Set(els.map((el) => Number(el.getAttribute("x")) + Number(el.getAttribute("width")) / 2))].sort((a, b) => a - b));
      expect(centres.length).toBe(7);
      // From the keyboard: from the reading of the whole period the first arrow picks the last bar (not the one before it), Enter goes back.
      await detail.locator(".bat-chart input[type=range]").focus();
      await page.keyboard.press("ArrowLeft");
      expect(Math.abs(Number(await detail.locator(".bat-chart line.cursor").getAttribute("x1")) - centres[centres.length - 1])).toBeLessThan(1);
      await page.keyboard.press("Enter");
      await expect(detail.locator(".bat-chart line.cursor")).toHaveCount(0);
      const box = (await detail.locator(".bat-chart").boundingBox())!;
      const viewWidth = await detail.locator(".bat-chart svg").evaluate((el) => (el as SVGSVGElement).viewBox.baseVal.width);
      for (const index of [1, 3, centres.length - 2]) {
        await page.mouse.click(box.x + (centres[index] / viewWidth) * box.width, box.y + box.height / 2);
        const cursor = Number(await detail.locator(".bat-chart line.cursor").getAttribute("x1"));
        expect(Math.abs(cursor - centres[index]), `sloupec ${index}`).toBeLessThan(1);
      }
      // A second tap on the picked bar goes back to the reading of the whole period; the core of the picked bar is another tap.
      const last = centres.length - 2;
      await page.mouse.click(box.x + (centres[last] / viewWidth) * box.width, box.y + box.height / 2);
      await expect(detail.locator(".bat-chart line.cursor")).toHaveCount(0);
      await expect(detail.locator(".house-panel-head")).toContainText("7 dní");
      await page.mouse.click(box.x + (centres[last] / viewWidth) * box.width, box.y + box.height / 2);
      await expect(detail.locator(".bat-chart line.cursor")).toHaveCount(1);
      // The reading: the moment, the total and every part with its colour; no more cryptic line above the chart.
      await expect(detail.locator(".house-panel-head")).toContainText("Celkem");
      await expect(detail.locator(".house-panel-row")).not.toHaveCount(0);
      await expect(detail.locator(".bat-read")).toHaveCount(0);
      // Groups are in the chart too: the group Kuchyně is a row of the reading.
      await expect(detail.locator(".house-panel-row").filter({ hasText: "Kuchyně" })).toHaveCount(1);
      await detail.getByRole("radio", { name: "30 dní" }).click();
      await expect(detail.locator(".bat-chart")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Detail domu" })).toHaveCount(0);
    });
    await test.step("Dnes je jedno číslo: Celkem v panelu Historie 1 den je Dnes spotřebováno z popupu; tlačítko Detail bez okraje prohlížeče", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
      // Dnes z popupu musí být nad součtem spotřebičů z hodinových statistik (Celkem je aspoň součet částí). Ten
      // s denní dobou roste (večer přes 80 kWh), proto vysoká výroba dnes, aby test nezávisel na hodině spuštění.
      await update(page, { "sensor.energie_fve_dnes": "400" });
      await page.locator('.tile[data-tile="house"]').click();
      const pop = popup(page, "Dům");
      const today = pop.locator(".pop-row b");
      await expect.poll(async () => (await today.innerText()).trim()).toMatch(/^\d/);
      const popupToday = (await today.innerText()).replace(/\s+/g, " ").trim();
      expect(await pop.locator(".bat-open").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
      await pop.getByRole("button", { name: /Detail domu/ }).click();
      const detail = page.getByRole("dialog", { name: "Detail domu" });
      await detail.getByRole("radio", { name: "Historie" }).click();
      // The last range is remembered by the card: ask for 1 den explicitly.
      await detail.getByRole("radio", { name: "1 den" }).click();
      await expect(detail.locator(".house-panel-head")).toContainText("Dnes");
      expect((await detail.locator(".house-panel-head b").innerText()).replace(/\s+/g, " ").replace("Celkem", "").trim()).toBe(popupToday);
    });
    await test.step("paleta devíti barev: devět různých barev, každá aspoň 3 : 1 na kartě v tmavém i světlém režimu; stopa segmentů v detailu ve světlém režimu #e3e3e8", async () => {
      const config = example();
      for (const theme of ["dark", "light"] as const) {
        await open(page, "full", 393, 852, theme, "cs", "&appliances=1");
        const groups = structuredClone(config.house.groups);
        groups[0].appliances.push({ name: "Osmý", power: "sensor.kuchyne_osmy", energy: "sensor.kuchyne_osmy_energie" }, { name: "Devátý", power: "sensor.kuchyne_devaty", energy: "sensor.kuchyne_devaty_energie" });
        await reconfigure(page, { house: { ...config.house, groups } });
        await page.locator('.tile[data-tile="house"]').click();
        await page.getByRole("button", { name: /Detail domu/ }).click();
        const detail = page.getByRole("dialog", { name: "Detail domu" });
        await detail.getByRole("button", { name: /Kuchyně/ }).click();
        const colors = await detail.locator(".house-micro-legend i").evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
        expect(new Set(colors).size, theme).toBe(9);
        const card = theme === "dark" ? [28, 28, 30] : [255, 255, 255];
        const lum = (rgb: number[]) => {
          const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        for (const color of colors) {
          const rgb = color.match(/\d+/g)!.slice(0, 3).map(Number);
          const [hi, lo] = [lum(rgb), lum(card)].sort((a, b) => b - a);
          expect((hi + 0.05) / (lo + 0.05), `${theme} ${color}`).toBeGreaterThanOrEqual(3);
        }
        const track = await detail.locator("hdk-segmented").first().evaluate((el) => getComputedStyle(el).getPropertyValue("--hdk-track").trim());
        expect(track).toBe(theme === "dark" ? "#2c2c2e" : "#e3e3e8");
      }
    });
    await test.step("tabulka skupiny: výkon od tisíce wattů nevjede do sloupce energie a čísla jsou zarovnaná vpravo (telefon)", async () => {
      for (const width of [393, 320]) {
        await open(page, "full", width, 852, "dark", "cs", "&appliances=1");
        await update(page, { "sensor.kuchyne_trouba": "12345", "sensor.kuchyne_lednice": "72" });
        await page.locator('.tile[data-tile="house"]').click();
        await page.getByRole("button", { name: /Detail domu/ }).click();
        const detail = page.getByRole("dialog", { name: "Detail domu" });
        await detail.getByRole("button", { name: /Kuchyně/ }).click();
        const cells = detail.locator(".house-cook b");
        const boxes = await cells.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { right: r.right, left: r.left, width: r.width, scroll: el.scrollWidth, client: el.clientWidth }; }));
        const watts = boxes.filter((_, i) => i % 2 === 0);
        const energy = boxes.filter((_, i) => i % 2 === 1);
        expect(watts.length, String(width)).toBe(7);
        for (const box of boxes) expect(box.scroll, "text se vejde do buňky").toBeLessThanOrEqual(box.client + 1);
        expect(new Set(watts.map((b) => Math.round(b.right))).size, `${width}: výkony končí na jedné hraně`).toBe(1);
        expect(new Set(energy.map((b) => Math.round(b.right))).size, `${width}: energie končí na jedné hraně`).toBe(1);
        expect(watts[0].right, `${width}: výkon nevjíždí do energie`).toBeLessThanOrEqual(energy[0].left);
      }
    });
    await test.step("graf Historie ukazuje jen data, která existují, jako baterie: člen bez dat se do součtu skupiny nezapočítá, nic se nedopočítává", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
      const config = example();
      const groups = structuredClone(config.house.groups);
      groups[0].appliances.push({ name: "Neznámý", power: "sensor.kuchyne_neznamy" });
      await reconfigure(page, { house: { ...config.house, groups } });
      await page.locator('.tile[data-tile="house"]').click();
      await page.getByRole("button", { name: /Detail domu/ }).click();
      const detail = page.getByRole("dialog", { name: "Detail domu" });
      await detail.getByRole("radio", { name: "Historie" }).click();
      // 30 days: the days before are settled whatever the hour of the test is.
      await detail.getByRole("radio", { name: "30 dní" }).click();
      // The group keeps its sum of the appliances that have data, nothing is "––", the one without data is left out.
      await expect(detail.locator(".house-panel-row").filter({ hasText: "Kuchyně" })).toContainText("kWh");
      await expect(detail.locator(".house-panel-row").filter({ hasText: "Kuchyně" })).not.toContainText("––");
      await expect(detail.locator(".house-panel-row").filter({ hasText: "Ostatní" })).not.toContainText("––");
      // The row of the group in the detail of today keeps the rule: the sum counts only when every appliance is known.
      await detail.getByRole("radio", { name: "Dnes" }).click();
      await expect(detail.getByRole("button", { name: /Kuchyně/ })).toContainText("––");
    });
    await test.step("upozornění „Trouba běží už N“ (2 h): jen s pomocným senzorem a klíčem warn_after, doba z historie (restart není začátek), v en a sv přeložené", async () => {
      await open(page, "full", 393, 852, "dark", "cs", "&appliances=1");
      // The example: the oven warns after 120 minutes and has run for 55: no alert.
      await expect(page.locator(".alert").filter({ hasText: "Trouba" })).toHaveCount(0);
      const config = example();
      const groups = structuredClone(config.house.groups);
      groups[0].appliances.find((member: { name: { cs: string } }) => member.name.cs === "Trouba").warn_after = 30;
      await reconfigure(page, { house: { ...config.house, groups } });
      // 55 minutes from the recorder (the restart of Home Assistant 30 minutes ago is no start), not the 12 minutes of the last change of the helper.
      const alert = page.locator(".alert").filter({ hasText: "Trouba" });
      await expect(alert).toContainText("Běží už 55 min");
      await expect(alert.locator(".row-title")).toHaveText("Trouba");
      for (const [lang, text] of [["en", "Running for 55 min"], ["sv", "Har varit på i 55 min"]]) {
        await open(page, "full", 393, 852, "dark", lang, "&appliances=1");
        await reconfigure(page, { house: { ...config.house, groups } });
        await expect(page.locator(".alert").filter({ hasText: text })).toHaveCount(1);
      }
    });
    await test.step("názvy skupin se překládají podle jazyka karty", async () => {
      for (const [lang, name] of [["en", "Kitchen"], ["sv", "Kök"]]) {
        await open(page, "full", 393, 852, "dark", lang, "&appliances=1");
        await page.locator('.tile[data-tile="house"]').click();
        await page.locator(".house-pop .bat-open").click();
        await expect(page.locator(".house-detail").getByRole("button", { name: new RegExp(name) })).toBeVisible();
        // the name of an appliance by language: the device is found by any of the names
        if (lang === "en") await expect(page.locator(".house-detail").getByRole("button", { name: /Washing machine/ })).toBeVisible();
      }
    });
    await test.step("bez štítků nic nespadne: popup má jen hlavičku, Dnes a Detail", async () => {
      await open(page, "full");
      await page.locator('.tile[data-tile="house"]').click();
      const pop = popup(page, "Dům");
      await expect(pop).toBeVisible();
      await expect(pop.locator(".pop-row")).toHaveCount(1);
    });
  });
});


// ------------------------------------------------------------------ alerts

test.describe("upozornění (CURRENT_SPEC.md, Upozornění)", () => {
  test("upozornění: zablokované nabíjení a Boost bojleru jsou varování, Boost wallboxu ne", async ({ page }) => {
    test.setTimeout(60000);
    await test.step("baterie na rezervě a dům na síti upozornění nejsou; auto čeká bez upozornění (důvod je ve stavu); zablokované nabíjení je varování", async () => {
      await open(page, "full");
      await expect(page.locator(".alerts")).toHaveCount(0);
      await update(page, { "sensor.goodwe_battery_state_of_charge": "12" });
      await expect(page.locator(".alerts")).toHaveCount(0);
      await update(page, { "sensor.goodwe_pv_power": "900" });
      await expect(page.locator(".alerts")).toHaveCount(0);
      await update(page, { "switch.wallbox_1_block_charging": "on" });
      expect(await alertTitles(page)).toEqual(["Nabíjení auta je zablokované"]);
      await expect(page.locator(".alert.warn")).toHaveCount(1);
      // The same heading as in Klima and Dům, with the count of what waits for the user.
      await expect(page.locator(".alerts .group-label")).toHaveText("Potřebuje tebe · 1");
    });
    await test.step("blokaci drží automatika (bezpečné ukončení nabíjení): žádné varování ani info", async () => {
      await update(page, { "input_boolean.nabijeni_blokace_automatikou": "on" });
      await expect(page.locator(".alerts")).toHaveCount(0);
      await update(page, { "input_boolean.nabijeni_blokace_automatikou": "off" });
      expect(await alertTitles(page)).toEqual(["Nabíjení auta je zablokované"]);
    });
    await test.step("Boost bojleru je varování (s plynovým zásobníkem „nemá smysl“); Boost wallboxu upozornění není", async () => {
      await open(page, "grid");
      expect(await alertTitles(page)).toEqual(["Boost bojleru je zapnutý"]);
      await expect(page.locator(".alert.warn")).toContainText("nemá smysl");
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": { state: "off", attributes: { temperature: 38 } } });
      await expect(page.locator(".alert.warn")).toContainText("Bojler smí topit");
    });
  });


});

// ------------------------------------------------------------------ panels

test.describe("karty auto a teplá voda (CURRENT_SPEC.md, Auto, Wallbox, Bojler, Zásobník, Mísení vody)", () => {
  test("karta auta: nabíjení, večer, boost ze sítě a měřič", async ({ page }) => {
    test.setTimeout(120000);
    await test.step("auto nabíjí ze slunce: stav, odkud auto nabíjí, řádek Wallbox, stáří dat", async () => {
      await open(page, "day");
      await expect(stateLine(page, 1)).toHaveText("Nabíjí ze slunce");
      await expect(page.locator(".soc")).toContainText("62");
      await expect(page.locator(".range")).toContainText("95 km");
      await expect(page.locator(".mix-head")).toContainText("Odkud auto nabíjí");
      await expect(page.locator(".mix-legend")).toContainText("Slunce100 %");
      // The power only once, at „Odkud auto nabíjí“.
      await expect(page.locator(".row-btn .row-sub")).toContainText("nabíjí");
      await expect(page.locator(".row-btn .row-sub")).not.toContainText("kW");
      // The age of the car data under the power.
      await expect(page.locator(".row-sub.wrap")).toContainText("data auta právě teď");
      await expect(page.locator(".car-art img")).toHaveAttribute("src", /^data:image\/svg/);
      // Without the name of the mode.
      await expect(page.locator(".mode-sub .shown")).toHaveText("jen z přebytku");
      await expect(page.locator(".mode-sub")).not.toHaveClass(/warn/);
    });
    await test.step("večer: auto připojené, nenabíjí; bez „Odkud auto nabíjí“; odpojené", async () => {
      await open(page, "full");
      // In Přetoky the state says why (H7): in the evening there is no sun.
      await expect(stateLine(page, 1)).toHaveText("Připojeno · bez slunce");
      await expect(page.locator(".mix")).toHaveCount(0);
      await expect(page.locator(".row-btn .row-sub")).toHaveText("nenabíjí · data auta právě teď");
      await expect(stateLine(page, 2)).toHaveText("Bez ohřevu");
      await update(page, { "sensor.wallbox_charge_status": "Disconnected" });
      await expect(stateLine(page, 1)).toHaveText("Odpojeno");
      await expect(page.locator(".row-btn .row-sub")).toHaveCount(0); // řádek Wallbox se s odpojeným autem schová
      await expect(page.getByText("Zablokovat nabíjení")).toHaveCount(0);
    });
    await test.step("boost ze sítě: „Nabíjí ze sítě · Boost“ a „Bojler ohřívá ze sítě“; u Boostu auta barva zdroje (síť), ne oranžová", async () => {
      await open(page, "grid");
      await expect(stateLine(page, 1)).toHaveText("Nabíjí ze sítě · Boost");
      await expect(stateLine(page, 2)).toHaveText("Bojler ohřívá ze sítě · Boost");
      expect(await stateLine(page, 1).evaluate((el) => (el as HTMLElement).style.getPropertyValue("--sc"))).toBe("var(--ed-grid)");
      expect(await page.locator(".mix-bar > div").evaluateAll((bars) => bars.map((bar) => (bar as HTMLElement).style.background))).toEqual(["var(--ed-grid)"]);
      await expect(page.locator(".mix-legend")).toContainText("Síť100 %");
      await expect(page.locator(".mode-sub .shown")).toHaveText("i ze sítě a z baterie");
      // Boost: the description grey, an orange „Boost“ in the state.
      await expect(stateLine(page, 1).locator(".boost-mark")).toHaveText("Boost");
      // Teplá voda the same, also without heating (one indicator in both panels).
      await update(page, { "switch.tuv_boost": "on", "sensor.tuv_power_total": "0" });
      await expect(page.locator('section[aria-labelledby="h-water"] .state .boost-mark')).toHaveText("Boost");
    });
    await test.step("měřič nabití auta: limit jen pod 100 %, popisek čtečky", async () => {
      await open(page, "day");
      await expect(page.locator(".meter")).toHaveAttribute("aria-label", "Nabití auta 62 %");
      // Deset bloků po 10 % s mezerou 2 px; 62 % = šest plných a sedmý z 20 %.
      expect(await page.locator(".meter > span > i").evaluateAll((bars) => bars.map((bar) => (bar as HTMLElement).style.width))).toEqual(["100%", "100%", "100%", "100%", "100%", "100%", "20%", "0%", "0%", "0%"]);
      expect(await page.locator(".meter").evaluate((el) => getComputedStyle(el).columnGap)).toBe("2px");
      await update(page, { "input_select.nabijeni_auta_rezim": "Auto", "input_number.nabijeni_auta_cil_auto": "80.0" });
      await expect(page.locator(".meter")).toHaveAttribute("aria-label", "Nabití auta 62 %, cíl 80 %");
      await update(page, { "input_select.nabijeni_auta_rezim": "Boost" });
      await expect(page.locator(".meter")).toHaveAttribute("aria-label", "Nabití auta 62 %");
    });
  });

  test("režim Auto: stínový provoz, Nabít do s odhadem, důvod čekání a konce (CURRENT_SPEC.md, Důvod ve stavové větě a scénáře nabíjení)", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("stínový provoz: volba Auto se nenabízí, dokud není zvolená", async () => {
      await open(page, "full");
      await expect(page.locator("hdk-segmented").first().getByRole("radio")).toHaveText(["Přetoky", "Auto", "Boost"]);
      await update(page, { "input_boolean.nabijeni_auta_stin": "on" });
      await expect(page.locator("hdk-segmented").first().getByRole("radio")).toHaveText(["Přetoky", "Boost"]);
      await update(page, { "input_select.nabijeni_auta_rezim": "Auto" });
      await expect(page.locator("hdk-segmented").first().getByRole("radio")).toHaveText(["Přetoky", "Auto", "Boost"]);
    });
    await test.step("Nastavení nabíjení: jeden řádek ve všech režimech (v Přetokách jen rozjezd), posuvníky po rozbalení; pod nabitím cíl a čas jen při nabíjení", async () => {
      await open(page, "full");
      // In Přetoky only the start of the AZ Router from the surplus, in total kW: 1100 W per phase = 3,3 kW.
      await expect(page.locator(".charge-settings .rowbtn-value")).toHaveText("rozjezd 3,3 kW");
      await page.locator(".charge-settings .rowbtn").click();
      const start = page.locator('hdk-slider[label="Přetok, od kterého AZ Router rozjede nabíjení"]');
      await expect(start).toBeVisible();
      // Range 1,2–4,2 kW.
      expect(await start.locator("input").evaluate((input: HTMLInputElement) => [input.min, input.max])).toEqual(["1.2", "4.2"]);
      await start.locator("input").evaluate((input: HTMLInputElement) => {
        input.value = "2.7";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(await calls(page)).toEqual([{ domain: "number", service: "set_value", data: { entity_id: "number.wallbox_6_4_trigger_on_power", value: 900 } }]);
      await page.locator(".charge-settings .rowbtn").click();
      await page.evaluate(() => { (window as unknown as { __test: { calls: unknown[] } }).__test.calls.length = 0; });
      await expect(page.locator(".eta")).toHaveText("");
      await update(page, { "input_select.nabijeni_auta_rezim": "Auto", "sensor.vin_stav_nabiti_predikce_integrace": "50.2", "sensor.vin_vyuzitelne_energie_z_vysokonapetove_baterie_plne_nabita_predpokladana": "36.7" });
      await expect(page.locator(".charge-settings .rowbtn-value")).toHaveText("do 75 %");
      // Waiting: the target without a time (a time would contradict the reason in the state).
      await expect(page.locator(".eta")).toHaveText("→ cíl 75 %");
      const slider = page.locator('hdk-slider[label="Nabít auto do"]');
      await expect(slider).toBeHidden();
      await page.locator(".charge-settings .rowbtn").click();
      await expect(slider).toBeVisible();
      await expect(page.locator(".field-value").filter({ hasText: "%" })).toHaveText("75 %");
      await slider.locator("input").evaluate((input: HTMLInputElement) => {
        input.value = "80";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(await calls(page)).toEqual([{ domain: "input_number", service: "set_value", data: { entity_id: "input_number.nabijeni_auta_cil_auto", value: 80 } }]);
      await update(page, { "input_select.nabijeni_auta_rezim": "Boost", "switch.wallbox_boost": "on" });
      await expect(page.locator(".field-value").filter({ hasText: "%" })).toHaveText("100 %");
      await expect(page.locator('hdk-slider[label="Nabíjecí výkon wallboxu"]')).toBeVisible();
      await expect(page.locator(".charge-settings .rowbtn-value")).toHaveText("výkon 4,2 kW · do 100 %");
      // Charging: the time at the measured power, (100 − 50,2) % × 36,7 kWh ÷ 4,1 kW = 4,46 h → 4 h 30 min.
      await update(page, { "sensor.wallbox_charge_status": "Charging", "sensor.wallbox_total_power": "4100", "sensor.goodwe_house_consumption": "4600" });
      await expect(page.locator(".eta")).toHaveText("→ cíl plno za asi 4 h 30 min");
      await update(page, { "input_number.nabijeni_auta_cil_boost": "50.0" });
      await expect(page.locator(".eta")).toHaveText("nabito do cíle");
    });
    await test.step("krok pravidla ve stavové větě připojeného auta; nabíjení domem končí šedým Auto, ne oranžovým Boost", async () => {
      await open(page, "full");
      await update(page, { "input_select.nabijeni_auta_rezim": "Auto", "sensor.nabijeni_auta_krok": "ceka_slunce" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · čeká na slunce");
      await update(page, { "sensor.nabijeni_auta_krok": "dnes_hotovo" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · dnes už 2 pokusy, znovu zítra nebo po připojení");
      await update(page, { "sensor.nabijeni_auta_krok": "start", "input_boolean.nabijeni_auta_stin": "on" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · dům by teď zapnul, zatím jen zkouška");
      await update(page, { "sensor.nabijeni_auta_krok": "dnes_hotovo" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · dům zatím jen zkouší, nenabíjí");
      await update(page, { "sensor.nabijeni_auta_krok": "start" });
      await update(page, { "input_boolean.nabijeni_auta_stin": "off" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · dům zapíná nabíjení");
      await update(page, { "sensor.nabijeni_auta_krok": "konci" });
      await expect(stateLine(page, 1)).toHaveText("Končí nabíjení");
      await update(page, {
        "sensor.nabijeni_auta_krok": "nabiji", "switch.wallbox_boost": "on", "sensor.wallbox_charge_status": "Charging",
        "sensor.wallbox_total_power": "4100", "sensor.goodwe_pv_power": "6000", "sensor.goodwe_house_consumption": "4600",
      });
      await expect(stateLine(page, 1)).toContainText("· Auto");
      await expect(page.locator(".car-panel .state .auto-mark")).toHaveText("Auto");
      await expect(page.locator(".car-panel .state .boost-mark")).toHaveCount(0);
    });
    await test.step("proč a kdy dnes skončilo nabíjení domem: v řádku Wallbox, včerejší ne", async () => {
      await open(page, "full");
      // 14:20 in the time zone of the browser (the card shows the time of the profile, Playwright has its own zone).
      const [today, yesterday] = await page.evaluate(() => {
        const at = new Date();
        at.setHours(14, 20, 0, 0);
        return [at.toISOString(), new Date(at.getTime() - 86400000).toISOString()];
      });
      await update(page, { "sensor.nabijeni_auta_krok": { state: "ceka_slunce", attributes: { posledni_konec: `odmitlo|${today}` } } });
      await expect(page.locator(".row-btn .row-sub")).toContainText("skončilo 14:20 · auto přestalo brát");
      await update(page, { "sensor.nabijeni_auta_krok": { state: "ceka_slunce", attributes: { posledni_konec: `odmitlo|${yesterday}` } } });
      await expect(page.locator(".row-btn .row-sub")).not.toContainText("skončilo");
    });
  });

  test("Co se děje s autem: (i) u nadpisu, poslední konec Boostu s důvodem, co dál; barva zvoleného segmentu (CURRENT_SPEC.md, Auto)", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("Boost do 75 % skončil podle odhadu integrace, auto teď hlásí 70 %: list to řekne", async () => {
      await open(page, "full");
      const end = await page.evaluate(() => { const at = new Date(); at.setHours(9, 40, 0, 0); return at.toISOString(); });
      await update(page, {
        "input_select.nabijeni_auta_rezim": "Přetoky", "input_number.nabijeni_auta_cil_boost": "75.0", "sensor.vin_stav_nabiti_predikce_integrace": "70",
        "sensor.nabijeni_auta_krok": { state: "vypnuto", attributes: { posledni_konec: `cil|${end}|75.2|3.7` } },
      });
      await expect(page.locator(".row-btn .row-sub")).toContainText("skončilo 09:40 · auto na cíli");
      await page.getByRole("button", { name: /BMW i3, Co se děje s autem/ }).click();
      const sheet = page.locator("hdk-sheet .car-info");
      await expect(sheet).toContainText("Boost skončil 09:40: auto na cíli");
      await expect(sheet).toContainText("auto 75 % · dodáno 3,7 kWh");
      await expect(sheet).toContainText("Při konci bylo podle energie 75 %, auto teď hlásí 70 %.");
      await expect(sheet).toContainText("Nejdřív se nabije baterie domu; pak se auto rozjede, až bude přetok aspoň 3,3 kW. Přetoky nemají cíl.");
      await page.keyboard.press("Escape");
      await expect(page.locator("hdk-sheet")).toHaveCount(0);
    });
    await test.step("časová osa dne: Boost, konec s důvodem a nabitím, teď a dál; spojené změny v jednom řádku", async () => {
      await open(page, "full");
      // @ts-expect-error test hook
      await page.evaluate(() => (window.__test.carDay = true));
      await update(page, { "input_select.nabijeni_auta_rezim": "Přetoky", "sensor.vin_stav_nabiti_predikce_integrace": "78" });
      await page.getByRole("button", { name: /BMW i3, Co se děje s autem/ }).click();
      const rows = page.locator("hdk-sheet .timeline > li");
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(0)).toContainText("09:38");
      await expect(rows.nth(0)).toContainText("Boost zapnutý do 75 %");
      await expect(rows.nth(0)).toContainText("začalo nabíjet · auto 70 %");
      await expect(rows.nth(0)).not.toContainText("režim Boost");
      await expect(rows.nth(1)).toContainText("10:34");
      await expect(rows.nth(1)).toContainText("Boost skončil: auto na cíli");
      await expect(rows.nth(1)).toContainText("režim Přetoky · přestalo nabíjet · auto 80 % · dodáno 3,7 kWh");
      await expect(rows.nth(2)).toContainText("Připojeno");
      // The house battery is not full: the AZ Router starts only after it (now and next do not contradict).
      await expect(rows.nth(3)).toContainText("Nejdřív se nabije baterie domu; pak se auto rozjede, až bude přetok aspoň 3,3 kW.");
      const request = await page.evaluate(() => (window as unknown as { __test: { requests: Array<{ type: string; entity_ids: string[] }> } }).__test.requests.filter((r) => r.type === "history/history_during_period").at(-1));
      expect(request?.entity_ids).toEqual(expect.arrayContaining(["switch.wallbox_boost", "input_select.nabijeni_auta_rezim", "sensor.wallbox_charge_status", "input_text.nabijeni_auta_posledni_konec"]));
    });
    await test.step("ruční Boost do 75 %: co dál; Boost do 100 %: dokud auto bere", async () => {
      await open(page, "full");
      await update(page, { "input_select.nabijeni_auta_rezim": "Boost", "switch.wallbox_boost": "on", "input_number.nabijeni_auta_cil_boost": "75.0" });
      await page.getByRole("button", { name: /BMW i3, Co se děje s autem/ }).click();
      await expect(page.locator("hdk-sheet .car-info")).toContainText("Boost skončí, až auto dosáhne 75 % (počítáno z energie z wallboxu; hlásí-li pak auto míň, dobije se znovu)");
      await expect(page.locator("hdk-sheet .car-info")).toContainText("Dnes se s nabíjením nic nestalo.");
      await update(page, { "input_number.nabijeni_auta_cil_boost": "100.0" });
      await expect(page.locator("hdk-sheet .car-info")).toContainText("Boost skončí, až auto přestane brát. Pak se vrátí předchozí režim, po odpojení auta Auto.");
    });
    await test.step("topení v autě ze sítě nad cílem Auto: dál není „nic“, konec přijde s topením", async () => {
      await open(page, "full");
      const step = (state: string, topeni_boost: boolean) => update(page, { "input_select.nabijeni_auta_rezim": "Auto", "input_number.nabijeni_auta_cil_auto": "75.0",
        "sensor.nabijeni_auta_krok": { state, attributes: { posledni_konec: "", zimni_boost: topeni_boost, topeni_boost } } });
      await update(page, { "sensor.vin_stav_nabiti_predikce_integrace": "90", "sensor.wallbox_charge_status": "Charging", "switch.wallbox_boost": "on" });
      await step("nabiji", true);
      await page.getByRole("button", { name: /BMW i3, Co se děje s autem/ }).click();
      const info = page.locator("hdk-sheet .car-info");
      await expect(info).toContainText("Auto je na cíli, topí se v něm ze sítě. Dům nabíjení ukončí, až topení v autě skončí.");
      await update(page, { "sensor.wallbox_charge_status": "Waiting", "switch.wallbox_boost": "off" });
      await step("auto_nabite", false);
      await expect(info).toContainText("Nic, auto je nabité do cíle.");
    });
    await test.step("Boost domu: mimo zimu končí i na dně baterie a bez slunce, zimní ne; čekání na rezervu", async () => {
      await open(page, "full");
      const step = (state: string, zimni_boost: boolean) => update(page, { "input_select.nabijeni_auta_rezim": "Auto", "sensor.nabijeni_auta_krok": { state, attributes: { posledni_konec: "", zimni_boost } } });
      await update(page, { "sensor.vin_stav_nabiti_predikce_integrace": "50", "sensor.wallbox_charge_status": "Charging", "switch.wallbox_boost": "on" });
      await step("nabiji", false);
      await page.getByRole("button", { name: /BMW i3, Co se děje s autem/ }).click();
      const info = page.locator("hdk-sheet .car-info");
      await expect(info).toContainText("při poklesu baterie domu na dno, nebo když slunce nestačí");
      await step("nabiji", true);
      await expect(info).toContainText("nebo když auto přestane brát. V zimě kvůli baterii domu ani slunci nekončí.");
      await expect(info).not.toContainText("na dno");
      await update(page, { "sensor.wallbox_charge_status": "Waiting", "switch.wallbox_boost": "off" });
      await step("ceka_rezervu", false);
      await expect(info).toContainText("Dům zapne nabíjení sám, až bude baterie domu na rezervě, nejpozději v nastavený čas.");
    });
    await test.step("zvolený segment: tmavě šedý #636366 s bílým popiskem, světle bílý s černým", async () => {
      const colors = async () => page.evaluate(() => {
        const seg = document.querySelector("ha-energie-dashboard")!.shadowRoot!.querySelector("hdk-segmented")!.shadowRoot!;
        return [getComputedStyle(seg.querySelector(".thumb")!).backgroundColor, getComputedStyle(seg.querySelector('button[aria-checked="true"]')!).color];
      });
      await open(page, "full");
      expect(await colors()).toEqual(["rgb(99, 99, 102)", "rgb(255, 255, 255)"]);
      await open(page, "full", 393, 852, "light");
      expect(await colors()).toEqual(["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
    });
  });

  test("důvody ve stavové větě: auto v Přetokách, Teplá voda a Elektřina při přetoku do sítě (CURRENT_SPEC.md, Důvod ve stavové větě a scénáře nabíjení)", async ({ page }) => {
    test.setTimeout(90000);
    /** A window of the AZ Router around now (inside) or two hours ahead (outside), in the time zone of the browser. */
    const window = (inside: boolean) =>
      page.evaluate((within) => {
        const pad = (n: number) => String(n).padStart(2, "0");
        const at = new Date();
        const from = new Date(at.getTime() + (within ? -3600000 : 7200000));
        const to = new Date(at.getTime() + (within ? 3600000 : 10800000));
        const text = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
        const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        return { start: text(from), end: text(to), shown: `${clock(from)}–${clock(to)}` };
      }, inside);
    await test.step("auto v Přetokách: blokace, přetoky zablokované, okno, voda, baterie, málo přetoku, bez slunce; v pořadí", async () => {
      await open(page, "day");
      // Noon, the car connected and waiting: the sun charges the battery.
      const waiting = { "sensor.wallbox_charge_status": "Waiting", "sensor.wallbox_total_power": "0", "sensor.goodwe_house_consumption": "1700", "sensor.tuv_power_total": "0" };
      await update(page, { ...waiting, "sensor.goodwe_battery_power": "-4500", "sensor.goodwe_meter_active_power_total": "0" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · slunce nabíjí baterii");
      await update(page, { "sensor.tuv_power_total": "1200", "sensor.goodwe_house_consumption": "2900", "sensor.goodwe_battery_power": "-3300" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · přetok ohřívá vodu");
      await update(page, { "sensor.tuv_power_total": "0", "sensor.goodwe_house_consumption": "6500", "sensor.goodwe_battery_power": "0", "sensor.goodwe_meter_active_power_total": "300" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · málo přetoku");
      const outside = await window(false);
      await update(page, { "switch.wallbox_6_1_allow_solar_charging_only_in_time_window": "on", "time.wallbox_6_2_start_time": outside.start, "time.wallbox_6_3_stop_time": outside.end });
      await expect(stateLine(page, 1)).toHaveText(`Připojeno · mimo okno ${outside.shown}`);
      const inside = await window(true);
      await update(page, { "time.wallbox_6_2_start_time": inside.start, "time.wallbox_6_3_stop_time": inside.end });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · málo přetoku");
      await update(page, { "switch.wallbox_3_block_solar_charging": "on" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · přetoky zablokované");
      await update(page, { "switch.wallbox_1_block_charging": "on" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · nabíjení zablokované");
      // The block the automation holds is the safe end, not a reason of the user: „Končí nabíjení“ (dashboard-critic 16. 11.).
      await update(page, { "input_boolean.nabijeni_blokace_automatikou": "on" });
      await expect(stateLine(page, 1)).toHaveText("Končí nabíjení");
      // In Boost no reason of Přetoky, only the mark.
      await update(page, { "input_select.nabijeni_auta_rezim": "Boost", "switch.wallbox_boost": "on", "switch.wallbox_1_block_charging": "off", "input_boolean.nabijeni_blokace_automatikou": "off" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno, nenabíjí · Boost");
      // After wallbox.boost_grace (120 s) the car that does not take the Boost says so („klikám a nejde to“).
      await update(page, { "switch.wallbox_boost": { state: "on", last_changed: new Date(Date.now() - 300000).toISOString() } });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · auto nebere · Boost");
      // The safe end blocks charging in every mode: „Končí nabíjení“, not a reason of Přetoky.
      await update(page, { "input_select.nabijeni_auta_rezim": "Přetoky", "switch.wallbox_boost": "off", "switch.wallbox_1_block_charging": "on", "input_boolean.nabijeni_blokace_automatikou": "on" });
      await expect(stateLine(page, 1)).toHaveText("Končí nabíjení");
    });
    await test.step("auto v Přetokách: přetok do sítě stačí na rozjezd a auto nebere; Boost bojleru není přetok pro vodu", async () => {
      await open(page, "day");
      await update(page, { "sensor.wallbox_charge_status": "Waiting", "sensor.wallbox_total_power": "0", "sensor.tuv_power_total": "0", "sensor.goodwe_battery_power": "0", "sensor.goodwe_house_consumption": "1800", "sensor.goodwe_meter_active_power_total": "5000" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · auto nebere");
      await update(page, { "sensor.tuv_power_total": "4000", "switch.tuv_boost": "on", "sensor.goodwe_house_consumption": "5800", "sensor.goodwe_meter_active_power_total": "1000" });
      await expect(stateLine(page, 1)).toHaveText("Připojeno · málo přetoku");
    });
    await test.step("Teplá voda a Elektřina při přetoku do sítě: nahřáto, přetoky zablokované, okno; baterie plná, režim střídače", async () => {
      await open(page, "day");
      // Full battery, the surplus to the grid, the boiler at its target, the car charges.
      await update(page, { "sensor.goodwe_battery_power": "0", "sensor.goodwe_battery_state_of_charge": "100", "sensor.tuv_power_total": "0", "sensor.tuv_temperature": "59", "sensor.goodwe_house_consumption": "4800", "sensor.goodwe_meter_active_power_total": "2000" });
      await expect(stateLine(page, 0)).toHaveText("Přebytek jde do sítě · baterie plná");
      // Full = 97 % or more and no longer charging; a resting battery takes up to 50 W.
      await update(page, { "sensor.goodwe_battery_state_of_charge": "96" });
      await expect(stateLine(page, 0)).toHaveText("Přebytek jde do sítě");
      await update(page, { "sensor.goodwe_battery_state_of_charge": "97" });
      await expect(stateLine(page, 0)).toHaveText("Přebytek jde do sítě · baterie plná");
      await update(page, { "sensor.goodwe_battery_state_of_charge": "99", "sensor.goodwe_battery_power": "-700" });
      await expect(stateLine(page, 0)).not.toContainText("baterie plná");
      await update(page, { "sensor.goodwe_battery_power": "-25" });
      await expect(stateLine(page, 0)).toHaveText("Přebytek jde do sítě · baterie plná");
      await update(page, { "sensor.goodwe_battery_power": "0" });
      await expect(stateLine(page, 2)).toHaveText("Bez ohřevu · nahřáto");
      await update(page, { "sensor.tuv_temperature": "45" });
      await expect(stateLine(page, 2)).toHaveText("Bez ohřevu");
      const outside = await window(false);
      await update(page, { "switch.tuv_3_4_allow_solar_heating_only_in_time_window": "on", "time.tuv_3_4_1_window_start": outside.start, "time.tuv_3_4_2_window_stop": outside.end });
      await expect(stateLine(page, 2)).toHaveText(`Bez ohřevu · mimo okno ${outside.shown}`);
      await update(page, { "switch.tuv_3_2_block_solar_heating": "on" });
      await expect(stateLine(page, 2)).toHaveText("Bez ohřevu · přetoky zablokované");
      await update(page, { "select.goodwe_inverter_operation_mode": "eco" });
      await expect(stateLine(page, 0)).toHaveText("Přebytek jde do sítě · střídač v režimu Eco");
      // Without the surplus to the grid no reason.
      await update(page, { "sensor.goodwe_meter_active_power_total": "0", "sensor.goodwe_house_consumption": "6800" });
      await expect(stateLine(page, 2)).toHaveText("Bez ohřevu");
    });
  });

  test("teplá voda: oblouky a mísení", async ({ page }) => {
    test.setTimeout(60000);
    await test.step("teplá voda: oblouky se stupnicí z konfigurace, cíl a výkon bojleru, zásobník ukazuje nastavenou teplotu", async () => {
      await open(page, "day");
      const arcs = page.locator(".arc");
      await expect(arcs).toHaveCount(2);
      await expect(arcs.nth(0).locator(".arc-num b")).toHaveText("52");
      await expect(arcs.nth(0)).toHaveAttribute("aria-label", /Bojler 52 °C, ohřívá výkonem 1,20 kW, cíl 60 °C, stupnice 15 až 65 °C/);
      await expect(arcs.nth(0).locator(".arc-min")).toHaveText("15");
      await expect(arcs.nth(0).locator(".arc-max")).toHaveText("65");
      await expect(page.locator(".source-line").nth(0)).toContainText("cíl 60 °C");
      await expect(arcs.nth(1).locator(".arc-num b")).toHaveText("40");
      await expect(page.locator(".source-line").nth(1)).toHaveText("Plán");
      await expect(arcs.nth(1)).toHaveAttribute("aria-label", /naměřená teplota není/);
      // Off: oblouk ukazuje minimum, které kotel drží (tank.temp_min).
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": "off" });
      await expect(arcs.nth(1).locator(".arc-num b")).toHaveText("38");
      await expect(page.locator(".source-line").nth(1)).toContainText("Vypnuto");
      // Stejná teplota má na obou obloucích stejnou barvu (jedna stupnice).
      const colours = await arcs.evaluateAll((list) => list.map((arc) => [...arc.querySelectorAll("svg path")].map((path) => path.getAttribute("stroke"))));
      expect(colours[0].filter((c) => c !== "var(--ed-gauge-track)").length).toBeGreaterThan(colours[1].filter((c) => c !== "var(--ed-gauge-track)").length);
    });
    await test.step("mísení: kapsle mezi dlaždicemi podle ventilů; z nejasného stavu jde přepnout na mísení", async () => {
      await open(page, "full");
      const capsule = page.getByRole("group", { name: "Mísení vody" });
      const toggle = capsule.getByRole("switch", { name: "Mísení vody" });
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await expect(page.locator(".link.on")).toHaveCount(0);
      await update(page, { "switch.technicka_mistnost_ventil_c1": "off", "switch.technicka_mistnost_ventil_c2": "on" });
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await expect(page.locator(".link.on")).toHaveCount(2);
      await update(page, { "switch.technicka_mistnost_ventil_c1": "on", "switch.technicka_mistnost_ventil_c2": "on" });
      await expect(toggle).toBeEnabled();
      await expect(capsule).toContainText("nejasný stav ventilů");
      await toggle.dblclick();
      expect(await calls(page)).toEqual([
        { domain: "switch", service: "turn_off", data: { entity_id: "switch.technicka_mistnost_ventil_c1" } },
        { domain: "switch", service: "turn_on", data: { entity_id: "switch.technicka_mistnost_ventil_c2" } },
      ]);
    });
  });
});

// --------------------------------------------------------------------- layout

test.describe("rozložení (CURRENT_SPEC.md, Mobil)", () => {
  test("rozložení: bez vodorovného posouvání na 320–768 px i na šířku, nic se neořízne ani nepřekrývá, cíle aspoň 44 px (všechny scénáře)", async ({ page }) => {
    test.setTimeout(240000);
    for (const scenario of ["full", "day", "grid", "unavailable"]) {
      const sizes = [...WIDTHS.map((width) => [width, 852] as const), LANDSCAPE];
      for (const [width, height] of sizes) {
        await open(page, scenario, width, height);
        await expandAll(page);
        const at = `${scenario} ${width} × ${height}`;
        const layout = await page.evaluate((tag) => {
          const root = document.querySelector(tag)!.shadowRoot!;
          const card = root.querySelector(".page")!.getBoundingClientRect();
          const boxes = [...root.querySelectorAll<HTMLElement>(".tile")].map((item) => {
            const box = item.getBoundingClientRect();
            const text = item.querySelector<HTMLElement>(".text")!;
            return { name: item.dataset.tile, left: box.left, right: box.right, top: box.top, bottom: box.bottom, height: box.height, cut: text.scrollWidth > text.clientWidth + 0.5 || text.getBoundingClientRect().right > box.right + 0.5 };
          });
          const panels = [...root.querySelectorAll<HTMLElement>(".panel")].map((panel) => {
            const box = panel.getBoundingClientRect();
            // The enlarged car picture is meant to reach over the edge (and is clipped); nothing else may.
            // Which element reaches over (tag, class, text, by how much): "" when nothing does.
            const bad = [...panel.querySelectorAll<HTMLElement>("*")].find((el) => !el.closest(".car-art") && el.getBoundingClientRect().width > 0 && (el.getBoundingClientRect().right > box.right + 0.5 || el.getBoundingClientRect().left < box.left - 0.5));
            const r = bad?.getBoundingClientRect();
            const over = bad && r ? `${bad.tagName.toLowerCase()}.${[...bad.classList].join(".")} „${(bad.textContent ?? "").trim().slice(0, 40)}“ vpravo ${(r.right - box.right).toFixed(1)} px, vlevo ${(box.left - r.left).toFixed(1)} px` : "";
            return { left: box.left, right: box.right, over };
          });
          // The compact Plán | Ručně | Vypnuto of the tank is 40 px by the design; everything else 44 px.
          const controls = [...root.querySelectorAll("hdk-segmented:not([compact]), hdk-slider")].flatMap((host) =>
            [...(host.shadowRoot?.querySelectorAll<HTMLElement>("button, input") ?? [])].map((el) => el.getBoundingClientRect().height),
          );
          const rows = [...root.querySelectorAll<HTMLElement>(".row, .rowbtn")].map((row) => row.getBoundingClientRect().height);
          const sources = [...root.querySelectorAll<HTMLElement>(".source")].map((el) => ({ over: el.scrollWidth > el.clientWidth + 0.5 ? `.source „${(el.textContent ?? "").trim().slice(0, 40)}“ ${el.scrollWidth} > ${el.clientWidth} px` : "", right: el.getBoundingClientRect().right }));
          // Every option of a switch fits its button ("Manual" in the tank on 320 px did not): "" = in order.
          const segText = [...root.querySelectorAll<HTMLElement>("hdk-segmented")].flatMap((host) =>
            [...(host.shadowRoot?.querySelectorAll<HTMLElement>("button") ?? [])].map((button) => {
              const range = document.createRange();
              range.selectNodeContents(button);
              const text = range.getBoundingClientRect().width;
              const room = button.getBoundingClientRect().width;
              return text > room + 0.5 ? `„${(button.textContent ?? "").trim()}“ ${text.toFixed(1)} > ${room.toFixed(1)} px` : "";
            }),
          ).filter(Boolean);
          // The value of a row never runs into its chevron ("· Boost 55 °C" in en on 320 px did): "" = in order.
          const valueOver = [...root.querySelectorAll<HTMLElement>(".rowbtn")].map((button) => {
            const value = button.querySelector<HTMLElement>(".rowbtn-value");
            const chevron = button.querySelector<SVGElement>(".chevron");
            if (!value || !chevron) return "";
            const range = document.createRange();
            // The visible text only: a hidden „bez dat“ for the screen reader has no width on screen.
            const right = Math.max(...[...value.querySelectorAll<HTMLElement>("*"), value].flatMap((el) => [...el.childNodes].filter((node) => node.nodeType === 3 && !el.closest(".sr-only")).flatMap((node) => {
              range.selectNodeContents(node);
              return [...range.getClientRects()].map((rect) => rect.right);
            })));
            return right > chevron.getBoundingClientRect().left + 0.5 ? `„${(value.textContent ?? "").trim()}“ o ${(right - chevron.getBoundingClientRect().left).toFixed(1)} px` : "";
          }).filter(Boolean);
          return { scrollWidth: document.documentElement.scrollWidth, card: { left: card.left, right: card.right }, boxes, panels, controls, rows, sources, segText, valueOver };
        }, CARD);
        expect(layout.scrollWidth, at).toBeLessThanOrEqual(width);
        expect(layout.card.right, at).toBeLessThanOrEqual(width);
        expect(layout.segText, `${at}: text přepínače se nevejde do tlačítka`).toEqual([]);
        expect(layout.valueOver, `${at}: hodnota řádku najede na šipku`).toEqual([]);
        for (const panel of [...layout.panels, ...layout.sources]) {
          expect(panel.over, `${at}: panel`).toBe("");
          expect(panel.right, `${at}: panel`).toBeLessThanOrEqual(width);
        }
        for (const box of layout.boxes) {
          expect(box.left, `${at}: ${box.name}`).toBeGreaterThanOrEqual(layout.card.left - 0.5);
          expect(box.right, `${at}: ${box.name}`).toBeLessThanOrEqual(layout.card.right + 0.5);
          expect(box.cut, `${at}: ${box.name}`).toBe(false);
          expect(box.height, `${at}: ${box.name}`).toBeGreaterThanOrEqual(44);
        }
        for (const a of layout.boxes) {
          for (const b of layout.boxes) {
            if (a !== b && a.left === b.left) {
              expect(a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5, `${at}: ${a.name} × ${b.name}`).toBe(true);
            }
          }
        }
        for (const height of layout.controls) expect(height, at).toBeGreaterThanOrEqual(44);
        for (const height of layout.rows) expect(height, at).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test("popover i nápověda nic neposunou ani nezvětší: výška stránky, panelů a poloha prvků zůstane stejná", async ({ page }) => {
    const layout = () =>
      page.evaluate((tag) => {
        const root = document.querySelector(tag)!.shadowRoot!;
        const boxes = [...root.querySelectorAll(".panel, .flow, .tile, .row, hdk-segmented, hdk-switch, h1, h2")].map((el) => {
          const r = el.getBoundingClientRect();
          return [Math.round(r.x * 10), Math.round((r.y + window.scrollY) * 10), Math.round(r.width * 10), Math.round(r.height * 10)].join(",");
        });
        return { boxes, page: document.documentElement.scrollHeight, width: document.documentElement.scrollWidth };
      }, CARD);
    for (const [scenario, width] of [["day", 320], ["day", 393], ["day", 768], ["full", 393], ["grid", 360]] as const) {
      await open(page, scenario, width);
      const before = await layout();
      for (const key of await tileKeys(page)) {
        await page.locator(`.tile[data-tile="${key}"]`).click();
        await page.waitForTimeout(250);
        expect(await layout(), `${scenario} ${width} ${key}`).toEqual(before);
        await page.keyboard.press("Escape");
      }
      await page.locator("#h-el .title-btn").click();
      await page.waitForTimeout(250);
      expect(await layout(), `${scenario} ${width} záhlaví`).toEqual(before);
      await page.keyboard.press("Escape");
    }
    await open(page, "full", 393);
    const before = await layout();
    for (const control of [page.getByRole("switch", { name: "Mísení vody" }), page.getByRole("radio", { name: "Boost" }).first()]) {
      await control.click();
      await expect(page.locator("div.hint").first()).toBeVisible();
      expect(await layout(), "nápověda").toEqual(before);
      await page.waitForTimeout(3300);
    }
  });
});

// ------------------------------------------------------------- missing data

test.describe("chybějící data (CURRENT_SPEC.md, Chybějící a zastaralá data)", () => {
  test("chybějící data: „––“ a denní součty bez čítačů", async ({ page }) => {
    test.setTimeout(60000);
    await test.step("chybějící, nedostupné i neznámé hodnoty: „––“ neutrálně, čtečka řekne „bez dat“, žádné pásy, ovládání nic neodešle", async () => {
      for (const theme of ["dark", "light"] as const) {
        for (const scenario of ["missing", "unavailable"]) {
          await open(page, scenario, 393, 852, theme);
          const at = `${scenario} ${theme}`;
          const tiles = await readTiles(page);
          expect(tiles.map((item) => item.key), at).toEqual(TILES);
          for (const item of tiles) {
            expect(item.value, `${at}: ${item.key}`).toBe("––");
            expect(item.on, `${at}: ${item.key}`).toBe(false);
            expect(item.aria, `${at}: ${item.key}`).toMatch(/bez dat/);
          }
          await expect(page.locator(".flow > svg > path"), at).toHaveCount(0);
          for (const index of [0, 1, 2]) {
            await expect(stateLine(page, index), at).toContainText("––");
            await expect(stateLine(page, index).locator(".sr-only"), at).toHaveText("bez dat");
          }
          await expect(page.locator(".soc"), at).toContainText("––");
          await expect(page.locator(".mix"), at).toHaveCount(0);
          await expect(page.locator(".alerts"), at).toHaveCount(0);
          await expect(page.locator(".arc-num b"), at).toHaveText(["––", "––"]);
          await expect(page.getByRole("switch", { name: "Mísení vody" }), at).toBeDisabled();
          await expect(page.locator(".row-sub.wrap"), at).not.toContainText("data auta");
        }
      }
      await open(page, "missing");
      await update(page, { "sensor.goodwe_pv_power": "2400", "sensor.goodwe_house_consumption": "1000", "sensor.goodwe_meter_active_power_total": "1400" });
      expect((await tile(page, "sun")).value).toBe("2,40 kW");
      expect((await tile(page, "gridOut")).value).toBe("1,40 kW");
    });
    await test.step("denní součty bez čítačů: „––“ v popoveru i v záhlaví, žádné odhady", async () => {
      await open(page, "unavailable");
      await page.locator("#h-el .title-btn").click();
      const day = popup(page, /Dnes/);
      await expect(day.locator(".day-total b")).toHaveText(["––", "––"]);
    });
  });
});

// ------------------------------------------------------------------ controls

test.describe("ovládání (CURRENT_SPEC.md, Ovládání a pojistky)", () => {
  const radio = (page: Page, label: string, option: string) =>
    page.locator("hdk-segmented").filter({ has: page.locator(`[aria-label="${label}"]`) }).getByRole("radio", { name: option });

  test("ovládání: Wallbox, chráněný přepínač, nápověda a obrázek auta", async ({ page }) => {
    test.setTimeout(120000);
    await test.step("Wallbox se rozbalí a sbalí (aria-expanded), zavřený detail není ovladatelný", async () => {
      await open(page, "full");
      const row = page.locator(".row-btn");
      await expect(row).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("switch", { name: "Zablokovat nabíjení" })).toHaveCount(0);
      await row.click();
      await settle(page);
      await expect(row).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("switch", { name: "Zablokovat nabíjení" })).toHaveCount(1);
      await row.click();
      await settle(page);
      await expect(page.getByRole("switch", { name: "Zablokovat nabíjení" })).toHaveCount(0);
    });
    await test.step("chráněný přepínač (Mísení): jedno klepnutí jen ukáže nápovědu, podržení přepne", async () => {
      await open(page, "full");
      const toggle = page.getByRole("switch", { name: "Mísení vody" });
      await toggle.click();
      expect(await calls(page)).toEqual([]);
      await expect(page.locator("hdk-switch .hint")).toContainText("Podržte nebo klepněte dvakrát.");
      await page.waitForTimeout(3300);
      await expect(page.locator("hdk-switch .hint")).toHaveCount(0);
      await hold(toggle);
      expect(await calls(page)).toEqual([
        { domain: "switch", service: "turn_off", data: { entity_id: "switch.technicka_mistnost_ventil_c1" } },
        { domain: "switch", service: "turn_on", data: { entity_id: "switch.technicka_mistnost_ventil_c2" } },
      ]);
    });
    await test.step("nápověda chráněných ovladačů je nad ovladačem a celá v panelu (320, 393 a 768 px)", async () => {
      for (const width of [320, 393, 768]) {
        await open(page, "full", width);
        const controls = [
          page.getByRole("switch", { name: "Mísení vody" }),
          radio(page, "Režim ohřevu bojleru", "Boost"),
          radio(page, "Režim nabíjení auta", "Boost"),
        ];
        for (const control of controls) {
          await control.scrollIntoViewIfNeeded();
          await control.click();
          const hint = page.locator("div.hint").first();
          await expect(hint).toBeVisible();
          await page.waitForTimeout(250);
          const box = (await hint.boundingBox())!;
          const target = (await control.boundingBox())!;
          expect(box.y + box.height, "nad ovladačem").toBeLessThanOrEqual(target.y + 1);
          expect(box.x, "vlevo v okně").toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, "vpravo v okně").toBeLessThanOrEqual(width);
          const panels = await page.locator(".panel").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
          expect(panels.some((p) => box.x >= p.x - 1 && box.x + box.width <= p.x + p.width + 1 && box.y >= p.y - 1 && box.y + box.height <= p.y + p.height + 1), "celá v panelu").toBe(true);
          await page.waitForTimeout(3300);
        }
      }
    });
    await test.step("obrázek auta: klepnutí jen poradí, dvojklep i podržení otevře dashboard auta (car.link)", async () => {
      await open(page, "full");
      await page.evaluate(() => {
        (window as any).__nav = [];
        window.addEventListener("location-changed", () => (window as any).__nav.push(location.pathname));
      });
      const nav = () => page.evaluate(() => (window as any).__nav as string[]);
      const car = page.getByRole("button", { name: "Otevřít dashboard auta" });
      await car.click();
      expect(await nav()).toEqual([]);
      await expect(page.locator(".car-hint")).toContainText("Podržte nebo klepněte dvakrát.");
      await car.dblclick();
      expect(await nav()).toEqual(["/dashboard-bmw"]);
      await expect(page.locator(".car-hint")).toHaveCount(0);
      await hold(car);
      expect(await nav()).toEqual(["/dashboard-bmw", "/dashboard-bmw"]);
      await car.focus();
      await page.keyboard.press("Enter");
      expect((await nav()).length).toBe(3);
      // car.link: "" obrázek ovladačem neudělá; špatný tvar se hlásí s názvem klíče
      expect(await configError(page, { car: { link: "" } })).toBe("");
      expect(await configError(page, { car: { link: "https://example.com/bmw" } })).toBe("");
      expect(await configError(page, { car: { link: "dashboard-bmw" } })).toMatch(/car\.link must be a path/);
    });
  });

  test("ovládání: Přetoky | Boost, zablokování a přepínače wallboxu", async ({ page }) => {
    test.setTimeout(120000);
    await test.step("Boost bojleru je Přetoky | Boost jako zásobník: klepnutí jen poradí, dvojklik a podržení přepne", async () => {
      await open(page, "full");
      const boost = radio(page, "Režim ohřevu bojleru", "Boost");
      await expect(page.locator("hdk-segmented[compact]").first()).toBeVisible();
      await boost.click();
      expect(await calls(page)).toEqual([]);
      await expect(page.locator(".source hdk-segmented .hint").first()).toContainText("Podržte, přetáhněte nebo klepněte dvakrát.");
      await boost.dblclick();
      expect(await calls(page)).toEqual([{ domain: "switch", service: "turn_on", data: { entity_id: "switch.tuv_boost" } }]);
      await expect(boost).toHaveAttribute("aria-checked", "true");
      await hold(radio(page, "Režim ohřevu bojleru", "Přetoky"));
      expect((await calls(page)).at(-1)).toEqual({ domain: "switch", service: "turn_off", data: { entity_id: "switch.tuv_boost" } });
    });
    await test.step("Přetoky | Boost: klepnutí nic nepošle a poradí, dvojklik i podržení přepne, klávesnice hned", async () => {
      await open(page, "full");
      await radio(page, "Režim nabíjení auta", "Boost").click();
      expect(await calls(page)).toEqual([]);
      await expect(page.locator("hdk-segmented .hint").first()).toContainText("Podržte, přetáhněte nebo klepněte dvakrát.");
      await radio(page, "Režim nabíjení auta", "Boost").dblclick();
      expect(await calls(page)).toEqual([{ domain: "input_select", service: "select_option", data: { entity_id: "input_select.nabijeni_auta_rezim", option: "Boost" } }]);
      await expect(radio(page, "Režim nabíjení auta", "Boost")).toHaveAttribute("aria-checked", "true");
      await hold(radio(page, "Režim nabíjení auta", "Přetoky"));
      expect((await calls(page)).at(-1)).toEqual({ domain: "input_select", service: "select_option", data: { entity_id: "input_select.nabijeni_auta_rezim", option: "Přetoky" } });
    });
    await test.step("bez wallbox.mode je přepínač Přetoky | Boost přímo na switch.wallbox_boost", async () => {
      await open(page, "full");
      const { mode: _mode, ...wallbox } = example().wallbox;
      await reconfigure(page, { wallbox });
      await expect(page.locator("hdk-segmented").first().getByRole("radio")).toHaveText(["Přetoky", "Boost"]);
      await radio(page, "Režim nabíjení auta", "Boost").dblclick();
      expect(await calls(page)).toEqual([{ domain: "switch", service: "turn_on", data: { entity_id: "switch.wallbox_boost" } }]);
    });
    await test.step("Přetoky | Boost jde přetáhnout jezdcem", async () => {
      await open(page, "full");
      const track = page.locator("hdk-segmented").first().locator(".track");
      const box = (await track.boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 6 });
      await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 4 });
      await page.mouse.up();
      expect(await calls(page)).toEqual([{ domain: "input_select", service: "select_option", data: { entity_id: "input_select.nabijeni_auta_rezim", option: "Boost" } }]);
    });
    await test.step("Boost při zablokovaném nabíjení nejdřív zablokování vypne a řekne to", async () => {
      await open(page, "full");
      await update(page, { "switch.wallbox_1_block_charging": "on" });
      await radio(page, "Režim nabíjení auta", "Boost").dblclick();
      expect((await calls(page)).map((call) => `${call.service} ${call.data.entity_id}`)).toEqual([
        "turn_off switch.wallbox_1_block_charging",
        "select_option input_select.nabijeni_auta_rezim",
      ]);
      await expect(page.locator(".feedback")).toContainText("blokování jsem vypnul");
    });
    await test.step("volba se ukáže hned a bez potvrzení od Home Assistantu se po ui.revert_after vrátí", async () => {
      await open(page, "full");
      await expand(page, "Wallbox");
      const block = page.getByRole("switch", { name: "Zablokovat nabíjení" });
      await block.click();
      await expect(block).toHaveAttribute("aria-checked", "true");
      await page.waitForTimeout(6300);
      await expect(block).toHaveAttribute("aria-checked", "false");
    });
    await test.step("přepínače Zablokovat nabíjení a Přednost před bojlerem (pomocník pravidla Auto) se přepnou jedním klepnutím", async () => {
      await open(page, "full");
      await expand(page, "Wallbox");
      const block = page.getByRole("switch", { name: "Zablokovat nabíjení" });
      const priority = page.getByRole("switch", { name: "Přednost před bojlerem" });
      await expect(block).toHaveAttribute("aria-checked", "false");
      await expect(priority).toHaveAttribute("aria-checked", "true");
      await block.click();
      await priority.click();
      expect(await calls(page)).toEqual([
        { domain: "switch", service: "turn_on", data: { entity_id: "switch.wallbox_1_block_charging" } },
        { domain: "input_boolean", service: "turn_off", data: { entity_id: "input_boolean.nabijeni_auta_prednost" } },
      ]);
    });
  });

  test("ovládání: nabíjecí výkon, cílové teploty a zásobník", async ({ page }) => {
    test.setTimeout(120000);
    await test.step("nabíjecí výkon: jen v boostu, celkový výkon všech fází, entita dostane výkon na fázi", async () => {
      await open(page, "full");
      await expect(page.locator('hdk-slider[label="Nabíjecí výkon wallboxu"]')).toBeHidden();
      await open(page, "grid");
      const slider = page.locator('hdk-slider[label="Nabíjecí výkon wallboxu"]');
      await page.locator(".charge-settings .rowbtn").click();
      await expect(slider).toBeVisible();
      expect(await slider.evaluate((el: HTMLElement & { min: number; max: number; step: number; value: number }) => [el.min, el.max, el.step, el.value])).toEqual([4.2, 11.1, 0.3, 4.2]);
      await expect(page.locator(".field-value").first()).toHaveText("4,2 kW");
      await slider.locator("input").evaluate((input: HTMLInputElement) => {
        input.value = "6.6";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(await calls(page)).toEqual([{ domain: "number", service: "set_value", data: { entity_id: "number.wallbox_7_1_manual_charging_power", value: 2200 } }]);
    });
    await test.step("Cílové teploty: Přetoky ≥ Boost, slidery volají number.set_value", async () => {
      await open(page, "full");
      await expect(page.locator(".water .rowbtn-value").first()).toContainText("Přetoky 60 · Boost 55 °C", { useInnerText: true });
      // On two lines the line break is the separator: no dot, °C at both; the other texts of the section the same.
      await open(page, "full", 320);
      const lines = (selector: string, i = 0) => joinedLines(page.locator(selector).nth(i));
      await expect.poll(() => lines(".water .rowbtn-value")).toEqual(["Přetoky 60 °C", "Boost 55 °C"]);
      await open(page, "full", 320, 852, "dark", "en");
      await expect.poll(() => lines(".water .rowbtn-value")).toEqual(["Surplus 60 °C", "Boost 55 °C"]);
      await expect.poll(() => lines(".source-line")).toEqual(["not heating", "target 60 °C"]);
      await expect.poll(() => lines(".water .rowbtn-value", 1)).toEqual(["40 °C"]);
      // A long part wraps on its own lines and is never cut by the tile.
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": "off" });
      await expect.poll(() => lines(".source-line", 1)).toEqual(["Off", "held at the minimum"]);
      expect(await page.locator(".source").nth(1).evaluate((tile: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(tile.querySelector(".source-line")!);
        return Math.max(...[...range.getClientRects()].map((rect) => rect.right)) <= tile.getBoundingClientRect().right - 12 + 0.5;
      })).toBe(true);
      // The same in the car (= in both cards): the row title stays whole.
      await open(page, "full", 320, 852, "dark", "en");
      // Switching Surplus | Boost moves nothing: both descriptions take one place, the taller sets the height.
      const head = () => page.locator(".mode-head").evaluate((el) => el.getBoundingClientRect().height);
      const before = await head();
      await update(page, { "input_select.nabijeni_auta_rezim": "Boost", "switch.wallbox_boost": "on" });
      await expect(page.locator(".mode-sub .shown")).toHaveText("also grid and battery");
      await update(page, { "input_select.nabijeni_auta_rezim": "Auto", "switch.wallbox_boost": "off" });
      await expect(page.locator(".mode-sub .shown")).toHaveText("by itself with the sun");
      expect(await head()).toBe(before);
      expect(await head()).toBe(before);
      expect(await page.locator("#mode-l").evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(23);
      await open(page, "grid", 320, 852, "dark", "en");
      await expect.poll(() => lines(".panel .state", 2)).toEqual(["The boiler heats from the grid", "Boost"]);
      // A part longer than its own line: one flowing text with the dot inside, no orphan line (dashboard-critic 12. 11.).
      await open(page, "full", 320, 852, "dark", "en");
      await update(page, { "sensor.tuv_power_total": "1200", "switch.tuv_boost": "on" });
      const water = page.locator('section[aria-labelledby="h-water"] .state');
      await expect(water).toContainText("The boiler heats from the battery and the grid · Boost");
      await expect.poll(() => water.locator(".joined").getAttribute("class")).toBe("joined flow");
      // Grey stays grey in the light mode, only a source colour is darker; Off has the tank temperature grey; "––" is read as „bez dat“.
      await open(page, "full", 393, 852, "light");
      const colour = (locator: ReturnType<Page["locator"]>) => locator.evaluate((el) => getComputedStyle(el).color);
      expect(await colour(page.locator(".source-line .src").first())).toBe(await colour(page.locator(".source-line .joined-sep").first()));
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": "off", "number.tuv_2_1_target_temperature": "unavailable" });
      expect(await colour(page.locator(".arc-num b").nth(1))).toBe(await colour(page.locator(".source-line .joined-sep").first()));
      await expect(page.locator(".water .rowbtn-value").first()).toContainText("Přetoky ––bez dat");
      await open(page, "full");
      await expand(page, "Cílové teploty");
      const solar = page.locator('hdk-slider[label="Cíl ohřevu bojleru, Přetoky"]');
      const boost = page.locator('hdk-slider[label="Cíl ohřevu bojleru, Boost"]');
      expect(await solar.evaluate((el: HTMLElement & { min: number; max: number; step: number }) => [el.min, el.max, el.step])).toEqual([55, 85, 5]);
      expect(await boost.evaluate((el: HTMLElement & { min: number; max: number }) => [el.min, el.max])).toEqual([20, 60]);
      await solar.locator("input").evaluate((input: HTMLInputElement) => {
        input.value = "70";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(await calls(page)).toEqual([{ domain: "number", service: "set_value", data: { entity_id: "number.tuv_2_1_target_temperature", value: 70 } }]);
    });
    await test.step("zásobník: Plán | Ručně | Vypnuto volá water_heater jedním klepnutím", async () => {
      await open(page, "full");
      await radio(page, "Režim zásobníku", "Ručně").click();
      await radio(page, "Režim zásobníku", "Vypnuto").click();
      expect(await calls(page)).toEqual([
        { domain: "water_heater", service: "set_operation_mode", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", operation_mode: "heat" } },
        { domain: "water_heater", service: "set_operation_mode", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", operation_mode: "off" } },
      ]);
    });
    await test.step("Ručně začne v rozsahu: zásobník hlásí 30 °C, karta nastaví nejnižší povolenou a ukáže ji hned; pak jde měnit", async () => {
      await open(page, "full");
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": { state: "auto", attributes: { temperature: 30, min_temp: 30, max_temp: 65, operation_list: ["auto", "heat", "off"] } } });
      await radio(page, "Režim zásobníku", "Ručně").click();
      expect(await calls(page)).toEqual([
        { domain: "water_heater", service: "set_operation_mode", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", operation_mode: "heat" } },
        { domain: "water_heater", service: "set_temperature", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", temperature: 38 } },
      ]);
      await expect(page.locator(".arc-num b").nth(1)).toHaveText("38");
      // Home Assistant to potvrdí; pak jde teplota změnit.
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": { state: "heat", attributes: { temperature: 38, min_temp: 30, max_temp: 65, operation_list: ["auto", "heat", "off"] } } });
      await expand(page, "Teplota");
      const slider = page.locator('hdk-slider[label="Teplota zásobníku"]');
      await slider.locator("input").evaluate((input: HTMLInputElement) => {
        input.value = "52";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect((await calls(page)).at(-1)).toEqual({ domain: "water_heater", service: "set_temperature", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", temperature: 52 } });
      await expect(page.locator(".arc-num b").nth(1)).toHaveText("52");
    });
    await test.step("Teplota a doba: v Plánu změna přepne na Ručně a pak nastaví teplotu; ve Vypnuto je neaktivní; meze z konfigurace", async () => {
      await open(page, "full");
      await expand(page, "Teplota");
      const slider = page.locator('hdk-slider[label="Teplota zásobníku"]');
      expect(await slider.evaluate((el: HTMLElement & { min: number; max: number; step: number }) => [el.min, el.max, el.step])).toEqual([38, 65, 1]);
      await slider.locator("input").evaluate((input: HTMLInputElement) => {
        input.value = "45";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(await calls(page)).toEqual([
        { domain: "water_heater", service: "set_operation_mode", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", operation_mode: "heat" } },
        { domain: "water_heater", service: "set_temperature", data: { entity_id: "water_heater.technicka_mistnost_tado_ce_tepla_voda", temperature: 45 } },
      ]);
      // Home Assistant potvrdí Ručně a 45 °C, potom se zásobník vypne.
      const attributes = { temperature: 45, min_temp: 30, max_temp: 65, operation_list: ["auto", "heat", "off"] };
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": { state: "heat", attributes } });
      await update(page, { "water_heater.technicka_mistnost_tado_ce_tepla_voda": { state: "off", attributes } });
      await expect(slider.locator("input")).toBeDisabled();
    });
  });

  test("ovládání: mísení, nedostupná entita a rozměry prvků", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("mísení: chráněný přepínač přepne oba ventily přímo", async () => {
      await open(page, "full");
      const toggle = page.getByRole("switch", { name: "Mísení vody" });
      await toggle.click();
      expect(await calls(page)).toEqual([]);
      await toggle.dblclick();
      expect(await calls(page)).toEqual([
        { domain: "switch", service: "turn_off", data: { entity_id: "switch.technicka_mistnost_ventil_c1" } },
        { domain: "switch", service: "turn_on", data: { entity_id: "switch.technicka_mistnost_ventil_c2" } },
      ]);
    });
    await test.step("nedostupná entita: ovládání je neaktivní a nic se neodešle", async () => {
      await open(page, "unavailable");
      await expandAll(page);
      for (const control of await page.getByRole("radio").all()) await expect(control).toBeDisabled();
      for (const toggle of await page.getByRole("switch").all()) await expect(toggle).toBeDisabled();
      for (const toggle of await page.getByRole("switch").all()) await toggle.dispatchEvent("click");
      expect(await calls(page)).toEqual([]);
    });
    await test.step("prvky podle HIG: přepínač 60 × 32 s jezdcem 40 × 26, segmenty karty compact 40 px (i režim auta), slider 52 px s jezdcem 38 × 24", async () => {
      await open(page, "full");
      await expandAll(page);
      const sizes = await page.evaluate(() => {
        const root = document.querySelector("ha-energie-dashboard")!.shadowRoot!;
        const rect = (el: Element) => el.getBoundingClientRect();
        const seg = root.querySelectorAll("hdk-segmented:not([compact])").length;
        const compact = rect(root.querySelector("hdk-segmented[compact]")!.shadowRoot!.querySelector(".track")!);
        const input = root.querySelector('hdk-slider[label^="Cíl ohřevu bojleru"]')!.shadowRoot!.querySelector("input")!;
        const sheets = [...((input.getRootNode() as ShadowRoot).adoptedStyleSheets ?? []), ...(input.getRootNode() as ShadowRoot).styleSheets];
        const rule = sheets.flatMap((sheet) => [...sheet.cssRules]).find((r) => (r as CSSStyleRule).selectorText === "input::-webkit-slider-thumb") as CSSStyleRule;
        const thumb = rule.style;
        const toggle = root.querySelector("hdk-switch")!.shadowRoot!;
        const track = rect(toggle.querySelector("button")!);
        const knob = rect(toggle.querySelector(".thumb")!);
        return { seg, compact: compact.height, slider: rect(input).height, thumb: [parseFloat(thumb.width), parseFloat(thumb.height)], track: [track.width, track.height], knob: [knob.width, knob.height] };
      });
      expect(sizes.seg).toBe(0);
      expect(sizes.compact).toBe(40);
      expect(sizes.slider).toBe(52);
      expect(sizes.thumb).toEqual([38, 24]);
      expect(sizes.track).toEqual([60, 32]);
      expect(sizes.knob).toEqual([40, 26]);
    });
  });
});

// -------------------------------------------------------------- accessibility

test.describe("přístupnost (CURRENT_SPEC.md, Mobil, režimy, přístupnost)", () => {
  test("axe (tmavý i světlý režim): karta bez porušení, i bez dat, bez nadpisu, s rozbalenými detaily a s popoverem", async ({ page }) => {
    test.setTimeout(120000);
    // Axe measures the finished sheets, not their fade-in.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const theme of ["dark", "light"] as const) {
      for (const scenario of ["full", "day", "grid", "unavailable", "missing"]) {
        await open(page, scenario, 393, 852, theme);
        expect(await axeViolations(page), scenario).toEqual([]);
        await expandAll(page);
        expect(await axeViolations(page), `${scenario} rozbaleno`).toEqual([]);
      }
      await open(page, "day", 393, 852, theme);
      await page.locator('.tile[data-tile="batIn"]').click();
      expect(await axeViolations(page), "popover dlaždice").toEqual([]);
      await page.keyboard.press("Escape");
      await page.locator("#h-el .title-btn").click();
      expect(await axeViolations(page), "popover záhlaví").toEqual([]);

    }
  });

  test("klávesnice: Přetoky | Boost, mezerník a popovery", async ({ page }) => {
    test.setTimeout(90000);
    await test.step("klávesnice: šipka na Přetoky | Boost přepne hned, bez podržení", async () => {
      await open(page, "full");
      const first = page.locator("hdk-segmented").first().getByRole("radio", { name: "Přetoky" });
      await first.focus();
      await page.keyboard.press("ArrowRight");
      expect(await calls(page)).toEqual([{ domain: "input_select", service: "select_option", data: { entity_id: "input_select.nabijeni_auta_rezim", option: "Auto" } }]);
    });
    await test.step("klávesnice: mezerník na chráněném přepínači přepne hned; nechráněný taky", async () => {
      await open(page, "full");
      const mixing = page.getByRole("switch", { name: "Mísení vody" });
      await mixing.focus();
      await page.keyboard.press("Space");
      expect(await calls(page)).toEqual([
        { domain: "switch", service: "turn_off", data: { entity_id: "switch.technicka_mistnost_ventil_c1" } },
        { domain: "switch", service: "turn_on", data: { entity_id: "switch.technicka_mistnost_ventil_c2" } },
      ]);
      await expand(page, "Wallbox");
      const toggle = page.getByRole("switch", { name: "Zablokovat nabíjení" });
      await toggle.focus();
      await page.keyboard.press("Space");
      expect((await calls(page)).at(-1)).toEqual({ domain: "switch", service: "turn_on", data: { entity_id: "switch.wallbox_1_block_charging" } });
    });
    await test.step("dlaždice a záhlaví jdou ovládat klávesnicí a Escape zavře popover", async () => {
      await open(page, "day");
      const sun = page.locator('.tile[data-tile="sun"]');
      await sun.focus();
      await page.keyboard.press("Enter");
      await expect(popup(page, "Slunce")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  });
});

// ------------------------------------------------------------------ languages

test.describe("jazyky (CURRENT_SPEC.md, Jazyky)", () => {
  /** Every text of the card: visible text, spoken names and hints of all shadow roots. */
  const allText = (page: Page) =>
    page.evaluate((tag) => {
      const out: string[] = [];
      const walk = (root: ParentNode) => {
        root.querySelectorAll("*").forEach((el) => {
          for (const node of el.childNodes) if (node.nodeType === 3 && node.textContent?.trim()) out.push(node.textContent.trim());
          for (const name of ["aria-label", "aria-valuetext", "title", "alt", "label", "valueText", "hint"]) {
            const value = el.getAttribute(name) ?? (el as unknown as Record<string, unknown>)[name];
            if (typeof value === "string" && value) out.push(value);
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        });
      };
      const host = document.querySelector(tag)!;
      walk(host.shadowRoot!);
      return out;
    }, CARD);

  const CZECH = /[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/;
  /** No Czech word anywhere in the card (visible text, spoken names, hints). */
  const noCzech = async (page: Page, at: string) => expect((await allText(page)).filter((text) => CZECH.test(text)), at).toEqual([]);

  const expandEverything = async (page: Page) => {
    // Folded rows (Nastavení nabíjení, cílová teplota) are expanded so their sliders are checked too.
    for (const row of await page.locator(".row-btn:visible, .rowbtn:visible").all()) {
      if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
    }
    await settle(page);
  };

  test("en a sv: žádný český text v kartě, v popoverech ani v hlášeních (všechny scénáře)", async ({ page }) => {
    test.setTimeout(180000);
    for (const lang of ["en", "sv"]) {
      for (const scenario of ["full", "day", "grid", "unavailable", "missing"]) {
        await open(page, scenario, 393, 852, "dark", lang);
        await expandEverything(page);
        await noCzech(page, `${lang} ${scenario}`);
        for (const key of await tileKeys(page)) {
          await page.locator(`.tile[data-tile="${key}"]`).click();
          await noCzech(page, `${lang} ${scenario} ${key}`);
          await page.keyboard.press("Escape");
        }
        await page.locator("#h-el .title-btn").click();
        await noCzech(page, `${lang} ${scenario} záhlaví`);
      }
      // Feedback and hints
      await open(page, "full", 393, 852, "dark", lang);
      await page.getByRole("switch", { name: lang === "en" ? "Water mixing" : "Vattenblandning" }).click();
      await noCzech(page, `${lang} nápověda`);
      await update(page, { "switch.technicka_mistnost_ventil_c1": "unavailable" });
      await noCzech(page, `${lang} nedostupný ventil`);
    }
  });

  test("en a sv: rozložení na 320 px (nic se neořízne a nepřetéká) a přístupnost", async ({ page }) => {
    test.setTimeout(180000);
    for (const lang of ["en", "sv"]) {
      for (const scenario of ["full", "day", "grid"]) {
        await open(page, scenario, 320, 852, "dark", lang);
        await expandEverything(page);
        const layout = await page.evaluate((tag) => {
          const root = document.querySelector(tag)!.shadowRoot!;
          // Each problem names the element and its text ("" = in order).
          const tiles = [...root.querySelectorAll<HTMLElement>(".tile .text")].map((text) => {
            const tileBox = text.closest<HTMLElement>(".tile")!.getBoundingClientRect();
            const cut = text.scrollWidth > text.clientWidth + 0.5 || text.getBoundingClientRect().right > tileBox.right + 0.5;
            return cut ? `${text.closest<HTMLElement>(".tile")!.dataset.tile}: „${(text.textContent ?? "").trim().slice(0, 50)}“ ${text.scrollWidth} > ${text.clientWidth} px` : "";
          });
          const panels = [...root.querySelectorAll<HTMLElement>(".panel, .source")].map((panel) => {
            const box = panel.getBoundingClientRect();
            const bad = [...panel.querySelectorAll<HTMLElement>("*")].find((el) => !el.closest(".car-art") && el.getBoundingClientRect().width > 0 && (el.getBoundingClientRect().right > box.right + 0.5 || el.getBoundingClientRect().left < box.left - 0.5));
            return bad ? `${bad.tagName.toLowerCase()}.${[...bad.classList].join(".")} „${(bad.textContent ?? "").trim().slice(0, 40)}“` : "";
          });
          const segText = [...root.querySelectorAll<HTMLElement>("hdk-segmented")].flatMap((host) =>
            [...(host.shadowRoot?.querySelectorAll<HTMLElement>("button") ?? [])].map((button) => {
              const range = document.createRange();
              range.selectNodeContents(button);
              return range.getBoundingClientRect().width > button.getBoundingClientRect().width + 0.5 ? `„${(button.textContent ?? "").trim()}“` : "";
            }),
          ).filter(Boolean);
          // The value of a row never runs into its chevron ("· Boost 55 °C" in en on 320 px did): "" = in order.
          const valueOver = [...root.querySelectorAll<HTMLElement>(".rowbtn")].map((button) => {
            const value = button.querySelector<HTMLElement>(".rowbtn-value");
            const chevron = button.querySelector<SVGElement>(".chevron");
            if (!value || !chevron) return "";
            const range = document.createRange();
            // The visible text only: a hidden „bez dat“ for the screen reader has no width on screen.
            const right = Math.max(...[...value.querySelectorAll<HTMLElement>("*"), value].flatMap((el) => [...el.childNodes].filter((node) => node.nodeType === 3 && !el.closest(".sr-only")).flatMap((node) => {
              range.selectNodeContents(node);
              return [...range.getClientRects()].map((rect) => rect.right);
            })));
            return right > chevron.getBoundingClientRect().left + 0.5 ? `„${(value.textContent ?? "").trim()}“ o ${(right - chevron.getBoundingClientRect().left).toFixed(1)} px` : "";
          }).filter(Boolean);
          return { scrollWidth: document.documentElement.scrollWidth, tiles, panels, segText, valueOver };
        }, CARD);
        expect(layout.scrollWidth, `${lang} ${scenario}`).toBeLessThanOrEqual(320);
        expect(layout.tiles.filter(Boolean), `${lang} ${scenario}: text dlaždice se ořízl`).toEqual([]);
        expect(layout.panels.filter(Boolean), `${lang} ${scenario}: obsah přesahuje panel`).toEqual([]);
        expect(layout.segText, `${lang} ${scenario}: text přepínače se nevejde do tlačítka`).toEqual([]);
        expect(layout.valueOver, `${lang} ${scenario}: hodnota řádku najede na šipku`).toEqual([]);
        expect(await axeViolations(page), `${lang} ${scenario} axe`).toEqual([]);
      }
      // Longer words (en, sv) at the widths where the switch is beside the gauge or just moved under it.
      for (const width of [360, 375, 393]) {
        await open(page, "full", width, 852, "dark", lang);
        await expandEverything(page);
        const fit = await page.evaluate((tag) => {
          const root = document.querySelector(tag)!.shadowRoot!;
          const segText = [...root.querySelectorAll<HTMLElement>("hdk-segmented")].flatMap((host) =>
            [...(host.shadowRoot?.querySelectorAll<HTMLElement>("button") ?? [])].map((button) => {
              const range = document.createRange();
              range.selectNodeContents(button);
              return range.getBoundingClientRect().width > button.getBoundingClientRect().width + 0.5 ? `„${(button.textContent ?? "").trim()}“` : "";
            }),
          ).filter(Boolean);
          // The value of a row never runs into its chevron ("· Boost 55 °C" in en on 320 px did): "" = in order.
          const valueOver = [...root.querySelectorAll<HTMLElement>(".rowbtn")].map((button) => {
            const value = button.querySelector<HTMLElement>(".rowbtn-value");
            const chevron = button.querySelector<SVGElement>(".chevron");
            if (!value || !chevron) return "";
            const range = document.createRange();
            // The visible text only: a hidden „bez dat“ for the screen reader has no width on screen.
            const right = Math.max(...[...value.querySelectorAll<HTMLElement>("*"), value].flatMap((el) => [...el.childNodes].filter((node) => node.nodeType === 3 && !el.closest(".sr-only")).flatMap((node) => {
              range.selectNodeContents(node);
              return [...range.getClientRects()].map((rect) => rect.right);
            })));
            return right > chevron.getBoundingClientRect().left + 0.5 ? `„${(value.textContent ?? "").trim()}“ o ${(right - chevron.getBoundingClientRect().left).toFixed(1)} px` : "";
          }).filter(Boolean);
          return { segText, valueOver };
        }, CARD);
        expect(fit, `${lang} ${width} px`).toEqual({ segText: [], valueOver: [] });
      }
    }
  });

  test("jazyky: čísla, jazyk profilu, texty z konfigurace a odpojené auto", async ({ page }) => {
    test.setTimeout(120000);
    await test.step("angličtina píše čísla a procenta jako Home Assistant: 65%, 1.2 kW; čeština a švédština s mezerou", async () => {
      await open(page, "full", 393, 852, "dark", "en");
      await page.locator('.tile[data-tile="bat"]').click();
      await expect(page.locator(".pop-big")).toHaveText("65%");
      await update(page, { "sensor.goodwe_pv_power": "1200" });
      await expect(page.locator('.tile[data-tile="sun"] .value')).toHaveText("1.20 kW");
      await open(page, "full", 393, 852, "dark", "sv");
      await page.locator('.tile[data-tile="bat"]').click();
      await expect(page.locator(".pop-big")).toHaveText("65 %");
      await open(page, "full", 393, 852, "dark", "cs");
      await page.locator('.tile[data-tile="bat"]').click();
      await expect(page.locator(".pop-big")).toHaveText("65 %");
      await update(page, { "sensor.goodwe_pv_power": "1200" });
      await expect(page.locator('.tile[data-tile="sun"] .value')).toHaveText("1,20 kW");
    });
    await test.step("jazyk karty je jazyk profilu Home Assistantu a mění se hned; jiný jazyk než cs a sv = angličtina; klíč language jazyk vynutí; lang na hostiteli", async () => {
      await open(page, "full");
      const host = page.locator(CARD);
      const title = () => page.locator(".panel h2").first();
      await expect(title()).toHaveText("Elektřina");
      await expect(host).toHaveAttribute("lang", "cs");
      await page.evaluate(() => (window as any).__test.setLanguage("sv"));
      await expect(title()).toHaveText("El");
      await expect(host).toHaveAttribute("lang", "sv");
      await expect(page.locator(".tile .name").first()).toHaveText("Sol");
      await page.evaluate(() => (window as any).__test.setLanguage("de"));
      await expect(title()).toHaveText("Electricity");
      await expect(host).toHaveAttribute("lang", "en");
      await page.evaluate(() => (window as any).__test.setLanguage("en-GB"));
      await expect(page.locator(".tile .name").first()).toHaveText("Sun");
      // forced by the YAML, whatever Home Assistant shows
      await page.evaluate(() => {
        const test = (window as any).__test;
        test.card.setConfig({ ...structuredClone(test.config), language: "cs" });
      });
      await expect(title()).toHaveText("Elektřina");
      await expect(host).toHaveAttribute("lang", "cs");
    });
    await test.step("texty z konfigurace: text se nepřekládá, mapa jazyk → text se vybere podle jazyka karty, bez nich platí jazyk karty", async () => {
      await open(page, "full", 393, 852, "dark", "sv");
      await expect(page.locator(".panel h2")).toHaveText(["El", "BMW i3", "Varmvatten"]);
      await page.evaluate(() => {
        const test = (window as any).__test;
        test.card.setConfig({ ...structuredClone(test.config), titles: { electricity: "Elektřina doma", car: null, water: "Teplá voda" } });
      });
      await expect(page.locator(".panel h2")).toHaveText(["Elektřina doma", "BMW i3", "Teplá voda"]);
      // per language: the language of the card, then English, then the first one given
      await page.evaluate(() => {
        const test = (window as any).__test;
        test.card.setConfig({ ...structuredClone(test.config), titles: { electricity: { cs: "Elektřina", sv: "Ström" }, car: null, water: { cs: "Voda", en: "Water" } } });
      });
      await expect(page.locator(".panel h2")).toHaveText(["Ström", "BMW i3", "Water"]);
      await page.evaluate(() => (window as any).__test.setLanguage("cs"));
      await expect(page.locator(".panel h2")).toHaveText(["Elektřina", "BMW i3", "Voda"]);
      expect(await configError(page, { titles: { car: {} } })).toContain("titles.car must be a text or a mapping");
    });
    await test.step("odpojené auto a nápověda u obrázku auta mluví jazykem karty", async () => {
      await open(page, "full", 393, 852, "dark", "en");
      await page.getByRole("button", { name: "Open the car dashboard" }).click();
      await expect(page.locator(".car-hint")).toHaveText("Press and hold, or tap twice.");
      await update(page, { "sensor.wallbox_charge_status": "Disconnected" });
      await expect(stateLine(page, 1)).toHaveText("Unplugged");
    });
  });
});

// ------------------------------------------------------------------- baterie

test.describe("baterie (CURRENT_SPEC.md, Baterie)", () => {
  /** The websocket requests the card made on the fake hass (statistics of the history). */
  const requests = (page: Page) =>
    page.evaluate(() => {
      // @ts-expect-error test hook
      // Only the questions for statistics (the card also asks for the states of the helpers of the cycles).
      return (window.__test.requests as Array<{ type: string; statistic_ids: string[]; period: string; types: string[]; start_time: string; end_time: string }>).filter((item) => item.type === "recorder/statistics_during_period");
    });

  const openDetail = async (page: Page, key: "bat" | "batIn" = "bat") => {
    await page.locator(`.tile[data-tile="${key}"]`).click();
    await page.getByRole("button", { name: "Detail baterie" }).click();
    await page.locator(".bat-detail").waitFor();
  };

  const tab = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

  /** The label, value and sub text of every tile of the live values. */
  const kpis = (page: Page) =>
    page.locator(".bat-kpi").evaluateAll((items) => items.map((item) => [...item.querySelectorAll("span")].map((el) => el.textContent?.trim())));

  test("popup baterie: nabití, gauge z deseti pilulek s rezervou, odhad času, mikrotrend a jen směr dlaždice", async ({ page }) => {
    await open(page, "day");
    await page.locator('.tile[data-tile="batIn"]').click();
    const pop = popup(page, "Baterie");
    await expect(pop).toContainText("nabíjí 0,80 kW");
    await expect(pop.locator(".pop-big")).toHaveText("88 %");
    await expect(pop.getByRole("img", { name: "Nabití 88 %, rezerva 20 %" })).toBeVisible();
    // (100 − 88) % z 11,2 kWh při 0,8 kW = 1,68 h, zaokrouhleno na 5 minut.
    await expect(pop).toContainText("Plná za asi 1 h 15 min");
    await expect(pop).toContainText("Dnes nabito");
    await expect(pop).not.toContainText("Dnes vybito");
    await expect(pop.getByRole("button", { name: "Detail baterie" })).toBeVisible();
    // Deset pilulek po 10 %: první dvě (rezerva 20 %) oranžové, osmá z 80 %, poslední prázdná.
    const pills = await pop.locator(".pill").evaluateAll((items) =>
      items.map((item) => {
        const fill = item.querySelector<HTMLElement>("i")!;
        const style = getComputedStyle(item);
        return { width: fill.style.width, colour: fill.style.background, radius: style.borderRadius, motion: getComputedStyle(fill).transitionDuration };
      }),
    );
    expect(pills).toHaveLength(10);
    expect(pills.slice(0, 2).map((pill) => [pill.width, pill.colour])).toEqual([["100%", "var(--ed-warning)"], ["100%", "var(--ed-warning)"]]);
    expect(pills[8].width).toBe("80%");
    expect(pills[9].width).toBe("0%");
    // Zaoblené jsou jen vnější rohy první a poslední pilulky, nic se neanimuje.
    expect(pills[0].radius).toBe("8px 0px 0px 8px");
    expect(pills[9].radius).toBe("0px 8px 8px 0px");
    expect(pills.slice(1, 9).every((pill) => pill.radius === "0px")).toBe(true);
    expect(pills.every((pill) => pill.motion === "0s")).toBe(true);
    // Popup je list odspodu z jádra jako všechny popupy.
    await expect(popup(page, "Baterie").getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    // Vybíjení (Baterie vlevo): jiná věta a jen „Dnes vybito“.
    await open(page, "full");
    await page.locator('.tile[data-tile="bat"]').click();
    const out = popup(page, "Baterie");
    await expect(out).toContainText("vybíjí 351 W");
    await expect(out).toContainText("Vydrží asi 13 h 45 min");
    await expect(out).toContainText("Dnes vybito");
    await expect(out).not.toContainText("Dnes nabito");
    // Bez toku (pod prahem) věta s časem není; na rezervě je poznámka.
    await open(page, "grid");
    await page.locator('.tile[data-tile="bat"]').click();
    const rest = popup(page, "Baterie");
    await expect(rest).not.toContainText(/Plná za|Vydrží/);
    await update(page, { "sensor.goodwe_battery_state_of_charge": "15" });
    await expect(rest).toContainText("na rezervě");
  });

  test("detail baterie: Dnes (živé hodnoty, graf s osou, energie) a návrat Zpět / Hotovo / Escape", async ({ page }) => {
    await open(page, "full");
    await openDetail(page);
    const detail = page.locator(".bat-detail");
    await expect(detail).toHaveAttribute("role", "dialog");
    await expect(page.locator(".tile")).toHaveCount(0);
    await expect(tab(page, "Dnes")).toHaveAttribute("aria-checked", "true");
    await expect(detail.locator(".bat-huge")).toHaveText("65 %");
    await expect(detail.getByRole("img", { name: "Nabití 65 %, rezerva 20 %" })).toBeVisible();
    expect(await kpis(page)).toEqual([
      ["Výkon", "0,35 kW", "Vybíjí se"],
      ["Proud", "0,9 A", "vybíjecí"],
      ["Napětí", "294,9 V", "baterie"],
      ["Zátěž", "0,03 C", "výkon ÷ kapacita"],
    ]);
    // Graf Nabití a výkon: svislá osa (tři hodnoty nabití a výkon), údaj o bodu, posun šipkami.
    await expect(detail.locator(".bat-chart")).toBeVisible();
    const labels = await detail.locator(".bat-ylabel").allTextContents();
    expect(labels.slice(0, 3)).toEqual(["100 %", "50 %", "0 %"]);
    expect(labels).toHaveLength(6);
    await expect(detail.locator(".bat-read")).toContainText(/^teď\s·\s\d+ %\s·\s/);
    await detail.locator(".bat-chart input").focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowLeft");
    await expect(detail.locator(".bat-read")).toContainText(/^−\d+ h/);
    // 6 h: nová žádost jen na šest hodin.
    await tab(page, "6 h").click();
    await expect.poll(async () => (await requests(page)).some((item) => item.types.join() === "mean" && Date.parse(item.end_time) - Date.parse(item.start_time) === 6 * 3600000 && item.statistic_ids.includes("sensor.goodwe_battery_state_of_charge"))).toBe(true);
    // Energie dnes z denních čítačů.
    await expect(detail).toContainText("5,20 kWh");
    await expect(detail).toContainText("3,10 kWh");
    await expect(detail).toContainText("Čistě uloženo +2,10 kWh");
    // Pruh nabito/vybito: dva samostatné segmenty oddělené mezerou 2 px (zelená a modrá se nesmí slévat).
    const split = detail.locator(".bat-split");
    await expect(split.locator("> i")).toHaveCount(2);
    expect(await split.evaluate((el) => getComputedStyle(el).columnGap)).toBe("2px");
    // Zpět, Hotovo i Escape vrátí na kartu a zavřou i popup, ze kterého se detail otevřel.
    await detail.getByRole("button", { name: /Zpět/ }).click();
    await expect(page.locator(".bat-detail")).toHaveCount(0);
    await expect(page.locator(".pop")).toHaveCount(0);
    await openDetail(page);
    await page.getByRole("button", { name: "Hotovo" }).click();
    await expect(page.locator(".bat-detail")).toHaveCount(0);
    await expect(page.locator(".pop")).toHaveCount(0);
    await openDetail(page);
    await page.keyboard.press("Escape");
    await expect(page.locator(".bat-detail")).toHaveCount(0);
    await expect(page.locator(".tile")).toHaveCount(8);
  });

  test("detail baterie: Historie (1 den, 7 dní, 30 dní se pamatuje), energie, účinnost a pásma", async ({ page }) => {
    await open(page, "full");
    await openDetail(page);
    await tab(page, "Historie").click();
    // Výchozí je 1 den (battery.default_range); hodiny: 24 × 0,35 nabito a 24 × 0,30 vybito.
    await expect(tab(page, "1 den")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".bat-detail")).toContainText("Energie po hodinách");
    await expect.poll(() => kpis(page).then((items) => items.map((item) => item[1]))).toEqual(["8,4 kWh", "7,2 kWh", "85,7 %", "0,6", expect.stringMatching(/ %$/), expect.stringMatching(/ kW$/)]);
    const chart = page.locator(".bat-detail .bat-chart");
    await expect(chart).toBeVisible();
    await expect(page.locator(".bat-detail .bat-read")).toContainText(/čistě [+−]/);
    expect(await page.locator(".bat-band").count()).toBe(5);
    const shares = (await page.locator(".bat-band .pct").allTextContents()).map((text) => Number(text.replace(/\D/g, "")));
    expect(shares.reduce((sum, value) => sum + value, 0)).toBeGreaterThanOrEqual(98);
    expect(shares.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(102);
    // 7 dní: po dnech.
    await tab(page, "7 dní").click();
    await expect(page.locator(".bat-detail")).toContainText("Denní energie");
    await expect.poll(() => requests(page).then((items) => items.some((item) => item.period === "day" && item.types.join() === "change"))).toBe(true);
    await expect.poll(() => kpis(page).then((items) => items.slice(0, 2).map((item) => item[1]))).toEqual(["59 kWh", "50 kWh"]);
    expect(await page.evaluate(() => localStorage.getItem("ha-energie-dashboard:battery-range"))).toBe("7d");
    // Pamatuje se i po znovunačtení stránky.
    await open(page, "full");
    await openDetail(page);
    await tab(page, "Historie").click();
    await expect(tab(page, "7 dní")).toHaveAttribute("aria-checked", "true");
    // Bez uložené volby platí battery.default_range.
    await page.evaluate(() => localStorage.clear());
    await open(page, "full");
    await reconfigure(page, { battery: { ...example().battery, default_range: "30d" } });
    await openDetail(page);
    await tab(page, "Historie").click();
    await expect(tab(page, "30 dní")).toHaveAttribute("aria-checked", "true");
  });

  test("detail baterie: Zdraví (stav, kapacita, vyvážení článků jako rozdíl v mV, teplota, životnost, diagnostika)", async ({ page }) => {
    await open(page, "full");
    await openDetail(page);
    await tab(page, "Zdraví").click();
    const detail = page.locator(".bat-detail");
    await expect(detail).toContainText("Baterie je v pořádku");
    await expect(detail).toContainText("Bez chyb a varování");
    const row = (name: string) => detail.locator(".bat-card.flush").filter({ hasText: name }).first();
    await expect(row("Kapacita")).toContainText("98 %");
    await expect(row("Kapacita")).toContainText("využitelná ≈ 11,0 kWh z 11,2 kWh");
    await expect(row("Kapacita").locator(".bat-row")).toBeDisabled();
    await expect(row("Vyvážení článků")).toContainText("5 mV");
    await expect(row("Vyvážení článků")).toContainText("Výborné");
    await expect(row("Teplota")).toContainText("26 °C");
    await expect(row("Teplota")).toContainText("nejteplejší článek · rozptyl 3 °C");
    await expect(row("Životnost")).toContainText("181 cyklů");
    await expect(row("Životnost")).toContainText("účinnost celkem 74,4 %");
    // Diagnostika tak, jak ji střídač hlásí.
    await expect(detail).toContainText("Režim");
    await expect(detail).toContainText("Discharge");
    await expect(detail).toContainText("Limit nabíjení");
    await expect(detail).toContainText("30 A");
    await expect(detail).toContainText("žádné");
    // Codes of the inverter and the charge anomaly: 0 and off are „žádné“, anything else stands out; no entity data is „––“.
    const line = (name: string) => detail.locator(".bat-line").filter({ hasText: name }).locator("b");
    await expect(line("Kód chyby střídače")).toHaveText("žádné");
    await expect(line("Anomálie nabití")).toHaveText("žádné");
    await update(page, { "sensor.goodwe_error_codes": "512", "binary_sensor.baterie_anomalie_soc": "on", "sensor.goodwe_warning_code": "unavailable" });
    await expect(line("Kód chyby střídače")).toHaveText("512");
    await expect(line("Kód varování střídače")).toHaveText("––");
    await expect(line("Anomálie nabití")).toHaveText("klesá rychleji, než má");
    await update(page, { "sensor.goodwe_error_codes": "0", "binary_sensor.baterie_anomalie_soc": "off", "sensor.goodwe_warning_code": "0" });
    // Vyvážení: jedna čára rozdílu v mV od nuly nad zeleným pásem „výborné do 15 mV“; napětí článků jsou v údaji pod prstem.
    await row("Vyvážení článků").locator(".bat-row").click();
    await expect(row("Vyvážení článků").locator(".bat-row")).toHaveAttribute("aria-expanded", "true");
    await expect(row("Vyvážení článků").locator(".bat-read")).toContainText(/rozdíl \d+ mV\s·\smin 3,3\d\d V\s·\smax 3,3\d\d V/);
    const gapLabels = await row("Vyvážení článků").locator(".bat-ylabel").allTextContents();
    expect(gapLabels).toHaveLength(3);
    expect(gapLabels[0]).toMatch(/ mV$/);
    expect(gapLabels[1]).toBe("15 mV");
    expect(gapLabels[2]).toBe("0");
    await expect(row("Vyvážení článků")).toContainText("výborné do 15 mV");
    await expect(row("Vyvážení článků")).not.toContainText("min–max");
    await expect(row("Vyvážení článků")).not.toContainText("průměr");
    expect(await row("Vyvážení článků").locator(".bat-chart g path").count()).toBe(2); // plocha a čára
    const asked = (await requests(page)).filter((item) => item.statistic_ids.includes("sensor.goodwe_battery_min_cell_voltage"));
    expect(asked[0]).toMatchObject({ period: "5minute", types: ["mean", "state"] });
    // Teplota: v každém okamžiku nejnižší, nejvyšší a teplota baterie.
    await row("Teplota").locator(".bat-row").click();
    await expect(row("Teplota").locator(".bat-read")).toContainText(/min \d+,\d\s·\sbaterie \d+,\d\s·\smax \d+,\d °C/);
    await expect(row("Teplota")).toContainText("23,8 °C");
    await expect(row("Teplota")).toContainText("Střídač, vzduch");
    await expect(row("Teplota")).toContainText("33,5 °C");
    // Životnost: ekvivalentní cykly v čase a čítače.
    await row("Životnost").locator(".bat-row").click();
    await expect(row("Životnost")).toContainText(/Celkem nabito\s*2.731 kWh/);
    await expect(row("Životnost").locator(".bat-read")).toContainText(/\s·\s\d+,\d cyklů/);
    // 7 dní: hodinové statistiky.
    await tab(page, "7 dní").click();
    await expect.poll(() => requests(page).then((items) => items.some((item) => item.period === "hour" && item.statistic_ids.includes("sensor.goodwe_battery_min_cell_voltage")))).toBe(true);
    // Chyba střídače je odchylka.
    await update(page, { "sensor.goodwe_battery_error": "E-102" });
    await expect(detail).toContainText("Chyba E-102");
    await expect(detail.locator(".bat-title")).toHaveClass(/warn/);
  });

  test("detail baterie: bez dat a bez statistik je „––“, nikdy vymyšlená křivka", async ({ page }) => {
    for (const stats of ["none", "error"]) {
      await page.setViewportSize({ width: 393, height: 852 });
      await page.goto(`/tests/energie/harness.html?s=full&stats=${stats}`);
      await page.locator(".tile").first().waitFor();
      await page.locator('.tile[data-tile="bat"]').click();
      await page.getByRole("button", { name: "Detail baterie" }).click();
      await expect(page.locator(".bat-detail .bat-nodata")).toContainText("–– bez dat");
      await tab(page, "Historie").click();
      await expect(page.locator(".bat-detail .bat-nodata").first()).toContainText("–– bez dat");
      await expect.poll(() => kpis(page).then((items) => items.slice(0, 4).map((item) => item[1]))).toEqual(["––", "––", "––", "––"]);
      await tab(page, "Zdraví").click();
      await page.locator(".bat-detail .bat-card.flush").filter({ hasText: "Vyvážení článků" }).locator(".bat-row").click();
      await expect(page.locator(".bat-detail .bat-nodata")).toContainText("–– bez dat");
      // Živé hodnoty z entit zůstávají.
      await expect(page.locator(".bat-detail")).toContainText("5 mV");
    }
    // Bez jediné entity baterie: Bez dat, žádné číslo.
    await open(page, "missing");
    await openDetail(page);
    await expect(page.locator(".bat-huge")).toHaveText("––");
    await tab(page, "Zdraví").click();
    await expect(page.locator(".bat-detail")).toContainText("Bez dat");
    await expect(page.locator(".bat-detail")).toContainText("Baterie neposílá data");
  });

  test("detail baterie: bez vodorovného posouvání od 320 px, cíle aspoň 44 px a přístupnost (tmavý i světlý režim)", async ({ page }) => {
    test.setTimeout(240000);
    for (const theme of ["dark", "light"] as const) {
      for (const width of [320, 375, 430, 768]) {
        await open(page, "full", width, 852, theme);
        await openDetail(page);
        for (const name of ["Dnes", "Historie", "Zdraví"]) {
          await tab(page, name).click();
          if (name === "Zdraví") {
            for (const title of ["Vyvážení článků", "Teplota", "Životnost"]) {
              await page.locator(".bat-detail .bat-card.flush").filter({ hasText: title }).locator(".bat-row").click();
            }
          }
          await settle(page);
          const at = `${theme} ${width} ${name}`;
          const layout = await page.evaluate((tag) => {
            const root = document.querySelector(tag)!.shadowRoot!;
            const page = root.querySelector(".page")!.getBoundingClientRect();
            const over = [...root.querySelectorAll<HTMLElement>(".bat-detail *")].filter((el) => !el.closest("svg") && el.getBoundingClientRect().width > 0 && (el.getBoundingClientRect().right > page.right + 0.5 || el.getBoundingClientRect().left < page.left - 0.5)).length;
            const targets = [...root.querySelectorAll<HTMLElement>(".bat-link, .bat-row, .bat-open")].map((el) => el.getBoundingClientRect().height);
            const segmented = [...root.querySelectorAll("hdk-segmented:not([compact])")].flatMap((host) => [...(host.shadowRoot?.querySelectorAll<HTMLElement>("button") ?? [])].map((el) => el.getBoundingClientRect().height));
            return { scrollWidth: document.documentElement.scrollWidth, over, targets, segmented };
          }, CARD);
          expect(layout.scrollWidth, at).toBeLessThanOrEqual(width);
          expect(layout.over, at).toBe(0);
          for (const height of [...layout.targets, ...layout.segmented]) expect(height, at).toBeGreaterThanOrEqual(44);
          // The segmented control moves its label colour for 0.28 s after a click: measure when it stands still.
          await page.waitForTimeout(450);
          if (width === 393 || width === 375) expect(await axeViolations(page), at).toEqual([]);
        }
      }
    }
    // Popup baterie: také bez porušení (axe měří hotový list, ne jeho náběh).
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const theme of ["dark", "light"] as const) {
      await open(page, "day", 393, 852, theme);
      await page.locator('.tile[data-tile="batIn"]').click();
      await expect(page.locator(".bat-pop")).toBeVisible();
      expect(await axeViolations(page), `popup ${theme}`).toEqual([]);
    }
  });

  test("detail baterie: en a sv bez českého textu", async ({ page }) => {
    test.setTimeout(120000);
    for (const lang of ["en", "sv"]) {
      await open(page, "full", 393, 852, "dark", lang);
      await page.locator('.tile[data-tile="bat"]').click();
      await page.locator(".bat-open").click();
      for (const index of [0, 1, 2]) {
        await page.locator("hdk-segmented").first().getByRole("radio").nth(index).click();
        if (index === 2) {
          for (const row of await page.locator(".bat-detail .bat-row:not([disabled])").all()) await row.click();
        }
        await settle(page);
        const text = await page.locator(".bat-detail").evaluate((el) => el.textContent ?? "");
        expect(text, `${lang} ${index}`).not.toMatch(/[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/);
      }
    }
  });

  // ---------------------------------------------------------------- slunce

  test.describe("slunce (CURRENT_SPEC.md, Slunce)", () => {
    // Slunce závisí na hodině dne (před západem a po něm), proto je čas pevný: čtvrtek 30. 10. 2026 ve 13:20.
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-10-30T13:20:00+01:00"));
    });
    const openSun = async (page: Page, scenario = "day", width = 393, theme: "dark" | "light" = "dark", lang = "cs") => {
      await open(page, scenario, width, 852, theme, lang);
      await page.locator('.tile[data-tile="sun"]').click();
      await page.locator(".sun-pop .bat-open").click();
      await page.locator(".sun-detail").waitFor();
    };

    test("popup: výkon teď, kam slunce jde, dnes zatím s kolečkem a podílem možného do teď, začátek a konec výroby", async ({ page }) => {
      await open(page, "day");
      await page.locator('.tile[data-tile="sun"]').click();
      const pop = popup(page, "Slunce");
      await expect(pop).toContainText("Vyrábí");
      await expect(pop.locator(".pop-big")).toHaveText("6,80 kW");
      // Kam teď slunce jde: jen pruh v barvách dlaždic (dům, auto, bojler, baterie, síť), bez legendy, aby popup nebyl roztažený.
      await expect(pop.locator(".sun-legend")).toHaveCount(0);
      await expect(pop.getByRole("img", { name: "Dům 0,50 kW, Auto 4,10 kW, Bojler 1,20 kW, Baterie 0,80 kW, Do sítě 0,20 kW" })).toBeVisible();
      await expect(pop.locator(".sun-sofar")).toContainText("Dnes zatím");
      await expect(pop.locator(".sun-sofar")).toContainText("18,4 kWh");
      await expect(pop.locator(".sun-sofar hdk-ring")).toBeVisible();
      await expect(pop.locator(".pop-row").first()).toContainText("Začala");
      await expect(pop.locator(".pop-row").nth(1)).toContainText("Skončí asi");
      // Podíl možného do teď: produkce od půlnoci proti křivce možného od půlnoci do teď.
      await expect(pop.locator(".sun-sofar")).toContainText(/\d+ % možného do teď/);
      // Escape zavře popup, Detail slunce otevře detail a Escape ho zavře.
      await page.keyboard.press("Escape");
      await expect(pop).toHaveCount(0);
      await page.locator('.tile[data-tile="sun"]').click();
      await page.getByRole("button", { name: "Detail slunce" }).click();
      await expect(page.locator(".sun-detail")).toBeVisible();
      await expect(page.locator(".tile")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.locator(".sun-detail")).toHaveCount(0);
      await expect(page.locator(".tile").first()).toBeVisible();
      // Večer bez výroby: „bez výroby“, žádný tok.
      await open(page, "full");
      await page.locator('.tile[data-tile="sun"]').click();
      await expect(popup(page, "Slunce")).toContainText("bez výroby");
    });

    test("detail Dnes: výkon teď, graf s křivkou možného, dlaždice, kam slunce šlo, ⓘ otevře a zavře bublinu; Zpět a Hotovo", async ({ page }) => {
      await openSun(page);
      const detail = page.locator(".sun-detail");
      await expect(tab(page, "Dnes")).toHaveAttribute("aria-checked", "true");
      await expect(detail.locator(".bat-huge")).toHaveText("6,80 kW");
      await expect(detail.locator(".bat-chart")).toBeVisible();
      await expect(detail.locator(".bat-legend").first()).toContainText("Výroba");
      await expect(detail.locator(".bat-legend").first()).toContainText("Možné");
      await expect(detail.locator(".bat-legend").first()).toContainText("Předpověď");
      // Čtení pod prstem: čas, výkon a možné.
      await expect(detail.locator(".bat-read").first()).toContainText(/\d+:\d\d\s·\s.*kW/);
      // Svislé vodicí linky po celých hodinách (6 až 10 dělení), popsané časem; krajní linky popisek nemají.
      const hourLabels = (await detail.locator(".bat-axis.ticks span").allTextContents()).filter(Boolean);
      expect(hourLabels.length).toBeGreaterThanOrEqual(4);
      for (const label of hourLabels) expect(label).toMatch(/^\d{2}$/); // celé hodiny bez minut
      const tiles = await kpis(page);
      expect(tiles.map((item) => item[0])).toEqual(["Dnes zatím", "Špička dnes", "Výroba začala", "Skončí asi"]);
      // Kam dnes slunce šlo: dům, baterie a síť z denních součtů (18,4 − 5,2 − 4,9 = 8,3 kWh do domu).
      await expect(detail.locator(".sun-legend").last()).toContainText("Dům8,30");
      await expect(detail.locator(".sun-legend").last()).toContainText("Baterie5,20");
      // Nápověda jen po klepnutí, druhé klepnutí ji zavře, nic neposune.
      const before = await detail.evaluate((el) => el.getBoundingClientRect().height);
      await detail.locator("hdk-info button").first().click();
      await expect(detail.locator("hdk-info .note")).toContainText("Křivka „možné“");
      expect(await detail.evaluate((el) => el.getBoundingClientRect().height)).toBe(before);
      await detail.locator("hdk-info button").first().click();
      await expect(detail.locator("hdk-info .note")).toHaveCount(0);
      await page.getByRole("button", { name: "‹ Zpět" }).click();
      await expect(page.locator(".sun-detail")).toHaveCount(0);
      await openSun(page);
      await page.getByRole("button", { name: "Hotovo" }).click();
      await expect(page.locator(".sun-detail")).toHaveCount(0);
      await expect(page.locator(".sun-pop")).toHaveCount(0);
    });

    test("detail Historie: 7 a 30 dní se pamatuje, Celkem a Denní doba mají stejnou výšku, pět bloků dne, dobré dny", async ({ page }) => {
      await openSun(page);
      await tab(page, "Historie").click();
      const detail = page.locator(".sun-detail");
      await expect(tab(page, "7 dní")).toHaveAttribute("aria-checked", "true");
      await expect(detail.locator(".bat-huge")).toContainText("kWh");
      await expect(detail).toContainText("Posledních 7 dní");
      await expect(detail).toContainText("možného");
      // Celkem: sloupce po dnech a možné; Denní doba: plošný graf o pěti blocích a klíč.
      const card = detail.locator(".bat-card").filter({ hasText: "Výroba po dnech" });
      await expect(card.locator("svg rect[style*='--ed-sun']").first()).toBeVisible();
      const heightTotal = await card.evaluate((el) => el.getBoundingClientRect().height);
      const parts = () => card.evaluate((el) => [...el.children].map((child) => `${child.tagName.toLowerCase()}.${[...child.classList].join(".")} ${child.getBoundingClientRect().height.toFixed(1)}`).join(" | "));
      const partsTotal = await parts();
      await card.getByRole("radio", { name: "Denní doba" }).click();
      await expect(card.locator("svg polygon")).toHaveCount(5);
      await expect(card.locator(".sun-blocks > span")).toHaveCount(5);
      expect(await card.evaluate((el) => el.getBoundingClientRect().height), `Celkem: ${partsTotal}; Denní doba: ${await parts()}`).toBe(heightTotal);
      expect((await detail.locator(".bat-kpi .sub").allTextContents()).join(" ")).toMatch(/Nejlepší den[\s\S]*Nejhorší den[\s\S]*Špička[\s\S]*Délka výroby/);
      await expect(detail.locator(".sun-two")).toContainText("Východ a západ");
      await expect(detail.locator(".sun-two")).toContainText("Dobré dny");
      // 30 dní, zapamatované po novém otevření.
      await tab(page, "30 dní").click();
      await expect(detail).toContainText("Posledních 30 dní");
      await page.getByRole("button", { name: "Hotovo" }).click();
      await openSun(page);
      await tab(page, "Historie").click();
      await expect(tab(page, "30 dní")).toHaveAttribute("aria-checked", "true");
      // Bez předpovědi nejsou data pro kartu „Jak se předpověď trefovala“.
      await expect(detail).not.toContainText("Jak se předpověď trefovala");
    });

    test("detail Výhled: odhad s ≈, rozsahem a jistotou, pět dní, dnes do večera a dlaždice; bez předpovědi jen odhad z tempa", async ({ page }) => {
      await openSun(page, "day&forecast=1");
      await tab(page, "Výhled").click();
      const detail = page.locator(".sun-detail");
      await expect(detail.locator(".sun-est")).toContainText("≈");
      await expect(detail).toContainText("pravděpodobně");
      await expect(detail.locator(".sun-conf")).toContainText(/Jistota (nízká|střední|vysoká)/);
      await expect(detail.locator(".sun-five-row")).toHaveCount(5);
      await expect(detail.locator(".sun-five-row").nth(1)).toContainText("≈ 9,60");
      await expect(detail.locator(".sun-five-row").nth(1)).toContainText("déšť");
      await expect(detail.locator(".sun-five-row").nth(4)).toContainText("≈ 14,9");
      await expect(detail.locator(".sun-five-row").nth(4)).toContainText("10–14 h");
      await expect(detail.locator(".sun-five-row").first().locator(".strip i.now")).toHaveCount(1);
      await expect(detail).toContainText("Dnes do večera");
      await expect(detail).toContainText("Baterie v 06:00");
      await expect(detail).toContainText("Baterie teď");
      await expect(detail).toContainText("Slunce do 22:00");
      await expect(detail).toContainText("Dům do 22:00");
      // Žádný přepínač auta: auto se počítá samo podle pravidla wallboxu, když není odpojené.
      await expect(detail.locator(".sun-line hdk-segmented")).toHaveCount(0);
      const tiles = await kpis(page);
      expect(tiles.map((item) => item[0])).toEqual(["Den", "Nejlepší den"]);
      expect(tiles[1][1]).toMatch(/^(Dnes|Sobota|Neděle|Pondělí|Úterý)$/);
      // Předpověď má v historii kartu přesnosti.
      await tab(page, "Historie").click();
      await expect(detail).toContainText("Jak se předpověď trefovala");
      // Bez předpovědi: odhad z tempa, žádné další dny a žádný vymyšlený den.
      await openSun(page, "day");
      await tab(page, "Výhled").click();
      await expect(page.locator(".sun-detail .sun-est")).toContainText("≈");
      await expect(page.locator(".sun-detail .sun-five-row")).toHaveCount(0);
    });

    test("bez statistik a bez entit je „––“, nikdy vymyšlená křivka", async ({ page }) => {
      for (const stats of ["none", "error"]) {
        await page.setViewportSize({ width: 393, height: 852 });
        await page.goto(`/tests/energie/harness.html?s=day&stats=${stats}`);
        await page.locator(".tile").first().waitFor();
        await page.locator('.tile[data-tile="sun"]').click();
        await page.locator(".sun-pop .bat-open").click();
        await expect(page.locator(".sun-detail .bat-nodata")).toContainText("–– bez dat");
        await expect(page.locator(".sun-detail .bat-chart")).toHaveCount(0);
        await tab(page, "Historie").click();
        await expect(page.locator(".sun-detail .bat-huge")).toHaveText("––");
        await expect(page.locator(".sun-detail .bat-nodata").first()).toContainText("–– bez dat");
        await tab(page, "Výhled").click();
        await expect(page.locator(".sun-detail .sun-five-row")).toHaveCount(0);
      }
      await open(page, "unavailable");
      await page.locator('.tile[data-tile="sun"]').click();
      const pop = popup(page, "Slunce");
      await expect(pop.locator(".pop-big")).toHaveText("––");
    });

    test("konfigurace: forecast.* má výchozí hodnoty a špatná hodnota pojmenuje klíč", async ({ page }) => {
      await open(page, "day");
      expect(await configError(page, { forecast: { default_range: "1d" } })).toMatch(/forecast\.default_range must be one of 7d, 30d/);
      expect(await configError(page, { forecast: { learn_days: 2 } })).toMatch(/forecast\.learn_days must be a whole number from 3 to 90/);
      expect(await configError(page, { forecast: { strip_from: 17, strip_to: 6 } })).toMatch(/forecast\.strip_from \(17\) must be below forecast\.strip_to \(6\)/);
      expect(await configError(page, { forecast: { car_start_soc: 20, car_stop_soc: 30 } })).toMatch(/forecast\.car_stop_soc \(30\) must be below forecast\.car_start_soc \(20\)/);
      expect(await configError(page, { forecast: { weather: "sensor.x" } })).toMatch(/forecast\.weather/);
      expect(await configError(page, { forecast: { energy_today: "sensor.energy_production_today", weather: "weather.home" } })).toBe("");
    });

    test("en a sv: žádný český text v popupu ani v detailu", async ({ page }) => {
      for (const lang of ["en", "sv"]) {
        await open(page, "day&forecast=1", 393, 852, "dark", lang);
        await page.locator('.tile[data-tile="sun"]').click();
        const popText = await page.locator(".sun-pop").evaluate((el) => el.textContent ?? "");
        expect(popText, lang).not.toMatch(/[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/);
        await page.locator(".sun-pop .bat-open").click();
        for (const index of [0, 1, 2]) {
          await page.locator("hdk-segmented").first().getByRole("radio").nth(index).click();
          await page.locator("hdk-info button").first().click();
          await settle(page);
          const text = await page.locator(".sun-detail").evaluate((el) => `${el.textContent ?? ""} ${[...el.querySelectorAll("hdk-info")].map((info) => info.getAttribute("text") ?? "").join(" ")}`);
          expect(text, `${lang} ${index}`).not.toMatch(/[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/);
        }
      }
    });

    test("rozložení od 320 px bez posouvání, cíle aspoň 44 px a přístupnost (tmavý i světlý režim, všechny záložky)", async ({ page }) => {
      test.setTimeout(240000);
      for (const theme of ["dark", "light"] as const) {
        for (const width of [320, 393, 768]) {
          await openSun(page, "day&forecast=1", width, theme);
          for (const name of ["Dnes", "Historie", "Výhled"]) {
            await tab(page, name).click();
            await page.locator("hdk-info button").first().click();
            await settle(page);
            const at = `${theme} ${width} ${name}`;
            const layout = await page.evaluate((tag) => {
              const root = document.querySelector(tag)!.shadowRoot!;
              const page = root.querySelector(".page")!.getBoundingClientRect();
              const over = [...root.querySelectorAll<HTMLElement>(".sun-detail *")].filter((el) => !el.closest("svg") && el.getBoundingClientRect().width > 0 && (el.getBoundingClientRect().right > page.right + 0.5 || el.getBoundingClientRect().left < page.left - 0.5)).length;
              const infos = [...root.querySelectorAll("hdk-info")].map((info) => info.shadowRoot!.querySelector("button")!);
              const targets = [...root.querySelectorAll<HTMLElement>(".bat-link"), ...infos].map((el) => el.getBoundingClientRect().height);
              return { scrollWidth: document.documentElement.scrollWidth, over, targets };
            }, CARD);
            expect(layout.scrollWidth, at).toBeLessThanOrEqual(width);
            expect(layout.over, at).toBe(0);
            for (const height of layout.targets) expect(height, at).toBeGreaterThanOrEqual(44);
            if (width === 393) expect(await axeViolations(page), at).toEqual([]);
          }
        }
      }
    });
  });
});

test.describe("časová osa auta (src/car-timeline.ts)", () => {
  test("Boost přes půlnoc, oblačný den v Přetokách, neznámý stav wallboxu", async () => {
    const { timeline } = await import("../../src/energie/car-timeline.ts");
    const { cs } = await import("../../src/energie/translations/cs.ts");
    const midnight = new Date(2026, 10, 16).getTime();
    const at = (h: number, m: number) => midnight + (h * 60 + m) * 60000;
    const pct = (v: number) => `${Math.round(v)} %`;
    const clock = (ms: number) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
    // Boost on since 22:30 yesterday, ends at 1:10 at the target.
    const night = timeline({
      boost: [{ at: at(-1, 0), state: "on" }, { at: at(1, 10), state: "off" }],
      mode: [{ at: at(-1, 0), state: "Boost" }, { at: at(1, 10), state: "Přetoky" }],
      end: [{ at: at(-1, 0), state: "" }, { at: at(1, 10), state: `cil|x|75.1|9.8` }],
    }, midnight, cs as never, pct, clock);
    expect(night.map((r) => r.title)).toEqual(["Boost běží od včera", "Boost skončil: auto na cíli"]);
    expect(night[1].detail).toEqual(["režim Přetoky", "auto\u00a075 %", "dodáno 9,8\u00a0kWh"]);
    // A cloudy day: the AZ Router starts and stops five times; one row with the count and the last time.
    const status = [{ at: at(9, 0), state: "Waiting" }];
    for (let k = 0; k < 5; k++) status.push({ at: at(11, k * 20), state: "Charging" }, { at: at(11, k * 20 + 7), state: "Waiting" });
    const cloudy = timeline({ status }, midnight, cs as never, pct, clock);
    expect(cloudy).toHaveLength(1);
    expect(cloudy[0].title).toBe("Nabíjelo z přetoku 5× (AZ Router rozjíždí a zastavuje)");
    expect(cloudy[0].detail).toEqual(["naposledy 12:27"]);
    // A state the card does not know is shown as it is (CURRENT_SPEC.md, Wallbox).
    const fault = timeline({ status: [{ at: at(9, 0), state: "Waiting" }, { at: at(10, 0), state: "Error" }] }, midnight, cs as never, pct, clock);
    expect(fault.map((r) => r.title)).toEqual(["wallbox hlásí Error"]);
  });
});

