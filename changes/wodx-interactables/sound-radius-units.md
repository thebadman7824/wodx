---
bump: patch
effect: a lock, door or trap sound now carries only as far as its yards say, measured in the scene's own units
visible: a forced door or a sprung trap is heard by tokens within its stated range and no longer from across the map
---
Interactable sounds: pass playAtPosition its radius in scene distance units, not pixels. Before, the sound carried about grid size divided by grid distance times too far (20 times on a 100 px, 5 ft grid).
