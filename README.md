<p align="center">
  <img src="docs/banner.webp" alt="Flatwhite: a calm, Liquid Glass dashboard for Home Assistant" width="100%" />
</p>

<h1 align="center">Flatwhite</h1>

<p align="center">
  A calm, glanceable dashboard for Home Assistant in the style of Apple's Liquid Glass.<br />
  Frosted panels lit by one moving light, round glass controls, and real photos of your own devices.
</p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/flatwhiteflow/flatwhite-ha?style=flat&label=release&labelColor=3a2f27&color=b9814a" alt="Latest release"></a>
  <a href="https://www.npmjs.com/package/flatwhite-ha"><img src="https://img.shields.io/npm/v/flatwhite-ha?style=flat&label=npm&labelColor=3a2f27&color=b9814a" alt="flatwhite-ha on npm"></a>
  <a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=flatwhiteflow&repository=flatwhite-ha&category=plugin"><img src="https://img.shields.io/badge/HACS-custom-8a7564?style=flat&labelColor=3a2f27" alt="HACS custom repository"></a>
  <a href="https://www.home-assistant.io"><img src="https://img.shields.io/badge/Home%20Assistant-dashboard-8a7564?style=flat&logo=homeassistant&logoColor=white&labelColor=3a2f27" alt="Home Assistant dashboard"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/flatwhiteflow/flatwhite-ha?style=flat&labelColor=3a2f27&color=8a7564" alt="MIT license"></a>
  <a href="https://buymeacoffee.com/flatwhiteflow"><img src="https://img.shields.io/badge/buy%20me%20a-flat%20white-e8c48a?style=flat&logo=buymeacoffee&logoColor=white&labelColor=3a2f27" alt="Buy me a flat white"></a>
</p>

<table>
  <tr>
    <td width="50%" align="center" valign="top"><b>Dark mode</b><br /><sub>Warm espresso, not black</sub><br /><br /><img src="docs/cards/tile-overview-dark.webp" alt="The overview in dark mode: greeting, live capsules and the weather"></td>
    <td width="50%" align="center" valign="top"><b>Customise</b><br /><sub>Drag, hide and rename by touching it</sub><br /><br /><img src="docs/cards/tile-customise.webp" alt="Customise mode: the edit bar, a card's controls and the room pills"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><b>Electricity</b><br /><sub>A week by rate, with your peak day</sub><br /><br /><img src="docs/cards/tile-electricity.webp" alt="The Electricity card: a week of usage stacked by night, day and peak rate"></td>
    <td width="50%" align="center" valign="top"><b>Robot vacuum</b><br /><sub>Tap rooms on the map to clean just those</sub><br /><br /><img src="docs/cards/tile-vacuum.webp" alt="The robot vacuum card with its live map"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><b>Car</b><br /><sub>Battery, range, climate, sentry and frunk</sub><br /><br /><img src="docs/cards/tile-tesla.webp" alt="The car card: battery arc, range and controls"></td>
    <td width="50%" align="center" valign="top"><b>Dishwasher</b><br /><sub>Programs, options and finish time</sub><br /><br /><img src="docs/cards/tile-dishwasher.webp" alt="The dishwasher card: programs and options"></td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top"><b>3D printer</b><br /><sub>Camera, progress and AMS colours</sub><br /><br /><img src="docs/cards/tile-printer.webp" alt="The 3D printer card: print, temperatures and AMS filaments"></td>
    <td width="50%" align="center" valign="top"><b>Weather</b><br /><sub>Now, the next hours and the week</sub><br /><br /><img src="docs/cards/tile-weather.webp" alt="The weather card: now, the next hours and the week"></td>
  </tr>
</table>

<sub>Screenshots from a real home. Product photos aren't included in this repo; add your own (see [Your own photos](#your-own-photos)).</sub>

## Why Flatwhite

Most Home Assistant dashboards are either the default grid of entities or a project: hours of YAML, a dozen custom cards and card-mod tweaks, rebuilt every time you add a device. And the result often looks like a control panel for a server room, which is not what the rest of the household wants on the kitchen wall.

Flatwhite is the opposite trade:

- **One line, and it's done.** Add `type: custom:flatwhite-home-card` and it builds itself from your areas, lights, speakers and integrations. A new lamp or a new room shows up on its own.
- **Calm enough to live with.** Frosted glass, one soft light, real photos of your own devices, a warm dark mode. It shows what's happening right now and stays quiet otherwise, so it reads at a glance on a wall tablet, a phone or a desktop.
- **Cards that replace whole setups.** Tap rooms on the robot vacuum's map to clean just those, watch the 3D printer's camera, see the dishwasher's finish time, the car's range, the espresso machine's boilers, and a week of electricity by night, day and peak rate, each in one card that already knows your integration.
- **Arrange it by touching it.** Drag rooms and cards into your own order, hide what you don't use, choose which room each appliance lives in, without opening YAML ([Customise without YAML](#customise-without-yaml)).
- **Free, and installs through HACS.**

## What's in it

**Around the house**
- **Happening now**: live capsules that only appear when something is going on: lights on, music playing, a wash running, the car charging, a print running, a door left open.
- **Weather**: now, the next hours, and the week as temperature-range bars on one shared scale.
- **Rooms**: every room with what's happening there. Tap to open it, or switch all its lights at once.
- **Lights**: a glass tile per light that glows when it's on, with a capsule brightness slider and an optional door sensor (for wardrobes and cupboards).
- **Listening**: speaker picker with product photos, artwork, transport and volume.
- **TV**: power, volume, favourite apps and sources, with a daily illustration on its screen.
- **Coffee**: La Marzocco Linea Micra / Mini / Mini R: power, temperature, steam and boilers.

**Appliances**
- **Dishwasher** (Home Connect): progress ring, finish time, programs, options and salt / rinse aid refill warnings when the corresponding Home Connect event sensors are available.
- **Car**: Tesla (Tesla Fleet): battery arc, range, lock, climate, sentry, frunk; while the car sleeps it shows the last known values instead of "unknown". Peugeot, Citroën, Opel, DS, Fiat (Stellantis Vehicles): battery, range, charging, lock / unlock, climate, start / stop charging and the 80 % limit, with the photo of your car.
- **Robot vacuum** (Dreame / Mova): live map where you **tap rooms to clean just those**, plus suction, water and route.
- **Camera**: a calm live view of any camera, streaming only while it's on screen. Tapo cameras (Tapo: Cameras Control) also get privacy mode, a round pad for pan / tilt, saved positions and People / Pets / Both / Off detection; a person or motion shows under "Happening now".
- **3D printer** (Bambu Lab): live camera while printing, progress and layers, temperatures and AMS filament colours.

**Electricity**
- **Day | Week | Month**, with **‹ ›** to page back through earlier days, weeks and months.
- **Day**: your meter's latest day against your usual, the cost, and that day hour by hour coloured by night, day and peak rates, plus the month so far against last month.
- **Week and Month** (the last 7 or 30 days): one bar per day stacked by rate, your **peak day** marked with its total, a dashed daily average, the period total against the period before, and the night / day / peak split in kWh and %.
- **Tap any bar** to read it (works on phones); tap a day again to open it hour by hour.
- Works with meters that report a day late (ESB Networks in Ireland: see [Irish smart meters](#irish-smart-meters-esb-networks)) and adds a live kW reading when you have a power sensor.

**Network**
- Internet status and latency, the last speed test with a **Run test** button, Technitium ad blocking with **Pause 5 min**, and your Tailscale devices.

**How it feels**
- Controls answer the moment you touch them, and sliders drive the device while you drag.
- Light and dark mode, three backdrops, and a room bar whose pill springs between rooms (in Chrome and Edge it bends what's behind it like real glass).
- Follows Reduce motion, Reduce transparency and Increase contrast. Missing entities hide their card; missing photos fall back to icons.
- **Works with no setup**: rooms, lights, speakers and appliances come from your Home Assistant areas and integrations.

## Install

### With HACS (recommended)

[![Open your Home Assistant instance and open Flatwhite inside HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=flatwhiteflow&repository=flatwhite-ha&category=plugin)

1. Click the button above, or in HACS open **⋮ → Custom repositories**, add `https://github.com/flatwhiteflow/flatwhite-ha` with type **Dashboard**, and search for Flatwhite.
2. Click **Download**. HACS adds the dashboard resource for you.
3. Create a new dashboard (**Settings → Dashboards → Add dashboard → New dashboard from scratch**), open it, choose **⋮ → Edit dashboard → ⋮ → Raw configuration editor**, and paste:

   ```yaml
   views:
     - title: Home
       type: panel
       cards:
         - type: custom:flatwhite-home-card
   ```

That's it: Flatwhite builds itself from your Home Assistant (see [What it finds on its own](#what-it-finds-on-its-own)). Updates then arrive through HACS like any other card.

### By hand

1. Download `flatwhite-home.js` from the latest [release](../../releases/latest) and copy it to `config/www/flatwhite-home/flatwhite-home.js`.
2. Add it as a dashboard resource (**Settings → Dashboards → ⋮ → Resources**): URL `/local/flatwhite-home/flatwhite-home.js`, type **JavaScript module**. After replacing the file later, add `?v=2` (then `?v=3`…) to that URL so phones and tablets fetch the new one.
3. Create the dashboard as in step 3 above.

### From the CDN (no download)

Each release is also published to npm as [`flatwhite-ha`](https://www.npmjs.com/package/flatwhite-ha), so you can load it straight from jsDelivr:

1. Add a dashboard resource (**Settings → Dashboards → ⋮ → Resources**) with type **JavaScript module** and this URL:

   ```
   https://cdn.jsdelivr.net/npm/flatwhite-ha@1/dist/flatwhite-home.js
   ```

   `@1` follows the latest 1.x release; pin an exact version such as `@1.4.1` if you prefer to update by hand.
2. Create the dashboard as in step 3 above.

This needs the device showing the dashboard to reach the internet; use HACS or the by-hand install for a fully local setup.

## Your own photos

Flatwhite ships **without product photos or logos**. They belong to their brands, so use your own. Put image files in

```
config/www/flatwhite-home/photos/
```

and the cards pick them up. Transparent PNG or WebP cut-outs look best. Any file you don't add is simply skipped.

| File | Used by |
| --- | --- |
| `car.webp` | Tesla card |
| `vacuum.webp` | Robot vacuum card (small, top right) |
| `dishwasher.webp` | Dishwasher card |
| `printer.webp` | 3D printer card (shown when it isn't printing) |
| `tv.webp` | TV card; also set `tv_screen` so the daily picture lands on its screen |
| `homepod-mini.webp`, `sonos-one.webp`, `speaker.webp` | Speaker picker |
| `coffee-<model>-<finish>.webp` | Coffee card, e.g. `coffee-micra-cream.webp` (models `micra`, `mini`, `mini-r`) |
| `wordmark-<model>.svg`, `la-marzocco.svg` | Optional logos on the coffee card (used as masks, so any single-colour SVG works) |

**Photos by model.** Speakers, screens and lights also look for a photo of their own model, named after the maker (the first word of the manufacturer in Home Assistant's device page) and the model, lower case with dashes. A model's photo wins over the generic one above; without either the tile keeps its icon.

| Device in Home Assistant | File |
| --- | --- |
| Sonos · Ray | `sonos-ray.webp` |
| Apple · HomePod Mini | `apple-homepod-mini.webp` |
| Signify Netherlands B.V. · Hue color lamp | `signify-hue-color-lamp.webp` (shown in the light tile's button) |
| Shelly · Shelly Plug S Gen3 | `shelly-shelly-plug-s-gen3.webp` |

To keep the photos somewhere else, set `photos: /local/your/folder` on the card.

## What it finds on its own

With no options at all, Flatwhite reads your Home Assistant setup:

| What | Where it comes from |
| --- | --- |
| Rooms | Your **areas** (in floor order when you use floors). Only areas with something to show get a page. |
| Lights | Every light that has an area, named without the room ("Living room Sofa lamp" becomes "Sofa lamp"). Hidden lights and light groups are skipped. |
| Listening and TV | Media players that have an area. One that reports itself as a TV gets the TV card. |
| Climate | Air conditioners and heat pumps (`climate.*`) that have an area. Devices with a target range get separate heating and cooling setpoints. Each room's temperature comes from a temperature sensor in that area, else from the air conditioner there. |
| Weather | Your forecast (`weather.forecast_home`, or the first weather entity). |
| Coffee | The La Marzocco integration's main switch. |
| Car | Tesla Fleet, Teslemetry or Tessie (any `sensor.…_battery_range`), or Stellantis Vehicles (matched by translation key, so any language). |
| Robot vacuum | Your vacuum. |
| 3D printer | Bambu Lab (`sensor.…_print_status`). |
| Dishwasher | Home Connect, when the appliance is a dishwasher. |
| Camera | Tapo: Cameras Control first (its floodlight and speaker stay out of Lights and Listening), otherwise any `camera.*`. |
| Network | Ping and Speedtest.net, plus TechnitiumDNS and Tailscale devices when you have them. |
| Electricity | The grid consumption (and its cost) you chose in **Settings → Energy**. |

Each appliance also appears on the room page of the area its device is in. So the easiest way to tidy things up is in Home Assistant itself: give devices an area, hide entities you don't want, and rename things there.

### Irish smart meters (ESB Networks)

1. In HACS, add `https://github.com/antoine-voiry/home-assistant-esb-smart-meter-integration` as a custom repository of type **Integration**, download **ESB Smart Meter** and restart Home Assistant.
2. **Settings → Devices & services → Add integration → ESB Smart Meter**, with your ESB Networks email, password and MPRN. ESB allows only a couple of logins a day, so if it reports too many attempts or a CAPTCHA, try again tomorrow.
3. **Settings → Energy → Electricity grid → Add consumption** and pick **ESB Smart Meter (your MPRN) Usage**.

Flatwhite then finds it on its own. ESB data arrives a day or two late, so the card shows the latest day the meter has reported; until the first import it says "No readings yet".

## Customise without YAML

If you're a Home Assistant admin, the pencil in the left rail opens **Customise**. The page stops reacting to device taps, and you can:

- **Rooms:** drag the room pills to reorder them, hide a room with its eye, or tap a room to rename it or change its icon.
- **Overview cards:** drag a card to move it (or use its Move earlier / Move later buttons), or hide it from the overview with its eye. A hidden card still shows on its room page.
- **Appliances:** pick which room page shows the coffee machine, TV, dishwasher, car, vacuum, printer, network or energy card, or choose **Overview only**.
- **Lights and speakers:** leave one out with the eye on its tile or in the speaker picker.

Hidden things stay on the page while you customise, faded, so you can bring them back. Press **Done** to save or **Cancel** to drop your changes.

Done saves to the dashboard itself, so it looks the same on every device and everyone sees it. Your changes go under the card's `customise:` and `placement:` keys, which you can see and edit in the card's YAML. Nothing else in the card changes. If the dashboard is kept in a YAML file, or has more than one Flatwhite card, Flatwhite can't save it for you. In that case Done shows the YAML to paste into the card, with a Copy button.

## Configuration

Everything below is optional. Anything you set replaces what Flatwhite would have found for that option, so you can override just the lights and let it find the rest.

```yaml
type: custom:flatwhite-home-card
exclude:                        # entities or areas to leave out of what it finds
  - light.christmas_tree
  - garage
# discover: false               # turn finding things off and use only what's written here
name: Alex                      # greeting; defaults to your HA user's first name
weather: weather.forecast_home
coffee:
  entity: switch.my_linea_micra   # the machine's main switch
rooms:                          # ids are your area ids, so lights it finds land in the right room
  - { id: living_room, name: Living room, icon: mdi:sofa-outline }
  - { id: kitchen, name: Kitchen, icon: mdi:countertop-outline }
lights:
  - { entity: light.sofa_lamp, name: Sofa lamp, room: living_room, icon: mdi:floor-lamp-outline }
  - { entity: light.wardrobe, name: Wardrobe, room: hallway, door: binary_sensor.wardrobe_door }   # optional door sensor on the tile
climate:                        # air conditioners: power, Heat / Cool / Auto and the target
  - { entity: climate.bedroom_ac, name: AC, room: bedroom }
temperatures:                   # a thermometer per room, shown in Rooms and on the room page
  bedroom: sensor.bedroom_temperature
lights_grouping: room           # overview Lights card: a heading and an all on / off button per room
media:
  - { entity: media_player.sonos_one, name: Sonos One, room: living_room }
  - { entity: media_player.tv, name: TV, room: living_room }
# car: { device: YOUR_HOME_ASSISTANT_DEVICE_ID }  # choose the initial car when you have several
tesla: { prefix: my_model_3, name: Model 3 }     # entity prefix, e.g. sensor.my_model_3_battery_level
vacuum: vacuum.my_robot
camera: { entity: camera.garden_hd_stream }  # Tapo controls/name inferred from its device; prefix-only also works
printer: { prefix: p1s_01p00a000000000 }   # Bambu Lab entity prefix, e.g. sensor.p1s_…_print_status
network:
  ping: binary_sensor.1_1_1_1   # Ping integration (enable its round-trip and packet-loss sensors)
  speedtest: speedtest          # Speedtest.net prefix: sensor.speedtest_download etc.
  dns: home_dns                 # TechnitiumDNS server name: switch.home_dns_enable_ad_blocking etc.
  devices:                      # Tailscale integration entity prefixes
    - { prefix: my_server, name: Server, icon: mdi:server, role: Exit node · DNS }
    - { prefix: my_iphone, name: iPhone, icon: mdi:cellphone }
dishwasher: sensor.dishwasher_operation_state
energy:
  statistic: esb_smart_meter:usage_10000000000   # grid consumption, as in Settings → Energy
  cost: esb_smart_meter:cost_10000000000         # optional
  power: sensor.home_power                       # optional live W or kW sensor
  night: [23, 8]                                 # rate hours; defaults are Ireland's standard smart tariff
  peak: [17, 19]
  # bands: false                                 # one colour for every hour
placement:                     # which room page shows each appliance (all appear on the overview)
  tv: living_room
  coffee: kitchen
  dishwasher: kitchen
  vacuum: studio
  tesla: garage
  printer: studio
  network: hallway
  energy: hallway              # optional; electricity shows on the overview either way
  camera: garden
  # printer: none              # none = overview only, no room page
customise:                     # what Customise writes; you can also write it by hand
  rooms:
    order: [living_room, kitchen]   # area ids; rooms not listed follow
    hidden: [storage]               # hidden from the room bar and the Rooms card
    names: { hallway: Hall }
    icons: { hallway: mdi:door }
  overview:
    order: [energy, weather, rooms, lights]   # card keys; cards not listed follow in their usual order
    hidden: [tesla]                           # hidden from the overview, still on its room page
  hidden_entities: [light.christmas_tree, media_player.kitchen_speaker]   # lights and speakers left out
daily: https://example.com     # optional: a site serving latest.webp + history.json for the TV screen
tv_screen: { left: 0.8, top: 1.7, width: 98.3, height: 90.2 }   # % of tv.webp
photos: /local/flatwhite-home/photos
```


### Choosing a car

When discovery finds several cars, the Car card shows a tab for each. Tap a car name or swipe horizontally across the photo or stats to switch. Each car keeps its own readings, picture, controls and pending commands. Keyboard users can move between tabs with the arrow keys, Home and End. Swiping across action buttons does not switch cars.

To choose which car appears first:

```yaml
type: custom:flatwhite-home-card
car:
  device: YOUR_HOME_ASSISTANT_DEVICE_ID
```

In Home Assistant, open **Settings → Devices & services → Devices**, open the car, and copy the device ID from the end of its URL (`/config/devices/device/<device_id>`). Use the Home Assistant device ID, not the VIN, entity ID or device name.

This works with Stellantis Vehicles and the supported Tesla integrations. The currently selected car supplies the readings, picture, controls and “Happening now” capsule. The initial car determines the card’s discovered room placement; switching cars keeps the card in that room. `exclude` still applies. If the device is missing or has no supported battery/range entity, the car card is omitted rather than choosing a different car. An explicit `car.device` takes priority over `tesla` and the older `car_battery` / `car_charging` options, and works even with `discover: false`.

Leave out `car` to open the first discovered car, with the other cars available in the tabs. A single discovered car has no switcher. An explicit `tesla: { prefix: … }` configuration continues to show one car. Each dashboard can choose its own initial car. If an integration uses a VIN as the default device name, the model is shown instead; a name you set in Home Assistant is always respected. Expired charging finish times are hidden. When HA reports telemetry timestamps at least an hour old, the card shows their age and labels charging as last reported. These timestamps reflect receipt by HA, so upstream integrations may still cache older data.


### Live wallbox status

A wallbox power sensor can keep charging visible while the car’s own telemetry is old. The card adds **Charging · 10.2 kW (wallbox)** without changing the car’s battery, range, finish estimate or data age. The charging capsule and animation also follow the matched wallbox. More than 100 W is treated as charging; standby/zero is not. Car controls still send commands to the car, not the wallbox.

For shared charging, Flatwhite uses `energy.flow.charger` or a clearly identified EV device from Energy settings with an available W/kW power sensor. Automatic matching requires exactly one car reporting connected, every other car reporting disconnected, and one unassigned wallbox. Unknown connection states, two connected cars or multiple wallboxes are left unassociated. Stale connection reports can therefore require an explicit choice.

To bind a wallbox to one car, independently of tab selection:

```yaml
car:
  device: YOUR_HOME_ASSISTANT_DEVICE_ID
  charger: sensor.wallbox_power
```

For separate wallboxes per car, keep `device` as the initial car and use:

```yaml
car:
  device: FIRST_CAR_DEVICE_ID
  chargers:
    FIRST_CAR_DEVICE_ID: sensor.driveway_wallbox_power
    SECOND_CAR_DEVICE_ID: sensor.garage_wallbox_power
```

A wallbox explicitly assigned to a car is reserved for it; assigning the same sensor to two cars is ambiguous and displays neither association. For a standalone car card, `charger: sensor.wallbox_power` is also supported. Unavailable/offline or non-power sensors fall back to the existing car-only display. Power follows the wallbox entity’s availability; an unchanged reading is not rejected merely because [HA’s `last_updated` timestamp stays unchanged](https://www.home-assistant.io/docs/configuration/state_object/). It never refreshes the car’s telemetry age.

### Multiple cameras

All discovered camera devices appear in tabs, with horizontal swipes over the live view to switch. Only the visible camera streams. To select cameras explicitly, use a list; choose `camera_layout: grid` to display them together, with each stream paused offscreen:

```yaml
camera:
  - entity: camera.garden_hd_stream
  - prefix: driveway
    room: garage  # optional room/HA area ID override
camera_layout: grid  # omit for tabs
```

A single `{ entity: ... }`, `{ prefix: ... }` or `{ entity: ..., prefix: ... }` remains supported. Tapo controls and the device name are inferred from Home Assistant’s entity/device registry when available. Generic cameras keep a live view. The overview includes every configured camera. Each room page shows only its cameras, using the entity area first, then the device area. Set a per-camera `room` to override that assignment, or `room: none` to keep it on the overview only. A legacy `placement.camera` override still moves cameras together unless a camera has its own `room`. Overview and room tab selections are remembered independently. Printer and vacuum cameras stay with their respective cards.

In **Customise**, the Lights overlay includes **Group lights by room**, with an immediate preview and the same Done/Cancel behavior as other settings.


### Solar, battery and EV energy

When Home Assistant’s **Settings → Energy** includes solar, battery, export or individual devices, Electricity adds a live source diagram and totals for the selected Day, Week or Month. The existing chart is labelled **Grid import**; home consumption also includes solar and battery discharge, minus export and battery charging. Device consumption is already part of home consumption.

Where Energy settings do not include live power sensors, add only the sensors you need:

```yaml
energy:
  power: sensor.grid_power          # W or kW, positive import / negative export
  flow:
    solar: sensor.solar_power       # W or kW, positive generation
    battery: sensor.battery_power   # W or kW, positive discharge / negative charge
    battery_invert: false          # true if your sensor is positive while charging (e.g. EcoFlow)
    battery_charge_source: auto    # auto | solar | grid
    battery_level: sensor.battery_soc  # percent
    charger: sensor.wallbox_power   # W or kW
```

You can omit `statistic` here: discovery fills it and all source statistics from Energy settings. Existing explicit meter and tariff-band configuration still works. A configured grid-import statistic is required. With `discover: false`, specify the meter's `statistic` explicitly; optional live sensors still work, while automatic source totals require discovery.

Missing live readings show **Unavailable**. Home power uses an available home-power sensor from Energy settings, or estimates the balance when grid, solar and battery powers are available. Battery SOC can still be displayed when battery power is unavailable. For several batteries, use `battery_level` to select a meaningful combined SOC sensor; an unweighted average is not shown. Reload the page after changing Energy settings.

History opens the grid meter’s latest reported day, including today when readings exist. ESB in Ireland reports through yesterday, so its history stays on yesterday while live power can still come from a separate sensor. Home consumption and estimated self-sufficiency require matching hourly readings. Leading gaps before a solar source’s first reading are treated as zero and labelled as an estimate; missing grid readings, interior gaps and trailing gaps are never filled. Individual source totals can still be displayed while waiting for matching readings. Self-sufficiency estimates independence from direct grid import during the selected period, not the renewable origin of energy stored in a battery. Flow arrows point toward consumers. With `battery_charge_source: auto` (the default), a direct solar-to-battery path appears when solar is generating, the battery is charging, and the grid is idle or exporting. Set `solar` for installations where solar feeds the battery directly, even while the house imports from the grid. The direct path uses up to the measured solar power, and any remaining charge is shown via Home. Set `grid` to always show charging via Home. This option affects the live diagram only. Flow motion pauses offscreen and respects reduced-motion settings.

Schema and sign conventions were checked against [Home Assistant’s Energy types](https://github.com/home-assistant/frontend/blob/dev/src/data/energy.ts) and [power distribution](https://github.com/home-assistant/frontend/blob/dev/src/panels/lovelace/cards/energy/hui-power-sankey-card.ts).

## Development

```bash
bun install
bun run check   # type-check
bun run test    # unit/DOM tests with the required timezone
bun run build   # dist/flatwhite-home.js
```

The [Chromium harness](tools/e2e/README.md) exercises the built bundle. After publishing, [verify the HACS, npm and CDN downloads](tools/release/README.md) against that build.

Everything is plain web components with shadow DOM. There's no framework, and the only runtime dependency is Home Assistant itself. The shared glass material lives in `src/glass.css`, and the moving light in `src/light.ts`.

## Support

Flatwhite is free and made in my spare time. If it made your home a little nicer, you can [buy me a flat white](https://buymeacoffee.com/flatwhiteflow). Bug reports and ideas are just as welcome in [Issues](../../issues).

## License

MIT. Product names and trademarks belong to their owners. This project isn't affiliated with Apple, La Marzocco, Tesla, Dreame/Mova, Bosch, LG, Sonos or Home Assistant.
