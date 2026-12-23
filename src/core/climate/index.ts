import { HdkClimate } from "./panel";

export { HdkClimate };
export type { ClimateTexts } from "./panel";
export * from "./logic";

/** Registers the popup Topení / Klimatizace `<hdk-climate>`; it draws the controls, so `defineControls()` comes first. */
export function defineClimate(): void {
  if (!customElements.get("hdk-climate")) {
    customElements.define("hdk-climate", HdkClimate);
  }
}
