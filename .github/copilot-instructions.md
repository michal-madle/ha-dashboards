# Code rules

Three Home Assistant Lovelace cards (Klima, Energie, Dům) built into one ES module `dist/ha-dashboards.js`. Strict TypeScript, Lit 3, no other runtime dependency. The repository is public: no personal data from Home Assistant (names of people, VIN, GPS, MAC, local addresses, tokens).

## Sources of truth

- `CURRENT_SPEC.md` (private repository `ha-config`: `core/` for `src/core`, `klima/`, `energie/`, `dum/`) defines the behaviour. `ENTITY_MAP.md` there lists the confirmed entities with unit and sign. When code and spec disagree, the spec wins.
- Never invent entity IDs, attributes, units, signs, state values or Home Assistant behaviour. What is not confirmed is a question for the user.
- `examples/<card>.yaml` contains every setting with its default; the tests check it.

## Where code belongs

- `src/core`: what two cards share and what does not depend on entities, texts or layout of a card. No user texts, no entity IDs.
- `src/<card>`: everything that knows its entities, texts, colours and layout. `card.ts` is the element, `config.ts` validates the YAML, `types.ts`, `styles.ts`, `translations/`.
- `src/index.ts` registers the three cards and the shared elements `<hdk-…>` once. The public types `custom:ha-klima-dashboard`, `custom:ha-energie-dashboard` and `custom:ha-dum-dashboard` do not change.

## Behaviour to preserve

- Mobile first: 393 × 852 px, no horizontal scrolling from 320 px, touch targets at least 44 × 44 px, dark and light, no axe violations, keyboard and VoiceOver.
- What switches a real device on the first screen acts on a hold or a double tap; one tap only shows the hint. A hint or a popup never moves or resizes anything.
- `unknown`, `unavailable`, missing and stale values are not alarms and never count as a state: show `––` in a neutral colour, never report that everything is fine from incomplete data.
- Colour marks a deviation; the normal state has no dominant colour.
- Every key of the YAML is optional; a wrong value stops the card with an error that names the key.
- Every text for the user, including screen readers, is in `translations/`: Czech is the source, English and Swedish have the same keys, all three change together. Numbers, time and dates follow the Home Assistant profile.

## Implementation

- `hass` is `@property({ attribute: false })`; unrelated entity changes must not rerender a card. `render()` has no side effects; listeners and timers are cleaned up.
- History goes through `core/history`, the start of a state through `core/runstart`, the response after a press through `core/pending`, the guarded gesture through `core/gesture`.
- Values from Home Assistant are rendered by Lit bindings, never as HTML.
- Comments say why the code is as it is now, without quotes, dates and history.

## Changes

- The smallest complete change, with a test that would catch the bug. A changed setting also changes the example and the README.
- A change in `src/` raises `version` in `package.json` (`npm version --no-git-tag-version patch`); the CI refuses a changed code with a released version.
- `npm test` before every push. Nothing is reported as passing that did not run.
