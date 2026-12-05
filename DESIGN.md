# Triode website design

Patch Circuit is Triode’s website identity. Triode lets Hydra-style signals and JSX scenes run on a shared stage. Show the result first and give visitors a direct path from a sketch to its source, documentation, and editable Playground preset.

## Approved references

The interactive prototype uses light styling for its System state. The live site reads the visitor’s system preference.

- [Phase 1 gallery and Playground](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=190-719)
- [Website walkthrough](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=147-1226)
- [Light desktop start](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-151) and [light mobile start](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-643)
- [Brand and web styles](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=135-21), [selected marks](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=120-21), and [native favicon sizes](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=130-21)
- [Light and dark comparison](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=151-118)
- [Desktop empty search](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-457) and [desktop failed cue](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-579)
- [Mobile empty search](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-892), [mobile failed cue](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-964), and [mobile Preview](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-806)

## Foundations

| Role | Light | Dark |
| --- | --- | --- |
| Page | `#F6F5EE` | `#151B19` |
| Surface | `#FFFEF8` | `#242E28` |
| Text | `#202823` | `#E8F4E8` |
| Secondary text | `#526158` | `#B7C7BA` |
| Divider | `#CFD8CE` | `#3C4B42` |
| Control outline | `#78877A` | `#3C4B42` |
| Track and subdued fill | `#DFE8DD` | `#3C4B42` |
| Primary action fill | `#C8FF55` | `#C8FF55` |
| Primary action text | `#202823` | `#202823` |
| Link and selected control | `#345522` | `#C8FF55` |
| Feedback | `#984029` | `#FBA97A` |
| Stage | `#070A08` | `#070A08` |

Space Grotesk is the wordmark and display face. Atkinson Hyperlegible is the body and control face. IBM Plex Mono is for code and compact technical metadata. The fonts are served locally with their SIL Open Font Licenses. System fonts cover glyphs outside the supplied Latin subset. [Atkinson Hyperlegible license](site/static/fonts/OFL-Atkinson-Hyperlegible.txt) · [Space Grotesk license](site/static/fonts/OFL-Space-Grotesk.txt) · [IBM Plex Mono license](site/static/fonts/OFL-IBM-Plex-Mono.txt)

Use the solid Front for the header lockup and favicon. The header mask draws the approved Front outline in the current text color. The Front wireframe is secondary, including the source attribution footer. Use the approved native 16 and 32 pixel Front exports for light browser chrome. The dark favicon siblings use the same alpha and geometry with light ink so the icon follows browser chrome independently of the page theme. [Brand assets](site/static/brand/)

The shell contains one primary navigation row on desktop, with the theme controls aligned to the end. On a narrow viewport, theme controls sit below the brand and navigation. The shared content width is 1280 px at 1440 px, and the 390 px design uses 20 px on either side. Use visible focus, native buttons, and labeled controls. Interactive hit targets expand on mobile when the prototype’s shorthand makes them too small. The stage stays dark in every theme.

## Theme behavior

System is the default and follows subsequent operating system preference changes. Light and Dark override System. The browser remembers the choice across reloads, routes, and version roots on the same origin. Theme selection updates the page in place so the current search, selected example, URL, and Playground session stay active. When storage is unavailable, the controls still work for the current page. Pages without scripting use the operating system preference.

## Implementation decisions

- The homepage gallery shows stills captured from Triode output. A maintained card opens its editable Playground preset. An archive-only card opens a viewer with a captured frame and the pinned original. A failed preview keeps the frame and offers Retry. Reduced motion starts on the frame and offers Play.
- A card opens in the current tab and supports the browser’s native new-tab action. The Gallery link returns to the current browse filters. A dirty editor asks before replacing its preset and keeps the previous draft available through its history. A failed cue retains the last published output.
- The Playground provides every existing runtime control and shortcut alongside the approved visual hierarchy. The Docs/API surfaces retain actual pages, anchors, and content. Prototype shortcuts and simplified copy are reconciled with those published contracts.
- The original demo URLs continue to resolve to the pinned runnable archive. The archive is a historical artifact with its own UI, separate from the maintained themed site.

[Redesign roadmap](docs/archive/site-redesign-roadmap.md)
