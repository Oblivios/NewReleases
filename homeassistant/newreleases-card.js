/* NewReleases card for Home Assistant.
 * Source of truth: the NewReleases repo, homeassistant/newreleases-card.js; HA serves the
 * copy in /config/www/newreleases-card/. It reads sensor.newreleases (a REST sensor on
 * NewReleases' /api/ha) and acts through the newreleases_* rest_commands, so the device
 * showing the dashboard never talks to the PC directly. */

const CARD_VERSION = '1.0.2';

const TABS = [
  { key: 'latest', label: 'Récentes', count: 'week', empty: 'Rien de sorti ces derniers temps.' },
  { key: 'upcoming', label: 'À venir', count: 'upcoming', empty: 'Aucune sortie annoncée.' },
  { key: 'listen_later', label: 'À écouter', count: 'listen_later', empty: 'Marquez un titre pour le retrouver ici.' },
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Days from today to a YYYY-MM-DD date, on the local calendar (negative = past).
function dayDiff(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  const now = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}

function whenLabel(iso) {
  const n = dayDiff(iso);
  if (n === null) return '';
  if (n === 0) return "Aujourd'hui";
  if (n === -1) return 'Hier';
  if (n === 1) return 'Demain';
  if (n < 0 && n > -7) return `il y a ${-n} j`;
  if (n > 0 && n < 14) return `dans ${n} j`;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const opts = { day: 'numeric', month: 'short' };
  if (y !== new Date().getFullYear()) opts.year = 'numeric';
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', opts);
}

const hue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '♪';
const KIND = { album: 'Album', ep: 'EP' };

const STYLE = `
  :host { --nr-accent: var(--primary-color); }
  ha-card { overflow: hidden; }
  button { font: inherit; }
  .head { display: flex; align-items: center; gap: 12px; padding: 16px 12px 10px 16px; }
  .logo { width: 40px; height: 40px; border-radius: 12px; flex: none; display: grid; place-items: center;
    background: color-mix(in srgb, var(--nr-accent) 16%, transparent); color: var(--nr-accent); }
  .logo ha-icon { --mdc-icon-size: 22px; }
  .htext { flex: 1; min-width: 0; }
  .ttl { font-size: 16px; font-weight: 600; line-height: 1.3; color: var(--primary-text-color); }
  .sub { font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .warn { color: var(--warning-color, #f4b400); }
  .iconbtn { width: 38px; height: 38px; flex: none; border: none; border-radius: 50%; background: none; cursor: pointer;
    display: grid; place-items: center; color: var(--secondary-text-color); padding: 0; }
  .iconbtn:hover { background: var(--secondary-background-color); color: var(--primary-text-color); }
  .iconbtn ha-icon { --mdc-icon-size: 20px; }
  .iconbtn.busy ha-icon { animation: nr-spin 1s linear infinite; }
  .iconbtn.on { color: var(--nr-accent); }
  @keyframes nr-spin { to { transform: rotate(360deg); } }
  .tabs { display: flex; gap: 2px; margin: 0 16px 6px; padding: 3px; border-radius: 12px; background: var(--secondary-background-color); }
  .tab { flex: 1; border: none; background: none; cursor: pointer; padding: 7px 6px; border-radius: 9px; font-size: 13px; font-weight: 500;
    color: var(--secondary-text-color); display: flex; gap: 6px; align-items: center; justify-content: center; white-space: nowrap; }
  .tab.on { background: var(--card-background-color, var(--ha-card-background)); color: var(--primary-text-color); box-shadow: 0 1px 3px rgba(0,0,0,.2); }
  .badge { font-size: 11px; line-height: 18px; min-width: 18px; padding: 0 5px; border-radius: 9px; box-sizing: border-box;
    background: color-mix(in srgb, var(--nr-accent) 18%, transparent); color: var(--nr-accent); }
  .list { padding: 2px 8px 8px; }
  .row { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: 12px; cursor: pointer; }
  .row:hover { background: var(--secondary-background-color); }
  .cover { width: 48px; height: 48px; border-radius: 8px; flex: none; object-fit: cover; background: var(--secondary-background-color); }
  .fallback { display: grid; place-items: center; color: #fff; font-weight: 600; font-size: 16px; letter-spacing: .02em; }
  .txt { flex: 1; min-width: 0; }
  .t { font-size: 14px; font-weight: 500; line-height: 1.35; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .m { font-size: 12.5px; line-height: 1.4; color: var(--secondary-text-color); display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; }
  .m .a { overflow: hidden; text-overflow: ellipsis; }
  .m .d { flex: none; }
  .fresh { color: var(--nr-accent); font-weight: 600; }
  .chip { flex: none; font-size: 10px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; padding: 0 5px; line-height: 16px;
    border-radius: 5px; border: 1px solid var(--divider-color); }
  .acts { display: flex; align-items: center; gap: 2px; flex: none; }
  .play { width: 40px; height: 40px; border: none; border-radius: 50%; padding: 3px; cursor: pointer; flex: none;
    background: conic-gradient(var(--nr-accent) calc(var(--p, 0) * 1turn), transparent 0); }
  .play span { width: 100%; height: 100%; border-radius: 50%; display: grid; place-items: center;
    background: var(--secondary-background-color); color: var(--primary-text-color); }
  .play ha-icon { --mdc-icon-size: 20px; }
  .row.playing .play span { background: color-mix(in srgb, var(--nr-accent) 22%, var(--card-background-color, #1c1c1c)); color: var(--nr-accent); }
  .row.loading .play ha-icon { animation: nr-spin 1s linear infinite; }
  .noplay { width: 40px; flex: none; }
  .empty { padding: 20px 16px 26px; text-align: center; color: var(--secondary-text-color); font-size: 14px; }
  .empty ha-icon { --mdc-icon-size: 32px; opacity: .6; display: block; margin: 0 auto 8px; }
  .empty .hint { font-size: 12.5px; opacity: .8; margin-top: 4px; }
  .more { display: block; width: calc(100% - 16px); margin: 0 8px 10px; border: none; background: none; cursor: pointer; padding: 8px;
    border-radius: 10px; color: var(--nr-accent); font-size: 13px; font-weight: 500; }
  .more:hover { background: var(--secondary-background-color); }
`;

class NewReleasesCard extends HTMLElement {
  static getStubConfig() { return { entity: 'sensor.newreleases', max: 6 }; }

  static getConfigForm() {
    return {
      schema: [
        { name: 'entity', required: true, selector: { entity: { domain: 'sensor' } } },
        { name: 'title', selector: { text: {} } },
        { name: 'max', selector: { number: { min: 1, max: 12, mode: 'box' } } },
        { name: 'tab', selector: { select: { mode: 'dropdown', options: TABS.map((t) => ({ value: t.key, label: t.label })) } } },
        { name: 'app_path', selector: { text: {} } },
      ],
      computeLabel: (s) => ({ entity: 'Capteur', title: 'Titre', max: 'Titres affichés', tab: 'Onglet par défaut', app_path: "Chemin de l'application (ex. /new-releases/app)" }[s.name]),
    };
  }

  setConfig(config) {
    if (!config || !config.entity) throw new Error('Indiquez entity (sensor.newreleases)');
    this._config = { title: 'Nouvelles sorties', max: 6, tab: 'latest', ...config };
    this._tab = TABS.some((t) => t.key === this._config.tab) ? this._config.tab : 'latest';
    this._later = new Map(); // optimistic listen-later flags until the sensor catches up
    this._built = false;
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const st = hass.states[this._config.entity];
    if (this._built && st === this._st) return;
    if (st !== this._st) this._later.clear();
    this._st = st;
    this._render();
  }

  getCardSize() { return 3 + Math.min(this._config?.max ?? 6, 12); }
  getGridOptions() { return { columns: 12, min_columns: 6, rows: 'auto' }; }

  disconnectedCallback() { if (this._audio) this._audio.pause(); }

  _build() {
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}</style>
      <ha-card>
        <div class="head">
          <div class="logo"><ha-icon icon="mdi:music-note-plus"></ha-icon></div>
          <div class="htext"><div class="ttl"></div><div class="sub"></div></div>
          <button class="iconbtn" data-act="check" title="Vérifier maintenant"><ha-icon icon="mdi:refresh"></ha-icon></button>
          <button class="iconbtn" data-act="open" title="Ouvrir NewReleases"><ha-icon icon="mdi:open-in-new"></ha-icon></button>
        </div>
        <div class="tabs"></div>
        <div class="body"></div>
      </ha-card>`;
    root.addEventListener('click', (e) => this._onClick(e));
    this._root = root;
    this._built = true;
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._built) this._build();
    const r = this._root;
    const st = this._st;
    const online = st && !['unavailable', 'unknown'].includes(st.state);
    const a = online ? st.attributes : {};
    const counts = a.counts || {};
    const late = a.sources?.late || [];

    r.querySelector('.ttl').textContent = this._config.title;
    const sub = r.querySelector('.sub');
    if (!online) sub.textContent = 'Hors ligne';
    else {
      const parts = [`${counts.week ?? 0} cette semaine`, `${counts.upcoming ?? 0} à venir`];
      sub.innerHTML = esc(parts.join(' · ')) + (late.length ? ` · <span class="warn">${esc(late.join(', '))} en retard</span>` : '');
    }
    r.querySelector('[data-act=check]').style.display = online ? '' : 'none';
    r.querySelector('[data-act=open]').style.display = this._config.app_path || this._config.app_url ? '' : 'none';
    r.querySelector('[data-act=check]').classList.toggle('busy', !!this._checking);

    const tabs = r.querySelector('.tabs');
    tabs.style.display = online ? '' : 'none';
    tabs.innerHTML = TABS.map((t) => {
      const n = counts[t.count] || 0;
      return `<button class="tab${t.key === this._tab ? ' on' : ''}" data-tab="${t.key}">${esc(t.label)}${n ? `<span class="badge">${n}</span>` : ''}</button>`;
    }).join('');

    const body = r.querySelector('.body');
    if (!st) {
      body.innerHTML = `<div class="empty"><ha-icon icon="mdi:help-circle-outline"></ha-icon>Capteur ${esc(this._config.entity)} introuvable</div>`;
      return;
    }
    if (!online) {
      body.innerHTML = `<div class="empty"><ha-icon icon="mdi:lan-disconnect"></ha-icon>NewReleases ne répond pas
        <div class="hint">Le PC est peut-être éteint. Les sorties reviennent dès qu'il se rallume.</div></div>`;
      return;
    }
    const items = this._items();
    const shown = items.slice(0, this._config.max);
    const tab = TABS.find((t) => t.key === this._tab);
    if (!shown.length) {
      body.innerHTML = `<div class="empty"><ha-icon icon="mdi:music-off"></ha-icon>${esc(tab.empty)}</div>`;
      return;
    }
    body.innerHTML = `<div class="list">${shown.map((it) => this._rowHtml(it)).join('')}</div>`
      + (items.length >= this._config.max && (this._config.app_path || this._config.app_url) ? `<button class="more" data-act="open">Tout voir dans NewReleases</button>` : '');
    this._paintPlayer();
  }

  _items() { return (this._st?.attributes?.[this._tab] || []).filter(Boolean); }

  _find(id) {
    for (const t of TABS) {
      const it = (this._st?.attributes?.[t.key] || []).find((x) => x.id === id);
      if (it) return it;
    }
    return null;
  }

  _isLater(it) { return this._later.has(it.id) ? this._later.get(it.id) : !!it.listen_later; }

  _rowHtml(it) {
    const n = dayDiff(it.date);
    const fresh = this._tab === 'latest' && n !== null && n >= -1 && n <= 0;
    const cover = it.image
      ? `<img class="cover" src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : `<div class="cover fallback" style="background:hsl(${hue(it.artist)} 42% 36%)">${esc(initials(it.artist))}</div>`;
    const later = this._isLater(it);
    return `<div class="row" data-id="${it.id}">
      ${cover}
      <div class="txt">
        <div class="t" title="${esc(it.title)}">${esc(it.title)}</div>
        <div class="m"><span class="a">${esc(it.artist)}</span><span>·</span><span class="d${fresh ? ' fresh' : ''}">${esc(whenLabel(it.date))}</span>${KIND[it.kind] ? `<span class="chip">${KIND[it.kind]}</span>` : ''}</div>
      </div>
      <div class="acts">
        ${it.has_preview ? `<button class="play" data-act="play" title="Écouter l'extrait"><span><ha-icon icon="mdi:play"></ha-icon></span></button>` : '<div class="noplay"></div>'}
        <button class="iconbtn${later ? ' on' : ''}" data-act="later" title="${later ? 'Retirer de À écouter' : 'Écouter plus tard'}"><ha-icon icon="${later ? 'mdi:bookmark' : 'mdi:bookmark-outline'}"></ha-icon></button>
      </div>
    </div>`;
  }

  _onClick(e) {
    const tab = e.target.closest('[data-tab]');
    if (tab) { this._tab = tab.dataset.tab; this._render(); return; }
    const btn = e.target.closest('[data-act]');
    const row = e.target.closest('.row');
    const id = row ? Number(row.dataset.id) : null;
    const act = btn?.dataset.act;
    if (act === 'check') return this._check();
    if (act === 'open') return this._openApp();
    if (act === 'play') return this._togglePlay(id);
    if (act === 'later') return this._toggleLater(id);
    if (row) {
      const it = this._find(id);
      if (it?.url) window.open(it.url, '_blank', 'noopener');
    }
  }

  _toast(message) {
    this.dispatchEvent(new CustomEvent('hass-notification', { detail: { message }, bubbles: true, composed: true }));
  }

  _call(domain, service, service_data, return_response = false) {
    return this._hass.callWS({ type: 'call_service', domain, service, service_data, ...(return_response ? { return_response: true } : {}) });
  }

  _refreshSensor() {
    return this._call('homeassistant', 'update_entity', { entity_id: this._config.entity }).catch(() => {});
  }

  _openApp() {
    const { app_path, app_url } = this._config;
    if (app_path) {
      history.pushState(null, '', app_path);
      window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: false } }));
    } else if (app_url) window.open(app_url, '_blank', 'noopener');
  }

  async _check() {
    if (this._checking) return;
    this._checking = true;
    this._render();
    try {
      await this._call('rest_command', 'newreleases_check', {});
      await this._refreshSensor();
      this._toast('NewReleases est à jour');
    } catch (err) {
      this._toast('Vérification impossible : NewReleases ne répond pas');
    } finally {
      this._checking = false;
      this._render();
    }
  }

  async _toggleLater(id) {
    const it = this._find(id);
    if (!it) return;
    const next = !this._isLater(it);
    this._later.set(id, next);
    this._render();
    try {
      await this._call('rest_command', 'newreleases_listen_later', { id });
      await this._refreshSensor();
    } catch (err) {
      this._later.delete(id);
      this._render();
      this._toast('Impossible de modifier À écouter');
    }
  }

  // Deezer previews are signed and expire, so the URL is asked for at play time;
  // refresh=1 makes NewReleases re-sign it when the first one turns out dead.
  async _previewUrl(id, refresh) {
    const res = await this._call('rest_command', 'newreleases_preview', { id, refresh: refresh ? 1 : 0 }, true);
    let c = res?.response?.content;
    if (typeof c === 'string') { try { c = JSON.parse(c); } catch { c = null; } }
    return c?.preview_url || null;
  }

  _player() {
    if (this._audio) return this._audio;
    const a = new Audio();
    a.preload = 'none';
    a.addEventListener('timeupdate', () => this._paintProgress());
    a.addEventListener('play', () => this._paintPlayer());
    a.addEventListener('pause', () => this._paintPlayer());
    a.addEventListener('ended', () => this._playNext());
    a.addEventListener('error', () => this._onAudioError());
    this._audio = a;
    return a;
  }

  async _togglePlay(id) {
    const a = this._player();
    if (this._playingId === id && a.src) {
      if (a.paused) a.play().catch(() => {}); else a.pause();
      return;
    }
    a.pause();
    this._playingId = id;
    this._loadingId = id;
    this._retried = false;
    this._paintPlayer();
    try {
      const url = await this._previewUrl(id, false);
      if (this._playingId !== id) return;
      if (!url) throw new Error('no preview');
      a.src = url;
      await a.play();
    } catch (err) {
      if (this._playingId === id && !this._retried) return this._onAudioError();
      this._stop('Extrait indisponible');
    } finally {
      if (this._loadingId === id) this._loadingId = null;
      this._paintPlayer();
    }
  }

  async _onAudioError() {
    const id = this._playingId;
    if (id == null) return;
    if (this._retried) return this._stop('Extrait indisponible');
    this._retried = true;
    this._loadingId = id;
    this._paintPlayer();
    try {
      const url = await this._previewUrl(id, true);
      if (this._playingId !== id) return;
      if (!url) throw new Error('no preview');
      this._audio.src = url;
      await this._audio.play();
    } catch (err) {
      this._stop('Extrait indisponible');
    } finally {
      if (this._loadingId === id) this._loadingId = null;
      this._paintPlayer();
    }
  }

  _stop(message) {
    if (this._audio) { this._audio.pause(); this._audio.removeAttribute('src'); }
    this._playingId = null;
    this._loadingId = null;
    this._paintPlayer();
    if (message) this._toast(message);
  }

  // At the end of an extract, carry on with the next playable title in the same tab.
  _playNext() {
    const list = this._items().slice(0, this._config.max).filter((it) => it.has_preview);
    const i = list.findIndex((it) => it.id === this._playingId);
    const next = i >= 0 ? list[i + 1] : null;
    if (next) this._togglePlay(next.id); else this._stop();
  }

  _paintPlayer() {
    if (!this._root) return;
    const a = this._audio;
    for (const row of this._root.querySelectorAll('.row')) {
      const id = Number(row.dataset.id);
      const mine = id === this._playingId;
      const loading = id === this._loadingId;
      const playing = mine && a && !a.paused;
      row.classList.toggle('playing', mine);
      row.classList.toggle('loading', loading);
      const icon = row.querySelector('.play ha-icon');
      if (icon) icon.setAttribute('icon', loading ? 'mdi:loading' : playing ? 'mdi:pause' : 'mdi:play');
      if (!mine) row.querySelector('.play')?.style.setProperty('--p', 0);
    }
    this._paintProgress();
  }

  _paintProgress() {
    const a = this._audio;
    if (!a || this._playingId == null || !this._root) return;
    const btn = this._root.querySelector(`.row[data-id="${this._playingId}"] .play`);
    if (btn) btn.style.setProperty('--p', a.duration ? a.currentTime / a.duration : 0);
  }
}

if (!customElements.get('newreleases-card')) {
  customElements.define('newreleases-card', NewReleasesCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'newreleases-card',
    name: 'NewReleases',
    description: 'Les nouvelles sorties de vos artistes, avec extraits et À écouter.',
    preview: true,
  });
  console.info(`%c NEWRELEASES-CARD %c ${CARD_VERSION} `, 'background:#409cff;color:#fff;font-weight:600', '');
}
