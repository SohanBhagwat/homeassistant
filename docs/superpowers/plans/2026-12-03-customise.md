# Customise Flatwhite without YAML — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin-only Customise mode on the Flatwhite home card: reorder, hide, rename and re-icon rooms; choose each appliance's room; leave out lights and speakers; reorder and hide overview cards; save to the dashboard on Done.

**Architecture:** Pure logic in `src/customise.ts` (tested with `bun test`): applying a `customise:` block to the resolved config, recording edits as operations, applying them to a freshly read dashboard config, finding the card in it. `src/home.ts` applies the result while building and hosts the edit chrome, which lives in `src/customise-mode.ts` so `home.ts` only gains hooks. Styles in `src/home.css`.

**Tech Stack:** TypeScript, plain custom elements, Bun 1.4 (`bun test`, `bun build`), Home Assistant WebSocket `lovelace/config`, `lovelace/config/save`, `lovelace/dashboards/list`.

**Spec:** `docs/superpowers/specs/2026-12-03-customise-design.md`

## Global Constraints

- New config key `customise:` with `rooms: { order, hidden, names, icons }`, `overview: { order, hidden }`, `hidden_entities`. Card keys: `weather, rooms, media, coffee, tv, lights, dishwasher, tesla, vacuum, printer, network, energy`.
- `placement:` gains the value `none` = Overview only. A missing entry still means "where Flatwhite found it".
- Never rewrite `rooms:`, `lights:`, `media:` or `exclude:`. Done writes only `customise` and `placement`, and only this session's edits, onto a freshly read dashboard config.
- Rooms not in `customise.rooms.order` follow in their existing order; a new area appears at the end.
- Hidden room: no pill, no page, no row in the Rooms card, not counted as active. Its lights and appliances stay on the overview.
- Overview `hidden` / `order` affect the overview only, never room pages.
- Customise is shown only when `hass.user.is_admin`. Outside Customise nothing behaves differently from today.
- Save only to a storage-mode dashboard with exactly one `custom:flatwhite-home-card`; otherwise show the YAML to copy.

## Review Focus

1. **A dashboard with nested cards** (the Flatwhite card inside a vertical-stack, or inside a sections view): the card is still found and only it is changed. Pinned in Task 2 (`finds the card inside sections and stacks`).
2. **Someone else saved the dashboard during Customise** (e.g. added a card): their change survives Done. Pinned in Task 2 (`edits apply onto a fresh config`).
3. **An id in `customise.rooms.order` for an area that no longer exists:** ignored, no empty pill. Pinned in Task 1 (`unknown ids are ignored`).
4. **Save fails** (network drop, permission): nothing changes, an error is shown, Customise stays open with the edits. Checked by hand in Task 4 with a failing `callWS`.
5. **A tap during Customise on a light or a card button** doesn't toggle a device. Checked by hand in Task 4.

---

### Task 1: Apply `customise` to the resolved config

**Files:**
- Create: `src/customise.ts`, `tests/customise.test.ts`
- Modify: `src/home.ts` (`HomeConfig` type gains `customise?: CustomiseConfig`; `placement` values may be `'none'`)

**Interfaces:**
- Produces:
  - `type CardKey = 'weather'|'rooms'|'media'|'coffee'|'tv'|'lights'|'dishwasher'|'tesla'|'vacuum'|'printer'|'network'|'energy'`
  - `const CARD_KEYS: CardKey[]` (that order = today's default overview order)
  - `type CustomiseConfig = { rooms?: { order?: string[]; hidden?: string[]; names?: Record<string,string>; icons?: Record<string,string> }; overview?: { order?: CardKey[]; hidden?: CardKey[] }; hidden_entities?: string[] }`
  - `type Room = { id: string; name: string; icon: string }`
  - `customiseRooms(rooms: Room[], c?: CustomiseConfig): { all: Room[]; visible: Room[] }` — `all` = ordered, renamed, re-iconed (Customise needs hidden ones too); `visible` = `all` minus hidden
  - `overviewOrder(c?: CustomiseConfig): Record<CardKey, number>` — CSS `order` per card: listed keys first in their order, the rest after in `CARD_KEYS` order
  - `overviewHidden(c?: CustomiseConfig): Set<CardKey>`
  - `withoutHidden<T extends { entity: string }>(items: T[], c?: CustomiseConfig): T[]`

- [ ] **Step 1: Failing tests** in `tests/customise.test.ts`:
  - `customiseRooms orders, renames and re-icons`: rooms a,b,c with `order: [c, a]`, `names: {a: 'A2'}`, `icons: {b: 'mdi:x'}` → all ids `[c, a, b]`, a named `A2`, b icon `mdi:x`.
  - `new rooms follow at the end`: rooms a,b,c,d with `order: [b, a]` → `[b, a, c, d]`.
  - `unknown ids are ignored`: `order: [zzz, b]`, `hidden: [zzz]`, `names: {zzz: 'Z'}` → `[b, a, c]`, nothing named Z.
  - `hidden rooms leave visible but stay in all`: `hidden: [b]` → visible `[a, c]`, all `[a, b, c]`.
  - `no customise = unchanged`: `customiseRooms(rooms)` → same order and names.
  - `overviewOrder`: `order: [energy, weather]` → energy 0, weather 1, rooms 2, media 3 … in `CARD_KEYS` order; no customise → `CARD_KEYS` index order.
  - `overviewHidden`: `hidden: [tesla]` → set with tesla only.
  - `withoutHidden`: lights with entities x, y; `hidden_entities: [y]` → only x.
- [ ] **Step 2: Run, see them fail:** `bun run test` → Expected: FAIL, cannot find module `../src/customise`.
- [ ] **Step 3: Implement** the functions above in `src/customise.ts`.
- [ ] **Step 4: Run:** `bun run test && bun run check` → all pass, tsc clean.
- [ ] **Step 5: Commit** `git commit -m "Customise: apply room, overview and hidden-entity settings (pure, tested)"`

### Task 2: Edits as operations, and saving to the dashboard

**Files:**
- Modify: `src/customise.ts`, `tests/customise.test.ts`

**Interfaces:**
- Consumes: Task 1 `CustomiseConfig`, `CardKey`
- Produces:
  - `type Edit = { kind: 'roomOrder'; order: string[] } | { kind: 'overviewOrder'; order: CardKey[] } | { kind: 'roomName'; id: string; name?: string } | { kind: 'roomIcon'; id: string; icon?: string } | { kind: 'hide'; list: 'rooms' | 'overview' | 'entities'; id: string; hidden: boolean } | { kind: 'place'; card: Exclude<CardKey, 'weather'|'rooms'|'media'|'lights'>; room?: string }` (`name`/`icon`/`room` undefined = clear)
  - `applyEdits(card: Record<string, any>, edits: Edit[]): Record<string, any>` — returns a new card config; touches only `customise` and `placement`; removes empty sub-objects so a round trip leaves no clutter
  - `type CardPath = (string | number)[]`
  - `findCards(dashboard: any, type = 'custom:flatwhite-home-card'): CardPath[]` — searches `views[].cards`, `views[].sections[].cards`, and any nested `cards` / `card` (stacks, conditionals)
  - `replaceAt(dashboard: any, path: CardPath, card: any): any` — returns a new dashboard object, everything else structurally unchanged
  - `customiseYaml(card: Record<string, any>): string` — the `customise:` and `placement:` blocks as YAML text for the copy sheet

- [ ] **Step 1: Failing tests:**
  - `applyEdits sets orders and names`: from `{type, name: 'X'}` with roomOrder `[b,a]`, roomName a='A2' → `customise.rooms.order` `[b,a]`, `names.a` 'A2', `name` still 'X'.
  - `hide and unhide`: hide room `storage` then unhide it → `customise` has no `rooms` key left.
  - `place and clear`: place tesla 'garage', printer 'none', then clear tesla → `placement` `{printer: 'none'}`; other existing `placement` keys untouched.
  - `does not touch exclude, rooms, lights`: card with `exclude: [light.x]`, `rooms: [...]` → both deep-equal after any edits.
  - `edits apply onto a fresh config`: fresh card already has `customise.rooms.hidden: [garage]` (someone else) and our edit hides `storage` → both hidden.
  - `finds the card inside sections and stacks`: dashboard with view 0 panel card, view 1 sections → vertical-stack → flatwhite card → `findCards` returns both paths; `replaceAt` on the nested one changes only it (other views deep-equal).
  - `customiseYaml` for `customise.rooms.order: [a]` and `placement.printer: none` → contains `customise:`, `order:`, `- a`, `printer: none`.
- [ ] **Step 2: Run, see them fail** (`applyEdits` not exported).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun run test && bun run check` → pass.
- [ ] **Step 5: Commit** `"Customise: edits as operations, find and replace the card in a dashboard"`

### Task 3: Home card honours `customise` and `placement: none`

**Files:**
- Modify: `src/home.ts` (`resolve()`; the dock/nav build; `buildRooms`/`renderRooms`; lights and media filters; `place()`; bento cards get `style.order` and hidden), `src/home.css` (`.bento { grid-auto-flow: dense; }`)

**Interfaces:**
- Consumes: Task 1 functions
- Produces: `this.allRooms: Room[]` (for Customise) and `this.config.rooms` = visible rooms after `resolve()`; each overview element carries `data-card="<CardKey>"`

- [ ] **Step 1: Wire it.** In `resolve()`, after the merge: `rooms` ← `customiseRooms(...).visible` (keep `.all` on the instance); `lights`/`media` ← `withoutHidden(...)`. `place(card)` returning `'none'` means no room page. In `build()`, on the overview only: set `data-card` and `style.order = overviewOrder(...)[key]` on each bento child, and skip creating cards in `overviewHidden(...)`. If the current room becomes hidden, fall back to `home`.
- [ ] **Step 2: Verify no change without `customise`:** `bun run check && bun run test && bun run build`; load the renamed dev build into the live dashboard (`/config/www/fwdev.js` with `fwdev-*` element names, swapped in for the real card in this browser view only) → overview, room pills and room pages look as before.
- [ ] **Step 3: Verify with a test `customise`** passed to the dev card's `setConfig` (not saved): `rooms.order: [kitchen, living_room]`, `rooms.hidden: [storage]`, `overview.order: [energy]`, `overview.hidden: [tesla]`, `hidden_entities: [<one light>]`, `placement: { printer: none }` → pills Kitchen, Living room first, no Storage; Electricity first on the overview, no Tesla on the overview but still on its room page; that light gone; printer on no room page.
- [ ] **Step 4: Commit** `"Home: honour customise settings and placement: none"`

### Task 4: Customise mode: entering, leaving and saving

**Files:**
- Create: `src/customise-mode.ts`
- Modify: `src/home.ts` (rail button, hooks), `src/home.css`

**Interfaces:**
- Consumes: Task 2 `Edit`, `applyEdits`, `findCards`, `replaceAt`, `customiseYaml`; Task 3 `allRooms`, `data-card`
- Produces:
  - `class CustomiseSession { edits: Edit[]; add(e: Edit): void; preview(base: Record<string, any>): Record<string, any> }` — `preview` = `applyEdits(base, edits)`, used to re-render live while editing
  - `saveCustomise(hass: Hass, edits: Edit[]): Promise<{ ok: true } | { ok: false; reason: 'yaml-mode' | 'not-found' | 'several' | 'error'; message?: string; yaml?: string }>` — reads `lovelace/dashboards/list` and `lovelace/config` for the dashboard in `location.pathname` (first segment; `lovelace` = default, `url_path: null`), finds the card, applies the edits, saves with `lovelace/config/save`
  - On the home card: `customising: boolean`, `enterCustomise()`, `leaveCustomise(save: boolean)`

- [ ] **Step 1: Rail button and bar.** A pencil button in the rail when `hass.user.is_admin`. Entering adds `data-customising` on `.home`, shows a top bar "Customising" with Cancel and Done, and stops device actions: a capturing click listener on the page that swallows clicks on anything that isn't edit chrome.
- [ ] **Step 2: Live preview.** While customising, `this.config` is resolved from `session.preview(userConfig)` so every edit re-renders immediately; Cancel drops the session and re-resolves from `userConfig`.
- [ ] **Step 3: Done.** Calls `saveCustomise`. `ok` → leave Customise (Home Assistant pushes the new config back through `setConfig`). `yaml-mode` / `not-found` / `several` → a sheet explaining why with the YAML from `customiseYaml` and a Copy button. `error` → a message in the bar ("Couldn't save: …"), Customise stays open with the edits.
- [ ] **Step 4: Verify by hand** on the live dashboard with the dev build: Customise appears for an admin; Cancel restores; a forced failing save (wrapped `callWS`) shows the error and keeps edits; taps on a light while customising don't toggle it. Don't press Done against the real dashboard until Task 6's end-to-end check.
- [ ] **Step 5: Commit** `"Customise: mode, live preview, save with fallbacks"`

### Task 5: Editing rooms

**Files:**
- Modify: `src/customise-mode.ts`, `src/home.ts` (dock/nav build), `src/home.css`

**Interfaces:**
- Consumes: Task 4 `session.add`; Task 3 `allRooms`
- Produces: `dragReorder(container: HTMLElement, items: HTMLElement[], onDrop: (ids: string[]) => void): () => void` in `customise-mode.ts` (pointer events, 6 px threshold, auto-scrolls a horizontally scrolling container near its edges; returns a detach function) — reused by Task 6

- [ ] **Step 1: Pills in Customise.** The bar shows `allRooms` (hidden ones faded). Each pill gets an eye (hide/show → `hide` edit) and Move earlier / Move later buttons for keyboard use. Drag reorders (`roomOrder` edit with the full id list). Overview pill stays first and can't be moved or hidden.
- [ ] **Step 2: Room sheet.** Tapping a pill opens a sheet: name field, icon (`ha-icon-picker` if `customElements.get('ha-icon-picker')`, otherwise a text field taking `mdi:…`), Show/Hide. Changes become `roomName` / `roomIcon` edits; clearing the name restores the area's name.
- [ ] **Step 3: Verify by hand** at desktop and 375 px: drag Kitchen before Living room, hide Storage, rename Hallway → preview updates; the room bar still scrolls sideways while dragging near its edge; outside Customise a tap still switches room.
- [ ] **Step 4: Commit** `"Customise: reorder, hide, rename and re-icon rooms"`

### Task 6: Editing the overview, appliances, lights and speakers — and end-to-end save

**Files:**
- Modify: `src/customise-mode.ts`, `src/home.ts`, `src/home.css`, `README.md`

**Interfaces:**
- Consumes: Task 5 `dragReorder`; Task 4 session; Task 3 `data-card`

- [ ] **Step 1: Overview cards.** In Customise, each bento child gets an outline overlay with a drag handle, an eye (`hide` overview) and Move earlier/later; hidden cards stay visible, faded. Appliance cards (`coffee, tv, dishwasher, tesla, vacuum, printer, network, energy`) also get **Show in room**: a menu of `allRooms` (hidden marked) plus Overview only → `place` edit. Drag → `overviewOrder` edit with the full key list.
- [ ] **Step 2: Lights and speakers.** An eye on each light tile and each speaker in the Listening picker → `hide` entities; left-out ones stay visible, faded.
- [ ] **Step 3: README.** A "Customise without YAML" section before Configuration (what can be changed, admins only, where it saves, the YAML fallback), and `customise:` plus `placement: none` in the Configuration example.
- [ ] **Step 4: End-to-end on the live dashboard** (with the dev build, at desktop and 375 px): reorder a room, hide a card, move the printer to Overview only, leave out one light, press Done → `lovelace/config` for `home-studio` now holds those `customise`/`placement` entries and every other key of the card is unchanged; then undo each in Customise and press Done → the card config is back to what it was (no empty `customise` left).
- [ ] **Step 5: Commit, push, PR.** `"Customise: overview cards, appliances, lights and speakers; README"`; `git push -u origin feat/customise`; `gh pr create --base main --title "Customise Flatwhite without YAML"`.
