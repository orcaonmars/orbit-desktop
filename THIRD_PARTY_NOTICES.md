# Third-party notices

Packages added for Orbit Desktop 0.2.0. Versions match the installed npm lockfile.

| Package | License |
| --- | --- |
| `@fontsource/commit-mono@5.3.1` | OFL-1.1 |
| `@fontsource-variable/schibsted-grotesk@5.3.1` | OFL-1.1 |
| `@types/katex@0.16.8` | MIT |
| `commander@15.1.0` | MIT |
| `entities@9.0.0` | BSD-2-Clause |
| `hast-util-from-dom@5.0.1` | ISC |
| `hast-util-from-html@2.1.0` | MIT |
| `hast-util-from-html-isomorphic@2.0.0` | MIT |
| `hast-util-from-parse5@8.0.4` | MIT |
| `hast-util-to-text@4.0.5` | MIT |
| `katex@0.19.1` | MIT |
| `mdast-util-math@3.0.0` | MIT |
| `micromark-extension-math@3.1.0` | MIT |
| `parse5@8.1.1` | MIT |
| `rehype-katex@7.0.1` | MIT |
| `remark-math@6.0.0` | MIT |
| `unist-util-remove-position@5.0.0` | MIT |
| `unpdf@2.2.1` | MIT |
| `vfile-location@5.0.4` | MIT |
| `web-namespaces@2.0.1` | MIT |

Package added for phone access:

| Package | License |
| --- | --- |
| `qrcode-generator@2.0.4` | MIT |

KaTeX font files are bundled locally. The [KaTeX fonts repository](https://github.com/KaTeX/katex-fonts/blob/master/LICENSE) lists MIT.
The unpdf distribution includes PDF.js under Apache-2.0, with its bundled decoder license notices.

Packages used by the desktop updater (including shared runtime dependencies):

| Package | License |
| --- | --- |
| `@visulima/yaml@2.0.0` | MIT |
| `builder-util-runtime@9.7.0` | MIT |
| `debug@4.4.3` | MIT |
| `electron-updater@6.8.11` | MIT |
| `fs-extra@10.1.0` | MIT |
| `graceful-fs@4.2.11` | ISC |
| `jsonfile@6.2.1` | MIT |
| `lazy-val@1.0.5` | MIT |
| `lodash.escaperegexp@4.1.2` | MIT |
| `lodash.isequal@4.5.0` | MIT |
| `ms@2.1.3` | MIT |
| `sax@1.4.1` | ISC |
| `semver@7.8.6` | ISC |
| `tiny-typed-emitter@2.1.0` | MIT |
| `universalify@2.0.1` | MIT |

Packages used to draw diagrams. They include code adapted from other projects under MIT, ISC and BSD-3-Clause;
each package folder under `licenses` has a `THIRD_PARTY_NOTICES` file where that applies.

| Package | License |
| --- | --- |
| `@mermaid-js/core@13.0.0` | MIT |
| `@mermaid-js/diagram-agentflow@13.0.0` | MIT |
| `@mermaid-js/diagram-architecture@13.0.0` | MIT |
| `@mermaid-js/diagram-block@13.0.0` | MIT |
| `@mermaid-js/diagram-c4@13.0.0` | MIT |
| `@mermaid-js/diagram-class@13.0.0` | MIT |
| `@mermaid-js/diagram-cynefin@13.0.0` | MIT |
| `@mermaid-js/diagram-er@13.0.0` | MIT |
| `@mermaid-js/diagram-eventmodeling@13.0.0` | MIT |
| `@mermaid-js/diagram-flowchart@13.0.0` | MIT |
| `@mermaid-js/diagram-gantt@13.0.0` | MIT |
| `@mermaid-js/diagram-gitgraph@13.0.0` | MIT |
| `@mermaid-js/diagram-info@13.0.0` | MIT |
| `@mermaid-js/diagram-ishikawa@13.0.0` | MIT |
| `@mermaid-js/diagram-journey@13.0.0` | MIT |
| `@mermaid-js/diagram-json@13.0.0` | MIT |
| `@mermaid-js/diagram-kanban@13.0.0` | MIT |
| `@mermaid-js/diagram-mindmap@13.0.0` | MIT |
| `@mermaid-js/diagram-packet@13.0.0` | MIT |
| `@mermaid-js/diagram-pie@13.0.0` | MIT |
| `@mermaid-js/diagram-quadrant@13.0.0` | MIT |
| `@mermaid-js/diagram-radar@13.0.0` | MIT |
| `@mermaid-js/diagram-railroad@13.0.0` | MIT |
| `@mermaid-js/diagram-requirement@13.0.0` | MIT |
| `@mermaid-js/diagram-sankey@13.0.0` | MIT |
| `@mermaid-js/diagram-sequence@13.0.0` | MIT |
| `@mermaid-js/diagram-state@13.0.0` | MIT |
| `@mermaid-js/diagram-timeline@13.0.0` | MIT |
| `@mermaid-js/diagram-treemap@13.0.0` | MIT |
| `@mermaid-js/diagram-treeview@13.0.0` | MIT |
| `@mermaid-js/diagram-usecase@13.0.0` | MIT |
| `@mermaid-js/diagram-venn@13.0.0` | MIT |
| `@mermaid-js/diagram-wardley@13.0.0` | MIT |
| `@mermaid-js/diagram-xychart@13.0.0` | MIT |
| `@mermaid-js/diagram-zenuml@13.0.0` | MIT |
| `@mermaid-js/mermaid-base@13.0.0` | MIT |
| `@mermaid-js/shared@13.0.0` | MIT |
| `mermaid@13.0.0` | MIT |

Packages used to make PDF, Word, PowerPoint and Excel files. Orbit has the parts of exceljs and pptxgenjs that write files,
without the packages they need only in Node:

| Package | License |
| --- | --- |
| `docx@9.17.0` | MIT |
| `exceljs@4.4.0` | MIT |
| `fflate@0.8.4` | MIT |
| `hast-util-to-html@9.0.7` | MIT |
| `html-void-elements@3.0.0` | MIT |
| `nanoid@6.0.2` | MIT |
| `pptxgenjs@4.0.1` | MIT |

Packages an interactive visual can use:

| Package | License |
| --- | --- |
| `@kurkle/color@0.6.6` | MIT |
| `chart.js@4.6.3` | MIT |
| `three@0.187.0` | MIT |

Packages used to draw charts, and to clean every drawing before it is shown. DOMPurify is offered under MPL-2.0 or
Apache-2.0, and Orbit uses it under Apache-2.0.

| Package | License |
| --- | --- |
| `d3-array@3.2.5` | ISC |
| `d3-color@3.1.1` | ISC |
| `d3-dispatch@3.0.2` | ISC |
| `d3-dsv@3.0.2` | ISC |
| `d3-ease@3.0.2` | BSD-3-Clause |
| `d3-force@3.0.1` | ISC |
| `d3-format@3.1.3` | ISC |
| `d3-geo@3.1.2` | ISC |
| `d3-geo-projection@4.0.1` | ISC |
| `d3-hierarchy@3.1.3` | ISC |
| `d3-interpolate@3.0.2` | ISC |
| `d3-path@3.1.1` | ISC |
| `d3-quadtree@3.0.2` | ISC |
| `d3-scale@4.0.3` | ISC |
| `d3-scale-chromatic@3.1.1` | ISC |
| `d3-shape@3.2.1` | ISC |
| `d3-time@3.1.1` | ISC |
| `d3-time-format@4.1.1` | ISC |
| `d3-timer@3.0.2` | ISC |
| `dompurify@3.5.2` | Apache-2.0 |
| `internmap@2.0.3` | ISC |
| `topojson-client@3.1.0` | ISC |
| `vega@6.4.4` | BSD-3-Clause |
| `vega-canvas@2.0.0` | BSD-3-Clause |
| `vega-crossfilter@5.1.6` | BSD-3-Clause |
| `vega-dataflow@6.1.6` | BSD-3-Clause |
| `vega-encode@5.2.4` | BSD-3-Clause |
| `vega-event-selector@4.0.0` | BSD-3-Clause |
| `vega-expression@6.2.4` | BSD-3-Clause |
| `vega-force@5.1.5` | BSD-3-Clause |
| `vega-format@2.1.5` | BSD-3-Clause |
| `vega-functions@6.2.4` | BSD-3-Clause |
| `vega-geo@5.1.5` | BSD-3-Clause |
| `vega-hierarchy@5.1.5` | BSD-3-Clause |
| `vega-interpreter@2.3.4` | BSD-3-Clause |
| `vega-label@2.1.6` | BSD-3-Clause |
| `vega-lite@6.5.0` | BSD-3-Clause |
| `vega-loader@5.1.5` | BSD-3-Clause |
| `vega-parser@7.1.5` | BSD-3-Clause |
| `vega-projection@2.1.5` | BSD-3-Clause |
| `vega-regression@2.1.6` | BSD-3-Clause |
| `vega-runtime@7.1.5` | BSD-3-Clause |
| `vega-scale@8.1.5` | BSD-3-Clause |
| `vega-scenegraph@5.3.3` | BSD-3-Clause |
| `vega-selections@6.1.7` | BSD-3-Clause |
| `vega-statistics@2.0.1` | BSD-3-Clause |
| `vega-time@3.3.3` | BSD-3-Clause |
| `vega-transforms@5.2.5` | BSD-3-Clause |
| `vega-util@2.1.5` | BSD-3-Clause |
| `vega-view@6.2.3` | BSD-3-Clause |
| `vega-view-transforms@5.2.4` | BSD-3-Clause |
| `vega-wordcloud@5.1.5` | BSD-3-Clause |

Orbit Desktop was released under Apache-2.0 before it moved to AGPL-3.0. Changes from other people that were merged before then
came in under Apache-2.0, and that license still applies to them: pull requests #209 by TariQMah, #252 and #423 by Aaryanvyas,
and #254 by shiwng. The full text is in `licenses/orbit-contributions/LICENSE` in the app and `third-party/licenses/apache-2.0.txt` in the source.

Test data copied from another project. It isn't part of the app:

`test/fixtures/drive-gate-names.json` holds button and field names from the gate tests of
[Freefall](https://github.com/walidboulanouar/freefall), commit `5b2430cd1ff8417cf43e6cdbc0bb0ecd66b7436e`.

> MIT License
>
> Copyright (c) 2026 Freefall contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
