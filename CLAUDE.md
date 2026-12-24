# CLAUDE.md

ha-dashboards: tři Lovelace karty pro Home Assistant (Klima, Energie, Dům) v jednom souboru. Odpovídej česky.

@../ha-config/AGENTS.md
@.github/copilot-instructions.md

- Chování a vzhled: `CURRENT_SPEC.md` v soukromém `ha-config` (`core/` pro `src/core`, `klima/`, `energie/`, `dum/`). Odkaz „CURRENT_SPEC.md, oddíl“ v kódu a testech míří tam.
- Repozitář je veřejný, nic soukromého do něj nepatří (pravidlo 12 v `ha-config/AGENTS.md`).
- Do `main` se nezapisuje přímo (pravidlo 8). Sloučení do `main` vydá verzi z `package.json`.
