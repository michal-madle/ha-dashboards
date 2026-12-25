import { describe, expect, it } from "vitest";
import { withCardName } from "../../../src/core/config";
import { navigation } from "../../../src/core/page";

// CURRENT_SPEC.md jádra, Stránka a spodní pruh.
describe("navigation v konfiguraci karty", () => {
  const home = { name: "Dům", path: "/dum/dum/", icon: "home" };
  const climate = { name: { cs: "Klima", en: "Climate" }, path: "/dum/klima", icon: "climate" };

  it("bez hodnoty karta stránkou není; cesta se srovná bez koncového lomítka", () => {
    expect(navigation(undefined)).toEqual([]);
    expect(navigation(null)).toEqual([]);
    expect(navigation([home, climate])).toEqual([{ ...home, path: "/dum/dum" }, climate]);
  });

  it("chyba jmenuje klíč", () => {
    const wrong = (value: unknown) => () => withCardName("Dům Dashboard", () => navigation(value));
    expect(wrong({})).toThrow("navigation must be a list of 2 to 5 cards.");
    expect(wrong([home])).toThrow("navigation must be a list of 2 to 5 cards.");
    expect(wrong([home, { ...climate, path: "klima" }])).toThrow("navigation[1].path must be a path in Home Assistant");
    expect(wrong([home, { ...climate, path: "//example.com" }])).toThrow("navigation[1].path must be a path in Home Assistant");
    expect(wrong([home, { ...climate, icon: "sun" }])).toThrow("navigation[1].icon must be one of home, climate, energy, car.");
    expect(wrong([{ ...home, badge: 1 }, climate])).toThrow('navigation[0]: unknown key "badge"');
    expect(wrong([{ path: "/a", icon: "home" }, climate])).toThrow("navigation[0].name is missing.");
  });
});
