# Customise Flatwhite without YAML

Status: draft for approval (builder check done) · 2026-12-03

## Why

Flatwhite is being shared with people from a Reddit post. Many of them won't touch YAML. Today every change beyond what Flatwhite finds on its own (room order, hiding things, which room an appliance shows in) needs the YAML editor and the README. They should be able to arrange the dashboard by touching it.

## Goals

A **Customise** mode on the Flatwhite card itself, where an admin can:

1. **Reorder the room pills** by dragging them.
2. **Hide a room** (its pill and its page).
3. **Rename a room** and **change its icon**.
4. **Choose which room an appliance appears in** (TV, coffee, dishwasher, robot vacuum, car, 3D printer, network, electricity).
5. **Leave out a light or a speaker.**
6. **Reorder and hide the overview cards** (weather, rooms, listening, coffee, TV, lights, dishwasher, car, robot vacuum, 3D printer, network, electricity).

**Done** saves to the dashboard, so the result is the same on every device and visible in the YAML for people who use it. **Cancel** throws the changes away.

## Non-goals

- TV screen calibration, photo folder, ESB tariff hours, Tailscale device list, the daily illustration: rare and fiddly, they stay in YAML.
- Per-device or per-user layouts. One layout per dashboard, like the rest of Home Assistant.
- Home Assistant's "Edit card" form (option B below).
- Options inside the individual cards (coffee presets, vacuum rooms and so on).

## Anti-goals

- **Never lose or scramble someone's config.** Saving changes only the Flatwhite card's own entry, and only the keys Customise owns; every other card, view and key in the dashboard is written back unchanged.
- **Never save something half-made.** Nothing is written until Done; a failed save leaves the dashboard as it was and says why.
- **Outside Customise, nothing changes:** a tap on a pill still switches room, the room bar still scrolls sideways on a phone, no drag handles or eyes are visible.
- **Non-admins never see Customise** (Home Assistant won't let them save dashboards anyway).
- **Don't freeze discovery.** Reordering rooms must not stop new areas from appearing later; a new area shows up at the end of the bar.

## Approaches

- **A. Customise mode on the dashboard itself. Chosen** (Fabio handed over how it gets built). It's what "drag the pills" means, it's discoverable, and it writes the same config YAML users edit.
- B. Home Assistant's "Edit card" form (a `getConfigElement` editor). Robust and standard, but it's a form away from what you see, opened through Edit dashboard → card; not dragging the pills.
- C. Both. Roughly twice the work for little gain now. A could later grow a "Edit card" form on the same config keys.

## Decided in conversation

- Audience: people who'd rather not touch YAML.
- Scope: all six items above, including the overview card order (which isn't possible at all today).
- Approach A.

## How it fits the existing config (my calls; correct any)

1. **New key `customise:`** holds what Customise writes, so it never rewrites the keys people wrote by hand:
   ```yaml
   customise:
     rooms:
       order: [living_room, kitchen, bedroom]   # area ids; rooms not listed follow in Home Assistant's order
       hidden: [storage]
       names: { hallway: Hall }
       icons: { hallway: mdi:door }
     overview:
       order: [energy, weather, rooms, lights]  # card keys; cards not listed keep their default order after these
       hidden: [tesla]
     hidden_entities: [light.christmas_tree, media_player.kitchen_speaker]   # lights and speakers left out
   ```
   Card keys: `weather, rooms, media, coffee, tv, lights, dishwasher, tesla, vacuum, printer, network, energy`.
2. **Hiding a room** removes its pill, its page and its row in the overview's Rooms card (and it no longer counts in "N active"). Its lights and appliances still appear on the overview. (Leaving a light out entirely is item 5.)
3. **"Show in room" writes `placement:`**, the key that already exists. The menu lists the rooms in the bar (hidden ones included, marked as hidden) plus **Overview only**, written as the new value `none` (e.g. `placement: { tesla: none }`), because a missing entry means "where Flatwhite found it". It doesn't offer areas that have no room page: discovery stays as it is.
4. **Leaving out a light or speaker writes `customise.hidden_entities`**, not `exclude:`. It's applied after Flatwhite has merged what it found with what's written by hand, so it works with hand-written `lights:` and `media:` lists too, and it never touches people's own `exclude:` entries. In Customise mode left-out tiles stay visible, faded, with the eye to bring them back.
5. **Hiding an overview card affects the overview only**: the card still appears on its room page. The overview order doesn't change room pages either; they keep their own order.
6. **A hand-written `rooms:` list still wins**: `customise.rooms` then applies on top of it (order, hidden, names, icons by id), the same way it applies to discovered rooms.
7. **Saving:** on Done the card reads the current dashboard's config fresh, finds the one `custom:flatwhite-home-card` in it (looking through views, sections and nested stacks), applies **only the edits made in this session** to that card's `customise` and `placement` keys, and saves the dashboard. Everything else is written back as read.
   - Edits are recorded as operations, not a finished copy: set an order (room order, overview order), set or clear a room's name or icon, add or remove an id from a hidden list, set or clear one appliance's placement. Applied to the fresh config, they keep anything someone else changed meanwhile; where both changed the same order, the later Done wins.
   - If the dashboard is kept in a YAML file, or holds no or several Flatwhite cards, Done doesn't save: it shows the `customise:` / `placement:` YAML to copy, with a Copy button.
   - If someone else saved the dashboard while you were customising, Done reads the fresh config first, so their changes are kept and yours are applied on top.

## What Customise looks like (my calls)

- A **Customise** button (pencil) in the left appearance rail, admins only.
- In Customise mode a bar at the top says **Customising** with **Cancel** and **Done**; the page stops reacting to taps meant for devices (no lights toggled by accident).
- **Room pills:** drag to reorder (in this mode a press starts a drag straight away; no long-press needed). Each pill has an eye to hide it; hidden pills stay in the bar, faded, so they can be shown again. Tapping a pill opens a small sheet: name, icon (Home Assistant's icon picker), Show / Hide.
- **Overview cards:** each gets an outline, a drag handle and an eye. Appliance cards also get a **Show in room** menu (rooms + "Overview only").
- **Light tiles and speakers:** an eye on each to leave it out.
- **Keyboard and screen readers:** every draggable item also has Move earlier / Move later buttons; everything is a labelled button.
- The overview card order is applied with CSS `order`, as today; cards keep their widths, and the grid fills gaps (`grid-auto-flow: dense`) so a reorder doesn't leave holes.

## Left to the builder

- Drag mechanics (pointer events with a small move threshold; auto-scroll of the room bar while dragging near its edge).
- Exact look of the edit chrome (outlines, eyes, handles) within Flatwhite's glass style, light and dark.
- How the YAML-copy sheet is laid out.
- Tests: the config merge (`customise` applied to discovered and hand-written rooms, overview order and hidden, `hidden_entities`, placement including `none`) and the dashboard save (finding the card, applying this session's edits onto a fresh config) are pure functions with unit tests; the drag UI is checked by hand at desktop and 375 px.
