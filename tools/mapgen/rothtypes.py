"""Building types made for one chronicle's own buildings, kept out of every generator's choice (B8274).

These are not added to buildings.TYPES, so no town, castle or settlement generator ever picks them; only the site
plans of their chronicle name them, and siteplan and fit read them from here.

halvard-tower: Halvard's Tower in Kranzfels' outer bailey (Rothenstein chronicle). Ben, 1 Dec 2026, on the Fitted
Buildings desk: "a special building type ... It should maintain being a smaller keep." It keeps the keep's rooms on a
6 x 6 square plan (9 m): the great chamber over the full width, the stair and guard with the door, and the undercroft
store; the solar has no room at this size. Upper floors come from the floors tool, as for every building.

rothenstein-church: the church in Rothenstein's Church Close (lt-church). Ben, 1 Dec 2026, in the maps thread: "build
everything into a single, Rothenstein only building type." The four buildings the old blueprint drew there (the bell
tower b01, the nave b08, the chancel b06 and the porch b05, each marked "home") are one building of this type. Its
plan is the walls the plan already draws, measured from their origin at (11.6, 8): the tower against the nave's west
wall, the chancel through a wide open arch at the east end, and the porch on the south wall with an open way in and a
door into the nave. The windows are the ones the plan draws; the two in the wall the tower now stands against are
left out. Benches stand along the nave walls (no pews: the setting starts in 1197); the Lady Chapel altar stands in
the nave's south-east corner, where the plan's note puts it, and the high altar in the middle of the chancel's east wall. The
font, the tower ladder and the sanctuary lamp have no piece among the ones the map code names; the plan's notes and
its red light stay for them. The outline is not a box, so it carries "outline" and "parts" as the wings in
buildings.variant do.
"""
import buildings as B
import ddsite

KEEP = ddsite.CASTLE["keep"]
_F = KEEP["furnish"]
_CH = B.TYPES["chapel"]
ALTAR, CANDLE, BENCH = "Altar_Stone_01_A_2x1.webp", "Candle_Colorable_A_1x1.png", "Bench_Wood_Ashen_A1_2x1.webp"

TYPES = {
    "halvard-tower": {
        "label": "Halvard's Tower", "chronicle": "rothenstein", "size": (6, 6), "wall": KEEP["wall"], "place": "castle",
        "fill": "home", "eras": list(KEEP["eras"]),
        "rooms": [("Great chamber", 0, 0, 6, 3, "planks"), ("Stair and guard", 0, 3, 3.5, 3, "stone"),
                  ("Undercroft store", 3.5, 3, 2.5, 3, "stone")],
        "openings": [("door", 2.5, 6, "h"), ("doorway", 2.5, 3, "h"), ("door", 3.5, 4.5, "v"),
                     ("window", 3, 0, "h"), ("window", 0, 1.5, "v"), ("window", 6, 1.5, "v")],
        "partitions": [((0, 3), (6, 3)), ((3.5, 3), (3.5, 6))],
        "furnish": {"Great chamber": list(_F["Great chamber"]), "Stair and guard": list(_F["Stair and guard"]),
                    "Undercroft store": [("Barrel_Wood_Ashen_A_1x1.webp", "wall", 2, .8), ("Sack_Brown_E_Grains_1x1.webp", "wall", 1, .8)]},
    },
    "rothenstein-church": {
        "label": "Church", "chronicle": "rothenstein", "size": (29.4, 14.6), "wall": _CH["wall"], "place": "church",
        "fill": "church", "eras": list(_CH["eras"]),
        "outline": [(4.4, 0), (22.4, 0), (22.4, 2), (29.4, 2), (29.4, 10), (22.4, 10), (22.4, 12), (13.6, 12),
                    (13.6, 14.6), (10, 14.6), (10, 12), (4.4, 12), (4.4, 9.4), (0, 9.4), (0, 2.6), (4.4, 2.6)],
        "parts": [(4.4, 0, 18, 12), (0, 2.6, 4.4, 6.8), (22.4, 2, 7, 8), (10, 12, 3.6, 2.6)],
        "rooms": [("Bell tower", 0, 2.6, 4.4, 6.8, "stone"), ("Nave", 4.4, 0, 18, 12, "stone"),
                  ("Chancel", 22.4, 2, 7, 8, "stone"), ("Porch", 10, 12, 3.6, 2.6, "stone")],
        "openings": [("door", 0, 6, "v"), ("door", 4.4, 6, "v"), ("door", 19.4, 0, "h"), ("door", 11.8, 12, "h"),
                     ("doorway", 11.8, 14.6, "h"),
                     ("window", 7.85, 0, "h"), ("window", 11.55, 0, "h"), ("window", 15.25, 0, "h"),
                     ("window", 7.85, 12, "h"), ("window", 15.25, 12, "h"), ("window", 18.95, 12, "h"),
                     ("window", 25.9, 2, "h"), ("window", 25.9, 10, "h"), ("window", 29.4, 6, "v")],
        # the tower stands against the nave's west wall; the chancel arch leaves only short ends of the nave's east
        # wall (the plan's own walls run 0.5 squares in from each corner); the porch's back wall is the nave's south wall
        "partitions": [((4.4, 2.6), (4.4, 9.4)), ((22.4, 2), (22.4, 2.5)), ((22.4, 9.5), (22.4, 10)), ((10, 12), (13.6, 12))],
        "furnish": {
            "Bell tower": [("Rope_01_A_1x1.webp", "at:1.75:3", 1, .7), (BENCH, "wall", 1)],
            "Nave": [(ALTAR, "at:15.25:10.5", 1), (CANDLE, "beside:altar", 2, .5), (BENCH, "wall:N", 3), (BENCH, "wall:S", 2)],
            "Chancel": [(ALTAR, "at:5.75:3:1", 1), (CANDLE, "beside:altar", 2, .5), (B.CHEST, "corner", 1, .9)],
            "Porch": [(BENCH, "wall:W", 1)],
        },
    },
}
