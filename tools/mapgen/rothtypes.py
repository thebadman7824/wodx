"""Building types made for one chronicle's own buildings, kept out of every generator's choice (B8274).

These are not added to buildings.TYPES, so no town, castle or settlement generator ever picks them; only the site
plans of their chronicle name them, and siteplan and fit read them from here.

halvard-tower: Halvard's Tower in Kranzfels' outer bailey (Rothenstein chronicle). Ben, 1 Dec 2026, on the Fitted
Buildings desk: "a special building type ... It should maintain being a smaller keep." It keeps the keep's rooms on a
6 x 6 square plan (9 m): the great chamber over the full width, the stair and guard with the door, and the undercroft
store; the solar has no room at this size. Upper floors come from the floors tool, as for every building.
"""
import ddsite

KEEP = ddsite.CASTLE["keep"]
_F = KEEP["furnish"]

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
}
