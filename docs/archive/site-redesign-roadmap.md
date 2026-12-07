# Triode brand and website redesign roadmap

Archived after the implementation merged in [Triode PR #6](https://github.com/kasparsj/triode/pull/6).

Status **Patch Circuit walkthrough and theme direction approved. Built site ready for preview review.** · 2026-11-30

Design and rebuild the Triode site around Patch Circuit and the selected Front and Front wireframe marks. Carry the identity across light and dark themes. Make it easy to see what Triode can do, find a relevant example, and turn it into a working sketch in the Playground.

The working audience is creative coders exploring live visuals, including Hydra users trying 3D and developers looking for runnable code. Triode's defining capability is that Hydra-style shader chains and JSX scenes can run on the same stage and feed one another. Use real Triode output to show that capability throughout the redesign. Keep Triode as the working product name.

## What to take from Three.js

- **Home.** Give rendered work the visual priority and keep paths to examples and documentation easy to find. For Triode, show a curated set of its own sketches and give visitors a direct way to try one. [Three.js homepage](https://threejs.org/)
- **Examples.** Take the useful mechanics of a searchable, categorized library with thumbnails, a large viewer, shareable selections, and a source action. Adapt them into a Triode flow where users can also open the maintained sketch with editable code and parameters. Follow the approved Figma layout and mobile navigation. [Three.js examples](https://threejs.org/examples/) · [Examples browser source](https://github.com/mrdoob/three.js/blob/dev/examples/index.html)
- **Playground.** Design an original live-coding workspace around Triode's editor, stage, parameters, and Run behavior. Use the same identity across the site, with the brand quieter around the code and live output.

## Starting point

The previous home was documentation-led. The Examples area exposed the original demos through runnable archive copies, and the maintained JSX presets lived inside the Playground. The site generator owns the home, docs and example routes. Vite builds the Playground, and GitHub Pages publishes a versioned artifact. [Current home](https://triode.live/) · [Current examples](https://triode.live/examples/index.html) · [Site builder](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/scripts/site/build-site.mjs) · [Playground guide](../playground.md) · [Pages workflow](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/.github/workflows/pages.yml)

## 1. Brand exploration and mark selection

**Complete.** The Figma exploration started with ten directions and narrowed to **Patch Circuit** and two tetrahedron marks. **Front**, the primary mark, is a solid triangle above three rounded leads. **Front wireframe** uses the same silhouette and leads with all six tetrahedron edges visible. Use Front as the default header and favicon mark. Use the companion for secondary placements such as the source attribution footer. [Brand and web styles](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=135-21) · [Selected marks](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=120-21) · [Icon sizes](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=130-21)

The repository holds the dark monochrome exports in `site/static/brand/`. Both SVG masters use the same `164 × 176` viewBox. The four favicon PNGs have transparent backgrounds and were exported at native size. Their Figma source uses pixel alignment at 16 px and size-specific wireframe stroke weights.

| Mark            | SVG master                                                | 16 px PNG                                                      | 32 px PNG                                                      |
| --------------- | --------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| Front           | [SVG](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/static/brand/triode-front.svg)           | [16 px](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/static/brand/triode-front-16.png)           | [32 px](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/static/brand/triode-front-32.png)           |
| Front wireframe | [SVG](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/static/brand/triode-front-wireframe.svg) | [16 px](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/static/brand/triode-front-wireframe-16.png) | [32 px](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/static/brand/triode-front-wireframe-32.png) |

## 2. Prototype the site in Figma

**Approved.** The linked wireframes cover Home, the Examples library, the Textured Box viewer, Playground, and Docs Quickstart on desktop and mobile. The walkthrough follows Home → Examples → Textured Box → Open in Playground. The mobile Playground adds a linked Code and Preview view. Four captured Triode renders appear in the gallery. Search, filters, Run, and Copy Link are represented as controls for layout review. [Website wireframes](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=147-1226)

### Light and dark themes

The Figma comparison pairs dark and light versions of Examples, Quickstart, and Playground on desktop and mobile. The pairs use the same layouts and artwork, and render previews sit on a dark stage in both themes. Use Space Grotesk for the wordmark and display type, Atkinson Hyperlegible for body text, and IBM Plex Mono for code. Use light ink for Front on dark surfaces and charcoal ink on light surfaces. The core text, action, and control contrast pairs were checked for the light palette. [Light and dark comparison](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=151-118)

| Role                      | Dark      | Light     |
| ------------------------- | --------- | --------- |
| Page                      | `#151B19` | `#F6F5EE` |
| Surface                   | `#242E28` | `#FFFEF8` |
| Text                      | `#E8F4E8` | `#202823` |
| Primary action            | `#C8FF55` | `#C8FF55` |
| Link and selected control | `#C8FF55` | `#345522` |
| Feedback                  | `#FBA97A` | `#984029` |

The approved desktop and mobile walkthroughs cover the light Home and viewer as well as the library, Playground, and Docs. The site defaults to System and reads the operating system’s preference. Visitors can choose Light or Dark, and the choice persists across routes and reloads. [Desktop walkthrough](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-151) · [Mobile walkthrough](https://www.figma.com/design/SVEn0jRq2Pvn2knbE45fP1?node-id=155-643) · [Design decisions](../../DESIGN.md)

### Surface review

| Surface          | What the prototype should resolve                                                                                                                                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home             | Show a real Triode result in the first viewport. Give newcomers a path to the quickstart and returning users direct access to Examples and Playground.                                                                                                                                             |
| Examples library | Test a thumbnail gallery that leads into a viewer with browse and search still within reach. Group by what a sketch teaches, using the existing catalog to test labels such as feedback, textures, geometry, points and lines. Include an empty search state and mobile browse-to-view navigation. |
| Example viewer   | Put the selected sketch at the center. Show the title, what it demonstrates, source, a shareable URL, and **Open in Playground** when a maintained editable version exists. Show the original action for archive-only examples and a useful fallback when the live preview is unavailable.         |
| Playground       | Make Run, code, the stage, and parameters easy to locate. Work through how the editor and stage fit on narrow screens, how errors appear and recover, and what happens to an existing draft when opening another example.                                                                          |
| Docs and API     | Apply the identity to reading and navigation. Prototype one guide and one API page, including code blocks, search, and mobile navigation.                                                                                                                                                          |

Use examples that show a range of work, such as **Feedback Kaleid**, **Scene Texture Bridge**, **Textured Box**, and an original archived demo. Define which example data goes in the gallery and where views link back to guides or recipes.

**Build review.** Walk through Home → Examples → preview → edit → Run → share, plus a docs lookup and an archive-only example. Verify the approved layouts and themes, draft handling, search, filters, live rendering, cue execution, and share URLs on the built site.

## 3. Rebuild the site in reviewable slices

1. **Shared identity, home and docs.** Wire the approved SVG and favicon assets into the static and versioned site builds. Apply shared semantic color roles for light and dark themes to generated pages and the Playground shell. Add the approved theme control and preference behavior. Build the visual homepage and update docs navigation, search, and code styles. Preserve doc and API links, anchors, and source attribution. Check asset URLs from nested Docs, Examples, and Playground routes.
2. **Examples and viewer.** Inventory current demo URLs and preset IDs. Use a catalog that identifies the title, tags, render thumbnail, runnable target, source, and editable preset where one exists. Feature maintained sketches and label original demos with their archive provenance. Generate or capture thumbnails from real output and start only the selected live preview. Keep established demo links and archived source reachable. [Existing preset source](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/playground-r3f/example-ports.js) · [Existing gallery builder](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/scripts/site/build-site.mjs)
3. **Playground.** Apply the approved workspace layout and connect the viewer's edit action to the corresponding preset. Preserve run scopes and shortcuts, parameter behavior, share URLs, output selection, clear/reset/shutdown behavior, and recovery from a failed cue. Verify existing preset links and inline-code draft links. Use the current JSX Playground as the implementation baseline. [Playground behavior](../playground.md) · [Playground source](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/site/playground-r3f/index.html)

The proposed baseline is the existing static Pages build and JSX runtime. The visual redesign includes main-site pages, docs and API presentation, Examples and Playground. The pinned archive remains available as a historical runnable artifact. Any new sketch port or rendering change discovered in the catalog audit can be scoped on its own merit.

## 4. Validate the candidate and review it before release

- Run the site and versioned builds, docs link checks, example integrity checks, and affected browser smoke tests. Serve the output under the `/triode/` project path and test links, assets and source references from the main and versioned routes.
- In Chromium and Firefox, verify a new visitor can browse to a running example, open the matching preset, edit and run it, then reopen a copied link with the expected draft and parameters. Verify a representative original example URL and archived preset link with its existing parameters.
- Check desktop and phone layouts, keyboard navigation, visible focus, contrast, and reduced motion in both themes. Verify the initial theme and switching behavior across pages and reloads, including header mark and favicon visibility. Check that the preview stage keeps its dark background. Exercise no-results, unavailable preview, and cue error/recovery states. Switch examples repeatedly and verify inactive previews release their rendering work.
- Compare the rendered Home, Examples, Playground and docs with the approved Figma views. Prepare a draft implementation PR and a preview for user testing, with the tested revision and any gaps recorded. Merge and Pages publication require explicit authorization because a push to `main` triggers deployment.

## Preview review

Test the built site using the draft PR’s review instructions. Publication needs separate authorization.
