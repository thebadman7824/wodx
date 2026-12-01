"""Site plans: hand-placed maps in the map generator (B8220).

A site plan is one JSON file per map (format "wodx-site", version 1). It holds everything a map blueprint held
(tools/blueprint, format "wodx-blueprint" 1): free walls, fences, hedges and windows; doors, gates and secret doors
with their locks; buildings and rooms; furniture slots; lights; notes; exits and arrivals; the Umbra layers; ground
(roads, rivers, fields); era stages; open questions; and the map's links. On top of that each building carries the
map generator building type it is (`type`, a key of buildings.TYPES, null until one is chosen) and its facing.
Squares are 1.5 m (B8221); a blueprint's 5 ft squares are relabelled, not rescaled, so nothing moves off the grid.

    python3 siteplan.py convert BLUEPRINT.json SITE.json     a blueprint as a site plan, nothing left out
    python3 siteplan.py check SITE.json [...]                the format rules
    python3 siteplan.py draw SITE.json OUTDIR                the WoDX sidecar (<id>.wodx.json) and a plan SVG (<id>-plan.svg)

The sidecar is the generator's usual "wodx-map" file, so Foundry's "Adopt a generated map" reads its openings,
features and regions as it does for any generated map, and since B8240 its walls, exits and notes as well. Exits on
an Umbra layer go under "layer_exits", which the importer does not read yet (plan step 8). The Rothenstein site plans
are in sites/rothenstein, written by migrate_rothenstein.py (B8260); an interior map has the building type it is
drawn from at the top ("type"), or "hand_drawn": true.
"""
import copy, json, math, os, re, sys

FORMAT, VERSION = "wodx-site", 1
SQUARE_M = 1.5
FT_PER_M = 1 / 0.3048
# a blueprint key -> what it holds; every one is carried across unchanged
CARRIED = ("id", "name", "chronicle", "tier", "cells", "art_grid_px", "source", "layers", "walls", "doors", "buildings",
           "rooms", "slots", "lights", "labels", "exits", "eras", "open", "seeded", "ground", "on", "env", "kind", "travel")
WALL_KINDS = ("solid", "window", "fence", "hedge")
DOOR_KINDS = ("door", "gate", "secret")
# a room or building use -> the WoDX place kind Foundry knows (adopt-rules.mjs PLACE_KINDS); the use itself is kept
PLACE = {"home": "home", "shop": "workplace", "store": "workplace", "workshop": "workplace", "mill": "workplace",
         "tannery": "workplace", "kitchen": "workplace", "office": "workplace", "mine": "workplace", "spoil": "workplace",
         "inn": "tavern", "lodging": "tavern", "church": "church", "quay": "docks", "yard": "yard", "pen": "yard",
         "lair": "haven"}


def from_blueprint(bp):
    """A wodx-blueprint 1 plan as a wodx-site 1 plan. Every key is kept; square_ft becomes square_m."""
    if bp.get("format") != "wodx-blueprint" or bp.get("version") != 1: raise ValueError("not a wodx-blueprint 1 plan")
    unknown = set(bp) - set(CARRIED) - {"format", "version", "square_ft"}
    if unknown: raise ValueError(f"{bp.get('id')}: keys this converter does not know: {sorted(unknown)}")
    s = {"format": FORMAT, "version": VERSION}
    ft = float(bp.get("square_ft", 5.0))
    s["square_m"] = SQUARE_M if abs(ft - 5.0) < 1e-9 else round(ft / FT_PER_M, 3)   # the valley's 250 m squares stay
    for k in CARRIED:
        if k in bp: s[k] = copy.deepcopy(bp[k])
    for b in s.get("buildings", []):
        b.setdefault("type", None); b.setdefault("facing", "S")
    s["from"] = {"format": "wodx-blueprint", "id": bp.get("id"), "square_ft": ft}
    return s


def to_blueprint(s):
    """The way back, for the round-trip test: a site plan as the blueprint it came from."""
    bp = {"format": "wodx-blueprint", "version": 1}
    for k in CARRIED:
        if k in s: bp[k] = copy.deepcopy(s[k])
    bp["square_ft"] = s["from"]["square_ft"]
    for b in bp.get("buildings", []):
        b.pop("type", None); b.pop("facing", None)
    return bp


def check(s, types=None):
    """Problems with a site plan, as strings; [] when it keeps the rules."""
    p = []
    if s.get("format") != FORMAT or s.get("version") != VERSION: p.append("not a wodx-site 1 plan")
    if not re.fullmatch(r"[a-z0-9-]{1,60}", str(s.get("id", ""))): p.append(f"bad id {s.get('id')!r}")
    cols, rows = (s.get("cells") or [0, 0])[:2]
    if not (cols > 0 and rows > 0): p.append("cells must be two positive numbers")
    if not (isinstance(s.get("square_m"), (int, float)) and s["square_m"] > 0): p.append("square_m must be positive")
    for w in s.get("walls", []):
        if w.get("kind") not in WALL_KINDS: p.append(f"wall of unknown kind {w.get('kind')!r}")
        if len(w.get("c", [])) != 4: p.append("a wall needs c = [x1, y1, x2, y2]")
    for d in s.get("doors", []):
        if d.get("kind") not in DOOR_KINDS: p.append(f"door of unknown kind {d.get('kind')!r}")
        if len(d.get("c", [])) != 4: p.append("a door needs c = [x1, y1, x2, y2]")
    ids = [b.get("id") for b in s.get("buildings", [])]
    if len(ids) != len(set(ids)): p.append("two buildings share an id")
    for b in s.get("buildings", []):
        if b.get("facing") not in ("N", "E", "S", "W"): p.append(f"{b.get('id')}: facing must be N, E, S or W")
        if b.get("type") is not None and types is not None and b["type"] not in types: p.append(f"{b.get('id')}: no building type {b['type']!r}")
    for e in s.get("exits", []):
        if e.get("kind") not in ("exit", "arrive"): p.append(f"exit {e.get('name')!r} of unknown kind")
        if e.get("kind") == "exit" and not e.get("to"): p.append(f"exit {e.get('name')!r} leads nowhere")
        if e.get("layer") is not None and e["layer"] not in s.get("layers", []): p.append(f"exit {e.get('name')!r} on unknown layer {e['layer']!r}")
    if s.get("type") is not None and types is not None and s["type"] not in types: p.append(f"no building type {s['type']!r}")
    return p


def _rid(s):
    return re.sub(r"[^A-Za-z0-9._-]+", "-", str(s))[:80].strip("-") or "x"


def _exits(exits):
    """Exits for the sidecar: each name made a plain id and unique on the map (two exits to the same map, or a travel
    map's worded ones, keep their own wording as the label)."""
    out, seen = [], set()
    for e in exits:
        base = re.sub(r"[^a-z0-9]+", "-", str(e.get("name", "")).lower()).strip("-")[:70] or e.get("kind", "exit")
        name, n = base, 1
        while name in seen: n += 1; name = f"{base}-{n}"
        seen.add(name)
        x = {**copy.deepcopy(e), "name": name, "label": e.get("name", "")}
        if e.get("arrive"): x["arrive"] = re.sub(r"[^a-z0-9]+", "-", str(e["arrive"]).lower()).strip("-")[:70]   # B8263
        out.append(x)
    return out


def sidecar(s):
    """The generator's wodx-map sidecar for a site plan (what Foundry's adopt reads), plus the plan's own parts."""
    openings, features, regions = [], [], []
    walls, doors, _ = drawn(s)                           # B8290: the fitted buildings' own walls and doors
    for i, d in enumerate(doors):
        # adopt's own flags; the plan's kind and lock state ride alongside until the importer reads them (step 11),
        # since the plan says only that a door is locked, not how good the lock is
        openings.append({"id": f"door-{i + 1}", "label": {"door": "Door", "gate": "Gate", "secret": "Secret door"}[d["kind"]],
                         "c": [round(v, 3) for v in d["c"]], "flags": {"kind": "door", "lock": "none"},
                         "plan": {"kind": d["kind"], "locked": bool(d.get("locked"))}})
    for i, l in enumerate(s.get("lights", [])):
        bright, dim = float(l.get("bright", 1)), float(l.get("dim", 2))
        features.append({"id": f"light-{i + 1}", "label": {"fire": "Fire", "lamp": "Lamp", "eerie": "Eerie light"}.get(l.get("kind"), "Light"),
                         "rect": [round(l["x"] - .5, 3), round(l["y"] - .5, 3), 1, 1],
                         "flags": {"light": True},
                         "light": {"kind": l.get("kind", "fire"), "bright": bright, "dim": dim, "color": l.get("color", ""), "on": True}})
    for k in ("buildings", "rooms"):
        for r in s.get(k, []):
            use = r.get("use", "")
            reg = {"id": _rid(f"{k[0]}-{r['id']}"), "label": r.get("label") or r["id"], "rect": [round(v, 3) for v in r["rect"]],
                   "place": {"kind": PLACE.get(use, "other")}, "use": use}
            if k == "buildings": reg["type"] = r.get("type")
            regions.append(reg)
    out = {"format": "wodx-map", "version": 1, "name": s.get("name", s["id"]), "map": "", "cells": list(s["cells"][:2]),
           "kind": "plan", "layout": "site", "site": s["id"], "square_m": s["square_m"],
           "openings": openings, "features": features, "regions": regions, "households": [],
           "place": {"kind": "other"},
           # read by the importer from plan step 11 on; adopt leaves unknown keys alone
           "walls": [{"c": w["c"], "kind": w["kind"]} for w in walls],
           "exits": _exits([e for e in s.get("exits", []) if not e.get("layer")]), "notes": copy.deepcopy(s.get("labels", [])),
           # Penumbra and Shadowlands ways in and out (B8260): kept apart until the importer reads Umbra layers (step 8)
           "layer_exits": _exits([e for e in s.get("exits", []) if e.get("layer")]),
           "layers": copy.deepcopy(s.get("layers", [])), "ground": copy.deepcopy(s.get("ground", []))}
    return out


S = 14
WALL_COL = {"solid": "#2b2b2b", "window": "#5b8fb9", "fence": "#8a6a3d", "hedge": "#4f7a3a"}
DOOR_COL = {"door": "#c0392b", "gate": "#d68910", "secret": "#8e44ad"}


def svg(s):
    """The art-free plan view: rooms, walls, doors, lights, exits and notes, on 1.5 m squares."""
    cols, rows = s["cells"][:2]
    e = lambda t: str(t).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{cols * S}" height="{rows * S}" font-family="DejaVu Sans" font-size="8">',
         f'<rect width="100%" height="100%" fill="#f4f1ea"/>']
    for g in s.get("ground", []):
        pts = " ".join(f"{x * S:.1f},{y * S:.1f}" for x, y in g.get("path", []))
        if g.get("closed"): o.append(f'<polygon points="{pts}" fill="#dfe6d0" stroke="#9aa88a"/>')
        else: o.append(f'<polyline points="{pts}" fill="none" stroke="#c9bfa8" stroke-width="{float(g.get("width", 1)) * S:.1f}"/>')
    walls, doors, fb = drawn(s)
    for b, bl, out in fb:                                # B8273: each typed street building drawn from its fitted type
        for r in bl.rooms:
            o.append(f'<rect x="{r.x * S:.1f}" y="{r.y * S:.1f}" width="{r.w * S:.1f}" height="{r.h * S:.1f}" fill="#efe6d2" stroke="#6e6250" stroke-width="1.5"/>')
            o.append(f'<text x="{(r.x + .15) * S:.1f}" y="{(r.y + .6) * S:.1f}" font-size="6" fill="#6e6250">{e(r.name)}</text>')
            for it in r.items:
                o.append(f'<rect x="{it["x"] * S:.1f}" y="{it["y"] * S:.1f}" width="{it["w"] * S:.1f}" height="{it["h"] * S:.1f}" fill="#c8b38a" stroke="#8a7550" stroke-width=".5"/>')
        if out:
            x, y, w, h = b["rect"]
            o.append(f'<text x="{x * S:.1f}" y="{(y + h + .8) * S:.1f}" font-size="6" fill="#8e2a1e">left out: {e(", ".join(sorted({a.split("_")[0] for _, a in out})))}</text>')
    for r in s.get("rooms", []):
        x, y, w, h = r["rect"]
        o.append(f'<rect x="{x * S:.1f}" y="{y * S:.1f}" width="{w * S:.1f}" height="{h * S:.1f}" fill="#e8e1d2" stroke="#b9ad94"/>')
        o.append(f'<text x="{(x + .2) * S:.1f}" y="{(y + .7) * S:.1f}">{e(r.get("label", ""))}</text>')
    roofs = [b["rect"] for b, _, _ in fb]
    for sl in s.get("slots", []):
        x, y, w, h = sl["rect"]
        if any(_inside([x, y, x + w, y + h], r) for r in roofs): continue   # the fitted building furnishes itself
        o.append(f'<rect x="{x * S:.1f}" y="{y * S:.1f}" width="{w * S:.1f}" height="{h * S:.1f}" fill="none" stroke="{"#9b9b9b" if sl.get("auto") else "#6b8e5a"}" stroke-width=".8"/>')
    for w in walls:
        x1, y1, x2, y2 = w["c"]
        o.append(f'<line x1="{x1 * S:.1f}" y1="{y1 * S:.1f}" x2="{x2 * S:.1f}" y2="{y2 * S:.1f}" stroke="{WALL_COL[w["kind"]]}" stroke-width="{3 if w["kind"] == "solid" else 2}"/>')
    for d in doors:
        x1, y1, x2, y2 = d["c"]
        o.append(f'<line x1="{x1 * S:.1f}" y1="{y1 * S:.1f}" x2="{x2 * S:.1f}" y2="{y2 * S:.1f}" stroke="{DOOR_COL[d["kind"]]}" stroke-width="4"/>')
    for l in s.get("lights", []):
        o.append(f'<circle cx="{l["x"] * S:.1f}" cy="{l["y"] * S:.1f}" r="4" fill="#f5b041"/>')
    for x in s.get("exits", []):
        a, b, w, h = x["rect"]
        o.append(f'<rect x="{a * S:.1f}" y="{b * S:.1f}" width="{w * S:.1f}" height="{h * S:.1f}" fill="none" stroke="#1f618d" stroke-dasharray="3,2"/>')
        if x.get("to"): o.append(f'<text x="{a * S:.1f}" y="{(b - .2) * S:.1f}" fill="#1f618d">to {e(x["to"])}</text>')
    for t in s.get("labels", []):
        if "x" in t: o.append(f'<text x="{t["x"] * S:.1f}" y="{t["y"] * S:.1f}" fill="#555" font-style="italic">{e(t.get("text", ""))[:60]}</text>')
    o.append(f'<text x="8" y="{rows * S - 8}" font-size="14" font-weight="bold">{e(s.get("name", s["id"]))}: {cols} x {rows} squares of {s["square_m"]} m</text></svg>')
    return "\n".join(o)


def fitted(s):
    """Each typed street building of plan s drawn from its type fitted to its outline (fit.building, B8270), with the
    pieces it left out: [(building, buildings.Building, [(room, asset)])]. Interior maps and hand-drawn ones have none."""
    here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, here)
    import buildings as B, eratypes, cddatypes, firstgroup, medtypes, ddsite, rothtypes, fit as FT  # noqa: F401
    types = dict(B.TYPES); types.update(ddsite.CASTLE); types.update(rothtypes.TYPES)
    return [(b, *FT.building(s, b, types)) for b in s.get("buildings", []) if b.get("type")]


def _inside(c, r):
    x, y, w, h = r
    return all(x - .01 <= c[i] <= x + w + .01 and y - .01 <= c[i + 1] <= y + h + .01 for i in (0, 2))


def drawn(s):
    """The walls and doors a site plan draws once each typed street building is drawn from its fitted type (B8290):
    the plan's own walls and doors under that building's roof give way to the fitted building's outer walls and
    inner partitions, cut where its openings stand. A door or double door is a door; a window is a stretch of
    window wall; a doorway or arch is left open. Fences and hedges, and everything outside the roofs, stay as the
    plan draws them. Returns (walls, doors, [(building, buildings.Building, left out)])."""
    from ddcore import PORTALS
    fb = fitted(s)
    roofs = [b["rect"] for b, _, _ in fb]
    walls = [w for w in s.get("walls", []) if w["kind"] in ("fence", "hedge") or not any(_inside(w["c"], r) for r in roofs)]
    doors = [d for d in s.get("doors", []) if not any(_inside(d["c"], r) for r in roofs)]
    for b, bl, _ in fb:
        ol = bl.outline                                  # the box, or the type's own outline (rothtypes' church)
        segs = list(zip(ol, ol[1:] + ol[:1]))
        segs += [(a, c) for a, c in bl.partitions]
        for (ax, ay), (cx, cy) in segs:
            hz = abs(ay - cy) < 1e-6
            at, lo, hi = (ay, min(ax, cx), max(ax, cx)) if hz else (ax, min(ay, cy), max(ay, cy))
            cuts = []
            for kind, ox, oy, along in bl.openings:
                on, pos = (oy, ox) if hz else (ox, oy)
                if (along == "h") != hz or abs(on - at) > 1e-6 or not lo - 1e-6 <= pos <= hi + 1e-6: continue
                half = PORTALS[kind][1] / 2
                cuts.append((max(lo, pos - half), min(hi, pos + half), kind))
            pt = lambda u, v: [round(u, 3), round(at, 3), round(v, 3), round(at, 3)] if hz else [round(at, 3), round(u, 3), round(at, 3), round(v, 3)]
            u = lo
            for g0, g1, kind in sorted(cuts):
                if g0 - u > 1e-6: walls.append({"c": pt(u, g0), "kind": "solid"})
                if kind == "window": walls.append({"c": pt(g0, g1), "kind": "window"})
                elif kind in ("door", "double"): doors.append({"c": pt(g0, g1), "kind": "door", "locked": False})
                u = max(u, g1)
            if hi - u > 1e-6: walls.append({"c": pt(u, hi), "kind": "solid"})
    return walls, doors, fb


def draw(s, out):
    os.makedirs(out, exist_ok=True)
    json.dump(sidecar(s), open(os.path.join(out, f"{s['id']}.wodx.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    open(os.path.join(out, f"{s['id']}-plan.svg"), "w", encoding="utf-8").write(svg(s))


def _types():
    here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, here)
    import buildings as B, eratypes, cddatypes, firstgroup, medtypes  # noqa: F401
    import ddsite                                       # the castle's keep, great hall and gatehouse (ddsite.CASTLE)
    import rothtypes                                    # one chronicle's own buildings (B8274)
    return set(B.TYPES) | set(ddsite.CASTLE) | set(rothtypes.TYPES)


def main(argv):
    if len(argv) >= 3 and argv[0] == "convert":
        s = from_blueprint(json.load(open(argv[1], encoding="utf-8")))
        json.dump(s, open(argv[2], "w", encoding="utf-8"), indent=1, ensure_ascii=False); return 0
    if len(argv) >= 2 and argv[0] == "check":
        types, bad = _types(), 0
        for f in argv[1:]:
            for prob in check(json.load(open(f, encoding="utf-8")), types): print(f"{f}: {prob}"); bad += 1
        return 1 if bad else 0
    if len(argv) >= 3 and argv[0] == "draw":
        draw(json.load(open(argv[1], encoding="utf-8")), argv[2]); return 0
    print(__doc__); return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
