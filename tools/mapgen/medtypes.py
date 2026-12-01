"""Five building kinds the Rothenstein maps need that the map generator lacked for 1197 (B8250).

Picked on the Map Building Types desk (1 Dec 2026): a water mill, a barracks, a castle kitchen, a wellhouse and a
ruin. Each has its own rooms and furnishing, drawn in the same shape as firstgroup.TYPES; footprints in squares
(1.5 m), front to the south. The art packs have no millstone or well, so the mill's grinding floor holds its grain
sacks and the wellhouse its buckets, rope and trough until those objects are drawn.
"""
import buildings as B
import firstgroup as FG

RACK, BUCKET, ROPE = "Weapon_Rack_Metal_Gray_A1_1x2.webp", "Bucket_Wood_Ashen_A_1x1.webp", "Rope_01_A_1x1.webp"
TROUGH, BEAM = "Trough_Wood_Ashen_Water_A_2x1.webp", "Beam_Wood_Ashen_Broken_A_4x1.webp"
GRAIN = B.SACK

TYPES = {
    "watermill": FG.T("Water mill", "an undershot mill on a race, as on the Svratka and the Morava: the grinding floor over the wheel pit, the miller's room beside it",
        (1100, 1900), (9, 6), "Stone_A.png", "workplace", "workshop",
        [("Grinding floor", 0, 0, 6, 6, "planks"), ("Miller's room", 6, 0, 3, 6, "planks")],
        [("double", 3, 6, "h"), ("doorway", 6, 4.5, "v"), ("window", 1.5, 0, "h"), ("window", 4.5, 0, "h"), ("window", 9, 2, "v")],
        [((6, 0), (6, 6))],
        {"Grinding floor": [(GRAIN, "wall", 4, .75), (B.CRATE, "corner", 2), (B.BARREL, "wall", 1, .75)],
         "Miller's room": [(B.BED, "wall:E", 1), (B.CHEST, "beside:bed", 1), (B.STOOL, "corner", 1, .8)]},
        role="industry"),
    "barracks": FG.T("Barracks", "the soldiers' hall in a castle bailey: one long room of beds and a lock-up for arms",
        (1100, 1900), (10, 6), "Stone_A.png", "workplace", "armory",
        [("Bunk room", 0, 0, 6, 6, "planks"), ("Armoury", 6, 0, 4, 6, "stone")],
        [("door", 3, 6, "h"), ("door", 6, 4.5, "v"), ("window", 1.5, 0, "h"), ("window", 4.5, 0, "h"), ("window", 10, 2.5, "v")],
        [((6, 0), (6, 6))],
        {"Bunk room": [(B.BED, "wall", 4), (B.CHEST, "beside:bed", 2), (B.TABLE, "window", 1), (B.BENCH, "beside:table", 1)],
         "Armoury": [(RACK, "wall", 2), (B.CHEST, "corner", 1), (B.BARREL, "wall", 1, .75)]}),
    "castle-kitchen": FG.T("Castle kitchen", "a stone kitchen off the great hall, with its buttery for ale and stores",
        (1100, 1800), (8, 6), "Stone_A.png", "workplace", "workshop",
        [("Kitchen", 0, 0, 5, 6, "stone"), ("Buttery", 5, 0, 3, 6, "stone")],
        [("door", 2.5, 6, "h"), ("doorway", 5, 4.5, "v"), ("window", 2.5, 0, "h"), ("window", 8, 2.5, "v")],
        [((5, 0), (5, 6))],
        {"Kitchen": [(B.OVEN, "wall:N", 1), (B.PIT, "wall", 1), (B.WOOD, "hearth", 1), (B.TABLE, "window", 1), (B.BARREL, "wall", 1, .75)],
         "Buttery": [(B.BARREL, "wall", 3, .75), (GRAIN, "wall", 2, .75), (B.CRATE, "corner", 1)]}),
    "wellhouse": FG.T("Wellhouse", "a small stone house over a town well, its door to the street",
        (1100, 1900), (5, 5), "Stone_A.png", "workplace", "storage",
        [("Well room", 0, 0, 5, 5, "stone")],
        [("door", 2.5, 5, "h"), ("window", 0, 2.5, "v"), ("window", 5, 2.5, "v")],
        [],
        {"Well room": [(BUCKET, "wall", 2), (ROPE, "corner", 1), (TROUGH, "wall", 1)]}),
    "ruin": FG.T("Ruin", "a burned stone hall with its roof fallen in, as at a sacked manor",
        (1100, 2098), (10, 8), "Stone_A.png", "other", "storage",
        [("Ruined hall", 0, 0, 10, 8, "earth")],
        [("doorway", 5, 8, "h"), ("doorway", 0, 4, "v"), ("window", 2.5, 0, "h"), ("window", 7.5, 0, "h")],
        [],
        {"Ruined hall": [(BEAM, "wall", 2), (B.CRATE, "corner", 1)]}),
}

for k, v in TYPES.items():
    v["era"] = "dark-ages"
    v["eras"] = list(B.MEDIEVAL) if v["built"][1] <= 1900 else B.MEDIEVAL[:2] + [e for e, _ in FG.E.ERA_STARTS]   # a ruin stands on
    B.TYPES[k] = v
