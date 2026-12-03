import { speedtestReading } from './speedtest';
import { el, icon, moreInfo, type Hass, type Entity } from './types';
import css from './network.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

/**
 * Network card: is the internet up (Ping), how fast is it (Speedtest.net), and which devices are on
 * Tailscale (Tailscale integration). Every part is optional and hides when its entities are missing.
 */
export interface NetworkDevice {
  /** Tailscale entity prefix, e.g. "lg_oled_c5" for sensor.lg_oled_c5_last_seen. */
  prefix: string;
  name?: string;
  icon?: string;
  /** Extra role shown under the name, e.g. "Exit node · DNS". */
  role?: string;
}
export interface NetworkConfig {
  type?: string;
  name?: string;
  /** Ping integration binary sensor, e.g. binary_sensor.1_1_1_1. Latency and loss are derived from it. */
  ping?: string;
  /** Speedtest.net entity prefix, "speedtest" for sensor.speedtest_download etc. */
  speedtest?: string;
  /** TechnitiumDNS integration prefix (its server name), e.g. "home_dns" for switch.home_dns_enable_ad_blocking. */
  dns?: string;
  devices?: NetworkDevice[];
}

const ONLINE_MS = 5 * 60 * 1000;
const KEY_WARN_DAYS = 14;

function ago(ms: number) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export class FlatwhiteNetworkCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: NetworkConfig = {};
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private rows: { device: NetworkDevice; row: HTMLElement; sub: HTMLElement; dot: HTMLElement }[] = [];
  private tick?: ReturnType<typeof setInterval>;
  private testing = 0;
  private busy = false;

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: NetworkConfig) {
    this.config = { ...config };
    this.nodes = {};
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); this.tick = setInterval(() => this.update(), 60000); }
  disconnectedCallback() { if (this.tick) clearInterval(this.tick); }
  getCardSize() { return 4; }
  getGridOptions() { return { columns: 6, rows: 4, min_columns: 4, min_rows: 3 }; }

  private s(id?: string): Entity | undefined { return id ? this.data?.states[id] : undefined; }
  private pingBase() { return this.config.ping?.replace(/^binary_sensor\./, '') ?? ''; }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'network light');
    this.nodes.card = card;

    const head = el('header');
    const titles = el('div', 'titles');
    this.nodes.name = el('h2');
    const status = el('button', 'status');
    (status as HTMLButtonElement).type = 'button';
    status.addEventListener('click', () => moreInfo(this, this.config.ping ?? ''));
    this.nodes.dot = el('span', 'dot');
    this.nodes.statusText = el('span');
    status.append(this.nodes.dot, this.nodes.statusText);
    this.nodes.status = status;
    titles.append(this.nodes.name, status);
    const glyph = el('span', 'glyph');
    glyph.append(icon('mdi:router-wireless'));
    head.append(titles, glyph);

    // Speed: three readings from the last test.
    const speed = el('section', 'speed');
    const grid = el('div', 'speeds');
    for (const [key, label, glyph, unit] of [['download', 'Download', 'mdi:arrow-down', 'Mb/s'], ['upload', 'Upload', 'mdi:arrow-up', 'Mb/s'], ['ping', 'Ping', 'mdi:timer-outline', 'ms']] as const) {
      const b = el('button', 'reading');
      (b as HTMLButtonElement).type = 'button';
      b.addEventListener('click', () => moreInfo(this, `sensor.${this.config.speedtest}_${key}`));
      const l = el('span', 'reading-label');
      l.append(icon(glyph), el('span', '', label));
      this.nodes[`${key}Value`] = el('span', 'reading-value');
      const v = el('span', 'reading-line');
      v.append(this.nodes[`${key}Value`], el('span', 'reading-unit', unit));
      b.append(l, v);
      grid.append(b);
    }
    const cap = el('div', 'caption-row');
    this.nodes.speedWhen = el('span', 'caption');
    this.nodes.run = el('button', 'link');
    (this.nodes.run as HTMLButtonElement).type = 'button';
    this.nodes.run.textContent = 'Run test';
    this.nodes.run.addEventListener('click', () => void this.runTest());
    cap.append(this.nodes.speedWhen, this.nodes.run);
    speed.append(grid, cap);
    this.nodes.speed = speed;

    // Ad blocking (Technitium): today's numbers, a pause and an on/off switch.
    const dns = el('section', 'dns');
    const dIcon = el('span', 'dns-icon');
    dIcon.append(icon('mdi:shield-check-outline'));
    const dText = el('div', 'dns-text');
    this.nodes.dnsTitle = el('span', 'dns-title');
    this.nodes.dnsSub = el('span', 'dns-sub');
    dText.append(this.nodes.dnsTitle, this.nodes.dnsSub);
    this.nodes.pause = el('button', 'pill');
    (this.nodes.pause as HTMLButtonElement).type = 'button';
    this.nodes.pause.textContent = 'Pause 5 min';
    this.nodes.pause.addEventListener('click', () => void this.call('button', 'press', { entity_id: `button.${this.config.dns}_disable_ad_blocking_for_5_minutes` }));
    this.nodes.toggle = el('button', 'toggle');
    (this.nodes.toggle as HTMLButtonElement).type = 'button';
    this.nodes.toggle.setAttribute('role', 'switch');
    this.nodes.toggle.setAttribute('aria-label', 'Ad blocking');
    this.nodes.toggle.append(el('span', 'knob'));
    this.nodes.toggle.addEventListener('click', () => {
      const on = this.s(`switch.${this.config.dns}_enable_ad_blocking`)?.state === 'on';
      void this.call('switch', on ? 'turn_off' : 'turn_on', { entity_id: `switch.${this.config.dns}_enable_ad_blocking` });
    });
    dns.append(dIcon, dText, this.nodes.pause, this.nodes.toggle);
    this.nodes.dns = dns;

    // Tailscale devices.
    const ts = el('section', 'tailscale');
    const tsHead = el('div', 'section-head');
    tsHead.append(el('span', '', 'Tailscale'));
    this.nodes.tsSummary = el('span', 'muted');
    tsHead.append(this.nodes.tsSummary);
    const list = el('ul', 'devices');
    this.rows = (this.config.devices ?? []).map((device) => {
      const row = el('li', 'device');
      const ic = el('span', 'device-icon');
      ic.append(icon(device.icon || 'mdi:devices'));
      const text = el('span', 'device-text');
      const sub = el('span', 'device-sub');
      text.append(el('span', 'device-name', device.name || device.prefix), sub);
      const dot = el('span', 'dot');
      row.append(ic, text, dot);
      list.append(row);
      return { device, row, sub, dot };
    });
    ts.append(tsHead, list);
    this.nodes.tailscale = ts;

    card.append(head, speed, dns, ts);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private async call(domain: string, service: string, data: Record<string, unknown>) {
    if (this.busy || !this.data) return;
    this.busy = true;
    this.update();
    try { await this.data.callService(domain, service, data); } catch { /* the state shows the outcome */ }
    finally { this.busy = false; this.update(); }
  }

  /** Ask Speedtest.net for a fresh run; the button reads "Testing…" until new numbers land (or a minute passes). */
  private async runTest() {
    if (!this.data || this.testing) return;
    this.testing = Date.now();
    this.update();
    try { await this.data.callService('homeassistant', 'update_entity', { entity_id: `sensor.${this.config.speedtest}_download` }); } catch { /* ignore */ }
    setTimeout(() => { this.testing = 0; this.update(); }, 60000);
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    const n = this.nodes;
    const locale = this.data.locale?.language || navigator.language;
    n.name.textContent = this.config.name || 'Network';

    // Internet.
    const ping = this.s(this.config.ping);
    const base = this.pingBase();
    const rtt = Number(this.s(`sensor.${base}_round_trip_time_average`)?.state);
    const loss = Number(this.s(`sensor.${base}_packet_loss`)?.state);
    const up = ping?.state === 'on';
    const known = !!ping && !['unavailable', 'unknown'].includes(ping.state);
    n.status.hidden = !ping;
    n.card.dataset.internet = known ? (up ? 'up' : 'down') : 'unknown';
    n.statusText.textContent = !known ? 'Checking…' : up
      ? ['Online', Number.isFinite(rtt) ? `${Math.round(rtt)} ms` : '', Number.isFinite(loss) && loss > 0 ? `${Math.round(loss)}% loss` : ''].filter(Boolean).join(' · ')
      : 'Internet down';

    // Speed.
    const sp = this.config.speedtest;
    const dl = this.s(sp ? `sensor.${sp}_download` : undefined);
    n.speed.hidden = !dl;
    let last = 0;
    for (const key of ['download', 'upload', 'ping'] as const) {
      const e = this.s(`sensor.${sp}_${key}`);
      n[`${key}Value`].textContent = speedtestReading(key, e?.state);
      const t = new Date(e?.last_changed ?? '').getTime();
      if (Number.isFinite(t)) last = Math.max(last, t);
    }
    if (this.testing && last > this.testing) this.testing = 0;
    n.run.textContent = this.testing ? 'Testing…' : 'Run test';
    (n.run as HTMLButtonElement).disabled = !!this.testing;
    n.speedWhen.textContent = last ? `Speed test · ${new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(last))}` : 'Speed test · waiting for the first run';

    // Ad blocking.
    const dp = this.config.dns;
    const sw = this.s(dp ? `switch.${dp}_enable_ad_blocking` : undefined);
    n.dns.hidden = !sw;
    if (sw) {
      const on = sw.state === 'on';
      const total = Number(this.s(`sensor.${dp}_total_queries`)?.state);
      const blocked = Number(this.s(`sensor.${dp}_blocked_queries`)?.state);
      const fmt = new Intl.NumberFormat(locale);
      n.dnsTitle.textContent = on ? 'Ad blocking on' : sw.state === 'off' ? 'Ad blocking paused' : 'Ad blocking';
      n.dnsSub.textContent = Number.isFinite(blocked) && Number.isFinite(total) && total > 0
        ? `${fmt.format(blocked)} blocked in 24h · ${Math.round((blocked / total) * 100)}%`
        : 'Technitium';
      n.dns.classList.toggle('off', !on);
      n.toggle.classList.toggle('on', on);
      n.toggle.setAttribute('aria-checked', String(on));
      (n.toggle as HTMLButtonElement).disabled = this.busy || sw.state === 'unavailable';
      n.pause.hidden = !on || !this.s(`button.${dp}_disable_ad_blocking_for_5_minutes`);
      (n.pause as HTMLButtonElement).disabled = this.busy;
    }

    // Tailscale.
    let online = 0, shown = 0;
    for (const r of this.rows) {
      const seen = this.s(`sensor.${r.device.prefix}_last_seen`);
      r.row.hidden = !seen;
      if (!seen) continue;
      shown++;
      const t = new Date(seen.state).getTime();
      const unavailable = !Number.isFinite(t);
      const isOn = !unavailable && Date.now() - t < ONLINE_MS;
      if (isOn) online++;
      const expires = new Date(this.s(`sensor.${r.device.prefix}_expires`)?.state ?? '').getTime();
      const noExpiry = this.s(`binary_sensor.${r.device.prefix}_key_expiry_disabled`)?.state === 'on';
      const days = Number.isFinite(expires) ? Math.ceil((expires - Date.now()) / 86400000) : NaN;
      const update = this.s(`binary_sensor.${r.device.prefix}_client`)?.state === 'on';
      let sub = unavailable ? 'Unavailable' : isOn ? (r.device.role || 'Online') : `Last seen ${ago(Date.now() - t)}`;
      let warn = false;
      if (!noExpiry && Number.isFinite(days) && days <= 0) { sub = 'Key expired'; warn = true; }
      else if (!noExpiry && Number.isFinite(days) && days <= KEY_WARN_DAYS) { sub += ` · key expires in ${days} day${days === 1 ? '' : 's'}`; warn = true; }
      else if (update && isOn) sub = 'Update available';
      r.sub.textContent = sub;
      r.row.classList.toggle('on', isOn);
      r.row.classList.toggle('warn', warn);
      r.dot.title = isOn ? 'Online' : 'Offline';
    }
    n.tailscale.hidden = !shown;
    n.tsSummary.textContent = shown ? `${online} of ${shown} online` : '';
  }
}
