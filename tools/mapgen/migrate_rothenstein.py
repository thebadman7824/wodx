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


def migrate(pid, bp_path, scenes, inv, types, book, check):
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
    s["migrated"] = {"step": "B8260", "from": f"tools/blueprint/plans/rothenstein/{pid}.json", "sha256": sha(bp_path)}
    return s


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
    inv = {m["id"]: m for m in json.load(open(os.path.join(BLUE, "inventory.json"), encoding="utf-8"))["maps"]}
    plans = os.path.join(BLUE, "plans", "rothenstein")
    all_types = SP._types()
    n, layered, diff, built = 0, 0, [], {}
    for f in sorted(os.listdir(plans)):
        if not f.endswith(".json"): continue
        pid = f[:-5]
        built[pid] = migrate(pid, os.path.join(plans, f), scenes, inv, types, book, check)
    left = SL.pair_exits(built)                        # B8263: where every exit lands
    for pid, s in built.items():
        f = pid + ".json"
        probs = SP.check(s, all_types)
        if probs: raise SystemExit(f"{pid}: " + "; ".join(probs))
        back = SP.to_blueprint(s)                         # only the blueprint's own keys come back
        back["exits"] = [{k: v for k, v in e.items() if k not in ("arrive", "off_map")} for e in back.get("exits", []) if "layer" not in e]
        if not back["exits"] and "exits" not in json.load(open(os.path.join(plans, f), encoding="utf-8")): back.pop("exits")
        if back != json.load(open(os.path.join(plans, f), encoding="utf-8")): raise SystemExit(f"{pid}: the plan does not come back whole")
        layered += sum(1 for e in s.get("exits", []) if "layer" in e)
        dst = os.path.join(OUT, f)
        text = json.dumps(s, indent=1, ensure_ascii=False) + "\n"
        if only_check:
            if not os.path.exists(dst) or open(dst, encoding="utf-8").read() != text: diff.append(pid)
        else:
            open(dst, "w", encoding="utf-8").write(text)
        n += 1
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
