# HA Dashboards

Tři Lovelace karty pro Home Assistant v jednom souboru. Jsou navržené pro telefon (iPhone 14 Pro), fungují od šířky 320 px, v tmavém i světlém režimu, česky, anglicky a švédsky podle jazyka Home Assistantu.

| Karta | Typ | Co ukazuje | Úplná konfigurace |
|---|---|---|---|
| **Klima** | `custom:ha-klima-dashboard` | místnosti: teplota, vlhkost, CO₂, PM2.5, okna, topení, klimatizace, žaluzie, větrací režim, venkovní podmínky a historie | [examples/klima.yaml](examples/klima.yaml) |
| **Energie** | `custom:ha-energie-dashboard` | toky energie mezi sluncem, baterií, sítí, domem, autem a bojlerem; wallbox, teplá voda, předpověď výroby, zdraví baterie, spotřebiče | [examples/energie.yaml](examples/energie.yaml) |
| **Dům** | `custom:ha-dum-dashboard` | co čeká na tebe, co právě běží, ovládání žaluzií, větrání, topení, klimatizace, světel a zásuvek, zdraví zařízení, deník | [examples/dum.yaml](examples/dum.yaml) |

Jsou to frontendové karty, ne integrace: nic nepřidávají do `configuration.yaml`. Některé funkce čtou pomocníky, senzory a skripty, které musí v Home Assistantu existovat; které to jsou, říkají komentáře v příkladech.

## Instalace

1. Marketplace (do Home Assistantu 2026.10 HACS) → **⋮ → Vlastní repozitáře** → `https://github.com/michal-madle/ha-dashboards`, typ **Dashboard**.
2. Najdi **HA Dashboards** a stáhni ho. Zdroj se do nástěnek přidá sám.
3. Na nástěnce **Upravit → Přidat kartu → Ruční** a vlož obsah příkladu z tabulky. ID entit přepiš na svoje.

Ručně: `ha-dashboards.js` z [posledního vydání](https://github.com/michal-madle/ha-dashboards/releases/latest) ulož do `/config/www/` a v **Nastavení → Nástěnky → ⋮ → Zdroje** přidej `/local/ha-dashboards.js?v=1` jako **JavaScript module**. Při aktualizaci zvyš číslo za `v=`.

Přechod ze samostatných karet `ha-klima-dashboard`, `ha-energie-dashboard` a `ha-dum-dashboard`: typy karet i konfigurace jsou stejné. Nejdřív odeber staré tři repozitáře i jejich zdroje, jinak platí ta karta, která se načte první.

Která verze opravdu běží, ukáže konzole prohlížeče (F12): řádek `HA-DASHBOARDS` s verzí a commitem. Když je starší, obnov stránku natvrdo, v mobilní aplikaci **Reset frontend cache**.

## Konfigurace

Příklad každé karty obsahuje všechna nastavení s výchozími hodnotami a komentářem. Společná pravidla:

- Každý klíč je volitelný. Klíč bez hodnoty znamená výchozí hodnotu, entity výchozí hodnotu nemají.
- Chybná hodnota kartu zastaví chybou, která jmenuje klíč. Neznámý klíč uvnitř oddílu je chyba.
- `language` je `auto`, `cs`, `en` nebo `sv`. Každé `name` a `title` je text, nebo mapa jazyk → text (`{cs: Ložnice, en: Bedroom, sv: Sovrum}`).
- Hodnoty `unavailable` a `unknown` nejsou poplach: ukáže se `––`.

Pomocné entity k příkladu Energie: [denni_soucty.yaml](examples/denni_soucty.yaml), [statistiky_predpoved.yaml](examples/statistiky_predpoved.yaml), [statistiky_wallbox_bojler.yaml](examples/statistiky_wallbox_bojler.yaml).

### Karty jako stránky se spodním pruhem

S klíčem `navigation` je karta celá stránka a dole má pruh, který přepíná na ostatní karty. Dej je jako pohledy do **jednoho** dashboardu: Home Assistant už jednou zobrazený pohled drží načtený, takže přepnutí je hned a karta zůstane, kde byla.

```yaml
views:
  - title: Dům
    path: dum
    type: panel
    cards:
      - type: custom:ha-dum-dashboard
        navigation:
          - {name: Dům, path: /muj-dum/dum, icon: home}
          - {name: Klima, path: /muj-dum/klima, icon: climate}
          - {name: Energie, path: /muj-dum/energie, icon: energy}
        # … zbytek konfigurace karty
  - title: Klima
    path: klima
    type: panel
    subview: true          # Home Assistant pak nahoře nekreslí druhé záložky
    cards:
      - type: custom:ha-klima-dashboard
        # stejný klíč navigation v každé kartě
```

## Ovládání

- Co na první obrazovce přepíná skutečné zařízení, se spouští **podržením nebo dvojitým klepnutím**. Jedno klepnutí jen ukáže nápovědu.
- Prvek se šipkou „›“ otevírá detail a sám nic nemění. Detail zavře ✕, klepnutí vedle nebo tažení dolů.
- Po stisku ovladač bliká, dokud Home Assistant nehlásí požadovaný stav.

## Vývoj

```bash
npm ci
npm test
```

`npm test` zkontroluje typy, sestaví `dist/ha-dashboards.js` a pustí jednotkové testy a testy v Chromiu na zkušebních stránkách s náhradními daty. Jedna část: `npx playwright test --project=klima-chromium` (`core`, `klima`, `energie`, `dum`). WebKit: `npx playwright install webkit` a `PW_WEBKIT=1`.

| Složka | Co |
|---|---|
| `src/core` | společné: ovládací prvky, popup Topení / Klimatizace, jazyky a formáty, historie, pravidla konfigurace, barvy a písmo |
| `src/klima`, `src/energie`, `src/dum` | karty: entity, texty, rozložení |
| `tests` | testy po stejných částech |

Nová verze vyjde sama: `version` v `package.json` a sloučení do `main`. GitHub Actions pustí testy v Chromiu i WebKitu a vydají `ha-dashboards.js`.

## Licence

MIT, viz [LICENSE](LICENSE).
