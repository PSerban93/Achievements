# Controller button icons

Controller images from [Kenney Input Prompts](https://kenney.nl/assets/input-prompts), version 1.5A. The upstream license is included in LICENSE.txt. The selected upstream filenames are recorded in sources.json.

- Xbox: `Xbox Series/Vector/xbox_button_color_{a,b,x,y}_outline.svg`.
- PlayStation: `PlayStation Series/Vector/playstation_button_color_{cross,circle,square,triangle}_outline.svg`.
- Additional prompts cover D-pad, left/right stick movement and presses, bumpers/triggers, touchpad, View/Share, Menu/Options, Select/Start and Guide.
- The PS home button reuses the PlayStation logo already bundled from Simple Icons. Its source revision and CC0 license are documented in ../platforms/README.md and ../platforms/LICENSE.md.
- Downloaded archive SHA-256: `ac2fcf599080b0f3ba2d174c9474db6df1a0e96ff0662580e2da79a122ab78a1`.

Kenney paths and colors are unchanged. Their SVG roots use `viewBox="8 8 48 48"` to remove the same transparent padding. The PS home logo retains its original 24-unit viewBox and uses white fill, matching the monochrome prompts. Each prompt includes its own outline and symbol, so they resize together without CSS borders, fonts or per-symbol offsets. Monochrome prompts are darkened in light, Metro and Aero themes. Only the selected icons are bundled; no runtime download or extra font is needed.

The shared renderer and stylesheet handle Documentation, Dashboard, on-screen keyboard and overlay hints. The overlay uses a compact 20px icon size. Translation keys move to aria-label/title attributes before the original text is replaced, preserving the image across language changes. Stick movement (LS/RS) remains distinct from stick presses (L3/R3); combined hints retain each input and their separator. Saved overlay bindings render both Xbox and PlayStation equivalents without changing the binding data.

These are third-party input prompts, not manufacturer-supplied artwork. Product names and marks belong to their respective owners; inclusion does not imply endorsement.
