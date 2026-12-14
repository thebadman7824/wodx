"""An inside plan redrawn at its street building's size (B8296).

The owner, 1 Dec 2026, on the maps thread's card: "Shrink each plan's own drawing". Each inside plan ("on" a street plan,
naming its "building") keeps its own drawing (walls, doors, windows, named spots, furniture slots, lights and notes),
turned and stretched by one rule so that its walls land on the street building's walls:

  turn     the side of the drawing with the most outer doors (ties: S, then E, N, W) is turned to face the way the
           street building faces, by quarter turns
  stretch  the box round the drawing's walls is stretched or squeezed to the building's wall box (fit.outline), each
           way on its own; every wall line and opening centre moves in proportion and lands on a quarter square
  keep     a door or window keeps its own width, and a furniture slot its own size (things do not shrink); a named
           spot shrinks with the drawing but never below 0.5 squares; lights keep their reach; a note or light that
           lands just past the walls is brought onto the canvas
  canvas   the plan's squares become the wall box rounded up, with the drawing in the middle, so it is never larger
           than the street building's roof

Nothing is guessed: what the stretch makes doubtful is listed, not mended. A passage or room squeezed under MIN
squares between two walls, a door or window that no longer fits its wall, a slot that now crosses a wall or
another slot, and a yard, jetty or other outdoor part that lies outside the building each come back as a fault for
the desk.

redraw(s, host, b) returns the redrawn plan (a copy) and its faults.
"""
import copy, math

import fit as FT

STEP = 4            # quarter squares
MIN = 1.5           # the narrowest passage or room, in squares
SPOT_MIN = .5
SIDES = "SENW"      # tie order for the door side
TURN = {"S": 0, "W": 1, "N": 2, "E": 3}   # quarter turns clockwise from facing south (buildings.FACINGS)


def _q(v): return round(v * STEP) / STEP


def _box(s):
    """The box round the building's own walls and doors (fences and hedges round a yard are not the building)."""
    xs, ys = [], []
    for w in [w for w in s.get("walls", []) if w["kind"] not in ("fence", "hedge")] + s.get("doors", []):
        xs += [w["c"][0], w["c"][2]]; ys += [w["c"][1], w["c"][3]]
    return min(xs), min(ys), max(xs), max(ys)


def door_side(s):
    x0, y0, x1, y1 = _box(s)
    n = {k: 0 for k in SIDES}
    for d in s.get("doors", []):
        c = d["c"]
        if c[1] == c[3] == y0: n["N"] += 1
        elif c[1] == c[3] == y1: n["S"] += 1
        elif c[0] == c[2] == x0: n["W"] += 1
        elif c[0] == c[2] == x1: n["E"] += 1
    best = max(n.values())
    return next(k for k in SIDES if n[k] == best) if best else "S"


def _touch(c, f):
    """Door c continues fence f on the same line (they share an end)."""
    if (abs(c[1] - c[3]) < 1e-6) != (abs(f[1] - f[3]) < 1e-6): return False
    ends = [(c[0], c[1]), (c[2], c[3])]
    return any(abs(p[0] - q[0]) < 1e-6 and abs(p[1] - q[1]) < 1e-6 for p in ends for q in ((f[0], f[1]), (f[2], f[3])))


def _runs(segs):
    """Merge segments on one line into runs: {(axis, at): [(lo, hi)]}; axis "h" runs along x."""
    lines = {}
    for c in segs:
        hz = abs(c[1] - c[3]) < 1e-6
        at, lo, hi = (c[1], min(c[0], c[2]), max(c[0], c[2])) if hz else (c[0], min(c[1], c[3]), max(c[1], c[3]))
        lines.setdefault(("h" if hz else "v", round(at, 4)), []).append((lo, hi))
    out = {}
    for k, iv in lines.items():
        iv.sort(); m = [list(iv[0])]
        for lo, hi in iv[1:]:
            if lo <= m[-1][1] + 1e-6: m[-1][1] = max(m[-1][1], hi)
            else: m.append([lo, hi])
        out[k] = [tuple(x) for x in m]
    return out


def redraw(s, host, b):
    s = copy.deepcopy(s)
    x0, y0, x1, y1 = _box(s)
    W0, H0 = x1 - x0, y1 - y0
    k = (TURN[b["facing"]] - TURN[door_side(s)]) % 4        # turn the door side to the building's front
    ox, oy, bw, bh = FT.outline(host, b)
    cw, ch = math.ceil(bw - 1e-6), math.ceil(bh - 1e-6)
    mx, my = (cw - bw) / 2, (ch - bh) / 2
    tw, th = (W0, H0) if k % 2 == 0 else (H0, W0)            # the drawing's size once turned
    sx, sy = bw / tw, bh / th

    def turn(x, y):                                          # local (from the box corner), turned clockwise k times
        u, v = x - x0, y - y0
        for _ in range(k): u, v = (H0 if _ % 2 == 0 else W0) - v, u
        return u, v

    def pt(x, y, snap=True):
        u, v = turn(x, y)
        X, Y = mx + u * sx, my + v * sy
        return (_q(X), _q(Y)) if snap else (X, Y)

    faults = []
    # walls, doors and windows: whole wall lines stretch; openings keep their width about their moved middle
    # a short fence piece lying in a wall line is how the blueprint drew a window; a fence or hedge anywhere else
    # (a yard, a well's ring, a pen) is a line of its own and stretches with the drawing
    solid = [w["c"] for w in s.get("walls", []) if w["kind"] not in ("fence", "hedge")]
    base = _runs(solid + [d["c"] for d in s.get("doors", [])])

    def in_wall(c):
        hz = abs(c[1] - c[3]) < 1e-6
        if not hz and abs(c[0] - c[2]) > 1e-6: return False
        at, lo, hi = (c[1], min(c[0], c[2]), max(c[0], c[2])) if hz else (c[0], min(c[1], c[3]), max(c[1], c[3]))
        return any(a - 1e-6 <= lo and hi <= b + 1e-6 for a, b in base.get(("h" if hz else "v", round(at, 4)), []))

    fence = [w for w in s.get("walls", []) if w["kind"] in ("fence", "hedge")]
    opens = [(w["c"], "window", w) for w in fence if in_wall(w["c"])]
    yard = [w for w in fence if not in_wall(w["c"])]
    opens += [(d["c"], "door", d) for d in s.get("doors", [])]
    lines = _runs(solid + [c for c, kind, _ in opens if not (kind == "door" and any(_touch(c, w["c"]) for w in yard))])
    new_lines = {}
    for (ax, at), runs in lines.items():
        for lo, hi in runs:
            a = pt(*((lo, at) if ax == "h" else (at, lo))); c = pt(*((hi, at) if ax == "h" else (at, hi)))
            hz = abs(a[1] - c[1]) < 1e-6
            new_lines.setdefault(("h" if hz else "v", a[1] if hz else a[0]), []).append(
                (min(a[0], c[0]), max(a[0], c[0])) if hz else (min(a[1], c[1]), max(a[1], c[1])))
    cuts = {key: [] for key in new_lines}
    new_doors, new_walls = [], []
    for c, kind, orig in opens:
        L = math.hypot(c[2] - c[0], c[3] - c[1])
        m = pt((c[0] + c[2]) / 2, (c[1] + c[3]) / 2, snap=False)
        a, e = pt(c[0], c[1], snap=False), pt(c[2], c[3], snap=False)
        hz = abs(a[1] - e[1]) < 1e-6
        at = _q(m[1] if hz else m[0]); pos = _q(m[0] if hz else m[1])
        run = next(((lo, hi) for lo, hi in new_lines.get(("h" if hz else "v", at), []) if lo - 1e-6 <= pos <= hi + 1e-6), None)
        gate = kind == "door" and any(_touch(c, w["c"]) for w in yard)
        if gate:                                             # a gate in a yard fence: the fence stretches, the gate keeps its width
            g0, g1 = round(pos - L / 2, 3), round(pos + L / 2, 3)
            new_doors.append(dict(orig, c=[g0, at, g1, at] if hz else [at, g0, at, g1])); continue
        if run is None or run[1] - run[0] < L - 1e-6:
            faults.append(("opening", f"{kind} at ({c[0]:g}, {c[1]:g}) no longer fits its wall")); continue
        pos = min(max(pos, run[0] + L / 2), run[1] - L / 2)
        g0, g1 = round(pos - L / 2, 3), round(pos + L / 2, 3)
        cuts[("h" if hz else "v", at)].append((g0, g1))
        cc = [g0, at, g1, at] if hz else [at, g0, at, g1]
        if kind == "door": new_doors.append(dict(orig, c=cc))
        else: new_walls.append(dict(orig, c=cc))
    for (ax, at), runs in new_lines.items():
        for lo, hi in runs:
            u = lo
            for g0, g1 in sorted(g for g in cuts[(ax, at)] if lo - 1e-6 <= g[0] and g[1] <= hi + 1e-6):
                if g0 - u > 1e-6: new_walls.append({"c": [u, at, g0, at] if ax == "h" else [at, u, at, g0], "kind": "solid"})
                u = max(u, g1)
            if hi - u > 1e-6: new_walls.append({"c": [u, at, hi, at] if ax == "h" else [at, u, at, hi], "kind": "solid"})
    outside = []                                             # fences past the walls, kept for move_out
    for w in yard:
        a, c = pt(w["c"][0], w["c"][1]), pt(w["c"][2], w["c"][3])
        if not all(-1e-6 <= v <= lim + 1e-6 for v, lim in ((a[0], cw), (a[1], ch), (c[0], cw), (c[1], ch))):
            faults.append(("yard", f"{w['kind']} from ({w['c'][0]:g}, {w['c'][1]:g}) to ({w['c'][2]:g}, {w['c'][3]:g}) is outside the building"))
            outside.append(dict(w, c=[a[0], a[1], c[0], c[1]]))
            continue
        new_walls.append(dict(w, c=[a[0], a[1], c[0], c[1]]))
    for w in new_walls: w["c"] = [round(v, 3) for v in w["c"]]
    s["walls"], s["doors"] = sorted(new_walls, key=lambda w: w["c"]), sorted(new_doors, key=lambda d: d["c"])
    # a passage or room squeezed under MIN: two parallel wall lines closer than MIN that face each other
    for ax in "hv":
        ls = sorted((at, lo, hi) for (a, at), runs in new_lines.items() if a == ax for lo, hi in runs)
        for i, (at, lo, hi) in enumerate(ls):
            for at2, lo2, hi2 in ls[i + 1:]:
                if 1e-6 < at2 - at < MIN - 1e-6 and min(hi, hi2) - max(lo, lo2) > 1e-6:
                    faults.append(("narrow", f"walls {at2 - at:g} squares apart at {'y' if ax == 'h' else 'x'} {at:g} to {at2:g}"))

    def rect(r, keep):
        x, y, w, h = r
        a, c = pt(x, y, snap=False), pt(x + w, y + h, snap=False)
        X0, Y0, X1, Y1 = min(a[0], c[0]), min(a[1], c[1]), max(a[0], c[0]), max(a[1], c[1])
        if keep:                                             # true size, turned with the plan, about its moved middle
            w2, h2 = (w, h) if k % 2 == 0 else (h, w)
            return [round((X0 + X1 - w2) / 2, 3), round((Y0 + Y1 - h2) / 2, 3), w2, h2]
        w2, h2 = max(X1 - X0, SPOT_MIN), max(Y1 - Y0, SPOT_MIN)
        return [round((X0 + X1 - w2) / 2, 3), round((Y0 + Y1 - h2) / 2, 3), round(w2, 3), round(h2, 3)]

    for r in s.get("rooms", []): r["rect"] = rect(r["rect"], False)
    face = {0: {}, 1: dict(zip("NESW", "ESWN")), 2: dict(zip("NESW", "SWNE")), 3: dict(zip("NESW", "WNES"))}[k]
    for sl in s.get("slots", []):
        sl["rect"] = rect(sl["rect"], True)
        if "facing" in sl: sl["facing"] = face.get(sl["facing"], sl["facing"])
    for l in s.get("lights", []): l["x"], l["y"] = (round(v, 3) for v in pt(l["x"], l["y"], snap=False))
    for t in s.get("labels", []):
        if "x" in t: t["x"], t["y"] = (round(v, 3) for v in pt(t["x"], t["y"], snap=False))
    for sl in s.get("slots", []):
        x, y, w, h = sl["rect"]
        for wl in s["walls"]:
            c = wl["c"]
            if abs(c[1] - c[3]) < 1e-6 and y + 1e-6 < c[1] < y + h - 1e-6 and min(c[0], c[2]) < x + w - 1e-6 and max(c[0], c[2]) > x + 1e-6 \
                    or abs(c[0] - c[2]) < 1e-6 and x + 1e-6 < c[0] < x + w - 1e-6 and min(c[1], c[3]) < y + h - 1e-6 and max(c[1], c[3]) > y + 1e-6:
                faults.append(("slot", f"{sl['label']} crosses a wall")); break
    sl = s.get("slots", [])
    for i, a in enumerate(sl):
        for c in sl[i + 1:]:
            if FT_overlap(a["rect"], c["rect"]): faults.append(("slot", f"{a['label']} and {c['label']} overlap"))
    # a note or light just past the walls (the old canvas had room round the building) comes onto the canvas; a
    # named spot or slot outside the building (a yard, a jetty, a stream) is listed, not moved
    for kind in ("labels", "lights"):
        for o in s.get(kind, []):
            if "x" not in o: continue
            x, y = min(max(o["x"], .25), cw - .25), min(max(o["y"], .25), ch - .25)
            if kind == "lights" and math.hypot(x - o["x"], y - o["y"]) > 1e-6:
                faults.append(("outside", f"a {o.get('kind', 'light')} light outside the building, moved onto its edge"))
            o["x"], o["y"] = round(x, 3), round(y, 3)
    for kind in ("rooms", "slots"):
        for r in s.get(kind, []):
            x, y, w, h = r["rect"]
            if x < -1e-6 or y < -1e-6 or x + w > cw + 1e-6 or y + h > ch + 1e-6:
                faults.append(("outside", f"{r.get('label', r.get('id'))} lies outside the building"))
    s["cells"] = [cw, ch] + list(s["cells"][2:])
    s["redrawn"] = {"step": "B8296", "from": [x0, y0, W0, H0], "to": [round(bw, 3), round(bh, 3)], "turn": k,
                    "at": [round(ox - mx, 3), round(oy - my, 3)]}
    if outside: s["redrawn"]["outside_walls"] = outside
    return s, sorted(set(faults))


# ---------------------------------------------------------------- the Inside Plan Redraw desk's picks (B8297)
def _crosses(r, walls):
    x, y, w, h = r
    for wl in walls:
        c = wl["c"]
        if abs(c[1] - c[3]) < 1e-6 and y + 1e-6 < c[1] < y + h - 1e-6 and min(c[0], c[2]) < x + w - 1e-6 and max(c[0], c[2]) > x + 1e-6: return True
        if abs(c[0] - c[2]) < 1e-6 and x + 1e-6 < c[0] < x + w - 1e-6 and min(c[1], c[3]) < y + h - 1e-6 and max(c[1], c[3]) > y + 1e-6: return True
    return False


def _blocked(p, q, walls):
    """The straight way from p to q passes through a wall (so q is in another room)."""
    (px, py), (qx, qy) = p, q
    for wl in walls:
        c = wl["c"]
        if abs(c[1] - c[3]) < 1e-6:
            if (py - c[1]) * (qy - c[1]) < 0:
                t = (c[1] - py) / (qy - py); x = px + t * (qx - px)
                if min(c[0], c[2]) - 1e-6 <= x <= max(c[0], c[2]) + 1e-6: return True
        elif abs(c[0] - c[2]) < 1e-6:
            if (px - c[0]) * (qx - c[0]) < 0:
                t = (c[0] - px) / (qx - px); y = py + t * (qy - py)
                if min(c[1], c[3]) - 1e-6 <= y <= max(c[1], c[3]) + 1e-6: return True
    return False


def nudge(s):
    """Each slot that crosses a wall or an earlier slot moves to the nearest free spot in the same room: on quarter
    squares, on the canvas, crossing no wall, overlapping no other slot, and reached from where it stood without
    passing through a wall. A slot with no such spot stays and is returned."""
    walls = [w for w in s["walls"] if w["kind"] not in ("fence", "hedge")] + s["doors"]
    cw, ch = s["cells"][:2]
    placed, stuck, moved = [], [], []
    for sl in s.get("slots", []):
        r = sl["rect"]
        inside = 0 <= r[0] and 0 <= r[1] and r[0] + r[2] <= cw and r[1] + r[3] <= ch
        if not inside or (not _crosses(r, walls) and not any(FT_overlap(r, p) for p in placed)):
            placed.append(r); continue
        x, y, w, h = r
        mid = (x + w / 2, y + h / 2)
        best = None
        for i in range(0, int(cw * STEP) + 1):
            for j in range(0, int(ch * STEP) + 1):
                X, Y = i / STEP, j / STEP
                if X + w > cw + 1e-6 or Y + h > ch + 1e-6: continue
                c = (X, Y, w, h)
                d = math.hypot(X + w / 2 - mid[0], Y + h / 2 - mid[1])
                if best and d >= best[0]: continue
                if _crosses(c, walls) or any(FT_overlap(c, p) for p in placed): continue
                if _blocked(mid, (X + w / 2, Y + h / 2), walls): continue
                best = (d, c)
        if best:
            sl["rect"] = [round(v, 3) for v in best[1]]; moved.append(sl["label"])
        else: stuck.append(sl["label"])
        placed.append(sl["rect"])
    return moved, stuck


def _seg_d(p, a, b):
    vx, vy = b[0] - a[0], b[1] - a[1]
    L = vx * vx + vy * vy
    u = 0 if L == 0 else max(0, min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L))
    return math.hypot(p[0] - a[0] - u * vx, p[1] - a[1] - u * vy)


def ground_gap(r, g):
    """How far rect r lies from the middle line of ground strip g (a road or river drawn as a path with a width), less
    half its width: below 0 means r lies on the strip."""
    x, y, w, h = r
    cs = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
    best = math.inf
    for a, b in zip(g["path"], g["path"][1:]):
        if x <= a[0] <= x + w and y <= a[1] <= y + h: return -g["width"] / 2
        d = min([_seg_d(c, a, b) for c in cs] + [_seg_d(a, c, e) for c, e in zip(cs, cs[1:] + cs[:1])] +
                [_seg_d(b, c, e) for c, e in zip(cs, cs[1:] + cs[:1])])
        # a path line that crosses the rect without an end inside it
        for c, e in zip(cs, cs[1:] + cs[:1]):
            d1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            d2 = (b[0] - a[0]) * (e[1] - a[1]) - (b[1] - a[1]) * (e[0] - a[0])
            d3 = (e[0] - c[0]) * (a[1] - c[1]) - (e[1] - c[1]) * (a[0] - c[0])
            d4 = (e[0] - c[0]) * (b[1] - c[1]) - (e[1] - c[1]) * (b[0] - c[0])
            if d1 * d2 < 0 and d3 * d4 < 0: d = 0
        best = min(best, d)
    return best - g["width"] / 2


def move_out(s, host, b, wet=False):
    """The named spots, slots and fences of inside plan s that lie outside its building go onto the street plan
    (host) beside building b, where the redraw put them: the inside plan's canvas sits at s["redrawn"]["at"] on the
    street plan, the same way up. Each moved spot keeps its label and gets the inside plan's id in front of its own.
    Parts on dry land keep off every road, river and room of the street plan; wet parts (a jetty, a quay, a mill race)
    must touch a river and may stand on its bank's rooms (B8298). Returns the labels moved."""
    ax, ay = s["redrawn"]["at"]
    cw, ch = s["cells"][:2]
    out = lambda r: r[0] < -1e-6 or r[1] < -1e-6 or r[0] + r[2] > cw + 1e-6 or r[1] + r[3] > ch + 1e-6
    # where they stood, if that is clear; else the whole group moved, the shortest way, to sit beside one of the
    # building's sides; a group with no clear place stays where it is and the reason comes back
    items = [r["rect"] for k in ("rooms", "slots") for r in s.get(k, []) if out(r["rect"])]
    for w in s["redrawn"].get("outside_walls", []):
        c = w["c"]; items.append([min(c[0], c[2]), min(c[1], c[3]), abs(c[2] - c[0]), abs(c[3] - c[1])])
    if not items: return []
    gx0, gy0 = min(r[0] for r in items) + ax, min(r[1] for r in items) + ay
    gx1, gy1 = max(r[0] + r[2] for r in items) + ax, max(r[1] + r[3] for r in items) + ay
    HW, HH = host["cells"][:2]
    rx, ry, rw, rh = b["rect"]
    others = [o["rect"] for o in host.get("buildings", []) if o["id"] != b["id"]]
    others += [r["rect"] for k in ("rooms", "slots") for r in host.get(k, []) if r.get("from_inside")]   # moved before
    if not wet: others += [r["rect"] for r in host.get("rooms", []) if not r.get("from_inside")]
    rivers = [g for g in host.get("ground", []) if g["kind"] == "river"]
    dry = [g for g in host.get("ground", []) if not wet or g["kind"] != "river"]
    if wet and not rivers: raise ValueError(f"{s['id']}: its wet parts need a river and {host['id']} draws none")

    def clear(dx, dy):
        g = (gx0 + dx, gy0 + dy, gx1 - gx0, gy1 - gy0)
        if g[0] < -1e-6 or g[1] < -1e-6 or g[0] + g[2] > HW + 1e-6 or g[1] + g[3] > HH + 1e-6: return False
        if any(ground_gap(g, o) < 1e-6 for o in dry): return False
        if wet and not any(ground_gap(g, o) < 1e-6 for o in rivers): return False
        return not any(FT_overlap(g, o) for o in others + [list(b["rect"])])

    tries = [(0.0, 0.0)] + [(rx - gx1, 0.0), (rx + rw - gx0, 0.0), (0.0, ry - gy1), (0.0, ry + rh - gy0)]
    gw, gh = gx1 - gx0, gy1 - gy0
    for side in ("W", "E", "N", "S"):                          # beside each side, slid along it
        for k in range(-40, 41):
            d = k / 2
            if side in "WE": tries.append(((rx - gw if side == "W" else rx + rw) - gx0, ry + d - gy0))
            else: tries.append((rx + d - gx0, (ry - gh if side == "N" else ry + rh) - gy0))
    ok = [(math.hypot(dx, dy), dx, dy) for dx, dy in tries if clear(dx, dy)]
    if not ok: raise ValueError(f"{s['id']}: its outdoor parts ({gw:.1f} x {gh:.1f} squares) have no clear place beside {host['id']} {b['id']}")
    _, dx, dy = min(ok)
    ax, ay = ax + dx, ay + dy
    moved = []
    for kind in ("rooms", "slots"):
        keep = []
        for r in s.get(kind, []):
            if not out(r["rect"]): keep.append(r); continue
            x, y, w, h = r["rect"]
            n = dict(r, id=f"{s['id']}-{r['id']}", rect=[round(x + ax, 3), round(y + ay, 3), w, h], from_inside=s["id"])
            host.setdefault(kind, []).append(n); moved.append(r.get("label", r["id"]))
        s[kind] = keep
    for w in s["redrawn"].pop("outside_walls", []):
        c = w["c"]
        host["walls"].append(dict(w, c=[round(c[0] + ax, 3), round(c[1] + ay, 3), round(c[2] + ax, 3), round(c[3] + ay, 3)], from_inside=s["id"]))
        moved.append(w["kind"])
    return moved


def FT_overlap(a, b):
    return a[0] < b[0] + b[2] - 1e-6 and b[0] < a[0] + a[2] - 1e-6 and a[1] < b[1] + b[3] - 1e-6 and b[1] < a[1] + a[3] - 1e-6


def squeeze(s, host, b, side="N"):
    """B8298: the outdoor parts of inside plan s go onto the street plan (host) as one narrow yard along building b's
    `side`, on the strip of dry land touching that side with the most room (running at most half the building's length past either end) that is clear of every road, river, room and building.
    The outdoor rooms keep their order (west to east) and share the strip by their old widths; each slot keeps its
    size and stands in a row in its room; the fences of the old yard ring the same room again, open on the building's
    side. Only the north side is drawn so far. Returns the labels moved."""
    if side != "N": raise ValueError(f"{s['id']}: a narrow yard on the {side} side is not drawn yet")
    cw, ch = s["cells"][:2]
    out = lambda r: r[0] < -1e-6 or r[1] < -1e-6 or r[0] + r[2] > cw + 1e-6 or r[1] + r[3] > ch + 1e-6
    rooms = sorted([r for r in s["rooms"] if out(r["rect"])], key=lambda r: r["rect"][0])
    if not rooms: return []
    slots = [r for r in s.get("slots", []) if out(r["rect"])]
    HW, HH = host["cells"][:2]
    rx, ry, rw, rh = b["rect"]
    others = [o["rect"] for o in host.get("buildings", []) if o["id"] != b["id"]]
    others += [r["rect"] for k in ("rooms", "slots") for r in host.get(k, [])]
    ground = host.get("ground", [])
    need = max(r["rect"][3] for r in slots) + 1 if slots else 1

    def clear(g):
        if g[0] < -1e-6 or g[1] < -1e-6 or g[0] + g[2] > HW + 1e-6 or g[1] + g[3] > HH + 1e-6: return False
        if any(ground_gap(g, o) < 1e-6 for o in ground): return False
        return not any(FT_overlap(g, o) for o in others)

    best = None
    for h4 in range(int(need * 4), 41):                      # up to 10 squares deep
        h = h4 / 4
        lo, hi = max(0, _q(rx - rw / 2)), min(HW, rx + rw * 1.5)      # at most half the building's length past either end
        for x4 in range(int(lo * 4), int(hi * 4)):
            x0 = x4 / 4
            if x0 >= rx + rw: break
            for w4 in range(int((hi - x0) * 4), 0, -1):
                w = w4 / 4
                if x0 + w <= rx: break
                g = (x0, ry - h, w, h)
                if clear(g):
                    if best is None or (w * h, w) > (best[2] * best[3], best[2]): best = g    # the most yard
                    break
    if best is None: raise ValueError(f"{s['id']}: no dry strip touches the {side} side of {host['id']} {b['id']}")
    gx, gy, gw, gh = best
    total = sum(r["rect"][2] for r in rooms)
    moved, x = [], gx
    host_rooms = []
    for i, r in enumerate(rooms):
        w = gw - (x - gx) if i == len(rooms) - 1 else _q(gw * r["rect"][2] / total)
        nr = [round(x, 3), round(gy, 3), round(w, 3), round(gh, 3)]
        inside = [z for z in slots if FT_overlap(z["rect"], r["rect"])]
        for j, z in enumerate(inside):                       # a row across the room, each slot at its own size
            zw, zh = z["rect"][2:]
            cx = x + w * (j + 1) / (len(inside) + 1)
            host.setdefault("slots", []).append(dict(z, id=f"{s['id']}-{z['id']}", from_inside=s["id"],
                rect=[round(_q(cx - zw / 2), 3), round(_q(gy + (gh - zh) / 2), 3), zw, zh]))
            moved.append(z.get("label", z["id"]))
        host_rooms.append((r, nr))
        x += w
    fenced = [w for w in s["redrawn"].pop("outside_walls", [])]
    for r, nr in host_rooms:
        host.setdefault("rooms", []).append(dict(r, id=f"{s['id']}-{r['id']}", rect=nr, from_inside=s["id"]))
        moved.append(r.get("label", r["id"]))
        # the old yard's fences ringed this room if they ran along its edges; ring it again, open on the building
        x0, y0, w0, h0 = r["rect"]
        on = lambda c: (abs(c[0] - c[2]) < 1e-6 and (abs(c[0] - x0) < 1 or abs(c[0] - x0 - w0) < 1)) or \
                       (abs(c[1] - c[3]) < 1e-6 and (abs(c[1] - y0) < 1 or abs(c[1] - y0 - h0) < 1))
        if fenced and all(on(f["c"]) for f in fenced) and len(fenced) >= 2:
            a, c, d = nr[0], nr[0] + nr[2], nr[1]
            for cc in ([a, ry, a, d], [a, d, c, d], [c, d, c, ry]):
                host["walls"].append({"c": [round(v, 3) for v in cc], "kind": "fence", "from_inside": s["id"]})
            moved.append("fence"); fenced = []
    if fenced: raise ValueError(f"{s['id']}: its fences do not ring one outdoor room, so the narrow yard cannot redraw them")
    s["rooms"] = [r for r in s["rooms"] if not out(r["rect"])]
    s["slots"] = [r for r in s.get("slots", []) if not out(r["rect"])]
    s["redrawn"]["squeezed"] = {"side": side, "rect": [round(v, 3) for v in best]}
    return moved
