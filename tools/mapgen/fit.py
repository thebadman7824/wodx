"""A building type fitted to an outline already drawn on a map (B8270).

Ben's picks on the Map Building Footprints desk (1 Dec 2026): a street building keeps the outline the map draws, and its
type is fitted to that outline; an inside plan is redrawn at its street building's size. fit() does the fitting by
one rule for every type: the type's own plan is stretched or squeezed to the outline, the outer walls land exactly on
the outline, and every inner wall, room edge and opening moves in proportion, set on a quarter square. The rooms,
their floors and their furnishing lists stay the type's own, except that a room fitted smaller than the type's keeps
fewer of each piece: the count shrinks with the floor area, rounded down, never under one (logged in
docs/PENDING-REVIEW.md, 1 Dec 2026). The room rules then furnish the fitted rooms.

Nothing is guessed: a room squeezed under MIN squares across, two inner walls that would land on one line, or an
opening pushed off its wall stops the run with the reason. A room the furnishing cannot fill stops it too
(ddcore.Room.furnish).
"""
import copy

STEP = 4            # inner walls and openings land on a quarter square
MIN = 1.5           # the narrowest room a fitted type may have, in squares
EDGE = .75          # an opening keeps this far from the corners of its wall


def fit(t, W, H):
    """A copy of type t (a buildings.TYPES entry, drawn facing south) fitted to an outline W x H squares."""
    w, h = t["size"]
    if W <= 0 or H <= 0: raise SystemExit(f"{t['label']}: outline {W} x {H} is empty")
    if abs(W - w) < 1e-6 and abs(H - h) < 1e-6 and t.get("chronicle"):
        # a type made to one plan's own measure (rothtypes) is that plan's walls already: nothing moves, nothing snaps
        out = copy.deepcopy(t); out["fitted"] = {"from": list(t["size"]), "to": [W, H]}
        return out
    sx, sy = W / w, H / h

    def fx(x):
        if abs(x) < 1e-6: return 0.0
        if abs(x - w) < 1e-6: return float(W)
        return round(x * sx * STEP) / STEP

    def fy(y):
        if abs(y) < 1e-6: return 0.0
        if abs(y - h) < 1e-6: return float(H)
        return round(y * sy * STEP) / STEP

    for name, f, n in (("across", fx, w), ("deep", fy, h)):
        inner = sorted({v for r in t["rooms"] for v in ((r[1], r[1] + r[3]) if name == "across" else (r[2], r[2] + r[4]))
                        if 1e-6 < v < n - 1e-6})
        got = [f(v) for v in inner]
        if len(set(got)) != len(got): raise SystemExit(f"{t['label']}: two inner walls land on one line when fitted to {W} x {H}")

    out = copy.deepcopy(t)
    rooms = []
    for name, x, y, rw, rh, floor in t["rooms"]:
        X0, Y0, X1, Y1 = fx(x), fy(y), fx(x + rw), fy(y + rh)
        if X1 - X0 < MIN - 1e-6 or Y1 - Y0 < MIN - 1e-6:
            raise SystemExit(f"{t['label']}: {name} would be {X1 - X0:g} x {Y1 - Y0:g} squares fitted to {W} x {H}; under {MIN}")
        rooms.append((name, X0, Y0, round(X1 - X0, 4), round(Y1 - Y0, 4), floor))
    out["rooms"] = rooms
    furnish = {}
    for (name, x, y, rw, rh, _), (_, X, Y, RW, RH, _) in zip(t["rooms"], rooms):
        share = (RW * RH) / (rw * rh)
        items = t["furnish"].get(name)
        if items is None: continue
        if share >= 1: furnish[name] = list(items); continue
        furnish[name] = [(e[0], e[1], max(1, int(e[2] * share)), *e[3:]) if not e[1].startswith("at:") else e for e in items]
    out["furnish"] = furnish
    out["partitions"] = [((fx(a[0]), fy(a[1])), (fx(b[0]), fy(b[1]))) for a, b in t["partitions"]]
    ops = []
    for kind, x, y, along in t["openings"]:
        X, Y = fx(x), fy(y)
        # an opening on a wall stays on that wall, kept off its corners
        if along == "h":
            lo, hi = _span(out, Y, "h", X, W)
            X = min(max(X, lo + EDGE), hi - EDGE)
            if hi - lo < 2 * EDGE: raise SystemExit(f"{t['label']}: the wall for a {kind} at ({x}, {y}) is too short fitted to {W} x {H}")
        else:
            lo, hi = _span(out, X, "v", Y, H)
            Y = min(max(Y, lo + EDGE), hi - EDGE)
            if hi - lo < 2 * EDGE: raise SystemExit(f"{t['label']}: the wall for a {kind} at ({x}, {y}) is too short fitted to {W} x {H}")
        ops.append((kind, X, Y, along))
    out["openings"] = ops
    if t.get("outline"): out["outline"] = [(fx(x), fy(y)) for x, y in t["outline"]]   # a building that is not a box
    if t.get("parts"):
        out["parts"] = [(fx(x), fy(y), fx(x + pw) - fx(x), fy(y + ph) - fy(y)) for x, y, pw, ph in t["parts"]]
    out["size"] = (W, H)
    out["fitted"] = {"from": list(t["size"]), "to": [W, H]}
    return out


def _span(t, at, along, pos, full):
    """The stretch of wall (lo, hi) at `at` running `along` that holds `pos`: the outer wall between inner walls
    meeting it, or an inner wall between the walls it meets."""
    cuts = {0.0, float(full)}
    for name, x, y, rw, rh, _ in t["rooms"]:
        if along == "h" and (abs(y - at) < 1e-6 or abs(y + rh - at) < 1e-6): cuts |= {x, x + rw}
        if along == "v" and (abs(x - at) < 1e-6 or abs(x + rw - at) < 1e-6): cuts |= {y, y + rh}
    cuts = sorted(cuts)
    for lo, hi in zip(cuts, cuts[1:]):
        if lo - 1e-6 <= pos <= hi + 1e-6: return lo, hi
    return 0.0, float(full)


# ---------------------------------------------------------------- which way a street building faces (B8271)
WAYS = ("road", "track", "path")
TIE = .25           # squares: two walls closer than this to the nearest way are a tie, settled on the desk


def _seg(p, a, b):
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** .5


def front(plan, b):
    """The side ("N", "E", "S" or "W") of building b whose wall middle is nearest a road, track or path drawn on the
    plan (Ben, 1 Dec 2026), or None when the plan draws none or two sides are within TIE of each other."""
    ground = plan.get("ground") if isinstance(plan.get("ground"), list) else []
    ways = [g for g in ground if g.get("kind") in WAYS and len(g.get("path", [])) > 1]
    if not ways: return None
    x, y, w, h = b["rect"]
    mids = {"S": (x + w / 2, y + h), "N": (x + w / 2, y), "W": (x, y + h / 2), "E": (x + w, y + h / 2)}
    d = sorted((min(_seg(m, p, q) for g in ways for p, q in zip(g["path"], g["path"][1:])), s) for s, m in mids.items())
    return None if d[1][0] - d[0][0] < TIE else d[0][1]


# ---------------------------------------------------------------- a street building drawn from its fitted type
def outline(plan, b):
    """The outline of street building b on its plan: the box round the walls, windows and doors drawn inside its roof
    (b["rect"] is the roof, eaves and all). The Map Building Footprints desk measured outlines the same way."""
    rx, ry, rw, rh = b["rect"]
    xs, ys = [], []
    for w in plan.get("walls", []) + plan.get("doors", []):
        if w.get("kind") in ("fence", "hedge"): continue
        x1, y1, x2, y2 = w["c"]
        if rx - .01 <= min(x1, x2) and max(x1, x2) <= rx + rw + .01 and ry - .01 <= min(y1, y2) and max(y1, y2) <= ry + rh + .01:
            xs += [x1, x2]; ys += [y1, y2]
    if not xs: raise SystemExit(f"{plan['id']}: building {b['id']} has no walls drawn under its roof; no outline to fit")
    return min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)


RELAX = ("wall", "corner", "end", "endt")   # rules naming walls or corners; a blocked piece may fall back to any wall


def building(plan, b, types):
    """The furnished buildings.Building for site plan building b (its type fitted to its outline, facing b["facing"]),
    and the pieces left out: [(room, asset)].

    A piece whose own wall or corner has no room (a cottage bed kept to the east wall, a guardroom brazier to a corner)
    may stand against any wall instead, still kept from the fire and clear of the doorways (Ben, 1 Dec 2026); each one
    moved is listed in the Building's `moved` as (room, asset, its own rule). Only a building marked "fit": "leave out
    what will not fit" (the Building Fronts desk, 1 Dec 2026) may then leave pieces out, one at a time, each listed; any
    other stops the run as before.

    Two marks come from the Fitted Buildings desk for single buildings only (Ben, 1 Dec 2026, the Church Close
    cottages): "walls": "out to the roof edge" fits the type to the roof instead of the walls drawn under it, and
    "bed_fire_gap": n lets a bed stand n squares from an open fire in that building."""
    import buildings as B, ddcore as C
    t = types[b["type"]]
    x, y, w, h = tuple(b["rect"]) if b.get("walls") == "out to the roof edge" else outline(plan, b)
    keep = C.BED_FIRE_GAP
    if "bed_fire_gap" in b: C.BED_FIRE_GAP = float(b["bed_fire_gap"])
    try: return _building(plan, b, t, x, y, w, h)
    finally: C.BED_FIRE_GAP = keep


def _building(plan, b, t, x, y, w, h):
    import buildings as B
    fac = b.get("facing", "S")
    ft = fit(t, *((h, w) if fac in "EW" else (w, h)))
    bl = B.Building(b["id"], b["type"], x, y, fac, b.get("label"), t=ft)
    out, bl.moved = [], []
    for r in bl.rooms:
        while True:
            try:
                r.furnish(); break
            except SystemExit:
                name = r.placing
                i = next(k for k, e in enumerate(r.furnish_list) if e[0] == name)
                e = r.furnish_list[i]
                if e[1].split(":")[0] in RELAX and e[1] != "wall":
                    r.furnish_list[i] = (e[0], "wall", *e[2:]); bl.moved.append((r.name, name, e[1])); continue
                if b.get("fit") != "leave out what will not fit": raise
                if e[2] > 1: r.furnish_list[i] = (e[0], e[1], e[2] - 1, *e[3:])
                else: del r.furnish_list[i]
                out.append((r.name, name))
    import furnishing as F
    if F.DEFAULT: F.apply(bl, **F.DEFAULT)
    return bl, out
