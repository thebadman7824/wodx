/**
 * Walls and doors for the WoDX stand-in, as Foundry documents them. A wall is a segment (c: [x0, y0, x1, y1]) with a
 * restriction for each of move, sight, light and sound (NONE 0, LIMITED 10, NORMAL 20, PROXIMITY 30, DISTANCE 40), a
 * direction (BOTH 0, LEFT 1, RIGHT 2), a door type (NONE 0, DOOR 1, SECRET 2) and a door state (CLOSED 0, OPEN 1,
 * LOCKED 2).
 *
 * CONFIG.Canvas.polygonBackends.<type>.testCollision(origin, destination, {type, mode}) says whether the straight line
 * between two points meets a wall that stops that type: "any" gives true or false, "all" every meeting point in order,
 * "closest" the nearest or null. An open door stops nothing. Two limited walls stop sight, light and sound where one
 * does not. A proximity wall lets through what starts within its threshold distance; a distance wall stops only that.
 * A one-way wall stops only what comes from its stopping side.
 *
 * On the map a door shows a door control (CONFIG.Canvas.doorControlClass, which a module may extend): a click opens
 * or shuts it, a right click locks or unlocks it (the Storyteller only). The Storyteller sees the walls as lines and
 * can draw them with the wall tools. Written for WoDX from Foundry's documented API; no Foundry source was used.
 */

import {castPolygon} from "./lighting.mjs";

const SENSE = {NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40};
const DOOR = {NONE: 0, DOOR: 1, SECRET: 2};
const DS = {CLOSED: 0, OPEN: 1, LOCKED: 2};
const DIR = {BOTH: 0, LEFT: 1, RIGHT: 2};

/** Where segment a-b meets segment c-d: {x, y, t0 (along a-b), t1 (along c-d)}, or null. */
export function segmentIntersection(a, b, c, d) {
  const r = {x: b.x - a.x, y: b.y - a.y}, s = {x: d.x - c.x, y: d.y - c.y};
  const den = r.x * s.y - r.y * s.x;
  if ( Math.abs(den) < 1e-9 ) return null;
  const qp = {x: c.x - a.x, y: c.y - a.y};
  const t0 = (qp.x * s.y - qp.y * s.x) / den;
  const t1 = (qp.x * r.y - qp.y * r.x) / den;
  if ( t0 < -1e-9 || t0 > 1 + 1e-9 || t1 < -1e-9 || t1 > 1 + 1e-9 ) return null;
  return {x: a.x + t0 * r.x, y: a.y + t0 * r.y, t0, t1};
}

/** Which side of the wall a point is: > 0 on its left as the wall runs from its first point to its second (y down). */
const sideOf = (c, p) => (c[2] - c[0]) * (p.y - c[1]) - (c[3] - c[1]) * (p.x - c[0]);

/** Distance in grid units from a point to the nearest point of a wall. */
function distanceTo(c, p) {
  const ax = c[0], ay = c[1], bx = c[2], by = c[3];
  const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - ax) * (bx - ax) + (p.y - ay) * (by - ay)) / l2)) : 0;
  const px = Math.hypot(p.x - (ax + t * (bx - ax)), p.y - (ay + t * (by - ay)));
  return px / (globalThis.canvas?.dimensions?.distancePixels ?? 1);
}

/** How a wall stops a type for a line from origin: "none", "limited" or "normal". */
function stopKind(w, type, origin) {
  const d = w._source ?? w;
  if ( d.door > DOOR.NONE && d.ds === DS.OPEN ) return "none";
  const r = type === "move" ? d.move : d[type];
  if ( !r ) return "none";
  if ( d.dir && d.dir !== DIR.BOTH ) {
    const side = sideOf(d.c, origin);
    // A one-way wall stops only what comes from the side it faces
    if ( (d.dir === DIR.LEFT && side < 0) || (d.dir === DIR.RIGHT && side > 0) ) return "none";
  }
  if ( r === SENSE.LIMITED ) return "limited";
  if ( r === SENSE.PROXIMITY || r === SENSE.DISTANCE ) {
    const th = d.threshold?.[type];
    if ( th == null ) return "normal";
    const near = distanceTo(d.c, origin) <= th;
    return (r === SENSE.PROXIMITY ? near : !near) ? "none" : "normal";
  }
  return "normal";
}

/** Every wall of the scene on screen (or a given list) that the line meets and that stops the type, nearest first. */
export function collisions(origin, destination, {type = "move", walls = null} = {}) {
  const list = walls ?? globalThis.canvas?.scene?.walls?.contents ?? [];
  const hits = [];
  let limited = 0;
  for ( const w of list ) {
    const kind = stopKind(w, type, origin);
    if ( kind === "none" ) continue;
    const c = (w._source ?? w).c;
    const x = segmentIntersection(origin, destination, {x: c[0], y: c[1]}, {x: c[2], y: c[3]});
    // A line that starts on the wall is leaving it, not meeting it
    if ( !x || x.t0 < 1e-6 ) continue;
    hits.push({x: x.x, y: x.y, t0: x.t0, limited: kind === "limited", wall: w});
  }
  hits.sort((a, b) => a.t0 - b.t0);
  const out = [];
  for ( const h of hits ) {
    if ( h.limited && type !== "move" ) { limited++; if ( limited < 2 ) continue; }
    out.push(h);
  }
  return out;
}

/** The polygon backends' collision test, by Foundry's three modes. */
export class WallCollisionBackend {
  static testCollision(origin, destination, {type = "move", mode = "all", walls = null} = {}) {
    const hits = collisions(origin, destination, {type, walls});
    if ( mode === "any" ) return hits.length > 0;
    if ( mode === "closest" ) return hits[0] ? {x: hits[0].x, y: hits[0].y, t0: hits[0].t0} : null;
    return hits.map(h => ({x: h.x, y: h.y, t0: h.t0}));
  }
  /** The area a source reaches from a point: {type, radius}, cast against the walls (lighting.mjs). */
  static create(origin, config = {}) { return castPolygon(origin, config); }
}
export const polygonBackends = {sight: WallCollisionBackend, light: WallCollisionBackend, sound: WallCollisionBackend,
  move: WallCollisionBackend, darkness: WallCollisionBackend};

/** Shapes drawn on the map for walls and doors. */
export function makeWallClasses({PIXI, PlaceableObject}) {
  const P = PIXI;
  const Container = P?.Container ?? class { addChild() {} on() { return this; } destroy() {} };

  /** The door control: an icon on the door's middle; a click opens or shuts the door, a right click locks it. */
  class DoorControl extends Container {
    constructor(wall) {
      super();
      this.wall = wall;
      if ( !P ) return;
      this.eventMode = "static";
      this.cursor = "pointer";
      this.zIndex = 5;
      this.on("pointerdown", ev => { ev.stopPropagation(); if ( ev.button === 2 ) this._onRightDown(ev); else if ( ev.button === 0 ) this._onMouseDown(ev); });
    }
    async draw() {
      if ( !P ) return this;
      this.removeChildren().forEach(c => c.destroy?.());
      this.icon = this.addChild(new P.Graphics());
      this.hitArea = new P.Rectangle(-20, -20, 40, 40);
      this.refresh();
      return this;
    }
    refresh() {
      if ( !P || this.destroyed ) return this;
      const d = this.wall.document._source;
      const [x0, y0, x1, y1] = d.c;
      this.position.set((x0 + x1) / 2, (y0 + y1) / 2);
      const color = d.ds === DS.LOCKED ? 0xc0392b : d.ds === DS.OPEN ? 0x6fae4f : 0xe8dcc8;
      this.icon.clear().beginFill(0x1d1814, 0.9).lineStyle(2, color).drawRoundedRect(-16, -16, 32, 32, 5).endFill();
      // A door leaf: shut, it fills the frame; open, it stands to one side
      this.icon.lineStyle(0).beginFill(color);
      if ( d.ds === DS.OPEN ) this.icon.drawRect(-10, -10, 5, 20); else this.icon.drawRect(-8, -10, 16, 20);
      this.icon.endFill();
      this.visible = d.door === DOOR.DOOR || (d.door === DOOR.SECRET && !!game.user?.isGM);
      return this;
    }
    /** A click: open a shut door, shut an open one; a locked door stays shut. */
    async _onMouseDown(event) {
      const doc = this.wall.document;
      if ( doc._source.ds === DS.LOCKED ) { globalThis.Hooks.callAll("wodxDoorLocked", doc); return false; }
      return doc.update({ds: doc._source.ds === DS.OPEN ? DS.CLOSED : DS.OPEN});
    }
    /** A right click, the Storyteller only: lock a shut door, unlock a locked one. */
    async _onRightDown(event) {
      if ( !game.user?.isGM ) return false;
      const doc = this.wall.document;
      if ( doc._source.ds === DS.OPEN ) return false;
      return doc.update({ds: doc._source.ds === DS.LOCKED ? DS.CLOSED : DS.LOCKED});
    }
  }

  /** A wall on the map: a line the Storyteller sees, with a door control when it is a door. */
  class Wall extends PlaceableObject {
    get coords() { return this.document._source.c; }
    get isDoor() { return this.document._source.door > DOOR.NONE; }
    get isOpen() { return this.document._source.ds === DS.OPEN; }
    get center() { const c = this.coords; return {x: (c[0] + c[2]) / 2, y: (c[1] + c[3]) / 2}; }
    get w() { return Math.abs(this.coords[2] - this.coords[0]); }
    get h() { return Math.abs(this.coords[3] - this.coords[1]); }
    async draw() {
      if ( P ) {
        this.removeChildren().forEach(c => c.destroy?.());
        this.line = this.addChild(new P.Graphics());
        this.eventMode = "none";
        if ( this.isDoor ) {
          const Ctrl = globalThis.CONFIG?.Canvas?.doorControlClass ?? DoorControl;
          this.doorControl = new Ctrl(this);
          globalThis.canvas?.doorControls?.addChild(this.doorControl);
          await this.doorControl.draw();
        }
      }
      globalThis.Hooks.callAll("drawWall", this);
      this.refresh();
      return this;
    }
    refresh() {
      if ( P && this.line && !this.destroyed ) {
        const d = this.document._source;
        const [x0, y0, x1, y1] = d.c;
        const color = this.isDoor ? (d.ds === DS.OPEN ? 0x6fae4f : 0xc08a2b) : (d.sight === SENSE.LIMITED ? 0x77aadd : 0xf2e8d8);
        this.line.clear().lineStyle(this.controlled ? 6 : 3, this.controlled ? 0xff9829 : color, 0.9).moveTo(x0, y0).lineTo(x1, y1);
        this.line.beginFill(color).drawCircle(x0, y0, 4).drawCircle(x1, y1, 4).endFill();
        // Walls are the Storyteller's to see, and only while the wall tools are out
        this.visible = !!game.user?.isGM && !!globalThis.canvas?.walls?.active;
        this.doorControl?.refresh();
      }
      globalThis.Hooks.callAll("refreshWall", this, {});
      return this;
    }
    destroy(options) {
      this.doorControl?.parent?.removeChild(this.doorControl);
      this.doorControl?.destroy?.({children: true});
      this.doorControl = null;
      return super.destroy?.(options);
    }
  }
  return {DoorControl, Wall};
}

export const WALL_CONST = {SENSE, DOOR, DS, DIR};
