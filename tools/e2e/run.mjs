import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, readdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { serve } from './server.mjs';

const output = resolve(process.env.E2E_OUTPUT || 'artifacts/e2e');
await mkdir(output, { recursive: true });
for (const name of await readdir(output)) if (/^failure-\d+-\d+\.png$/.test(name)) await unlink(resolve(output, name));
const bundle = process.env.E2E_BUNDLE || '/dist/flatwhite-home.js';
const bundleQuery = `&bundle=${encodeURIComponent(bundle)}`;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const bundleSha256 = createHash('sha256').update(await readFile(resolve('.' + bundle))).digest('hex');
const browser = await chromium.launch({ headless: true });
const server = await serve();
const report = { commit, bundle, bundleSha256, created: new Date().toISOString(), browser: browser.version(), scenarios: [], performance: [], limitations: ['Fake Home Assistant; service calls are recorded and state acknowledgements are simulated.', 'ha-card is a stub and ha-icon uses real MDI paths in a standalone stub; camera snapshots are placeholders, not real ha-camera-stream.', 'Android and iPhone profiles are Chromium emulation, not physical devices or Safari. Performance numbers are local observations, not device benchmarks.'] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function poll(read, predicate, message) {
  const end = Date.now() + 5000;
  let value;
  do { value = await read(); if (predicate(value)) return value; await sleep(40); } while (Date.now() < end);
  assert.fail(`${message}: ${JSON.stringify(value)}`);
}
const text = (locator, value) => poll(() => locator.textContent(), s => s?.includes(value), `Expected text ${value}`);
const count = (locator, n) => poll(() => locator.count(), value => value === n, `Expected ${n} elements`);
async function callLog(page) { return page.evaluate(() => harness.calls); }
async function clear(page) { await page.evaluate(() => harness.clearCalls()); }
async function configure(page, config) { await page.evaluate(config => harness.configure(config), config); }
async function screenshot(locator, name) {
  const dock=locator.page().locator('flatwhite-home-card').locator('.dock');
  await dock.evaluate(e=>e.style.visibility='hidden');
  try { await locator.screenshot({path:`${output}/${name}.png`,animations:'disabled'}); }
  finally { await dock.evaluate(e=>e.style.removeProperty('visibility')); }
}

// Use real wheel input when revealing a card. Programmatic jumps shortly after a
// service update can correctly trigger Flatwhite's protection against phantom scrolls.
async function reveal(page, locator) {
  const delta = await locator.evaluate(e => { const r = e.getBoundingClientRect(); return r.top - Math.max(0, (innerHeight - r.height) / 2); });
  await page.mouse.move(5, 5);
  await page.mouse.wheel(0, delta);
  await poll(() => locator.evaluate(e => { const r = e.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), Boolean, 'Card scrolls into viewport');
}

async function climateScenario(name, options) {
  const context = await browser.newContext(options);
  try {
    const page = await context.newPage();
    await page.goto(server.url + '/?climate=1&nolens=1' + bundleQuery);
    await page.waitForFunction(() => window.harness?.ready);
    const home = page.locator('flatwhite-home-card');
    const ac = home.locator('[data-entity="climate.living_ac"]');
    const pump = home.locator('[data-entity="climate.kitchen_pump"]');
    await reveal(page, pump);
    assert.equal(await pump.getByRole('button', {name:'Auto'}).getAttribute('aria-pressed'), 'true');
    const heatUp = 'button[aria-label="Raise Heat pump heating target"]';
    const coolDown = 'button[aria-label="Lower Heat pump cooling target"]';
    assert(await pump.locator(heatUp).isVisible());
    assert(await pump.locator(coolDown).isVisible());
    // Exercise two taps in the same debounce window regardless of runner speed.
    await pump.evaluate((tile, selectors) => {
      for (const selector of selectors) tile.querySelector(selector).click();
    }, [heatUp, coolDown]);
    const rangeCall = await poll(
      async () => (await callLog(page)).filter(call => call.service === 'set_temperature'),
      calls => calls.length > 0, 'Expected one batched range change',
    );
    assert.deepEqual(rangeCall, [{domain:'climate', service:'set_temperature', data:{
      entity_id:'climate.kitchen_pump', target_temp_low:19.5, target_temp_high:23.5,
    }}]);

    await clear(page);
    await reveal(page, ac);
    // Navigate in the same frame as the taps, before the debounce can elapse.
    await page.evaluate(() => {
      const root = harness.card.shadowRoot;
      const raise = root.querySelector('[data-entity="climate.living_ac"] button[aria-label="Raise AC temperature"]');
      raise.click();
      raise.click();
      [...root.querySelectorAll('.dock button')].find(button => button.textContent.includes('Living room')).click();
    });
    await text(ac.locator('.climate-target-value').first(), '23°');
    const singleCall = await poll(
      async () => (await callLog(page)).filter(call => call.service === 'set_temperature'),
      calls => calls.length > 0, 'Expected the setpoint after room navigation',
    );
    assert.deepEqual(singleCall, [{domain:'climate', service:'set_temperature', data:{
      entity_id:'climate.living_ac', temperature:23,
    }}]);
    await reveal(page, ac);
    await ac.getByRole('button', {name:'Turn AC off'}).click();
    await poll(async () => (await callLog(page)).find(call => call.service === 'set_hvac_mode'),
      Boolean, 'Expected power to fall back to HVAC off');
    assert.deepEqual((await callLog(page)).at(-1).data, {entity_id:'climate.living_ac', hvac_mode:'off'});
    report.scenarios.push({name, result:'passed', checks:[
      'paired Auto setpoints', 'batched setpoint survives room navigation', 'power fallback for mode-only devices',
    ]});
  } finally {
    await context.close();
  }
}

async function functional(name, options) {
  const context = await browser.newContext({ ...options, timezoneId: 'Europe/Dublin', locale: 'en-IE' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${server.url}/?extra=1&device=car2&churn=20${bundleQuery}`);
  await page.waitForFunction(() => window.harness?.ready);
  const home = page.locator('flatwhite-home-card');
  const fleet = home.locator('flatwhite-tesla-card').first();
  const car = home.locator('flatwhite-tesla-card[role="tabpanel"]:visible');
  const camera = home.locator('flatwhite-camera-card');
  await text(car.locator('h2'), 'Family car');
  await text(car.locator('.level'), '72');
  assert.equal(await car.locator('.car img').getAttribute('data-photo'), '/local/stellantis_vehicles/vr4.png');
  await screenshot(fleet, `${name}-car`);
  await screenshot(home.locator('.lights-section'), `${name}-lights`);
  const headings = await home.locator('.light-group h3').allTextContents();
  assert.deepEqual(headings, ['Living room', 'Kitchen', 'Garage']);
  assert.equal(await home.locator('.light-tile').count(), 8);
  assert.equal(await home.locator('[data-entity="light.garden_floodlight_timed"]').count(), 0);
  assert.equal(await home.locator('.speaker[data-entity="media_player.garden_speaker"]').count(), 0);

  const tabs = fleet.getByRole('tab');
  assert.equal(await tabs.count(), 2);
  await fleet.getByRole('tab', {name:'e-208',exact:true}).click();
  await text(car.locator('h2'), 'e-208');
  await text(car.locator('.level'), '15');
  assert.equal(await car.locator('.car img').getAttribute('data-photo'), '/local/stellantis_vehicles/vr3.png');
  await fleet.getByRole('tab', {name:'Family car',exact:true}).click();
  await text(car.locator('h2'), 'Family car');
  if (name === 'android') {
    const cdp = await context.newCDPSession(page);
    async function swipe(dx, dy) {
      const box = await car.locator('.car').boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x,y}]});
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{x:x+dx/2,y:y+dy/2}]});
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{x:x+dx,y:y+dy}]});
      await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    }
    await swipe(90, 0);
    await text(car.locator('h2'), 'e-208');
    await swipe(-90, 0);
    await text(car.locator('h2'), 'Family car');
  }
  await fleet.getByRole('tab', {name:'Family car',exact:true}).focus();
  await page.keyboard.press('ArrowLeft');
  await text(car.locator('h2'), 'e-208');
  await page.keyboard.press('ArrowRight');
  await text(car.locator('h2'), 'Family car');

  // Real browser clicks traverse both shadow roots; the service recorder is our HA boundary.
  const actions = car.locator('.action');
  await actions.nth(1).click();
  await text(actions.nth(1), 'Sending');
  await fleet.getByRole('tab', {name:'e-208',exact:true}).click();
  assert.equal(await car.locator('.action.busy').count(), 0);
  await text(car.locator('.level'), '15');
  await fleet.getByRole('tab', {name:'Family car',exact:true}).click();
  await text(actions.nth(1), 'Climate on');
  assert.deepEqual(await callLog(page), [{ domain: 'button', service: 'press', data: { entity_id: 'button.vr4_klima_start' } }]);
  await clear(page);
  await actions.nth(0).click();
  await text(actions.nth(0), 'Confirm');
  assert.equal(await actions.nth(0).getAttribute('aria-label'), 'Tap again to unlock');
  assert.deepEqual(await callLog(page), []);
  await actions.nth(0).click();
  await text(actions.nth(0), 'Unlocked');
  await actions.nth(2).click();
  await text(actions.nth(2), 'Charging');
  await actions.nth(3).click();
  await poll(() => page.evaluate(() => harness.states['binary_sensor.vr4_ladelimit'].state), s => s === 'off', 'Charge limit acknowledgement');
  assert.deepEqual((await callLog(page)).map(c => c.data.entity_id), ['button.vr4_entriegeln', 'button.vr4_laden_start', 'button.vr4_limit_aus']);
  await text(home.locator('.activity[data-key="tesla"]'), 'Family car');

  // The chosen car follows room placement, configuration changes and discovery-off mode.
  await home.locator('.nav-item').filter({ hasText: 'Garage' }).click();
  await count(car, 0);
  await home.locator('.nav-item').filter({ hasText: 'Kitchen' }).click();
  await text(car.locator('h2'), 'Family car');
  await home.locator('.nav-item').filter({ hasText: 'Overview' }).click();
  await configure(page, { lights_grouping: 'room', car: { device: 'car1' } });
  await text(car.locator('h2'), 'e-208');
  await text(car.locator('.level'), '15');
  await configure(page, { car: { device: 'missing' }, tesla: { prefix: 'other' }, car_battery: 'sensor.vr3_batterie' });
  await count(car, 0);
  await configure(page, { discover: false, car: { device: 'car2' } });
  await text(car.locator('h2'), 'Family car');
  await configure(page, { lights_grouping: 'room', car: { device: 'car2' }, customise: { rooms: { hidden: ['garage'] } } });
  assert.deepEqual(await home.locator('.light-group h3').allTextContents(), ['Living room', 'Kitchen', 'Garage']);
  assert.equal(await home.locator('.nav-item').filter({ hasText: 'Garage' }).count(), 0);
  await clear(page);
  await home.locator('.light-group').filter({ has: page.locator('h3', { hasText: 'Garage' }) }).locator('.room-toggle').click();
  await poll(() => callLog(page), c => c.length > 0, 'Room service call');
  const roomIds = (await callLog(page)).flatMap(c => [c.data.entity_id].flat());
  assert(roomIds.length > 0 && roomIds.every(id => ['light.lamp_2', 'light.lamp_5'].includes(id)));

  await reveal(page, camera);
  await camera.locator('.snapshot').waitFor({ state: 'visible' });
  await poll(() => camera.locator('.snapshot').evaluate(img => img.complete && img.naturalWidth > 0), Boolean, 'Camera placeholder loads');
  await screenshot(camera, `${name}-camera`);
  await clear(page);
  await camera.getByRole('button', { name: 'Pan left', exact: true }).click();
  await camera.locator('select').selectOption('Shed');
  assert.deepEqual((await callLog(page)).map(c => c.data), [{ entity_id: 'button.garden_move_left' }, { entity_id: 'select.garden_move_to_preset', option: 'Shed' }]);
  await camera.getByRole('radio', { name: 'Off', exact: true }).click();
  await poll(() => page.evaluate(() => harness.states['select.garden_motion_detection'].state), s => s === 'off', 'Detection turns off');
  await camera.getByRole('radio', { name: 'Both', exact: true }).click();
  await poll(() => page.evaluate(() => ['person', 'pet', 'motion'].map(k => harness.states[`select.garden_${k}_detection`].state)), s => JSON.stringify(s) === JSON.stringify(['high', 'low', 'normal']), 'Sensitivities restored');
  await camera.locator('.privacy').click();
  await text(camera.locator('.status'), 'Privacy mode on');
  await count(camera.locator('.snapshot'), 0);
  assert.equal(await camera.locator('.move-left').isDisabled(), true);
  await screenshot(camera, `${name}-privacy`);
  await camera.locator('.privacy').click();
  await camera.locator('.snapshot').waitFor({ state: 'visible' });
  await page.evaluate(() => harness.rejectNext());
  await camera.locator('.move-left').click();
  await text(camera.locator('.error'), 'Simulated service failure');
  await camera.locator('.move-left').click();
  await camera.locator('.error').waitFor({ state: 'hidden' });
  await page.evaluate(() => harness.patch('binary_sensor.garden_person_detection', 'on'));
  await text(camera.locator('.status'), 'Person detected');
  await page.evaluate(() => harness.patch('camera.garden_hd_stream', 'unavailable'));
  await text(camera.locator('.status'), 'Offline');
  assert.equal(await camera.locator('.privacy').isDisabled(), true);
  await page.evaluate(() => harness.patch('camera.garden_hd_stream', 'idle'));
  await page.mouse.move(5, 5);
  await page.mouse.wheel(0, -100000);
  await poll(() => camera.evaluate(e => e.getBoundingClientRect().top >= innerHeight), Boolean, 'Camera is below viewport');
  await count(camera.locator('.snapshot'), 0);
  const overflow = await page.evaluate(() => ({ viewport: innerWidth, width: document.documentElement.scrollWidth }));
  assert(overflow.width <= overflow.viewport + 1, `Horizontal overflow: ${JSON.stringify(overflow)}`);
  await page.screenshot({ path: `${output}/${name}-overview.png`, fullPage: true, animations: 'disabled' });
  assert.deepEqual(errors, [], 'Browser errors');
  report.scenarios.push({ name, result: 'passed', checks: ['selected-car rendering/photo/services', 'car tabs/keyboard/phone swipe', 'pending command isolation across cars', 'delayed command acknowledgement', 'unlock confirmation', 'charge/limit actions', 'room placement', 'selection changes/missing device/discovery disabled', 'hidden-room light grouping/service isolation', 'camera snapshot/visibility/privacy/offline', 'pan/tilt/presets', 'detection sensitivity restoration', 'service error recovery', 'activity updates', 'no horizontal overflow', 'no browser errors'] });
  await context.close();
}

async function energyScenario(name, options) {
  const context = await browser.newContext({...options,timezoneId:'Europe/Dublin',locale:'en-IE'});
  const page = await context.newPage();
  const errors = []; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${server.url}/?energy=1&churn=20${name.includes('dark')?'&dark':''}${bundleQuery}`);
  const home=page.locator('flatwhite-home-card'),energy=home.locator('flatwhite-energy-card');
  await energy.waitFor(); await reveal(page,energy);
  await text(energy.locator('.flow-home .flow-value'),'500 W');
  assert.equal(await energy.locator('.controls').evaluate(e=>{const box=e.getBoundingClientRect();return [...e.querySelectorAll('button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=box.left-1&&r.right<=box.right+1;});}),true,'All period controls fit inside the card');
  await text(energy.locator('.flow-battery .flow-direction'),'Charging · 64%');
  await page.evaluate(()=>{harness.patch('sensor.grid_power','200');harness.patch('sensor.wallbox_power','1000');});
  await poll(()=>energy.locator('.energy-flow').evaluate(e=>e.classList.contains('flow-visible')),Boolean,'Flow enters viewport');
  assert.equal(await energy.locator('.flow-line.battery').evaluate(e=>getComputedStyle(e).animationDirection),'reverse','Charging motion flows away from home');
  assert.equal(await energy.locator('.flow-line.charger').evaluate(e=>getComputedStyle(e).animationDirection),'normal','EV motion flows along home-to-charger path');
  assert.equal(await energy.locator('.flow-line.charger').getAttribute('marker-end'),'url(#energy-arrow)');
  await page.evaluate(()=>harness.patch('sensor.grid_power','-200'));
  assert.equal(await energy.locator('.flow-line.solarBattery').getAttribute('hidden'),null,'Solar directly charges battery with no grid import');
  await poll(()=>energy.locator('.flow-totals dd').count(),n=>n===8,'Source totals load');
  await text(home.locator('[data-key="energy-export"]'),'Exporting to the grid');
  await screenshot(energy,`${name}-energy-day`);
  for(const period of ['Week','Month']) {
    await energy.getByRole('button',{name:period,exact:true}).click();
    await energy.locator('.energy[data-loading]').waitFor({state:'hidden'});
    await text(energy.locator('.flow-note'),'Device readings');
    assert((await energy.locator('.flow-totals').textContent()).includes('EV charger'));
  }
  await screenshot(energy,`${name}-energy-month`);
  await page.evaluate(()=>harness.patch('sensor.battery_power','500'));
  await text(energy.locator('.flow-battery .flow-direction'),'Discharging');
  await text(energy.locator('.flow-home .flow-value'),'1.5 kW');
  await page.evaluate(()=>harness.patch('sensor.solar_power','unavailable'));
  await text(energy.locator('.flow-home .flow-value'),'Unavailable');
  await page.evaluate(()=>harness.failStatistics(true));
  await energy.getByRole('button',{name:'Earlier',exact:true}).click();
  await text(energy.locator('.flow-note'),'Simulated statistics failure');
  await page.evaluate(()=>harness.failStatistics(false));
  await energy.locator('.energy-flow .retry').click();
  await text(energy.locator('.flow-note'),'Device readings');
  await energy.locator('.empty .retry').click();
  await poll(()=>energy.locator('.empty').textContent(),s=>!s.includes('Simulated statistics failure'),'Grid error recovers');
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
  assert.equal(overflow,false); assert.deepEqual(errors,[]);
  await configure(page,{energy:{flow:{solar:'sensor.solar_power'}}});
  await text(energy.locator('.flow-battery .flow-value'),'Unavailable');
  await text(energy.locator('.flow-battery .flow-direction'),'64%');
  await page.evaluate(() => {
    harness.patch('sensor.grid_power', '400');
    harness.patch('sensor.solar_power', '0.036');
    harness.patch('sensor.battery_power', '-36');
  });
  const flow = {solar:'sensor.solar_power', battery:'sensor.battery_power'};
  await configure(page, {energy:{flow:{...flow, battery_charge_source:'solar'}}});
  await text(energy.locator('.flow-home .flow-value'), '400 W');
  const direct = energy.locator('.flow-line.solarBattery');
  const battery = energy.locator('.flow-line.battery');
  const solar = energy.locator('.flow-line.solar');
  assert.equal(await direct.getAttribute('marker-end'), 'url(#energy-arrow)');
  assert.equal(await battery.getAttribute('marker-start'), 'none');
  assert.equal(await solar.getAttribute('marker-end'), 'none');
  await page.evaluate(() => harness.patch('sensor.battery_power', '-60'));
  assert.equal(await direct.getAttribute('marker-end'), 'url(#energy-arrow)');
  assert.equal(await battery.getAttribute('marker-start'), 'url(#energy-arrow)');

  await configure(page, {energy:{flow:{...flow, battery_charge_source:'auto'}}});
  assert.equal(await direct.getAttribute('hidden'), '');
  await page.evaluate(() => harness.patch('sensor.grid_power', '0'));
  assert.equal(await direct.getAttribute('hidden'), null);
  await configure(page, {energy:{flow:{...flow, battery_charge_source:'grid'}}});
  assert.equal(await direct.getAttribute('hidden'), '');
  assert.equal(await battery.getAttribute('marker-start'), 'url(#energy-arrow)');
  await configure(page,{discover:false,energy:{statistic:'sensor.grid_import',flow:{battery_level:'sensor.battery_soc'}}});
  await text(energy.locator('.flow-battery .flow-value'),'Unavailable');
  await text(energy.locator('.flow-battery .flow-direction'),'64%');
  report.scenarios.push({name:`${name}-energy`,result:'passed',checks:['Energy settings discovery with partial YAML','live signs and units','battery charge source routes','matching period totals including devices','Day/Week/Month','offline/missing readings','statistics error recovery','no horizontal overflow']});
  await context.close();
}

async function feedbackScenario(name, options) {
  const context=await browser.newContext({...options,timezoneId:'Europe/Dublin',locale:'en-IE'});
  const page=await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-06T12:00:00Z'));
  await page.goto(`${server.url}/?extra=1&multiCamera=1&energy=1&today=1${bundleQuery}`);
  const home=page.locator('flatwhite-home-card'),group=home.locator('flatwhite-camera-card').first();
  await reveal(page,group);
  const garden=group.locator('flatwhite-camera-card[data-camera-entity="camera.garden_hd_stream"]');
  const driveway=group.locator('flatwhite-camera-card[data-camera-entity="camera.driveway_hd_stream"]');
  await count(group.getByRole('tab'),2);
  await garden.locator('.snapshot').waitFor({state:'visible'});
  await count(driveway.locator('.snapshot'),0);
  await group.getByRole('tab',{name:'Driveway camera',exact:true}).click();
  await driveway.locator('.snapshot').waitFor({state:'visible'});
  await count(garden.locator('.snapshot'),0);
  await clear(page);await driveway.getByRole('button',{name:'Pan left',exact:true}).click();
  assert.equal((await callLog(page)).at(-1).data.entity_id,'button.driveway_move_left');
  await screenshot(group,`${name}-camera-tabs`);
  if(options.hasTouch){
    const cdp=await context.newCDPSession(page),box=await driveway.locator('.view').boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+35,y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+75,y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await poll(()=>group.getByRole('tab',{name:'Garden camera',exact:true}).getAttribute('aria-selected'),v=>v==='true','Native camera swipe selects previous tab');
    await count(driveway.locator('.snapshot'),0);
  }
  await configure(page,{camera:[{prefix:'garden'},{entity:'camera.driveway_hd_stream'}],camera_layout:'grid'});
  await reveal(page,group);
  await count(group.locator('.camera-grid'),1);
  await count(group.getByRole('tab'),0);
  await text(group.locator('h2').first(),'Garden camera');
  await text(group.locator('h2').last(),'Driveway camera');
  await screenshot(group,`${name}-camera-grid`);
  await home.locator('.nav-item').filter({hasText:'Living room'}).click();
  await text(group.locator('h2'),'Garden camera');
  await count(home.locator('flatwhite-camera-card'),1);
  await home.locator('.nav-item').filter({hasText:'Garage'}).click();
  await text(group.locator('h2'),'Driveway camera');
  await count(home.locator('flatwhite-camera-card'),1);
  await reveal(page,group);await clear(page);
  await group.getByRole('button',{name:'Pan left',exact:true}).click();
  assert.equal((await callLog(page)).at(-1).data.entity_id,'button.driveway_move_left','Room page targets only its camera');
  await page.evaluate(()=>harness.reassignArea('camera.driveway_hd_stream','kitchen'));
  await count(home.locator('flatwhite-camera-card'),0);
  await home.locator('.nav-item').filter({hasText:'Kitchen'}).click();
  await text(group.locator('h2'),'Driveway camera');
  await page.evaluate(()=>harness.reassignArea('camera.driveway_hd_stream',undefined));
  await count(home.locator('flatwhite-camera-card'),0);
  await home.locator('.nav-item').filter({hasText:'Overview'}).click();
  await count(group.locator('h2'),2);
  const energy=home.locator('flatwhite-energy-card');
  await reveal(page,energy);
  await text(energy.locator('.when'),'Today so far');
  await energy.getByRole('button',{name:'Earlier',exact:true}).click();
  await text(energy.locator('.when'),'Yesterday');
  assert.equal(await energy.getByRole('button',{name:'Later',exact:true}).isEnabled(),true);
  await energy.getByRole('button',{name:'Later',exact:true}).click();
  await text(energy.locator('.when'),'Today so far');
  report.scenarios.push({name:`${name}-feedback`,result:'passed',checks:['two cameras discovered','inactive camera snapshot removed','selected camera control isolation','prefix/entity shorthand','grid layout','room camera filtering and isolated controls','today available and yesterday navigable']});
  await context.close();
}

async function wallboxScenario(name,options){
  const context=await browser.newContext({...options,timezoneId:'Europe/Dublin',locale:'en-IE'}),page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${server.url}/?extra=1&energy=1&wallbox=1&device=car1&churn=20${bundleQuery}`);
  const home=page.locator('flatwhite-home-card'),fleet=home.locator('flatwhite-tesla-card').first();
  const panels=fleet.locator('flatwhite-tesla-card[role=tabpanel]'),first=panels.nth(0),second=panels.nth(1);
  await text(first.locator('.wallbox'),'Charging · 10.2 kW (wallbox)');
  await text(first.locator('.status'),'Last update 15h ago');await text(first.locator('.charge'),'Last reported charging');
  assert.equal(await first.locator('.level').textContent(),'47');
  await text(home.locator('[data-key=tesla]'),'Charging');
  assert.equal(await first.locator('.car').evaluate(e=>e.classList.contains('charging')),true);
  await screenshot(fleet,`${name}-wallbox`);
  await page.evaluate(()=>harness.patch('sensor.wallbox_power','0'));
  await text(first.locator('.wallbox'),'Wallbox · 0 W');await count(home.locator('[data-key=tesla]'),0);
  await page.evaluate(()=>harness.patch('sensor.wallbox_power','unavailable'));
  assert.equal(await first.locator('.wallbox').evaluate(e=>e.hidden),true);
  await page.evaluate(()=>{harness.patch('sensor.wallbox_power','10200');harness.patch('binary_sensor.vr4_eingesteckt','on');});
  assert.equal(await first.locator('.wallbox').evaluate(e=>e.hidden),true,'Two plugged cars are ambiguous');
  await page.evaluate(()=>harness.patch('binary_sensor.vr3_eingesteckt','off'));
  await fleet.getByRole('tab',{name:'Family car',exact:true}).click();
  await text(second.locator('.wallbox'),'10.2 kW');await text(second.locator('.status'),'Last update 15h ago');
  await text(home.locator('[data-key=tesla]'),'Family car');
  await reveal(page,fleet);await clear(page);
  const stop=second.getByRole('button',{name:'Charging',exact:true});await stop.click();
  await second.getByRole('button',{name:'Tap again to stop charging',exact:true}).click();
  assert.equal((await callLog(page)).at(-1).data.entity_id,'button.vr4_laden_stopp');
  await page.evaluate(()=>harness.patch('binary_sensor.vr3_eingesteckt','on'));
  await configure(page,{car:{device:'car1',charger:'sensor.wallbox_power'},energy:{flow:{charger:'sensor.wallbox_power'}}});
  await text(first.locator('.wallbox'),'10.2 kW');assert.equal(await second.locator('.wallbox').evaluate(e=>e.hidden),true,'Explicit association belongs to the device');
  assert.deepEqual(errors,[]);
  report.scenarios.push({name:`${name}-wallbox`,result:'passed',checks:['stale car readings retain age','live wallbox charging and activity','zero/unavailable fallback','ambiguous association suppressed','shared wallbox transfers to one connected car','stop targets selected car','explicit association per device']});
  await context.close();
}

async function privacyOnLoad() {
  const context = await browser.newContext({ ...devices['Pixel 10 Pro'] });
  const page = await context.newPage();
  await page.goto(`${server.url}/?extra=1&privacy=1&device=car2${bundleQuery}`);
  const camera = page.locator('flatwhite-camera-card');
  await reveal(page, camera);
  await text(camera.locator('.status'), 'Privacy mode on');
  assert.equal(await camera.locator('.snapshot').count(), 0);
  assert.equal(await camera.locator('.move-left').isDisabled(), true);
  report.scenarios.push({ name: 'privacy-on-load', result: 'passed' });
  await context.close();
}

async function performance(churn, nolens) {
  const context = await browser.newContext({ ...devices['Pixel 10 Pro'], timezoneId: 'Europe/Dublin' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  await page.goto(`${server.url}/?extra=1&device=car2&carOrder=selected-first&churn=${churn}${process.argv.includes('--energy-perf')?'&energy=1':''}${nolens ? '&nolens' : ''}${bundleQuery}`);
  await page.waitForFunction(() => window.harness?.ready);
  if(process.argv.includes('--energy-perf'))await reveal(page,page.locator('flatwhite-energy-card'));
  await page.waitForTimeout(500);
  const lensCount = await page.locator('.lensed').count();
  assert(nolens ? lensCount === 0 : lensCount > 0, `Refraction variant mismatch: ${lensCount}`);
  const label = `pixel10pro-cpu4-churn${churn}-${nolens ? 'nolens' : 'lens'}${process.argv.includes('--energy-perf')?'-energy':''}`;
  await browser.startTracing(page, { path: `${output}/${label}.trace.json`, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking', 'blink', 'cc', 'toplevel'] });
  await page.evaluate(energy=>{if(!energy)scrollTo(0,0);harness.resetFrames();},process.argv.includes('--energy-perf'));
  const before = await cdp.send('Performance.getMetrics');
  const begin = Date.now();
  const scrolls = [];
  for (const distance of process.argv.includes('--energy-perf')?[-350,350,-350,350]:[-500,-500,-500,-500]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 5, y: 500 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 5, y: 480 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 5, y: 450 }] });
    // Chromium 159 on macOS suppresses wheel input while a native touch is active.
    // End the moved touch before sending the wheel, then verify actual scroll travel.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 5, y: 500, deltaX: 0, deltaY: -distance });
    await page.waitForTimeout(500);
    scrolls.push(await page.evaluate(() => scrollY));
  }
  const elapsed = (Date.now() - begin) / 1000;
  const after = await cdp.send('Performance.getMetrics');
  const frames = await page.evaluate(() => harness.frames());
  await browser.stopTracing();
  assert(Math.max(...scrolls) - Math.min(...scrolls) > 200, `Scroll gesture did not move page: ${scrolls}`);
  const intervals = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
  const quantile = p => intervals[Math.min(intervals.length - 1, Math.floor(intervals.length * p))];
  const metric = (result, name) => result.metrics.find(m => m.name === name)?.value || 0;
  const delta = name => +(1000 * (metric(after, name) - metric(before, name))).toFixed(2);
  const trace = JSON.parse(await readFile(`${output}/${label}.trace.json`, 'utf8')).traceEvents;
  const durations = {};
  for (const event of trace) if (['Paint', 'RasterTask', 'UpdateLayoutTree'].includes(event.name) && event.dur) durations[event.name] = (durations[event.name] || 0) + event.dur / 1000;
  const styleReasons = {};
  for (const event of trace) if (/Style.*Invalidation|ScheduleStyleRecalculation/.test(event.name)) { const data = event.args?.data || {}; const reason = data.reason || event.name; styleReasons[reason] = (styleReasons[reason] || 0) + 1; }
  report.performance.push({ label, elapsedSeconds: +elapsed.toFixed(2), fps: +((frames.length - 1) / ((frames.at(-1) - frames[0]) / 1000)).toFixed(1), frameP50Ms: +quantile(.5).toFixed(2), frameP95Ms: +quantile(.95).toFixed(2), mainThreadMs: delta('TaskDuration'), scriptMs: delta('ScriptDuration'), styleMs: delta('RecalcStyleDuration'), layoutMs: delta('LayoutDuration'), lensCount, scrollPositions: scrolls, traceDurationsMs: Object.fromEntries(Object.entries(durations).map(([k, v]) => [k, +v.toFixed(2)])), styleInvalidationReasons: styleReasons });
  await context.close();
}

try {
  if (!process.argv.includes('--perf-only')) {
    await functional('desktop', { viewport: { width: 1280, height: 900 } });
    await functional('android', devices['Pixel 10 Pro']);
    await functional('iphone', devices['iPhone 17 Pro']);
    await privacyOnLoad();
    await wallboxScenario('desktop',{viewport:{width:1280,height:900}});
    await wallboxScenario('android',devices['Pixel 10 Pro']);
    await feedbackScenario('desktop',{viewport:{width:1280,height:900}});
    await feedbackScenario('android',devices['Pixel 10 Pro']);
    await energyScenario('desktop',{viewport:{width:1280,height:900}});
    await energyScenario('android',devices['Pixel 10 Pro']);
    await climateScenario('desktop-climate', {viewport:{width:1280,height:900}});
    await climateScenario('android-climate', devices['Pixel 10 Pro']);
    await energyScenario('compact-dark',{viewport:{width:320,height:780},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  }
  if (!process.argv.includes('--functional-only')) for (const churn of [0, 20]) for (const nolens of [false, true]) await performance(churn, nolens);
  report.result = 'passed';
} catch (error) {
  report.result = 'failed'; report.error = error.stack;
  for (const [i, context] of browser.contexts().entries()) for (const [j, page] of context.pages().entries()) {
    await page.screenshot({ path: `${output}/failure-${i}-${j}.png`, fullPage: true }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close(); await server.close();
}
