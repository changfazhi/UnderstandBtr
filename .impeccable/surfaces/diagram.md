# Surface brief: architecture diagram (browser viewer + extension panel)

Mode: Operate. Build path: code-led (Operate surfaces are always code-led; no image generation in this session).
Primary target: packages/vscode-extension/webview-ui/src (App, TopBar, ArchCanvas, RoutedEdge, CodeDrawer, styles.css)

Audience/job: developers new to a codebase, learners, and developers tracking an agent's work, orienting in an unfamiliar system and finding the code behind each part. Mostly in a browser tab beside a terminal agent.
Scene (light/dark): people at a desk in daylight or office light, glancing between this tab and their terminal/editor, reading it like a wall map to get their bearings → light ground.

## Direction contract

THESIS: The codebase is a transit network you can read at a glance. Subsystems are stations on coloured lines, and connections are routes. It refuses the category default: dark navy canvas, rounded glowing cards, pill badges, a blue accent on everything.

OWN-WORLD: Cool light-grey ground (#ECEEF1), white station panels with square corners and 1px rules. A near-black signage band for the shell. One transit-line colour per node kind (ui blue #1F5FD1, api red #D7262D, service green #12924A, data yellow #F2B705, infra orange #EE6A1A, shared purple #8B3FB5), carried by each panel's header strip and by every route leaving it. Routes are 4px rounded lines; flow type is shown by line style (request/data solid, event dashed, import dotted). Helvetica-family type, bold for names, labels set like station names on the ground with no boxes.

STORY: The visitor sees the whole network, learns the colour legend in one look, and clicks a station. Its routes light up and everything else greys out. They read the code behind it, open it in their editor, or copy a quiz prompt for their agent.

FIRST VIEWPORT: Signage band at top (wordmark, project, breadcrumb, freshness, editor picker). Canvas fills the rest with the network fitted to view, and a compact legend bottom-left (line colours by kind, line styles by flow). The code drawer slides in on the right when a station is selected; its primary action is Open in editor.

FORM: wayfinding / transit diagram system (Beck/Vignelli lineage), position 1 of my 7 candidates. seed: none (unavailable). The engine roll could not run here, so the user chose from three directions presented in chat.

SIGNATURE: selecting a station lights its lines. Its routes thicken and stay in colour, all others fade to grey, and an interchange dot marks where each lit route meets a station.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
