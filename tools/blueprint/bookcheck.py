"""Book check: what the Book 1 omnibus names for each map, and whether the map's plan has it (plan step 4, B8220).

    python3 bookcheck.py OMNIBUS.md OUT.json

For each map with a place in the omnibus's "Places in full" section, every part the book lists there (the bold
place, its italic parts and its bullet points) is looked up in the plan: in building and room names, labels and map
notes. Each part's key words (four letters or more, not common words) are matched as whole words; a part is "found"
when a key word that names a particular thing is in the plan, "weak" when only a generic word matches (room, hall,
tower...), else "missing"; the matching words are reported so a person can judge it. Every named
building and room in a plan is looked up the other way: is its key word anywhere in the omnibus?
Matches are by word only and are a list for review, never a verdict. The output holds only short part names and key
words, no running text from the omnibus.
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PLANS = os.path.join(HERE, "plans", "rothenstein")

# map id -> (bold place heading in "Places in full", italic part or bullet to narrow it to, or None for the whole place)
PLACE = {
    "lt-market": ("Rothenstein and the Lower Town", ("Market Square", "The tavern")),
    "lt-market-floors": ("Rothenstein and the Lower Town", ("The tavern",)),
    "lt-crafts": ("Rothenstein and the Lower Town", ("Craftsmen's Lane",)),
    "lt-westgate": ("Rothenstein and the Lower Town", ("The West Gate and the Common",)),
    "keep-bailey": ("Kranzfels", None), "keep-ward": ("Kranzfels", None), "keep-floors": ("Kranzfels", None),
    "ferry": ("The Toll-post and Ivo's Ferry", None),
    "silver-adit": ("The Silver Adit", None), "minecamp": ("The Silver Adit", None),
    "east-road": ("The red hill", ("The Ashfield",)), "red-field": ("The red hill", ("The dark field",)),
    "old-grove": ("The red hill", ("The Old Grove",)), "forest-road": ("The red hill", ("The Forest Road",)),
    "dolany": ("Dolany", None), "burnt-farm": ("Dolany", ("the burnt farm",)),
    "ford": ("Wenzel's Mill at the Ford, and the Lower Mill", None), "lower-mill": ("Wenzel's Mill at the Ford, and the Lower Mill", None),
    "high-woods": ("The high woods and the high fold", None), "high-fold": ("The high woods and the high fold", None),
    "mountain-trail": ("The Ridge Road (Mountain Trail)", None), "radek-hollow": ("The Ridge Road (Mountain Trail)", None),
    "altenhof": ("Altenhof", None), "far-shrine": ("The first field and the far shrine", None), "high-pass": ("The High Pass", None),
}
STOP = set("""about above after again against along also among another around away back been before behind being below
between both came come could does down each even every from have here into just know made make many more most much must
near never only other over same since some still such than that their them then there these they this those through
under until upon very were what when where which while whom with within without would your first last half night
holds named there's it's where's place places part parts lies stands kept keep""".split())
# words that name a kind of space, not a particular one: a match on these alone is "weak", for a person to judge
GENERIC = set("""room rooms hall house houses tower towers cellar cellars great small little old new road field fields
wall walls gate door floor yard well hill wood woods open long""".split())


def words(s):
    return {w for w in re.findall(r"[a-zà-ž']{4,}", s.lower().replace("’", "'")) if w not in STOP}


def key(s):
    return {w[:-2] if w.endswith("'s") else w for w in words(s)} - STOP


def places(md):
    """Places in full: {bold heading: [(kind, text)]}, kind 'lead', 'part' (italic) or 'item' (bullet)."""
    sec = md.split("## Places in full", 1)[1].split("\n## ", 1)[0]
    out, cur = {}, None
    for line in sec.splitlines():
        m = re.match(r"\*\*(.+?)\.?\*\*", line)
        if m:
            cur = m.group(1).rstrip("."); out[cur] = [("lead", cur)]; continue
        if cur is None: continue
        m = re.match(r"\s*- \*(.+?)\*", line)
        if m: out[cur].append(("part", m.group(1))); continue
        m = re.match(r"(\s*)- (.+)", line)
        if m: out[cur].append(("item" if not m.group(1) else "sub", re.split(r"[;,.(]", m.group(2))[0].strip()))
    return out


def plan_text(p):
    bits = [p.get("name", "")]
    for k in ("buildings", "rooms"):
        bits += [f"{b.get('label', '')} {b.get('id', '')} {b.get('use', '')}" for b in p.get(k, [])]
    bits += [l.get("text", "") for l in p.get("labels", [])] + [e.get("name", "") for e in p.get("exits", [])]
    return " ".join(bits).lower().replace("-", " ")


def main():
    md, out = open(sys.argv[1], encoding="utf-8").read(), sys.argv[2]
    book = places(md)
    bookwords = key(md)
    plans = {f[:-5]: json.load(open(os.path.join(PLANS, f), encoding="utf-8")) for f in sorted(os.listdir(PLANS)) if f.endswith(".json")}
    rep = {"format": "wodx-bookcheck", "version": 1, "omnibus": os.path.basename(sys.argv[1]), "maps": {}}
    for pid, p in plans.items():
        txt = set(re.findall(r"[a-zà-ž']{4,}", plan_text(p)))
        r = {"name": p.get("name"), "place": None, "book_parts": [], "plan_names": []}
        if pid in PLACE:
            head, narrow = PLACE[pid]
            if head not in book: raise SystemExit(f"{pid}: no place {head!r} in the omnibus")
            r["place"] = head
            rows, keep = book[head], narrow is None
            for kind, t in rows:
                if narrow is not None and kind == "part": keep = t in narrow
                if narrow is not None and kind == "item" and any(n == t for n in narrow): keep = True
                if not keep and kind != "lead": continue
                ks = sorted(key(t)); hit = sorted(k for k in ks if k in txt or k.rstrip("s") in txt)
                state = "found" if set(hit) - GENERIC else "weak" if hit else "missing"
                r["book_parts"].append({"part": t, "kind": kind, "keys": ks, "matched": hit, "state": state})
        for k in ("buildings", "rooms"):
            for b in p.get(k, []):
                lab = b.get("label") or ""
                if not lab: continue
                ks = sorted(key(lab)); hit = sorted(w for w in ks if w in bookwords or w.rstrip("s") in bookwords)
                state = "named" if set(hit) - GENERIC else "weak" if hit else "not in book"
                r["plan_names"].append({"what": k[:-1], "id": b.get("id"), "label": lab, "use": b.get("use", ""), "keys": ks, "matched": hit, "state": state})
        rep["maps"][pid] = r
    json.dump(rep, open(out, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    st = [b["state"] for r in rep["maps"].values() for b in r["book_parts"]]
    miss = f"{st.count('missing')} missing, {st.count('weak')} weak, {st.count('found')} found"
    pn = [b["state"] for r in rep["maps"].values() for b in r["plan_names"]]
    notin = f"{pn.count('not in book')} not in book, {pn.count('weak')} weak, {pn.count('named')} named"
    print(f"{len(rep['maps'])} maps, {sum(1 for r in rep['maps'].values() if r['place'])} with a book place; "
          f"book parts: {miss}; plan names: {notin}")


if __name__ == "__main__":
    main()
