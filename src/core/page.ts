import { css, html, LitElement, nothing, svg } from "lit";
import type { CSSResult, PropertyValues, TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import { checkKeys, fail, isRecord, localizedText, pickText, text } from "./config";
import type { LocalizedText } from "./config";

/*
 * A card as a whole page of the dashboard (CURRENT_SPEC.md jádra, Stránka a spodní pruh). With `navigation` in its YAML a card
 * draws the page to its edges (one margin and one background in every card) and at the bottom the bar that leads to the
 * other cards. The cards are views of one dashboard: Home Assistant keeps a view it has shown, a dashboard of its own it
 * builds again at every visit.
 */

const ICONS = {
  home: svg`<path d="M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"></path>`,
  climate: svg`<path d="M14 14.2V5.5a2.5 2.5 0 0 0-5 0v8.7a4.5 4.5 0 1 0 5 0zM11.5 9v8M17.5 6H20M17.5 10H20"></path>`,
  energy: svg`<path d="M13 3 5.5 13.5H11L10 21l8.5-11H13z"></path>`,
  car: svg`<path d="M4 16.5v-3.2c0-.9.5-1.6 1.3-1.9L6 11l1.7-3.6A2 2 0 0 1 9.5 6.2h5a2 2 0 0 1 1.8 1.2L18 11l.7.4c.8.3 1.3 1 1.3 1.9v3.2h-2.5M15 16.5H9M6.5 16.5H4M6 11h12"></path><circle cx="7.8" cy="16.5" r="1.4"></circle><circle cx="16.2" cy="16.5" r="1.4"></circle>`,
};
export type PageIcon = keyof typeof ICONS;

export interface PageLink {
  name: LocalizedText;
  /** The path of the view in Home Assistant, e.g. /dashboard-home/climate. */
  path: string;
  icon: PageIcon;
}

/** `navigation` of the YAML of a card: the cards of the bar, in its order; without it the card is no page and has no bar. */
export function navigation(value: unknown): PageLink[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length < 2 || value.length > 5) fail("navigation must be a list of 2 to 5 cards.");
  return value.map((item, index) => {
    const at = `navigation[${index}]`;
    if (!isRecord(item)) fail(`${at} must be a mapping with name, path and icon.`);
    checkKeys(item, ["name", "path", "icon"], at);
    const path = text(item.path, `${at}.path`) ?? fail(`${at}.path is missing.`);
    if (!/^\/[^/]/.test(path)) fail(`${at}.path must be a path in Home Assistant such as /dashboard-home/climate.`);
    const icon = item.icon;
    if (typeof icon !== "string" || !(icon in ICONS)) fail(`${at}.icon must be one of ${Object.keys(ICONS).join(", ")}.`);
    return { name: localizedText(item.name, `${at}.name`) ?? fail(`${at}.name is missing.`), path: path.replace(/\/+$/, ""), icon: icon as PageIcon };
  });
}

/** Another view of Home Assistant without a reload: its frontend listens for this event. */
export function navigate(path: string): void {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
}

/**
 * The page of a card with `navigation` (`data-page` on the host): the margin, the background to the edges of the screen and
 * the room under the content for the bar. `--hdk-page-width` is the widest content of the card; a wider screen centres it.
 */
export function pageStyles(): CSSResult {
  return css`
    :host([data-page]) {
      --hdk-nav-height: 56px;
      box-sizing: border-box;
      min-height: calc(100vh - var(--header-height, 56px));
      padding: 8px max(8px, env(safe-area-inset-right, 0px), calc((100% - var(--hdk-page-width, 500px)) / 2))
        calc(var(--hdk-nav-height) + env(safe-area-inset-bottom, 0px) + 20px) max(8px, env(safe-area-inset-left, 0px), calc((100% - var(--hdk-page-width, 500px)) / 2));
      background: var(--hdk-page);
    }
    @media (max-height: 500px) {
      :host([data-page]) {
        --hdk-nav-height: 44px;
      }
    }
  `;
}

/** Where each page was left, so a return by the bar continues there (Home Assistant itself starts a view at its top). */
const left = new Map<string, number>();
const RESTORE_MS = 700;

/** Home Assistant scrolls a view to its top some frames after it is shown and the content may still grow, so this insists for a moment. */
function restoreScroll(target: number): void {
  const until = performance.now() + RESTORE_MS;
  let stopped = false;
  const stop = (): void => {
    stopped = true;
  };
  for (const type of ["touchstart", "wheel", "keydown"]) window.addEventListener(type, stop, { once: true, passive: true });
  const step = (): void => {
    if (!stopped && Math.abs(window.scrollY - target) > 1) window.scrollTo({ top: target, behavior: "auto" });
    if (!stopped && performance.now() < until) window.requestAnimationFrame(step);
    else for (const type of ["touchstart", "wheel", "keydown"]) window.removeEventListener(type, stop);
  };
  window.requestAnimationFrame(step);
}

/**
 * The bar at the bottom (HIG Tab bars): the cards with an icon and a name, the shown one in the accent and `aria-current`.
 * One tap goes there, a tap on the shown card scrolls it to its top. It only navigates and never switches a device. It lies
 * over the page; a sheet and the dialogs of Home Assistant lie over it.
 */
export class HdkNav extends LitElement {
  @property({ attribute: false }) items: PageLink[] = [];
  /** Language of the card, for the names given per language. */
  @property() language = "en";
  /** Spoken name of the bar. */
  @property() label = "";

  private resize?: ResizeObserver;

  static styles = css`
    :host {
      position: fixed;
      z-index: 4;
      bottom: 0;
      left: var(--left, 0);
      width: var(--width, 100%);
      box-sizing: border-box;
      padding: 0 max(8px, env(safe-area-inset-right, 0px)) env(safe-area-inset-bottom, 0px) max(8px, env(safe-area-inset-left, 0px));
      border-top: 0.5px solid var(--hdk-sep, rgb(84 84 88 / 65%));
      background: var(--hdk-card, #1c1c1e);
    }
    nav {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      gap: 8px;
      max-width: 500px;
      margin: 0 auto;
    }
    a {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      min-width: 0;
      height: var(--hdk-nav-height, 56px);
      border-radius: 12px;
      color: var(--hdk-secondary, #98989f);
      font-size: 12px;
      line-height: 16px;
      text-decoration: none;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
    }
    a[aria-current] {
      color: var(--hdk-blue, #0a84ff);
      font-weight: 600;
    }
    a:active {
      opacity: 0.6;
    }
    a:focus-visible {
      outline: 2px solid var(--hdk-blue, #0a84ff);
      outline-offset: -2px;
    }
    svg {
      flex: none;
      width: 26px;
      height: 26px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.9;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    span {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    /* A phone on its side: a lower bar with the name beside the icon. */
    @media (max-height: 500px) {
      a {
        flex-direction: row;
        gap: 8px;
        height: 44px;
        font-size: 13px;
      }
      svg {
        width: 22px;
        height: 22px;
      }
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("location-changed", this.moved);
    window.addEventListener("popstate", this.moved);
    window.addEventListener("resize", this.place);
    // As wide as the page: on a wide screen the side panel of Home Assistant is beside it.
    const card = (this.getRootNode() as ShadowRoot).host;
    if (card) {
      this.resize = new ResizeObserver(this.place);
      this.resize.observe(card);
    }
    this.place();
    // Home Assistant takes a view it leaves out of the page and puts the same card back later: the path has changed meanwhile.
    this.requestUpdate();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("location-changed", this.moved);
    window.removeEventListener("popstate", this.moved);
    window.removeEventListener("resize", this.place);
    this.resize?.disconnect();
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("items")) this.place();
  }

  private moved = (): void => this.requestUpdate();

  private place = (): void => {
    const card = (this.getRootNode() as ShadowRoot).host;
    if (!card) return;
    const box = card.getBoundingClientRect();
    if (!box.width) return;
    this.style.setProperty("--left", `${box.left}px`);
    this.style.setProperty("--width", `${box.width}px`);
  };

  private isShown(item: PageLink): boolean {
    const here = window.location.pathname.replace(/\/+$/, "");
    return here === item.path;
  }

  private open(event: MouseEvent, item: PageLink): void {
    // A new tab and the like stay the business of the browser.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (this.isShown(item)) {
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
      return;
    }
    left.set(window.location.pathname.replace(/\/+$/, ""), window.scrollY);
    navigate(item.path);
    restoreScroll(left.get(item.path) ?? 0);
  }

  render(): TemplateResult | typeof nothing {
    if (!this.items.length) return nothing;
    return html`<nav aria-label=${this.label}>
      ${this.items.map(
        (item) => html`<a href=${item.path} aria-current=${this.isShown(item) ? "page" : nothing} @click=${(event: MouseEvent) => this.open(event, item)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[item.icon]}</svg><span>${pickText(item.name, this.language) ?? ""}</span>
        </a>`,
      )}
    </nav>`;
  }
}

/** The bar of a card, or nothing without `navigation`. Goes beside the content of the card, outside every container with a size. */
export function renderNav(items: PageLink[], language: string, label: string): TemplateResult | typeof nothing {
  return items.length ? html`<hdk-nav .items=${items} .language=${language} .label=${label}></hdk-nav>` : nothing;
}
