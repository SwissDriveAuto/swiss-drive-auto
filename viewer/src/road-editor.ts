import type { RoadChange, Style, StylePart } from './road-changes.ts';
import { changePath, edit, layChanges, layouts, markings, selection, surfaces, type DesignLayer, type Span } from './road-design.ts';
import { RibbonDesign } from './road-ribbon.ts';
import type { NavGraph, Snap } from './route.ts';
import { t } from './locale.ts';
import type { MapOverlay, MapTool } from './map-screen.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

const colours = ['#414852', '#807b72', '#a77145', '#bcb8a9', '#99806b', '#848e99', '#bea994', '#d5c7ad'];
function button(label: string, action: () => void, disabled = false) {
  const b = Object.assign(document.createElement('button'), { textContent: label, disabled });
  b.onclick = action;
  return b;
}
function choice(label: string, names: readonly string[], value: number, change: (v: number) => void) {
  const row = document.createElement('label');
  const select = document.createElement('select');
  names.forEach((name, i) => select.add(new Option(name, String(i), false, value === i)));
  select.onchange = () => change(select.selectedIndex);
  row.append(label, select);
  return row;
}

export class RoadEditor implements MapOverlay {
  readonly panel = document.createElement('div');
  readonly layer: DesignLayer;
  readonly show: (design?: RibbonDesign) => void;
  /** Whether the graph has the roads of this point: only there can a road be gone. */
  private covers: (x: number, z: number) => boolean = () => false;
  redraw?: () => void;
  open = false;
  graph?: NavGraph;
  private style: Style = { layout: 1, surface: 0, paint: 0 };
  private points: Snap[] = [];
  private path: Span[] = [];
  private via = false;
  private message = '';
  private preview?: RibbonDesign;
  private gone: ReadonlySet<StylePart> = new Set();
  private saving = false;
  private saved: Span[] = [];
  constructor(layer: DesignLayer, show: (design?: RibbonDesign) => void) {
    this.layer = layer;
    this.show = show;
    this.panel.className = 'road-editor';
    this.render();
  }
  setGraph(graph: NavGraph, covers: (x: number, z: number) => boolean) {
    this.graph = graph;
    this.covers = covers;
    this.clear();
  }
  private clear(message = '') {
    this.points = [];
    this.via = false;
    this.message = message;
    this.refresh();
  }
  /** The editor's entry of the "Edit map" menu (none when the layer is read-only). */
  mapTools(): MapTool[] {
    if (!this.layer.writable) return [];
    return [{ id: 'roads', label: this.gone.size ? t('edit.road.openStale', { count: this.gone.size }) : t('edit.road.open'), open: () => this.openPanel() }];
  }
  private openPanel() {
    if (this.open) return;
    this.open = true;
    this.clear();
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.clear();
  }
  private refresh(restyle = false) {
    const g = this.graph;
    const previous = this.path;
    this.path = [];
    if (g) {
      const { spans: active, gone } = layChanges(g, this.layer.frame.origin, this.layer.changes, this.covers);
      this.saved = active;
      this.gone = gone;
      if (this.points.length >= 2) {
        const path = restyle && previous.length ? previous.map((p) => ({ ...p, ...this.style })) : selection(g, this.points, this.style);
        if (path) this.path = path;
        else {
          this.message = t('edit.road.disconnected');
          this.points.splice(1);
        }
      }
      const spans = edit(active, this.path);
      this.preview = spans.length ? new RibbonDesign(g, spans) : undefined;
      this.show(this.preview);
    }
    this.render();
    this.redraw?.();
  }
  pick(x: number, z: number, mpp: number) {
    if (!this.open || !this.layer.writable) return false;
    if (this.saving) return true;
    this.message = '';
    if (!this.graph) {
      this.render();
      return true;
    }
    const [snap, next] = this.graph.projections(x, z, Math.min(12, Math.max(2, 9 * mpp)));
    if (!snap || (next && next.distance - snap.distance < Math.max(0.15, mpp * 0.5))) {
      this.message = snap ? t('edit.road.ambiguous') : t('edit.road.tooFar');
      this.render();
      return true;
    }
    if (this.via) {
      this.points.splice(1, this.points.length - 2, snap);
      this.via = false;
    } else {
      if (this.points.length >= 2) this.points = [];
      this.points.push(snap);
    }
    this.refresh();
    return true;
  }
  click(x: number, z: number, _ev: PointerEvent, mpp: number) {
    return this.pick(x, z, mpp);
  }
  private async commit(next: RoadChange[], action: 'apply' | 'undo' | 'redo' = 'apply') {
    if (this.saving) return;
    this.saving = true;
    this.render();
    const saved = await this.layer.save(next, action);
    this.saving = false;
    if (saved) this.clear(t('edit.road.saved'));
    else {
      this.message = this.layer.conflict ? t('edit.road.conflict') : t('edit.road.saveFailed');
      this.render();
    }
  }
  /** The changes with the selected path as a new one, or cut out. */
  private changed(reset = false): RoadChange[] {
    return changePath(this.graph!, this.layer.frame.origin, this.layer.changes, this.path, reset);
  }
  render() {
    const panel = this.panel,
      layer = this.layer;
    panel.replaceChildren();
    if (!layer.writable) {
      panel.textContent = layer.error || (this.gone.size ? t('edit.road.stale', { count: this.gone.size }) : '');
      panel.hidden = !panel.textContent;
      return;
    }
    // closed: nothing here, the map's "Edit map" menu opens it (`mapTools`)
    panel.hidden = !this.open;
    if (!this.open) return;
    // open: its title with the × on the right (AGENTS.md "User interface")
    panel.append(titleRow(t('edit.road.open'), closeButton(t('edit.road.close'), () => this.close())));
    const hint = document.createElement('small');
    hint.textContent = !this.graph
      ? t('edit.road.hint.waiting')
      : this.via
        ? t('edit.road.hint.via')
        : !this.points.length
          ? t('edit.road.hint.start')
          : !this.path.length
            ? t('edit.road.hint.end')
            : t('edit.road.hint.preview', { length: Math.round(this.path.reduce((d, p) => d + p.hi - p.lo, 0)) });
    panel.append(hint);
    const style = this.style;
    panel.append(
      choice(
        t('edit.road.field.layout'),
        layouts.map((l) => t(`edit.road.layout.${l[0]}` as const)),
        style.layout,
        (layout) => {
          const [, surface, paint] = layouts[layout]!;
          this.style = { layout, surface, paint };
          this.refresh(true);
        },
      ),
    );
    const swatches = document.createElement('div');
    swatches.className = 'road-swatches';
    surfaces.forEach((name, i) => {
      const b = button(t(`edit.road.surface.${name}` as const), () => {
        this.style.surface = i;
        this.refresh(true);
      });
      b.setAttribute('aria-pressed', String(style.surface === i));
      b.style.setProperty('--surface', colours[i]!);
      swatches.append(b);
    });
    panel.append(
      swatches,
      choice(t('edit.road.field.markings'), markings.map((m) => t(`edit.road.marking.${m}` as const)), style.paint, (paint) => {
        style.paint = paint;
        this.refresh(true);
      }),
    );
    const actions = document.createElement('div');
    actions.className = 'map-buttons';
    const disabled = !this.path.length || this.via || this.saving;
    actions.append(
      button(
        t('edit.road.via'),
        () => {
          this.via = true;
          this.render();
        },
        disabled,
      ),
      button(t('edit.road.apply'), () => void this.commit(this.changed()), disabled),
      button(t('edit.road.reset'), () => void this.commit(this.changed(true)), disabled),
      button(t('edit.road.cancel'), () => this.clear()),
      button(t('edit.road.undo'), () => void this.commit(layer.undo.at(-1)!, 'undo'), this.saving || !layer.undo.length),
      button(t('edit.road.redo'), () => void this.commit(layer.redo.at(-1)!, 'redo'), this.saving || !layer.redo.length),
    );
    panel.append(actions);
    const warning = document.createElement('small');
    warning.textContent = [
      this.message,
      layer.notice,
      this.gone.size ? t('edit.road.stale', { count: this.gone.size }) : '',
      this.preview?.skipped ? t('edit.road.unmatched') : '',
      this.preview?.narrow ? t('edit.road.narrow') : '',
      t('edit.road.widthNote'),
    ]
      .filter(Boolean)
      .join(' ');
    panel.append(warning);
    if (this.gone.size && this.graph) panel.append(button(t('edit.road.removeStale'), () => void this.commit(layer.without(this.gone)), this.saving));
  }
  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number) {
    const g = this.graph;
    if (!this.open || !g) return;
    c.save();
    c.lineCap = 'butt';
    c.lineJoin = 'round';
    const selected = new Set(this.path);
    for (const s of [...this.saved, ...this.path]) {
      const pts: number[] = [];
      g.slice(s.edge, s.lo, s.hi, pts);
      c.beginPath();
      c.moveTo(sx(pts[0]!), sy(pts[1]!));
      for (let i = 3; i < pts.length; i += 3) c.lineTo(sx(pts[i]!), sy(pts[i + 1]!));
      if (selected.has(s)) {
        c.strokeStyle = '#00e6ff';
        c.lineWidth = 11 * k;
        c.stroke();
      }
      c.strokeStyle = colours[s.surface]!;
      c.lineWidth = 6 * k;
      c.stroke();
      if (s.paint) {
        // Schematic striping at map scale. The shader uses the measured width.
        if (s.paint >= 2) {
          c.strokeStyle = '#fff';
          c.lineWidth = 5 * k;
          c.stroke();
          c.strokeStyle = colours[s.surface]!;
          c.lineWidth = 3.6 * k;
          c.stroke();
        }
        if (s.paint !== 4) {
          c.strokeStyle = '#fff';
          c.lineWidth = (s.paint === 6 ? 2.4 : 1) * k;
          if (s.paint !== 3) c.setLineDash([4 * k, 4 * k]);
          c.stroke();
          if (s.paint === 6) {
            c.strokeStyle = colours[s.surface]!;
            c.lineWidth = k;
            c.stroke();
          }
          c.setLineDash([]);
        }
      }
    }
    for (const p of this.points) {
      c.beginPath();
      c.arc(sx(p.x), sy(p.z), 5 * k, 0, 2 * Math.PI);
      c.fillStyle = '#00e6ff';
      c.fill();
      c.lineWidth = 1.5 * k;
      c.strokeStyle = '#142330';
      c.stroke();
    }
    c.restore();
  }
}
