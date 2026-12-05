"""Plan step 7: the 63 Rothenstein map blueprints become site plans in the map generator (B8260).

    python3 migrate_rothenstein.py SCENES_DIR BOOKCHECK.json [--check]

Reads every plan in tools/blueprint/plans/rothenstein, converts it with siteplan.from_blueprint (nothing left out),
and writes tools/mapgen/sites/rothenstein/<id>.json, adding only what Ben decided on the two desks of 1 Dec 2026 and
what the old seeding dropped:
  - each building's map generator type, and the type of each interior map ("type" at the top), from
    sites/rothenstein/types.json (the Map Building Types desk, all recommendations accepted); the three interiors
    Ben kept as hand-drawn layouts get "hand_drawn": true and no type;
  - the Umbra ways in and out (Penumbra, Shadowlands) that seeding skipped, read from the 15 Nov scene export
    (SCENES_DIR) for each map the inventory seeds from a scene; each has "layer" and sits where its material
    twin does on the plan, and the run stops if any has no twin or the plan has moved off the scene's grid;
  - "book": from the Book Check desk (sites/rothenstein/book-check.json), the parts the book names that are to be
    added to the map (not drawn yet), those already there, and the building and room ids kept as filler, from the
    book check's own list (BOOKCHECK.json, written by tools/blueprint/bookcheck.py).
Then every exit is given the arrival it lands on, by the rules in sitelinks.py (B8263). Every plan records where it came from ("migrated": the blueprint's sha256 and this step). inventory.json and
catalogue.json are copied beside the plans. With --check, nothing is written: the run fails if any written plan
differs from what it would write now.
"""
import copy, hashlib, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import siteplan as SP  # noqa: E402
import sitelinks as SL  # noqa: E402
import fit as FT  # noqa: E402
import redraw as RD  # noqa: E402

ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
BLUE = os.path.join(ROOT, "tools", "blueprint")
OUT = os.path.join(HERE, "sites", "rothenstein")
EXIT_RE = re.compile(r"(Exit|Arrive): ([^ ]+)(?: → ([^ ]+))?(?: \((\w+)\))?$")


def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def umbra_exits(scene_path, plan):
    """The Penumbra and Shadowlands exits and arrivals of one scene, placed where their material twins are on the plan."""
    d = json.load(open(scene_path, encoding="utf-8"))
    g = d["grid"]["size"]
    q = lambda v: round(v / g, 3)
    base, um = {}, []
    for r in d["regions"]:
        m = EXIT_RE.match(r["name"])
        if not m or not r.get("shapes"): continue
        s = r["shapes"][0]
        rect = [q(s["x"]), q(s["y"]), q(s["width"]), q(s["height"])]
        key = (m.group(1).lower(), m.group(2))
        if m.group(4): um.append((key, m.group(3), m.group(4).lower(), rect))
        else: base[key] = rect
    mine = {(e["kind"], e["name"]): e for e in plan.get("exits", [])}
    out = []
    for key, to, layer, rect in um:
        twin = mine.get(key)
        if twin is None: raise SystemExit(f"{plan['id']}: {layer} {key[0]} {key[1]!r} has no material twin on the plan")
        if base.get(key) != twin["rect"] or rect != base[key]:
            raise SystemExit(f"{plan['id']}: {layer} {key[1]!r} is not where its material twin is; not guessing a place")
        if layer not in plan.get("layers", []): raise SystemExit(f"{plan['id']}: no layer {layer!r} on the plan")
        out.append({"kind": key[0], "name": key[1], "to": twin.get("to") if key[0] == "exit" else None,
                    "rect": list(twin["rect"]), "layer": layer})
    return out


def migrate(pid, bp_path, scenes, inv, types, book, check, fronts, fitted):
    bp = json.load(open(bp_path, encoding="utf-8"))
    s = SP.from_blueprint(bp)
    picks = types.get(pid, {})
    for b in s.get("buildings", []):
        p = picks.get(b["id"])
        if p is None: raise SystemExit(f"{pid}: building {b['id']} has no pick on the types desk")
        b["type"] = p
    if None in picks:                                   # an interior map is one building
        if picks[None] == "hand-drawn": s["hand_drawn"] = True
        else: s["type"] = picks[None]
    m = inv.get(pid)
    if m and "scene:" in m.get("seed", ""):
        parts = dict(x.split(":", 1) for x in m["seed"].split("+"))
        s["exits"] = s.get("exits", []) + umbra_exits(os.path.join(scenes, parts["scene"], parts["scene"] + ".json"), s)
    bk = {"add": [], "there": [], "filler": []}
    for t, pick in book["parts"].get(pid, []):
        bk["add" if pick == "a" else "there"].append(t)
    if pid in book["filler"]:
        bk["filler"] = sorted(x["id"] for x in check["maps"][pid]["plan_names"] if x["state"] == "not in book")
    if any(bk.values()): s["book"] = bk
    for b in s.get("buildings", []):                   # B8274: the Fitted Buildings desk's own types
        b["type"] = fitted["type"].get(pid, {}).get(b["id"], b["type"])
        b.update(fitted.get("building", {}).get(pid, {}).get(b["id"], {}))   # B8275: one building's own marks
    join(s, fitted)                                    # B8295: buildings drawn as one
    for b in s.get("buildings", []):                   # B8271: the front faces the nearest road or path, else the desk
        f = fitted["facing"].get(pid, {}).get(b["id"]) or FT.front(s, b) or fronts["facing"].get(pid, {}).get(b["id"])
        if f is None: raise SystemExit(f"{pid}: building {b['id']} has no road to face and no pick on the Building Fronts desk")
        b["facing"] = f
        if {"plan": pid, "building": b["id"]} in fronts["leave_out"]: b["fit"] = "leave out what will not fit"
    s["migrated"] = {"step": "B8260", "from": f"tools/blueprint/plans/rothenstein/{pid}.json", "sha256": sha(bp_path)}
    return s


def join(s, fitted, undo=False):
    """B8295: buildings the blueprint drew apart that are one building (fitted.json "join", Ben 1 Dec 2026: the Church
    Close church). The kept building takes the type and label given and a roof round all of their roofs; the others
    go, each kept whole under "joined" with its place in the list, so undo can put them back for the round trip."""
    for key, j in fitted.get("join", {}).get(s["id"], {}).items():
        bs = s["buildings"]
        if undo:
            b = next(x for x in bs if x["id"] == key)
            b["rect"], b["label"] = b.pop("rect_was"), b.pop("label_was")
            for i, part in b.pop("joined"): bs.insert(i, part)
            continue
        ids = [x["id"] for x in bs]
        if key not in ids or any(p not in ids for p in j["parts"]): raise SystemExit(f"{s['id']}: join {key} + {j['parts']}: not all there")
        b = bs[ids.index(key)]
        parts = [(ids.index(p), bs[ids.index(p)]) for p in j["parts"]]
        rs = [b["rect"]] + [p["rect"] for _, p in parts]
        x0, y0 = min(r[0] for r in rs), min(r[1] for r in rs)
        x1, y1 = max(r[0] + r[2] for r in rs), max(r[1] + r[3] for r in rs)
        b["rect_was"], b["label_was"] = b["rect"], b.get("label", "")
        b["rect"] = [round(x0, 3), round(y0, 3), round(x1 - x0, 3), round(y1 - y0, 3)]
        b["type"], b["label"] = j["type"], j["label"]
        b["joined"] = sorted(parts, key=lambda ip: ip[0])
        s["buildings"] = [x for x in bs if x["id"] not in j["parts"]]


def link_inside(s, inside, undo=False):
    """B8294: an inside plan names the street building it is the inside of ("on" its plan, "building" its id), as the
    owner picked on the Inside Plans desk (1 Dec 2026); a pattern drawing that is no one building is "hand_drawn".
    undo puts the blueprint's own "on" back, for the round trip."""
    k = inside["link"].get(s["id"])
    if not k: return
    if s.get("on") != (k["on_was"] if not undo else k.get("on", k["on_was"])): raise SystemExit(f"{s['id']}: not on the plan inside.json expects")
    if undo:
        s["on"] = k["on_was"]; s.pop("building", None)
        if k.get("hand_drawn"): s.pop("hand_drawn", None)
        return
    if k.get("hand_drawn"): s["hand_drawn"] = True
    else: s["on"], s["building"] = k["on"], k["building"]


def full_notes(s, notes, undo=False):
    """B8291: a note the blueprint seeding shortened gets its full text back (notes.json "restore", the 15 Nov
    scene export's own words), or its neutral rewrite once the Note Rewrites desk has passed it ("rewrite"). Each is
    found by its place on the map and its short text; one that is not there stops the run. undo puts the short
    text back, for the round trip."""
    for kind in ("restore", "rewrite"):
        for n in notes.get(kind, {}).get(s["id"], []):
            have, want = (n["text"], n["short"]) if undo else (n["short"], n["text"])
            hit = [l for l in s.get("labels", []) if l.get("x") == n["x"] and l.get("y") == n["y"] and l.get("text") == have]
            if len(hit) != 1: raise SystemExit(f"{s['id']}: the note at ({n['x']}, {n['y']}) reading {have[:40]!r} is not on the plan once")
            hit[0]["text"] = want


EDGE_RECT = {"north": lambda W, H, L: ([W / 2 - L / 2, 0.0, L, 1.4], [W / 2 - .7, 2.5, 1.4, 1.4]),
             "south": lambda W, H, L: ([W / 2 - L / 2, H - 1.4, L, 1.4], [W / 2 - .7, H - 3.9, 1.4, 1.4]),
             "west": lambda W, H, L: ([0.0, H / 2 - L / 2, 1.4, L], [2.5, H / 2 - .7, 1.4, 1.4]),
             "east": lambda W, H, L: ([W - 1.4, H / 2 - L / 2, 1.4, L], [W - 3.9, H / 2 - .7, 1.4, 1.4])}


def _overlap(a, b):
    return a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]


def ways_back(built, ways):
    """B8272: the ways back Ben picked on the Map Ways Back desk. On the map a way leads to, an arrival from the map it
    comes from and a way back to it, at the middle of the edge he picked; the same on each Umbra layer where the way
    out has an Umbra twin and the map has that layer. The run stops if the new way would sit on another."""
    for w in ways:
        s = built[w["to"]]
        W, H = s["cells"]
        src = [e for e in built[w["from"]]["exits"] if e["kind"] == "exit" and e.get("to") == w["to"]]
        if not src: raise SystemExit(f"{w['id']}: {w['from']} has no way to {w['to']}")
        layers = [None] + sorted({e["layer"] for e in src if e.get("layer") and e["layer"] in s.get("layers", [])})
        ex, ar = EDGE_RECT[w["edge"]](W, H, 3.0)
        # the middle of the edge, or where another way already holds it, the nearest free stretch of the same edge
        # (one square clear of every other way), checked on the contact sheet like the rest
        along = 1 if w["edge"] in ("west", "east") else 0
        pad = lambda r: [r[0] - 1, r[1] - 1, r[2] + 2, r[3] + 2]
        taken = [pad(e["rect"]) for e in s["exits"] if not e.get("layer")]
        for k in range(0, 2 * int(max(W, H))):
            d = (k + 1) // 2 * (1 if k % 2 else -1) * .5
            ex2, ar2 = list(ex), list(ar)
            ex2[along] += d; ar2[along] += d
            if ex2[along] < 0 or ex2[along] + ex2[along + 2] > (H if along else W): continue
            if not any(_overlap(t, ex2) or _overlap(t, ar2) for t in taken): break
        else: raise SystemExit(f"{w['id']}: no free stretch on {w['to']}'s {w['edge']} edge for the way back")
        if d: print(f"{w['id']}: the middle of {w['to']}'s {w['edge']} edge is taken; the way back sits {abs(d):g} squares {'south' if along and d > 0 else 'north' if along else 'east' if d > 0 else 'west'} of it")
        ex, ar = ex2, ar2
        for layer in layers:
            for e in ({"kind": "exit", "name": f"to-{w['from']}", "to": w["from"], "rect": list(ex)},
                      {"kind": "arrive", "name": f"from-{w['from']}", "to": None, "rect": list(ar)}):
                if any(x["kind"] == e["kind"] and x["name"] == e["name"] and x.get("layer") == layer for x in s["exits"]):
                    raise SystemExit(f"{w['id']}: {w['to']} already has {e['name']}")
                if layer: e["layer"] = layer
                e["added"] = w["id"]
                s["exits"].append(e)
        # the way back lands beside the way out it answers, one square in from it, as the old scenes placed arrivals
        f = built[w["from"]]
        FW, FH = f["cells"]
        for o in src:
            x, y, ow, oh = o["rect"]
            if x <= .01: r = [x + ow + 1.1, y + oh / 2 - .7]
            elif x + ow >= FW - .01: r = [x - 2.5, y + oh / 2 - .7]
            elif y <= .01: r = [x + ow / 2 - .7, y + oh + 1.1]
            elif y + oh >= FH - .01: r = [x + ow / 2 - .7, y - 2.5]
            else:                                       # a way set inside the map (the valley's): beside it, toward the middle
                cx, cy = x + ow / 2 - FW / 2, y + oh / 2 - FH / 2
                if abs(cx) >= abs(cy): r = [x - 2.5, y + oh / 2 - .7] if cx > 0 else [x + ow + 1.1, y + oh / 2 - .7]
                else: r = [x + ow / 2 - .7, y - 2.5] if cy > 0 else [x + ow / 2 - .7, y + oh + 1.1]
            name = f"from-{w['to']}"
            if any(a["kind"] == "arrive" and a["name"] == name and a.get("layer") == o.get("layer") for a in f["exits"]): continue
            a = {"kind": "arrive", "name": name, "to": None, "rect": [round(r[0], 3), round(r[1], 3), 1.4, 1.4], "added": w["id"]}
            if o.get("layer"): a["layer"] = o["layer"]
            f["exits"].append(a)


def load_desks(check):
    tp = json.load(open(os.path.join(OUT, "types.json"), encoding="utf-8"))
    types = {}
    for p in tp["picks"]:
        v = "hand-drawn" if p["pick"] == "c" else p["type"]
        if not v: raise SystemExit(f"{p['id']}: no type")
        types.setdefault(p["plan"], {})[p["building"]] = v
    bc = json.load(open(os.path.join(OUT, "book-check.json"), encoding="utf-8"))
    names = {r["name"]: pid for pid, r in check["maps"].items()}
    book = {"parts": {}, "filler": set()}
    for p in bc["picks"]:
        mp, part = p["title"].split(": ", 1)
        pid = names[mp]
        if p["id"].startswith("b"): book["parts"].setdefault(pid, []).append((part, p["pick"]))
        elif p["pick"] == "a": book["filler"].add(pid)   # "Keep as filler"
        else: raise SystemExit(f"{p['id']}: pick {p['pick']!r} is not one this step knows")
    return types, book


def main(argv):
    if len(argv) < 2: print(__doc__); return 2
    scenes, check_path, only_check = argv[0], argv[1], "--check" in argv
    check = json.load(open(check_path, encoding="utf-8"))
    types, book = load_desks(check)
    fronts = json.load(open(os.path.join(OUT, "fronts.json"), encoding="utf-8"))
    fitted = json.load(open(os.path.join(OUT, "fitted.json"), encoding="utf-8"))
    notes = json.load(open(os.path.join(OUT, "notes.json"), encoding="utf-8"))
    inside = json.load(open(os.path.join(OUT, "inside.json"), encoding="utf-8"))
    desk = json.load(open(os.path.join(OUT, "redraw.json"), encoding="utf-8"))
    ways = json.load(open(os.path.join(OUT, "waysback.json"), encoding="utf-8"))["ways"]
    inv = {m["id"]: m for m in json.load(open(os.path.join(BLUE, "inventory.json"), encoding="utf-8"))["maps"]}
    plans = os.path.join(BLUE, "plans", "rothenstein")
    all_types = SP._types()
    n, layered, diff, built, redraw_faults, redraw_left = 0, 0, [], {}, [], []
    for f in sorted(os.listdir(plans)):
        if not f.endswith(".json"): continue
        pid = f[:-5]
        built[pid] = migrate(pid, os.path.join(plans, f), scenes, inv, types, book, check, fronts, fitted)
        full_notes(built[pid], notes)
        link_inside(built[pid], inside)
    ways_back(built, ways)
    left = SL.pair_exits(built)                        # B8263: where every exit lands
    for pid, s in built.items():
        f = pid + ".json"
        probs = SP.check(s, all_types)
        if probs: raise SystemExit(f"{pid}: " + "; ".join(probs))
        orig = json.load(open(os.path.join(plans, f), encoding="utf-8"))
        was = {b["id"]: b.get("facing") for b in orig.get("buildings", [])}
        s0 = copy.deepcopy(s)                             # the desks' changes undone, to check nothing else moved
        join(s0, fitted, undo=True)
        for b in s0.get("buildings", []): b["facing"] = was[b["id"]]; b.pop("fit", None); b.pop("walls", None); b.pop("bed_fire_gap", None)
        s0["exits"] = [e for e in s0.get("exits", []) if "added" not in e]
        full_notes(s0, notes, undo=True)
        link_inside(s0, inside, undo=True)
        back = SP.to_blueprint(s0)                        # only the blueprint's own keys come back
        back["exits"] = [{k: v for k, v in e.items() if k not in ("arrive", "off_map")} for e in back.get("exits", []) if "layer" not in e]
        if not back["exits"] and "exits" not in json.load(open(os.path.join(plans, f), encoding="utf-8")): back.pop("exits")
        if back != json.load(open(os.path.join(plans, f), encoding="utf-8")): raise SystemExit(f"{pid}: the plan does not come back whole")
        if s.get("on") and s.get("building") and not s.get("hand_drawn"):   # B8296: drawn at its building's size
            host = built[s["on"]]
            s, faults = RD.redraw(s, host, next(b for b in host["buildings"] if b["id"] == s["building"]))
            built[pid] = s
            redraw_faults += [{"plan": pid, "kind": k, "what": w} for k, w in faults]
    # B8297: the Inside Plan Redraw desk's picks, once every plan has passed its round trip
    for pid in desk["nudge"]:
        moved, stuck = RD.nudge(built[pid])
        if stuck: raise SystemExit(f"{pid}: no free spot in its room for {', '.join(stuck)}")
    for pid, ids in desk.get("drop", {}).items():   # B8298: parts the owner chose to leave off the map
        s = built[pid]
        gone = [r for r in s["rooms"] if r["id"] in ids]
        if len(gone) != len(ids): raise SystemExit(f"{pid}: drop names a room the plan does not have")
        s["rooms"] = [r for r in s["rooms"] if r["id"] not in ids]
        s["redrawn"]["dropped"] = [r.get("label", r["id"]) for r in gone]
    for pid in desk["move_out"]:
        s = built[pid]; host = built[s["on"]]
        try: RD.move_out(s, host, next(b for b in host["buildings"] if b["id"] == s["building"]), wet=pid in desk.get("wet", []))
        except ValueError as e: redraw_left.append(str(e))     # stays on the inside plan, listed for the owner
    for pid, side in desk.get("squeeze", {}).items():   # B8298: a narrow yard along one side of the building
        s = built[pid]; host = built[s["on"]]
        RD.squeeze(s, host, next(b for b in host["buildings"] if b["id"] == s["building"]), side)
    for pid in desk["nudge"] + desk["move_out"] + list(desk.get("squeeze", {})):
        probs = SP.check(built[pid], all_types) + SP.check(built[built[pid]["on"]], all_types)
        if probs: raise SystemExit(f"{pid}: " + "; ".join(probs))
    for pid, s in built.items():
        f = pid + ".json"
        layered += sum(1 for e in s.get("exits", []) if "layer" in e)
        dst = os.path.join(OUT, f)
        text = json.dumps(s, indent=1, ensure_ascii=False) + "\n"
        if only_check:
            if not os.path.exists(dst) or open(dst, encoding="utf-8").read() != text: diff.append(pid)
        else:
            open(dst, "w", encoding="utf-8").write(text)
        n += 1
    text = json.dumps({"step": "B8296", "faults": redraw_faults, "left": redraw_left}, indent=1, ensure_ascii=False) + "\n"
    dst = os.path.join(OUT, "redraw-faults.json")
    if only_check:
        if not os.path.exists(dst) or open(dst, encoding="utf-8").read() != text: diff.append("redraw-faults.json")
    else: open(dst, "w", encoding="utf-8").write(text)
    for name in ("inventory.json", "catalogue.json"):
        src, dst = os.path.join(BLUE, name), os.path.join(OUT, name)
        if only_check:
            if not os.path.exists(dst) or sha(src) != sha(dst): diff.append(name)
        else:
            open(dst, "wb").write(open(src, "rb").read())
    if diff: raise SystemExit(f"differs from a fresh run: {', '.join(diff)}")
    print(f"{n} plans{' checked' if only_check else ' written'}, {layered} Umbra exits recovered, "
          f"{sum(1 for s in built.values() for e in s.get('exits', []) if e.get('arrive'))} exits paired, {len(left)} left for the desk")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
