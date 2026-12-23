import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { axeViolations, joinedLines } from "../support/helpers";

// CURRENT_SPEC.md jádra, Popup Topení / Klimatizace.

type Call = { domain?: string; service?: string; data?: Record<string, unknown>; ws?: Record<string, unknown> };
const calls = (page: Page) => page.evaluate(() => (window as any).calls as Call[]);
async function open(page: Page, query = "") {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(`/tests/core/climate.html?${query}`);
  await page.waitForFunction(() => (window as any).ready === true);
  await page.locator("hdk-climate hdk-tile").first().waitFor();
}
const room = (page: Page, name: string) => page.locator(".rooms hdk-tile").filter({ hasText: name }).first();
const big = (page: Page) => page.locator("hdk-climate .big");

test("klimatizace: dlaždice místností se stavem slovem, vybraná jen barvou a aria-pressed, vypnutá nevybraná je obrys", async ({ page }) => {
  await open(page);
  const tiles = await page.locator(".rooms hdk-tile").evaluateAll((items) => items.map((item: any) => [item.name, item.text, item.state, item.pressed]));
  expect(tiles).toEqual([
    ["Obývák", "Chlazení · 22°", "on", true],
    ["Ložnice", "WindFree · 24°", "idle", false],
    ["Maxík", "Vypnuto", "off", false],
    ["Mikuláš", "Vypnuto", "off", false],
  ]);
  await expect(big(page)).toHaveText("22°");
  await expect(page.locator("hdk-climate .sub")).toHaveText("Teď 23,4 °C");
});

test("klepnutí na zapnutou vybere všechny zapnuté, na vypnutou všechny vypnuté; různé cíle jako rozsah bez jezdce", async ({ page }) => {
  await open(page);
  await room(page, "Ložnice").click();
  expect(await page.evaluate(() => (window as any).climate.selected)).toEqual(["climate.a", "climate.b"]);
  await expect(big(page)).toHaveText("22–24°");
  await expect(page.locator("hdk-climate .sub")).toHaveText("Cíl: Obývák 22° · Ložnice 24°");
  expect(await page.locator("hdk-slider").evaluate((slider: any) => [slider.mixed, slider.marks])).toEqual([true, [22, 24]]);
  const notes = page.locator("hdk-climate .note");
  // Text z částí: zalomí se jen v místě tečky.
  expect((await joinedLines(notes.first())).join(" · ")).toBe("Různé režimy: Obývák Chlazení · Ložnice WindFree");
  await expect(notes.nth(1)).toHaveText("První změna nastaví všechny vybrané stejně.");
  await room(page, "Maxík").click();
  expect(await page.evaluate(() => (window as any).climate.selected)).toEqual(["climate.c", "climate.d"]);
  expect(await calls(page)).toEqual([]);
});

test("změna se pošle 2 s (tady 0,3 s) po poslední změně, mezitím jen malá ikona; teplota po celých stupních", async ({ page }) => {
  await open(page, "selected=climate.a,climate.b");
  await page.locator("hdk-slider input").fill("25");
  await page.locator("hdk-slider input").dispatchEvent("change");
  await expect(page.locator("hdk-climate .busy")).toBeVisible();
  await expect(big(page)).toHaveText("25°");
  expect(await calls(page)).toEqual([]);
  await expect.poll(() => calls(page)).toEqual([
    { domain: "climate", service: "set_temperature", data: { entity_id: "climate.a", temperature: 25 } },
    { domain: "climate", service: "set_temperature", data: { entity_id: "climate.b", temperature: 25 } },
  ]);
  await expect(page.locator("hdk-climate .busy")).toHaveCount(0);
});

test("režim WindFree jedním klepnutím; Vypnout za 3 h naplánuje vypnutí; zavření (flush) pošle hned", async ({ page }) => {
  await open(page, "delay=60000");
  const modes = page.locator(".modes hdk-tile");
  await expect(modes).toHaveText(["Vypnuto", "Chlazení", "WindFree", "Topení", "Větrání", "Sušení", "Auto", "Spánek"]);
  await modes.filter({ hasText: "WindFree" }).click();
  await page.locator("hdk-segmented").getByRole("radio", { name: "3 h" }).click();
  await expect(page.locator("hdk-climate .footer")).toContainText("Běží do");
  expect(await calls(page)).toEqual([]);
  await page.evaluate(() => (window as any).climate.flush());
  const sent = await calls(page);
  expect(sent.slice(0, 2).map((call) => call.data)).toEqual([
    { entity_id: "climate.a", hvac_mode: "cool" },
    { entity_id: "climate.a", preset_mode: "wind_free" },
  ]);
  expect((sent[2].ws as any).sequence[1]).toEqual({ condition: "state", entity_id: "climate.a", state: "cool" });
});

test("topení: půl stupně, posunutí teploty z Plánu je Ručně do změny plánu; Boost je 25° na 30 min", async ({ page }) => {
  await open(page, "system=heating&delay=60000");
  await expect(big(page)).toHaveText("21°");
  await page.locator("hdk-slider input").fill("22.5");
  await page.locator("hdk-slider input").dispatchEvent("change");
  await expect(big(page)).toHaveText("22,5°");
  await expect(page.locator("hdk-segmented").first().locator('[aria-checked="true"]')).toHaveText("Ručně");
  await expect(page.locator("hdk-climate .footer")).toHaveText("Do další změny plánu, potom zpět na plán.");
  await page.evaluate(() => (window as any).climate.flush());
  expect(await calls(page)).toEqual([{ domain: "tado_ce", service: "set_climate_timer", data: { entity_id: "climate.a", temperature: 22.5, overlay: "next_time_block" } }]);
  await page.locator("hdk-segmented").first().getByRole("radio", { name: "Boost" }).click();
  await page.evaluate(() => (window as any).climate.flush());
  expect((await calls(page))[1].data).toEqual({ entity_id: "climate.a", temperature: 25, time_period: "00:30:00" });
});

test("bez akce Tado CE není „Ručně platí“ ani Boost; neaktivní segment má ztlumený jezdec; dvě běžící klimatizace v různých režimech mají Vypnout za", async ({ page }) => {
  await open(page, "system=heating&notimer=1");
  await expect(page.locator("hdk-climate h3")).toHaveText(["Režim"]);
  await expect(page.locator("hdk-segmented").getByRole("radio")).toHaveText(["Plán", "Ručně", "Vypnuto"]);
  await open(page, "system=heating");
  const thumb = page.locator("hdk-segmented").nth(1).locator(".thumb");
  expect(await thumb.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.5");
  await open(page, "selected=climate.a,climate.b");
  await expect(page.locator("hdk-segmented").getByRole("radio", { name: "3 h" })).toBeEnabled();
});

test("klimatizace: síla větru a směr proudění z atributů entity; odkaz na detail jen u jedné místnosti", async ({ page }) => {
  await open(page, "delay=60000");
  await expect(page.locator("hdk-climate h3")).toHaveText(["Režim", "Síla větru", "Směr proudění", "Vypnout za"]);
  const fan = page.locator("hdk-segmented").nth(0);
  await expect(fan.getByRole("radio")).toHaveText(["Auto", "Slabě", "Středně", "Silně", "Turbo"]);
  await expect(fan.locator('[aria-checked="true"]')).toHaveText("Auto");
  await fan.getByRole("radio", { name: "Silně" }).click();
  await page.locator("hdk-segmented").nth(1).getByRole("radio", { name: "Všude" }).click();
  await page.evaluate(() => (window as any).climate.flush());
  expect(await calls(page)).toEqual([
    { domain: "climate", service: "set_fan_mode", data: { entity_id: "climate.a", fan_mode: "high" } },
    { domain: "climate", service: "set_swing_mode", data: { entity_id: "climate.a", swing_mode: "both" } },
  ]);
  await page.getByRole("button", { name: "Detail a historie" }).click();
  expect((await calls(page)).at(-1)).toEqual({ moreInfo: "climate.a" });
  await room(page, "Ložnice").click();
  await expect(page.getByRole("button", { name: "Detail a historie" })).toHaveCount(0);
});

test("topení: Ručně platí má 30 min", async ({ page }) => {
  await open(page, "system=heating&selected=climate.b");
  await expect(page.locator("hdk-segmented").nth(1).getByRole("radio")).toHaveText(["Do plánu", "30 min", "1 h", "3 h", "Trvale"]);
  // A short label keeps the control at its usual height (k „Do změny plánu“ na třech řádcích: „Q237 … 2 ano“).
  expect(await page.locator("hdk-segmented").nth(1).locator(".track").evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(50);
});

test("topení: Vypnuto má dobu; ruční cíl 5 °C se čte jako Vypnuto", async ({ page }) => {
  await open(page, "system=heating&delay=60000");
  await page.locator("hdk-segmented").first().getByRole("radio", { name: "Vypnuto" }).click();
  // Without a choice Vypnuto holds until changed, as before: the mode `off` of the entity.
  await expect(page.locator("hdk-climate h3").nth(1)).toHaveText("Vypnuto platí");
  await expect(page.locator("hdk-segmented").nth(1).locator('[aria-checked="true"]')).toHaveText("Trvale");
  await expect(page.locator("hdk-climate .footer")).toHaveText("Vypnuto, dokud ho nezapneš.");
  await page.locator("hdk-segmented").nth(1).getByRole("radio", { name: "1 h" }).click();
  await expect(page.locator("hdk-climate .footer")).toHaveText(/^Vypnuto do \d{1,2}:\d{2}, potom zpět na plán\.$/);
  await page.evaluate(() => (window as any).climate.flush());
  expect(await calls(page)).toEqual([{ domain: "tado_ce", service: "set_climate_timer", data: { entity_id: "climate.a", temperature: 5, time_period: "01:00:00" } }]);
  // What Tado then reports (Ručně at 5 °C) is Vypnuto in the tile, in the big word and in the mode.
  await page.evaluate(() => {
    const climate = (window as any).climate;
    const states = { ...climate.hass.states, "climate.a": { ...climate.hass.states["climate.a"], state: "heat", attributes: { ...climate.hass.states["climate.a"].attributes, temperature: 5 } } };
    climate.hass = { ...climate.hass, states };
  });
  await expect(room(page, "Obývák")).toContainText("Vypnuto");
  await expect(big(page)).toHaveText("Vypnuto");
  await expect(page.locator("hdk-segmented").first().locator('[aria-checked="true"]')).toHaveText("Vypnuto");
});

test("přepnutí systému během odesílání: změna dojde všem místnostem, pro které byla", async ({ page }) => {
  await open(page, "selected=climate.a,climate.b&delay=60000");
  await page.locator(".modes hdk-tile").filter({ hasText: "Chlazení" }).click();
  await page.evaluate(() => {
    const climate = (window as any).climate;
    void climate.flush();
    climate.system = "heating";
  });
  await expect.poll(() => calls(page)).toEqual([
    { domain: "climate", service: "set_hvac_mode", data: { entity_id: "climate.a", hvac_mode: "cool" } },
    { domain: "climate", service: "set_hvac_mode", data: { entity_id: "climate.b", hvac_mode: "cool" } },
    { domain: "climate", service: "set_preset_mode", data: { entity_id: "climate.b", preset_mode: "none" } },
  ]);
});

test("320 px bez vodorovného posouvání a axe bez porušení (oba systémy)", async ({ page }) => {
  // Axe measures the finished sheet, not its fade-in.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const query of ["", "system=heating"]) {
    await open(page, query);
    await page.setViewportSize({ width: 320, height: 852 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await axeViolations(page, ["region"]), query).toEqual([]);
  }
});
