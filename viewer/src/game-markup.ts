/**
 * The game's screen furniture: the 3D view's element, the frame-rate and location boxes, the note, the attribution,
 * the settings button, the minimap and compass, the driving HUD and the help panels. `startGame` puts it into its
 * container once the language is set (the texts are looked up then); the modules find their parts by id inside it
 * (the stylesheets `style.css` and `map.css` style them).
 */
import { t, type EngineKey } from './locale.ts';

/** A text for an attribute value (quoted with `"`). */
const attr = (key: EngineKey): string => t(key).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** The markup in the active language (the texts come from the engine's own catalogs, never from players). */
export const gameMarkup = (): string => `
  <div id="app"></div>
  <!-- the left column: its boxes share the height of the screen, so none lies over another (style.css) -->
  <div id="hud-left">
    <div id="hud-tl">
      <div id="stats-box" class="panel">
        <div class="panel-title"><strong>${t('game.stats.title')}</strong><span id="stats-version"></span><button id="stats-close" type="button" title="${attr('game.stats.close.title')}" aria-label="${attr('game.stats.close.label')}">×</button></div>
        <div id="stats"></div>
      </div>
      <div id="location" class="panel" hidden><div id="location-address"></div><div id="location-coords"></div></div>
      <div id="preview-mark" class="panel" role="status" hidden></div>
      <div id="hud-plugins"></div>
    </div>
    <div id="message" class="panel" hidden></div>
    <div id="help" class="panel">
      <strong id="help-title">Swiss Drive Auto</strong>
      <p id="status">${t('game.help.loading')}</p>
      <p>${t('game.help.look')} <span id="help-lock"></span></p>
      <table id="help-keys"></table>
      <p id="help-drive" class="small"></p>
      <p id="help-vr" class="small"></p>
    </div>
    <div id="help-pad" class="panel pad-only">
      <p>${t('game.help.pad')}</p>
      <table id="help-pad-keys"></table>
    </div>
    <div id="drive-keys" class="panel small"></div>
  </div>
  <div id="attribution" class="panel" hidden></div>
  <div id="data-wait" class="panel" role="status" hidden><span id="data-wait-text"></span><button id="data-wait-retry" type="button" hidden>${t('game.dataWait.retry')}</button></div>
  <button id="settings-button" type="button" title="${attr('game.settingsButton.title')}" aria-label="${attr('game.settingsButton.label')}">⚙</button>
  <canvas id="minimap" width="200" height="200" hidden></canvas>
  <canvas id="compass" width="320" height="40" hidden></canvas>
  <div id="drive" hidden>
    <div id="drive-guide" hidden>
      <div class="guide-body">
        <span class="guide-dist"></span>
        <svg class="guide-chevron" viewBox="0 0 40 38" aria-hidden="true"><path d="M4 2 L20 13 L36 2 L36 11 L20 22 L4 11 Z" opacity="0.55" /><path d="M4 16 L20 27 L36 16 L36 25 L20 36 L4 25 Z" /></svg>
        <svg class="guide-arrow" viewBox="-20 -20 40 40" aria-hidden="true"><circle r="17" /><path d="M0 -13 L10 3 L3.2 0.5 L3.2 11 L-3.2 11 L-3.2 0.5 L-10 3 Z" /></svg>
      </div>
    </div>
    <div id="drive-dash" class="panel"><span id="drive-kmh">0</span> <small>km/h</small><pre id="drive-run"></pre></div>
  </div>
`;
