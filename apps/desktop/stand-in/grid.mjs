/**
 * The map grid for the WoDX stand-in: square and gridless, as Foundry's documented grid API reads them (canvas.grid).
 * Points are {x, y} in map pixels; grid offsets are {i, j} (row, column). A square grid counts a diagonal step as one
 * space (Foundry's default "equidistant" rule); a gridless one measures straight lines. Hexagonal grids are not built:
 * a hex scene is read as square, and the console says so once.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */

export const GRID_TYPES = Object.freeze({GRIDLESS: 0, SQUARE: 1, HEXODDR: 2, HEXEVENR: 3, HEXODDQ: 4, HEXEVENQ: 5});
export const GRID_DIAGONALS = Object.freeze({EQUIDISTANT: 0, EXACT: 1, APPROXIMATE: 2, RECTILINEAR: 3, ALTERNATING_1: 4, ALTERNATING_2: 5, ILLEGAL: 6});
let warnedHex = false;

export class BaseGrid {
  constructor({size = 100, distance = 5, units = "ft", type = GRID_TYPES.SQUARE, diagonals = GRID_DIAGONALS.EQUIDISTANT,
    style = "solidLines", thickness = 1, color = "#000000", alpha = 0.2} = {}) {
    if ( type >= 2 && !warnedHex ) { warnedHex = true; console.warn("WoDX stand-in | hex grids are not built yet: this scene's grid is read as square"); }
    this.type = type >= 2 ? GRID_TYPES.SQUARE : type;
    this.size = Number(size) || 100;
    this.sizeX = this.size;
    this.sizeY = this.size;
    this.distance = Number(distance) || 1;
    this.units = units ?? "";
    this.diagonals = diagonals;
    this.style = style;
    this.thickness = thickness;
    this.color = color;
    this.alpha = alpha;
  }
  get isGridless() { return this.type === GRID_TYPES.GRIDLESS; }
  get isSquare() { return this.type === GRID_TYPES.SQUARE; }
  get isHexagonal() { return false; }
  /** Map pixels per unit of distance. */
  get distancePixels() { return this.size / this.distance; }

  /** The cell a point is in. */
  getOffset(p) {
    if ( "i" in p && "j" in p ) return {i: p.i, j: p.j};
    return {i: Math.floor(p.y / this.size), j: Math.floor(p.x / this.size)};
  }
  getTopLeftPoint(c) { const o = this.getOffset(c); return {x: o.j * this.size, y: o.i * this.size}; }
  getCenterPoint(c) { const o = this.getOffset(c); return {x: (o.j + 0.5) * this.size, y: (o.i + 0.5) * this.size}; }
  /** The cell's corners, clockwise from the top left. */
  getVertices(c) {
    const {x, y} = this.getTopLeftPoint(c), s = this.size;
    return [{x, y}, {x: x + s, y}, {x: x + s, y: y + s}, {x, y: y + s}];
  }
  /** The eight cells around a cell (four on a gridless map make no sense: none). */
  getAdjacentOffsets(c) {
    if ( this.isGridless ) return [];
    const {i, j} = this.getOffset(c);
    const out = [];
    for ( let di = -1; di <= 1; di++ ) for ( let dj = -1; dj <= 1; dj++ ) if ( di || dj ) out.push({i: i + di, j: j + dj});
    return out;
  }
  testAdjacency(a, b) {
    const p = this.getOffset(a), q = this.getOffset(b);
    return Math.max(Math.abs(p.i - q.i), Math.abs(p.j - q.j)) === 1;
  }
  getShiftedOffset(c, direction) {
    const o = this.getOffset(c);
    const d = {1: [-1, 0], 2: [0, 1], 4: [1, 0], 8: [0, -1], 3: [-1, 1], 6: [1, 1], 12: [1, -1], 9: [-1, -1]}[direction] ?? [0, 0];
    return {i: o.i + d[0], j: o.j + d[1]};
  }
  getShiftedPoint(p, direction) {
    if ( this.isGridless ) {
      const o = this.getShiftedOffset({i: 0, j: 0}, direction);
      return {x: p.x + o.j * this.size, y: p.y + o.i * this.size};
    }
    return this.getCenterPoint(this.getShiftedOffset(this.getOffset(p), direction));
  }

  /**
   * The nearest point that snaps: to a cell's centre, corner, edge midpoint or the top-left corner of a token's cells,
   * by Foundry's mode bits (CENTER 1, EDGE_MIDPOINT 2, TOP_LEFT_VERTEX 16, ... VERTEX 0xFFF0), with a resolution.
   */
  getSnappedPoint(p, {mode = BaseGrid.SNAPPING_MODES.CENTER, resolution = 1} = {}) {
    if ( this.isGridless ) return {x: p.x, y: p.y};
    const s = this.size / resolution;
    const M = BaseGrid.SNAPPING_MODES;
    const cands = [];
    const cx = Math.floor(p.x / s), cy = Math.floor(p.y / s);
    for ( let dx = -1; dx <= 1; dx++ ) for ( let dy = -1; dy <= 1; dy++ ) {
      const x0 = (cx + dx) * s, y0 = (cy + dy) * s;
      if ( mode & M.CENTER ) cands.push({x: x0 + s / 2, y: y0 + s / 2});
      if ( mode & (M.VERTEX | M.TOP_LEFT_VERTEX | M.CORNER) ) cands.push({x: x0, y: y0});
      if ( mode & (M.EDGE_MIDPOINT | M.SIDE_MIDPOINT) ) { cands.push({x: x0 + s / 2, y: y0}); cands.push({x: x0, y: y0 + s / 2}); }
    }
    if ( !cands.length ) return {x: p.x, y: p.y};
    let best = cands[0], bd = Infinity;
    for ( const c of cands ) { const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2; if ( d < bd ) { bd = d; best = c; } }
    return best;
  }

  /** Spaces between two cells, by the diagonal rule. */
  #spaces(a, b) {
    const di = Math.abs(a.i - b.i), dj = Math.abs(a.j - b.j);
    const D = GRID_DIAGONALS;
    const n = Math.min(di, dj), m = Math.max(di, dj);
    switch ( this.diagonals ) {
      case D.RECTILINEAR: return di + dj;
      case D.EXACT: return (m - n) + n * Math.SQRT2;
      case D.APPROXIMATE: return (m - n) + n * 1.5;
      case D.ALTERNATING_1: return (m - n) + n + Math.floor(n / 2);
      case D.ALTERNATING_2: return (m - n) + n + Math.ceil(n / 2) - (n % 2 ? 0 : 0);
      default: return m;
    }
  }

  /** Distance and spaces along waypoints; each segment is measured on its own, as Foundry does. */
  measurePath(waypoints = [], options = {}) {
    const segments = [];
    let distance = 0, spaces = 0, cost = 0;
    for ( let k = 1; k < waypoints.length; k++ ) {
      const from = waypoints[k - 1], to = waypoints[k];
      let sp, d;
      if ( this.isGridless ) {
        d = Math.hypot(to.x - from.x, to.y - from.y) / this.distancePixels;
        sp = d / this.distance;
      } else {
        sp = this.#spaces(this.getOffset(from), this.getOffset(to));
        d = sp * this.distance;
      }
      const c = typeof options.cost === "function" ? options.cost(this.getOffset(from), this.getOffset(to), d) : d;
      segments.push({from, to, distance: d, spaces: sp, cost: c});
      distance += d; spaces += sp; cost += c;
    }
    return {waypoints, segments, distance, spaces, cost, diagonals: 0, euclidean: 0};
  }
  /** Foundry's older measure: the distance between two points. */
  getDistance(a, b) { return this.measurePath([a, b]).distance; }
  /** Cells a straight line passes through, start and end included. */
  getDirectPath(waypoints = []) {
    const out = [];
    for ( let k = 1; k < waypoints.length; k++ ) {
      const a = this.getOffset(waypoints[k - 1]), b = this.getOffset(waypoints[k]);
      const n = Math.max(Math.abs(a.i - b.i), Math.abs(a.j - b.j));
      for ( let s = k === 1 ? 0 : 1; s <= n; s++ ) out.push({i: Math.round(a.i + (b.i - a.i) * s / (n || 1)), j: Math.round(a.j + (b.j - a.j) * s / (n || 1))});
    }
    return out;
  }
}
BaseGrid.SNAPPING_MODES = Object.freeze({CENTER: 1, EDGE_MIDPOINT: 2, TOP_LEFT_VERTEX: 16, TOP_RIGHT_VERTEX: 32,
  BOTTOM_LEFT_VERTEX: 64, BOTTOM_RIGHT_VERTEX: 128, VERTEX: 0xFFF0, CORNER: 0xFF0, SIDE_MIDPOINT: 0xF000,
  TOP_LEFT_CORNER: 16, TOP_RIGHT_CORNER: 32, BOTTOM_LEFT_CORNER: 64, BOTTOM_RIGHT_CORNER: 128});

export class SquareGrid extends BaseGrid {}
export class GridlessGrid extends BaseGrid {}

/** The grid a scene's grid data makes. */
export function makeGrid(gridData = {}) {
  const Cls = gridData.type === GRID_TYPES.GRIDLESS ? GridlessGrid : SquareGrid;
  return new Cls(gridData);
}
