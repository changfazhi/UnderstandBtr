---
name: UnderstandBtr
colors:
  ground: "#eceef1"
  panel: "#ffffff"
  panel-2: "#f6f7f9"
  ink: "#14171c"
  ink-2: "#4a5260"
  ink-3: "#667080"
  rule: "#c9ced6"
  rule-strong: "#9aa2ae"
  signage: "#16191e"
  highlight: "#fff1b8"
  line-ui: "#1f5fd1"
  line-api: "#d7262d"
  line-service: "#0e7c3e"
  line-data: "#e8a600"
  line-infra: "#c2500a"
  line-shared: "#7e35a8"
  faded-line: "#c3c8d0"
typography:
  body:
    fontFamily: "'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif"
  code:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
radius: 3px
components:
  station-card:
    backgroundColor: "{colors.panel}"
    borderColor: "{colors.rule}"
  top-bar:
    backgroundColor: "{colors.signage}"
  edge-label:
    backgroundColor: "{colors.ground}"
    color: "{colors.ink}"
---

# Design System: UnderstandBtr

## Overview
The diagram is a transit map of a codebase. Subsystems and components are stations, and connections are the lines between them. The look borrows from wayfinding signage: a light ground, white station panels, a near-black signage band at the top, and one saturated line colour per component kind. A station's kind is read from its colour, and the lines leaving it carry that same colour. No gradients, glows or glass. The colours belong to the product rather than the editor theme, so the map reads the same in a browser tab and inside VS Code, Cursor or Antigravity.

The signature interaction: selecting a station lights every line in or out of it, thickens those lines, marks their ends with white interchange dots, and fades the rest of the map to grey.

## Colors

### Neutrals
- **Ground** (#eceef1): Canvas background and the backing behind edge labels.
- **Panel** (#ffffff): Station cards, drawer, legend, toolbars.
- **Panel 2** (#f6f7f9): Secondary surfaces such as the drawer's code area and footers.
- **Ink / Ink 2 / Ink 3** (#14171c / #4a5260 / #667080): Primary, secondary and tertiary text.
- **Rule / Rule strong** (#c9ced6 / #9aa2ae): Borders and dividers.
- **Signage** (#16191e): Top bar, toasts and primary buttons.
- **Highlight** (#fff1b8): Anchored code lines in the drawer, like a highlighter pen.

### Transit lines (one per component kind)
- **UI** (#1f5fd1) blue
- **API** (#d7262d) red
- **Service** (#0e7c3e) green
- **Data** (#e8a600) yellow
- **Infra** (#c2500a) orange
- **Shared** (#7e35a8) purple

An edge takes its source station's line colour. Line style shows the flow type: solid for request and data, dashed (9 6) for event, dotted (1 7) for import. When something is selected, unrelated lines fade to #c3c8d0.

## Typography

**Body:** Helvetica Neue stack. **Code:** system monospace.

### Hierarchy
- **Station title** (700, 15px, 1.25, -0.01em): Component name on a card.
- **Station summary** (400, 12.5px, 1.45): Card description; clipped in the body, never overflowing the card.
- **Strip label** (uppercase, small, white on line colour): Kind name in the card's header strip.
- **Edge label** (11.5px, 15px line height): Station-sign style, ink on a ground-coloured backing, at most 180px wide.

## Layout
- ELK layered layout, left to right, orthogonal routing, with edge labels placed by ELK (CENTER) so they never sit under a card.
- Cards have a fixed size (NODE_WIDTH × 172px), so the layout ELK computed is the layout that gets drawn.
- Edges follow ELK's route (rounded corners). Once a card has been dragged, they fall back to a smoothstep path.
- Background: dot grid, 24px gap, #cdd2d9.

## Components

### Station card
White panel, 1px rule border, 3px radius. Its parts:
- a 26px header strip in the kind's line colour, with the kind label on the left and diff, mastery and anchor-count badges on the right;
- a body with the title and summary;
- an optional footer ("N components", "double-click to open").

Dimmed cards drop in opacity when another station is selected.

### Top bar
A 48px signage band: Waypoints mark, "UnderstandBtr" wordmark, project name, breadcrumb, "Built by your agent" tag and the editor button.

### Legend
Bottom-left panel listing only the kinds and line styles on screen. Flow types that share a line style share one entry.

### Code drawer
White side panel showing:
- a kind badge in the line colour, and a "Subsystem" / "Component" eyebrow;
- a "Quiz me on this" action;
- the anchored file and range, with "Open in editor";
- Shiki `github-light-default` code with the anchored lines highlighted in yellow.

### Toasts
Dark signage pills at top centre.

## Motion
Short ease-out transitions (cubic-bezier(0.16, 1, 0.3, 1)) on line weight, opacity and hover. All motion is disabled under `prefers-reduced-motion`.
