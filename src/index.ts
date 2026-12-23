import { defineClimate } from "./core/climate";
import { defineControls } from "./core/controls";
import { pageLanguage } from "./core/i18n";
import { HaDumDashboard } from "./dum/card";
import { getI18n as dumI18n } from "./dum/i18n";
import { HaEnergieDashboard } from "./energie/card";
import { getI18n as energieI18n } from "./energie/i18n";
import { HaKlimaDashboard } from "./klima/card";
import { getI18n as klimaI18n } from "./klima/i18n";

declare global {
  const __BUILD__: string;
  interface Window {
    customCards?: Array<{ type: string; name: string; description: string; preview: boolean }>;
  }
}

defineControls();
defineClimate();

/** Registers a card and offers it in the card picker of Home Assistant. */
function registerCard(type: string, name: string, card: CustomElementConstructor, description: string): void {
  if (!customElements.get(type)) {
    customElements.define(type, card);
  }
  window.customCards = window.customCards ?? [];
  if (!window.customCards.some((known) => known.type === type)) {
    window.customCards.push({ type, name, description, preview: false });
  }
}

// The card picker has no `hass` yet: the language Home Assistant set on the page.
const language = pageLanguage();
registerCard("ha-klima-dashboard", "Klima Dashboard", HaKlimaDashboard, klimaI18n(language).t.cardDescription);
registerCard("ha-energie-dashboard", "Energie Dashboard", HaEnergieDashboard, energieI18n(language).t.cardDescription);
registerCard("ha-dum-dashboard", "Dům Dashboard", HaDumDashboard, dumI18n(language).t.cardDescription);

// Which build runs in Home Assistant (a stale cached module is the usual reason a change is "not there").
console.info(`%c HA-DASHBOARDS %c ${__BUILD__} `, "color:#fff;background:#0A6ED1;font-weight:700", "color:inherit");
