"""The cross-map checker for a folder of site plans (plan v2.1 step 10, B8292).

siteplan.check() looks at one plan at a time. This looks across all of them, the way a table would find the faults:

  format       a plan that breaks the site plan format (siteplan.check, with the known building types)
  lands        an exit to another plan with no arrival named on it ("arrive"), or an exit to a plan that is not in
               the folder without "off_map" (sitelinks.pair_exits sets both, B8263)
  way back     an exit whose target has no exit back on the same layer (sitelinks.returns)
  units        a plan whose squares are not 1.5 m; a travel map (tier 4, "kind": "travel") is drawn to its own scale
  untyped      a street building with no building type, or an inside plan with neither a type nor "hand_drawn"
  record       a plan with no migration record, or whose blueprint has changed since it was migrated (while
               tools/blueprint is still there to compare with)
  inside       an inside plan ("on" another plan) larger than the street building it is the inside of, when that
               building is named ("building"); or an inside plan that names no building (the Map Building Footprints
               desk, 1 Dec 2026: an inside plan is drawn at its street building's size, one copy of each room)

Run: python3 sitecheck.py [SITES_DIR]   (default sites/rothenstein). Prints one line per fault and a count; exit code 1
when any fault is found.
"""
import hashlib, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SQUARE_M = 1.5


def load(folder):
    plans = {}
    for f in sorted(os.listdir(folder)):
        if not f.endswith(".json"): continue
        s = json.load(open(os.path.join(folder, f), encoding="utf-8"))
        if isinstance(s, dict) and s.get("format") == "wodx-site": plans[s["id"]] = s
    return plans


def faults(plans, repo=None):
    """[(kind, plan id, what)] for a set of site plans ({id: plan}), sorted."""
    sys.path.insert(0, HERE)
    import copy
    import siteplan as SP, sitelinks as SL
    types = SP._types()
    out = []
    for pid, s in plans.items():
        out += [("format", pid, p) for p in SP.check(s, types)]
        travel = s.get("tier") == 4 and s.get("kind") == "travel"
        if not travel and s.get("square_m") != SQUARE_M: out.append(("units", pid, f"squares of {s.get('square_m')} m, not {SQUARE_M}"))
        for b in s.get("buildings", []):
            if not b.get("type"): out.append(("untyped", pid, f"building {b['id']} has no type"))
        if s.get("on") and not (s.get("type") or s.get("hand_drawn")): out.append(("untyped", pid, "inside plan with no type"))
        m = s.get("migrated")
        if not m: out.append(("record", pid, "no migration record"))
        elif repo and os.path.exists(os.path.join(repo, m["from"])):
            if hashlib.sha256(open(os.path.join(repo, m["from"]), "rb").read()).hexdigest() != m["sha256"]:
                out.append(("record", pid, f"{m['from']} changed since it was migrated"))
        if s.get("on") and not s.get("hand_drawn"):
            host = plans.get(s["on"])
            b = next((x for x in (host or {}).get("buildings", []) if x["id"] == s.get("building")), None)
            if b is None: out.append(("inside", pid, f"names no building on {s['on']}"))
            elif s["cells"][0] * s["cells"][1] > b["rect"][2] * b["rect"][3] + 1e-6:
                out.append(("inside", pid, f"{s['cells'][0]} x {s['cells'][1]} squares, larger than {s['on']} {b['id']}"))
    linked = copy.deepcopy(plans)                          # pair on a copy: the check never writes
    SL.pair_exits(linked)
    for pid, s in linked.items():
        for e in s.get("exits", []):
            if e["kind"] != "exit": continue
            if e.get("to") in plans and not e.get("arrive"): out.append(("lands", pid, f"exit {e['name']} to {e['to']} lands nowhere"))
            if e.get("to") not in plans and not e.get("off_map"): out.append(("lands", pid, f"exit {e['name']} to {e['to']}: no such plan"))
    out += [("way back", pid, f"exit {name} to {to}{' on ' + layer if layer else ''} has no way back") for pid, name, to, layer in SL.returns(linked)]
    return sorted(out)


def main(argv):
    folder = argv[0] if argv else os.path.join(HERE, "sites", "rothenstein")
    found = faults(load(folder), repo=os.path.normpath(os.path.join(HERE, "..", "..")))
    for kind, pid, what in found: print(f"{kind:9} {pid}: {what}")
    print(f"{len(found)} fault(s) in {len(load(folder))} plans")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
