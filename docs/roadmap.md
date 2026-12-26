# Implementation stages

The first release implements a usable writing workflow and basic tools across several of the later stages. The table records the remaining work instead of presenting it as completed.

| Stage | Available in this release | Remaining implementation |
| --- | --- | --- |
| 1. Storage, writing, backups | Nested binder, autosave, Markdown and Tiptap editing, reading and focus modes, themes, duplicate/move/archive, external-change detection, manual and automatic archives | Full inline editorial annotations, format-preserving rich editing for all Markdown, writing-session goals and activity history |
| 2. Encyclopedia and linking | Default and custom categories, field templates, names and aliases, mention previews, disambiguation, stable explicit links, backlinks | Broader structured source migration, inline entity hovers, granular metadata change history |
| 3. Characters, relationships, search | Configurable character sheets, universe FTS5, directed and undirected relationships with date ranges, interactive family and political views | Character knowledge and development tracked at each story point, additional network outputs |
| 4. Timelines and plot | Historical and reader order, arbitrary dates and numeric ordering, parallel timelines, planning cards, plot-thread lanes | Calendar definitions and date arithmetic, beat types and gap detection, side-by-side alternative outlines |
| 5. Maps | Image maps, linked markers, marker layers, custom scale, GeoJSON features and exports | Interactive route and boundary editing, geography hierarchies, historical territories and character journeys |
| 6. Revisions and export | Named and automatic prose snapshots, line comparison and restoration, revision search, basic prose statistics, Markdown/Pandoc export preview | Full spelling and grammar analysis, fictional dictionaries, passage restore controls, production-grade illustration, cover, title page, and layout controls |
| 7. Canon and continuity | Entry-level canon with required source for established canon; structured warnings for birth/death, incompatible scene locations, and open plot threads | Assertion-level canon, ages, knowledge, travel times, genealogy, terminology and magic-system checks |
| 8. AI and device sync | Offline Android APK, desktop Google Drive connection and manual backup button, Android file picker, portable project exchange and optional automatic desktop backup copying | Optional retrieval-based Ollama/API assistant; automatic two-way project sync and conflict merging |

Project migration is tested with a fictional fixture based on InkSpine’s published folder layout. The author’s actual archive is the acceptance test for source-version-specific metadata and formatting.
