/**
 * Regions for the WoDX stand-in, as Foundry documents them. A region is a set of shapes on a scene (rectangle, ellipse,
 * circle or polygon; a hole cuts its shape out) between a bottom and a top elevation, with behaviours embedded in it.
 * region.testPoint(point, elevation) says whether a point is inside; a token's regions are those its centre is in.
 *
 * A behaviour's system data is its type's data model (CONFIG.RegionBehavior.dataModels), whose static events table maps
 * event names to handlers called with the data model as `this`, and whose _handleRegionEvent(event) is called too.
 * Events reach the behaviours of the region they happen in: a token made inside a region or moved into it (tokenEnter,
 * tokenMoveIn), out of it (tokenExit, tokenMoveOut) or within it (tokenMoveWithin), a token taken off the map
 * (tokenExit), a behaviour made, switched on or off (behaviorActivated, behaviorDeactivated), and the region's shapes
 * changed (regionBoundary, then enter and exit for the tokens it now holds or lost); tokenAnimateIn and tokenAnimateOut
 * with the moves in and out, and the combatants' turns and rounds (tokenTurnStart, tokenTurnEnd, tokenRoundStart,
 * tokenRoundEnd) from the combat tracker. An event is {name, data: {token, movement}, region, behavior, user}.
 *
 * The core behaviour teleportToken is built: a token that enters the region goes to a random free cell of one of its
 * destination regions (the user picks when choice is on), on this scene or another one, which is then shown.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {documentClasses, runtime} from "./records.mjs";
import * as data from "./data.mjs";

const {Region, RegionBehavior, Token} = documentClasses;
const E = {BEHAVIOR_ACTIVATED: "behaviorActivated", BEHAVIOR_DEACTIVATED: "behaviorDeactivated", REGION_BOUNDARY: "regionBoundary",
  TOKEN_ENTER: "tokenEnter", TOKEN_EXIT: "tokenExit", TOKEN_MOVE_IN: "tokenMoveIn", TOKEN_MOVE_OUT: "tokenMoveOut", TOKEN_MOVE_WITHIN: "tokenMoveWithin",
  TOKEN_ANIMATE_IN: "tokenAnimateIn", TOKEN_ANIMATE_OUT: "tokenAnimateOut",
  TOKEN_TURN_START: "tokenTurnStart", TOKEN_TURN_END: "tokenTurnEnd", TOKEN_ROUND_START: "tokenRoundStart", TOKEN_ROUND_END: "tokenRoundEnd"};
export const REGION_EVENTS = E;

/** The base of every behaviour's data model. */
export class RegionBehaviorType extends data.TypeDataModel {
  static events = {};
  get behavior() { return this.parent ?? null; }
  get region() { return this.parent?.parent ?? null; }
  get scene() { return this.parent?.parent?.parent ?? null; }
  async _handleRegionEvent(event) {}
}

/* Shapes */
function rotate(p, c, deg) {
  if ( !deg ) return p;
  const r = -deg * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  const dx = p.x - c.x, dy = p.y - c.y;
  return {x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos};
}
/** Whether a point is in one shape (ignoring its hole flag). */
export function shapeContains(s, p) {
  switch ( s.type ) {
    case "rectangle": {
      const w = s.width ?? 0, h = s.height ?? 0;
      const x0 = (s.x ?? 0) - w * (s.anchorX ?? 0), y0 = (s.y ?? 0) - h * (s.anchorY ?? 0);
      const q = rotate(p, {x: x0 + w / 2, y: y0 + h / 2}, s.rotation ?? 0);
      return q.x >= x0 && q.x <= x0 + w && q.y >= y0 && q.y <= y0 + h;
    }
    case "ellipse": {
      const q = rotate(p, {x: s.x, y: s.y}, s.rotation ?? 0);
      const rx = s.radiusX || 1, ry = s.radiusY || 1;
      return ((q.x - s.x) / rx) ** 2 + ((q.y - s.y) / ry) ** 2 <= 1;
    }
    case "circle": return Math.hypot(p.x - s.x, p.y - s.y) <= (s.radius ?? 0);
    case "polygon": {
      const pts = s.points ?? [];
      let inside = false;
      for ( let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2 ) {
        const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
        if ( ((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / ((yj - yi) || 1e-12) + xi) ) inside = !inside;
      }
      return inside;
    }
    default: return false;
  }
}
/** The box round a region's shapes. */
export function regionBounds(shapes = []) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for ( const s of shapes ) {
    if ( s.hole ) continue;
    if ( s.type === "rectangle" ) { const x = (s.x ?? 0) - (s.width ?? 0) * (s.anchorX ?? 0), y = (s.y ?? 0) - (s.height ?? 0) * (s.anchorY ?? 0); add(x, y); add(x + s.width, y + s.height); }
    else if ( s.type === "ellipse" ) { add(s.x - s.radiusX, s.y - s.radiusY); add(s.x + s.radiusX, s.y + s.radiusY); }
    else if ( s.type === "circle" ) { add(s.x - s.radius, s.y - s.radius); add(s.x + s.radius, s.y + s.radius); }
    else if ( s.type === "polygon" ) for ( let i = 0; i < (s.points ?? []).length; i += 2 ) add(s.points[i], s.points[i + 1]);
  }
  return Number.isFinite(x0) ? {x: x0, y: y0, width: x1 - x0, height: y1 - y0} : {x: 0, y: 0, width: 0, height: 0};
}

/* Region documents */
Region.prototype.testPoint = function(point, elevation = point?.elevation) {
  const src = this._source;
  const el = Number.isFinite(elevation) ? elevation : 0;
  const bottom = src.elevation?.bottom, top = src.elevation?.top;
  if ( bottom != null && el < bottom ) return false;
  if ( top != null && el > top ) return false;
  const shapes = src.shapes ?? [];
  return shapes.some(s => !s.hole && shapeContains(s, point)) && !shapes.some(s => s.hole && shapeContains(s, point));
};
Object.defineProperties(Region.prototype, {
  bounds: {configurable: true, get() { return regionBounds(this._source.shapes); }},
  /** The tokens of the scene inside the region now. */
  tokens: {configurable: true, get() { return new Set(this.parent?.tokens?.filter(t => t.regions.has(this)) ?? []); }}
});
Object.defineProperties(Token.prototype, {
  /** The regions the token's centre is in. */
  regions: {configurable: true, get() {
    const scene = this.parent;
    if ( !scene?.regions ) return new Set();
    const c = tokenCentre(this);
    // On a scene with levels, a region that names levels holds only tokens on those levels (map-extras.mjs)
    const onLevel = runtime.regionLevelTest ?? (() => true);
    return new Set(scene.regions.filter(r => r.testPoint(c, this._source.elevation ?? 0) && onLevel(r, this)));
  }}
});
function tokenCentre(t, at = t._source) {
  const size = t.parent?._source?.grid?.size ?? 100;
  return {x: (at.x ?? 0) + (at.width ?? t._source.width ?? 1) * size / 2, y: (at.y ?? 0) + (at.height ?? t._source.height ?? 1) * size / 2,
    elevation: at.elevation ?? t._source.elevation ?? 0};
}

/* Events */
/** Hand an event to the behaviours of a region that are switched on (or to one behaviour). */
export async function dispatch(region, name, eventData = {}, {only = null} = {}) {
  const behaviors = only ? [only] : (region?.behaviors?.contents ?? []);
  for ( const b of behaviors ) {
    if ( b._source.disabled && name !== E.BEHAVIOR_DEACTIVATED ) continue;
    const sys = b.system;
    if ( !sys ) continue;
    const event = {name, data: eventData, region, behavior: b, user: runtime.user()};
    try {
      const handler = sys.constructor?.events?.[name];
      if ( typeof handler === "function" ) await handler.call(sys, event);
      if ( typeof sys._handleRegionEvent === "function" ) await sys._handleRegionEvent(event);
    } catch (err) { console.error(`WoDX stand-in | the region behaviour "${b.name || b.type}" failed on ${name}`, err); }
  }
}

/** Where each token is, by region, so moves can be read as entering, leaving or moving within. */
const insideOf = new WeakMap();
const regionsNow = t => new Set([...t.regions].map(r => r.id));

/** Wire the events to the documents' hooks. */
export function wireRegions(hooks) {
  const remember = t => insideOf.set(t, regionsNow(t));
  const fire = (region, name, data) => dispatch(region, name, data);
  hooks.on("createToken", (t, options) => {
    const now = regionsNow(t);
    insideOf.set(t, now);
    const movement = options?.method === "teleport" ? {method: "teleport"} : null;
    for ( const id of now ) fire(t.parent.regions.get(id), E.TOKEN_ENTER, {token: t, movement});
  });
  hooks.on("preUpdateToken", t => { if ( !insideOf.has(t) ) remember(t); });
  hooks.on("updateToken", (t, changes, options) => {
    if ( !("x" in changes || "y" in changes || "elevation" in changes || "level" in changes || "width" in changes || "height" in changes) ) return;
    const before = insideOf.get(t) ?? new Set();
    const after = regionsNow(t);
    insideOf.set(t, after);
    const movement = options?._wodxMovement?.[t.id] ?? null;
    for ( const id of before ) if ( !after.has(id) ) {
      const r = t.parent.regions.get(id);
      if ( r ) { fire(r, E.TOKEN_MOVE_OUT, {token: t, movement}); fire(r, E.TOKEN_ANIMATE_OUT, {token: t, movement}); fire(r, E.TOKEN_EXIT, {token: t, movement}); }
    }
    for ( const id of after ) {
      const r = t.parent.regions.get(id);
      if ( before.has(id) ) fire(r, E.TOKEN_MOVE_WITHIN, {token: t, movement});
      else { fire(r, E.TOKEN_ENTER, {token: t, movement}); fire(r, E.TOKEN_MOVE_IN, {token: t, movement}); fire(r, E.TOKEN_ANIMATE_IN, {token: t, movement}); }
    }
  });
  hooks.on("deleteToken", t => {
    for ( const id of insideOf.get(t) ?? [] ) { const r = t.parent?.regions?.get(id); if ( r ) fire(r, E.TOKEN_EXIT, {token: t}); }
    insideOf.delete(t);
  });
  // A region made or reshaped: its boundary event, then enter and exit for the tokens it gained or lost
  const reshape = region => {
    const scene = region.parent;
    if ( !scene ) return;
    fire(region, E.REGION_BOUNDARY, {});
    for ( const t of scene.tokens ) {
      const before = insideOf.get(t) ?? new Set();
      const after = regionsNow(t);
      insideOf.set(t, after);
      if ( !before.has(region.id) && after.has(region.id) ) fire(region, E.TOKEN_ENTER, {token: t});
      if ( before.has(region.id) && !after.has(region.id) ) fire(region, E.TOKEN_EXIT, {token: t});
    }
  };
  hooks.on("createRegion", region => {
    for ( const b of region.behaviors ) if ( !b._source.disabled ) dispatch(region, E.BEHAVIOR_ACTIVATED, {}, {only: b});
    reshape(region);
  });
  hooks.on("updateRegion", (region, changes) => { if ( "shapes" in changes || "elevation" in changes ) reshape(region); });
  hooks.on("deleteRegion", region => { for ( const t of region.parent?.tokens ?? [] ) insideOf.get(t)?.delete(region.id); });
  hooks.on("createRegionBehavior", b => { if ( !b._source.disabled ) dispatch(b.parent, E.BEHAVIOR_ACTIVATED, {}, {only: b}); });
  hooks.on("updateRegionBehavior", (b, changes) => {
    if ( !("disabled" in changes) ) return;
    dispatch(b.parent, changes.disabled ? E.BEHAVIOR_DEACTIVATED : E.BEHAVIOR_ACTIVATED, {}, {only: b});
  });
  hooks.on("deleteRegionBehavior", b => { if ( !b._source.disabled ) dispatch(b.parent, E.BEHAVIOR_DEACTIVATED, {}, {only: b}); });
  // A scene's tokens are known to be where they are when the scene is drawn
  hooks.on("canvasReady", c => { for ( const t of c.scene?.tokens ?? [] ) remember(t); });
  // Turns and rounds (the combat tracker): the regions a combatant's token is in hear its turn and round start and end
  const tokenOf = c => c?.token ?? null;
  const toRegions = (token, name, combat) => { for ( const r of token?.regions ?? [] ) fire(r, name, {token, combatant: token.combatant, combat}); };
  hooks.on("combatTurnChange", (combat, prior, current) => {
    // Only as the encounter goes forward (Foundry does not send turn events when a turn or round is stepped back)
    const back = (current?.round ?? 0) < (prior?.round ?? 0) || ((current?.round ?? 0) === (prior?.round ?? 0) && (current?.turn ?? 0) < (prior?.turn ?? 0));
    if ( back ) return;
    const before = combat.combatants.get(prior?.combatantId), after = combat.combatants.get(current?.combatantId);
    if ( before && (before !== after || prior.round !== current.round) ) toRegions(tokenOf(before), E.TOKEN_TURN_END, combat);
    if ( prior?.round !== current?.round && prior?.round > 0 ) for ( const c of combat.combatants ) toRegions(tokenOf(c), E.TOKEN_ROUND_END, combat);
    if ( prior?.round !== current?.round && current?.round > 0 ) for ( const c of combat.combatants ) toRegions(tokenOf(c), E.TOKEN_ROUND_START, combat);
    if ( after ) toRegions(tokenOf(after), E.TOKEN_TURN_START, combat);
  });
}

/* The core teleportToken behaviour */
export function makeCoreBehaviors() {
  const f = data.fields;
  class TeleportTokenRegionBehaviorType extends RegionBehaviorType {
    static defineSchema() {
      return {
        destinations: new f.SetField(new f.StringField(), {label: "Destinations", hint: "The regions a token is sent to (their UUIDs)."}),
        placement: new f.StringField({initial: "random", choices: {random: "Anywhere in the region"}, label: "Placement"}),
        snap: new f.BooleanField({initial: true, label: "Snap to the grid"}),
        choice: new f.BooleanField({initial: false, label: "Let the user choose"})
      };
    }
    static events = {
      [E.TOKEN_ENTER]: async function(event) { await teleport(this, event); }
    };
  }
  return {teleportToken: TeleportTokenRegionBehaviorType};
}

const moving = new WeakSet();
/** Send the token that entered to one of the behaviour's destination regions. */
async function teleport(sys, event) {
  const token = event.data?.token;
  if ( !token || moving.has(token) || !token.isOwner ) return;
  // A token placed by a teleport does not teleport again on arrival
  if ( event.data?.movement?.method === "teleport" ) return;
  const dests = [...(sys.destinations ?? [])].map(u => {
    const r = globalThis.fromUuidSync(u) ?? (u.startsWith("Region.") ? sys.scene?.regions?.get(u.split(".")[1]) : null);
    return r?.documentName === "Region" ? r : null;
  }).filter(Boolean);
  if ( !dests.length ) return;
  let dest = dests[Math.floor(Math.random() * dests.length)];
  if ( sys.choice ) {
    const D = globalThis.foundry?.applications?.api?.DialogV2;
    if ( D ) {
      const pick = await D.wait({window: {title: "Where to?"}, content: `<p>${globalThis.foundry.utils.escapeHTML?.(token.name) ?? token.name} can go on.</p>`,
        buttons: [...dests.map((r, i) => ({action: String(i), label: r.parent && r.parent !== token.parent ? `${r.name} (${r.parent.name})` : r.name || "On"})),
          {action: "stay", label: "Stay here", default: true}], rejectClose: false}).catch(() => "stay");
      if ( pick == null || pick === "stay" ) return;
      dest = dests[Number(pick)];
    }
  }
  const spot = freeSpot(dest, token, sys.snap);
  if ( !spot ) return console.warn(`WoDX stand-in | there is no room for ${token.name} in ${dest.name}`);
  moving.add(token);
  try {
    if ( dest.parent === token.parent ) {
      await token.update({x: spot.x, y: spot.y}, {method: "teleport", movement: {[token.id]: {method: "teleport", waypoints: [spot]}}});
    } else {
      // To another scene: the token is made there and taken off here, and the new scene is shown
      const data = {...token.toObject(), x: spot.x, y: spot.y};
      delete data._id;
      const [made] = await dest.parent.createEmbeddedDocuments("Token", [data], {method: "teleport"});
      await token.delete();
      if ( globalThis.canvas?.scene === token.parent ) await dest.parent.view();
      made?.object?.control?.();
    }
  } finally { moving.delete(token); }
}

/** A random cell inside the region where the token fits and no other token stands. */
function freeSpot(region, token, snap) {
  const scene = region.parent;
  const size = scene._source.grid?.size ?? 100;
  const w = (token._source.width ?? 1) * size, h = (token._source.height ?? 1) * size;
  const b = region.bounds;
  const cells = [];
  for ( let y = Math.floor(b.y / size) * size; y < b.y + b.height; y += size ) {
    for ( let x = Math.floor(b.x / size) * size; x < b.x + b.width; x += size ) {
      const c = {x: x + w / 2, y: y + h / 2};
      if ( !region.testPoint(c, token._source.elevation ?? 0) ) continue;
      if ( scene.tokens.some(t => t !== token && t._source.x === x && t._source.y === y) ) continue;
      cells.push({x, y});
    }
  }
  if ( cells.length ) return cells[Math.floor(Math.random() * cells.length)];
  if ( !snap && b.width ) return {x: b.x + b.width / 2 - w / 2, y: b.y + b.height / 2 - h / 2};
  return null;
}
