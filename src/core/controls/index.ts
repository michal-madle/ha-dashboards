import { HdkNav } from "../page";
import { HdkInfo } from "./info";
import { HdkRing } from "./ring";
import { HdkSegmented } from "./segmented";
import { HdkSheet } from "./sheet";
import { HdkSlider } from "./slider";
import { HdkSwitch } from "./switch";
import { HdkTile } from "./tile";

export { HdkInfo, HdkRing, HdkSegmented, HdkSheet, HdkSlider, HdkSwitch, HdkTile };
export type { TileKind, TileState } from "./tile";
export type { SegmentOption } from "./segmented";
export { HintState, hintStyles } from "./hint";

/** Registers the controls (`<hdk-switch>`, `<hdk-segmented>`, …) all three cards use, and their bar. Idempotent. */
export function defineControls(): void {
  const controls: Array<[string, CustomElementConstructor]> = [
    ["hdk-switch", HdkSwitch],
    ["hdk-segmented", HdkSegmented],
    ["hdk-slider", HdkSlider],
    ["hdk-ring", HdkRing],
    ["hdk-tile", HdkTile],
    ["hdk-sheet", HdkSheet],
    ["hdk-info", HdkInfo],
    ["hdk-nav", HdkNav],
  ];
  for (const [name, constructor] of controls) {
    if (!customElements.get(name)) {
      customElements.define(name, constructor);
    }
  }
}
