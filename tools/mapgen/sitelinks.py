"""Ways between site plans: which arrival each exit lands on (plan step 8, B8263).

An exit on map A that leads to map B names the arrival it lands on in B ("arrive"), so Foundry's import can link the
two without leaning on a naming habit. The old scenes used two habits, and this reads both, by rule, never by guess:
  1. a road or path "to-B" lands on B's arrival "from-A" (or "from-<A's old id>", for the one map renamed, B8221);
  2. a stair "stair-<stem>-..." lands at B's stair back to A, on the arrival named as that stair without "stair-";
     the stairs between two maps pair by stem ("inn", "graff") when one of each; where a building has two (the inn's)
     or the stems differ (the keep's "donjon" and "keep"), the stair whose nearest note says "down" pairs with the
     one whose note says "up", and the last one left pairs with the last one left;
  3. a way across one map (the ferry) lands on the one arrival on that map sharing a word with it ("cross-south" and
     "south-bank").
An exit on an Umbra layer lands where its material twin does, on the same layer. An exit to a map that is not a site
plan is marked off_map. Anything else is left without "arrive" and listed, for a person to settle.
"""
import math, re

ALIAS = {"lt-keeproad": "keep-road"}          # B8221: the one id corrected when the plans were frozen
NEAR = 2.5                                    # squares from an exit's middle within which a note speaks for it


def _mid(r):
    return r[0] + r[2] / 2, r[1] + r[3] / 2


def _direction(plan, e):
    """'up' or 'down' when the note nearest the exit, within NEAR squares, says one of them; else None."""
    x, y = _mid(e["rect"])
    best = None
    for n in plan.get("labels", []):
        d = math.hypot(n["x"] - x, n["y"] - y)
        if d <= NEAR and (best is None or d < best[0]): best = (d, n.get("text", ""))
    if not best: return None
    w = set(re.findall(r"[a-z]+", best[1].lower()))
    return "up" if "up" in w and "down" not in w else "down" if "down" in w and "up" not in w else None


def _beside(plan, ex):
    """Where a stair's users arrive: the arrival named as the stair without "stair-" (the old scenes' habit), else the
    arrival on the same map and layer nearest the stair, within NEAR squares."""
    own = ex["name"][len("stair-"):]
    if any(a["kind"] == "arrive" and a["name"] == own and a.get("layer") == ex.get("layer") for a in plan.get("exits", [])): return own
    x, y = _mid(ex["rect"])
    c = [(math.hypot(*(a - b for a, b in zip(_mid(a_["rect"]), (x, y)))), a_["name"]) for a_ in plan.get("exits", [])
         if a_["kind"] == "arrive" and a_.get("layer") == ex.get("layer")]
    c = [v for v in sorted(c) if v[0] <= NEAR]
    return c[0][1] if c else None


def _stem(name):
    return name[len("stair-"):].split("-")[0]


def pair_exits(plans):
    """Set "arrive" (or "off_map") on every exit of every plan ({id: plan}); returns the exits left unpaired as
    (map, exit name, target, layer, why)."""
    left = []
    for pid, s in plans.items():
        for e in s.get("exits", []):
            e.pop("arrive", None); e.pop("off_map", None)
            if e["kind"] == "exit" and e.get("to") not in plans: e["off_map"] = True
    # rule 2 first: the stairs between two maps, paired by stem, then by the up and down their notes give, then the
    # last one left with the last one left
    groups = {}
    for pid, s in plans.items():
        for e in s.get("exits", []):
            if e["kind"] == "exit" and not e.get("layer") and not e.get("off_map") and e["name"].startswith("stair-"):
                groups.setdefault((pid, e["to"]), []).append(e)
    for (a, b), mine in groups.items():
        if a >= b and (b, a) in groups: continue      # each pair of maps once
        theirs = list(groups.get((b, a), []))
        m_left, pairs = list(mine), []
        for e in list(m_left):
            c = [t for t in theirs if _stem(t["name"]) == _stem(e["name"])]
            if len(c) == 1 and sum(_stem(x["name"]) == _stem(e["name"]) for x in m_left) == 1:
                pairs.append((e, c[0])); m_left.remove(e); theirs.remove(c[0])
        dm = {id(e): _direction(plans[a], e) for e in m_left}; dt = {id(t): _direction(plans[b], t) for t in theirs}
        for e in list(m_left):
            if dm[id(e)] is None: continue
            want = "up" if dm[id(e)] == "down" else "down"
            same = [t for t in theirs if _stem(t["name"]) == _stem(e["name"])] or theirs
            c = [t for t in same if dt[id(t)] == want]
            if len(c) == 1: pairs.append((e, c[0])); m_left.remove(e); theirs.remove(c[0])
        if len(m_left) == len(theirs) == 1: pairs.append((m_left[0], theirs[0]))
        for e, t in pairs:
            ea, ta = _beside(plans[b], t), _beside(plans[a], e)
            if ea: e["arrive"] = ea
            if ta: t["arrive"] = ta
    for pid, s in plans.items():
        olds = [k for k, v in ALIAS.items() if v == pid]
        for e in s.get("exits", []):
            if e["kind"] != "exit" or e.get("layer") or e.get("off_map") or e.get("arrive"): continue
            arr = [x["name"] for x in plans[e["to"]].get("exits", []) if x["kind"] == "arrive" and not x.get("layer")]
            hit = next((c for c in [f"from-{pid}"] + [f"from-{o}" for o in olds] if c in arr), None)
            if not hit and e["to"] == pid and not e["name"].startswith("stair-"):
                words = set(e["name"].split("-")) - {"to", "from", "cross"}
                c = [a for a in arr if words & set(a.split("-"))]
                if len(c) == 1: hit = c[0]
            if hit: e["arrive"] = hit
    for pid, s in plans.items():                   # Umbra exits follow their material twins
        twin = {(e["kind"], e["name"]): e for e in s.get("exits", []) if not e.get("layer")}
        for e in s.get("exits", []):
            if not e.get("layer") or e["kind"] != "exit" or e.get("off_map"): continue
            t = twin.get(("exit", e["name"]))
            if t and t.get("arrive") and any(x["kind"] == "arrive" and x["name"] == t["arrive"] and x.get("layer") == e["layer"]
                                             for x in plans[e["to"]].get("exits", [])):
                e["arrive"] = t["arrive"]
    for pid, s in sorted(plans.items()):
        for e in s.get("exits", []):
            if e["kind"] == "exit" and not e.get("off_map") and not e.get("arrive"):
                left.append((pid, e["name"], e["to"], e.get("layer"), "no arrival on the target fits a rule"))
    return left


def returns(plans):
    """Exits whose target has no way back to the map they come from: (map, exit, target, layer)."""
    out = []
    for pid, s in sorted(plans.items()):
        for e in s.get("exits", []):
            if e["kind"] != "exit" or e.get("off_map"): continue
            back = any(x["kind"] == "exit" and x.get("to") == pid and x.get("layer") == e.get("layer")
                       for x in plans[e["to"]].get("exits", []))
            if not back: out.append((pid, e["name"], e["to"], e.get("layer")))
    return out
