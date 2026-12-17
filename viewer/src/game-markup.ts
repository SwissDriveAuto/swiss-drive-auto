/**
 * The game's screen furniture: the 3D view's element, the frame-rate and location boxes, the note, the attribution,
 * the settings button, the minimap and compass, the driving HUD and the help panels. `startGame` puts it into its
 * container; the modules find their parts by id inside it (the stylesheets `style.css` and `map.css` style them).
 */
export const GAME_MARKUP = `
  <div id="app"></div>
  <div id="hud-tl">
    <div id="stats-box" class="panel">
      <button id="stats-close" type="button" title="Hide the frame-rate box (it stays hidden; turn it back on in the settings)" aria-label="Hide the frame-rate box">×</button>
      <pre id="stats"></pre>
    </div>
    <div id="location" class="panel" hidden><div id="location-address"></div><div id="location-coords"></div></div>
    <div id="hud-plugins"></div>
  </div>
  <div id="message" class="panel" hidden></div>
  <div id="attribution" class="panel" hidden></div>
  <div id="data-wait" class="panel" role="status" hidden><span id="data-wait-text"></span><button id="data-wait-retry" type="button" hidden>Retry</button></div>
  <button id="settings-button" type="button" title="Settings: keys, gamepad, look speed (comma key)" aria-label="Settings">⚙</button>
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
    <div id="drive-keys" class="panel small"></div>
  </div>
  <div id="help" class="panel">
    <strong>Your Map, Your Rules</strong>
    <p id="status">Loading…</p>
    <p>Hold a mouse button and drag to look around. <span id="help-lock"></span></p>
    <table id="help-keys"></table>
    <p id="help-drive" class="small"></p>
    <p class="small">VR: left stick moves, right stick snap-turns. Left <kbd>X</kbd> roof, <kbd>Y</kbd> next level; right <kbd>A</kbd> 30 s measurement, <kbd>B</kbd> overlay.</p>
  </div>
  <div id="help-pad" class="panel pad-only">
    <p><strong>Gamepad</strong> (Xbox names; PlayStation: <kbd>A</kbd> = Cross, <kbd>B</kbd> = Circle, <kbd>X</kbd> = Square, <kbd>Y</kbd> = Triangle, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Hold <kbd>Menu</kbd> for the settings.</p>
    <table id="help-pad-keys"></table>
  </div>
`;
