# Third-party notices

Packages added for Pagoda Desktop 0.2.0. Versions match the installed npm lockfile.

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
| `katex@0.19.4` | MIT |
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
The character maps for Chinese, Japanese and Korean PDFs in `third-party/pdf-character-maps.zip` are the `cmaps` files of `pdfjs-dist` 6.5.438, from Adobe under BSD-3-Clause.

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

Packages used to make PDF, Word, PowerPoint and Excel files. Pagoda has the parts of exceljs and pptxgenjs that write files,
without the packages they need only in Node:

| Package | License |
| --- | --- |
| `docx@9.22.0` | MIT |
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
| `chart.js@4.6.4` | MIT |
| `three@0.188.0` | MIT |

Packages used to draw charts, and to clean every drawing before it is shown. DOMPurify is offered under MPL-2.0 or
Apache-2.0, and Pagoda uses it under Apache-2.0.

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
| `vega@6.4.6` | BSD-3-Clause |
| `vega-canvas@2.0.2` | BSD-3-Clause |
| `vega-crossfilter@5.1.8` | BSD-3-Clause |
| `vega-dataflow@6.1.8` | BSD-3-Clause |
| `vega-encode@5.2.6` | BSD-3-Clause |
| `vega-event-selector@4.0.0` | BSD-3-Clause |
| `vega-expression@6.2.6` | BSD-3-Clause |
| `vega-force@5.1.7` | BSD-3-Clause |
| `vega-format@2.1.7` | BSD-3-Clause |
| `vega-functions@6.2.6` | BSD-3-Clause |
| `vega-geo@5.1.7` | BSD-3-Clause |
| `vega-hierarchy@5.1.7` | BSD-3-Clause |
| `vega-interpreter@2.3.6` | BSD-3-Clause |
| `vega-label@2.1.8` | BSD-3-Clause |
| `vega-lite@6.5.0` | BSD-3-Clause |
| `vega-loader@5.1.7` | BSD-3-Clause |
| `vega-parser@7.1.7` | BSD-3-Clause |
| `vega-projection@2.1.7` | BSD-3-Clause |
| `vega-regression@2.1.8` | BSD-3-Clause |
| `vega-runtime@7.1.7` | BSD-3-Clause |
| `vega-scale@8.1.7` | BSD-3-Clause |
| `vega-scenegraph@5.3.5` | BSD-3-Clause |
| `vega-selections@6.1.9` | BSD-3-Clause |
| `vega-statistics@2.0.2` | BSD-3-Clause |
| `vega-time@3.3.5` | BSD-3-Clause |
| `vega-transforms@5.2.7` | BSD-3-Clause |
| `vega-util@2.1.7` | BSD-3-Clause |
| `vega-view@6.2.5` | BSD-3-Clause |
| `vega-view-transforms@5.2.6` | BSD-3-Clause |
| `vega-wordcloud@5.1.7` | BSD-3-Clause |

Pagoda Desktop was released under Apache-2.0 before it moved to AGPL-3.0. Changes from other people that were merged before then
came in under Apache-2.0, and that license still applies to them: pull requests #209 by TariQMah, #252 and #423 by Aaryanvyas,
and #254 by shiwng. The full text is in `licenses/orbit-contributions/LICENSE` in the app and `third-party/licenses/apache-2.0.txt` in the source.

<!-- Written by scripts/licenses.mjs from package-lock.json. Change nothing between these lines. -->

Every other npm package in the app:

| Package | License |
| --- | --- |
| `@ungap/structured-clone@1.4.0` | ISC |
| `ansi-regex@6.6.0` | MIT |
| `ansi-styles@6.2.3` | MIT |
| `bail@2.0.2` | MIT |
| `ccount@2.0.1` | MIT |
| `character-entities-html4@2.1.0` | MIT |
| `character-entities-legacy@3.0.0` | MIT |
| `character-entities@2.0.2` | MIT |
| `character-reference-invalid@2.0.1` | MIT |
| `cliui@9.0.1` | ISC |
| `comma-separated-tokens@2.0.3` | MIT |
| `commander@2.20.3` | MIT |
| `commander@7.2.0` | MIT |
| `csstype@3.2.4` | MIT |
| `d3-array@3.2.4` | ISC |
| `decode-named-character-reference@1.3.0` | MIT |
| `dequal@2.0.3` | MIT |
| `devlop@1.1.0` | MIT |
| `diff@9.0.0` | BSD-3-Clause |
| `emoji-regex@10.6.0` | MIT |
| `escalade@3.2.0` | MIT |
| `escape-string-regexp@5.0.0` | MIT |
| `estree-util-is-identifier-name@3.0.0` | MIT |
| `extend@3.0.2` | MIT |
| `get-caller-file@2.0.5` | ISC |
| `get-east-asian-width@1.7.0` | MIT |
| `hast-util-parse-selector@4.0.0` | MIT |
| `hast-util-to-jsx-runtime@2.3.7` | MIT |
| `hast-util-whitespace@3.0.0` | MIT |
| `hastscript@9.0.3` | MIT |
| `html-url-attributes@3.0.1` | MIT |
| `iconv-lite@0.6.3` | MIT |
| `ignore@7.0.18` | MIT |
| `inline-style-parser@0.2.9` | MIT |
| `is-alphabetical@2.0.1` | MIT |
| `is-alphanumerical@2.0.1` | MIT |
| `is-decimal@2.0.1` | MIT |
| `is-hexadecimal@2.0.1` | MIT |
| `is-plain-obj@4.1.0` | MIT |
| `js-tokens@4.0.0` | MIT |
| `json-stringify-pretty-compact@4.0.0` | MIT |
| `longest-streak@3.1.0` | MIT |
| `loose-envify@1.4.0` | MIT |
| `markdown-table@3.1.0` | MIT |
| `mdast-util-find-and-replace@3.0.5` | MIT |
| `mdast-util-from-markdown@2.1.0` | MIT |
| `mdast-util-gfm-autolink-literal@2.1.2` | MIT |
| `mdast-util-gfm-footnote@2.1.0` | MIT |
| `mdast-util-gfm-strikethrough@2.0.1` | MIT |
| `mdast-util-gfm-table@2.0.1` | MIT |
| `mdast-util-gfm-task-list-item@2.0.1` | MIT |
| `mdast-util-gfm@3.1.0` | MIT |
| `mdast-util-mdx-expression@2.0.1` | MIT |
| `mdast-util-mdx-jsx@3.2.2` | MIT |
| `mdast-util-mdxjs-esm@2.0.1` | MIT |
| `mdast-util-phrasing@4.1.0` | MIT |
| `mdast-util-to-hast@13.2.2` | MIT |
| `mdast-util-to-markdown@2.2.4` | MIT |
| `mdast-util-to-string@4.0.0` | MIT |
| `micromark-core-commonmark@2.0.4` | MIT |
| `micromark-extension-gfm-autolink-literal@2.1.0` | MIT |
| `micromark-extension-gfm-footnote@2.1.0` | MIT |
| `micromark-extension-gfm-strikethrough@2.1.0` | MIT |
| `micromark-extension-gfm-table@2.1.2` | MIT |
| `micromark-extension-gfm-tagfilter@2.0.0` | MIT |
| `micromark-extension-gfm-task-list-item@2.1.0` | MIT |
| `micromark-extension-gfm@3.0.0` | MIT |
| `micromark-factory-destination@2.0.1` | MIT |
| `micromark-factory-label@2.0.1` | MIT |
| `micromark-factory-space@2.1.0` | MIT |
| `micromark-factory-title@2.0.1` | MIT |
| `micromark-factory-whitespace@2.0.1` | MIT |
| `micromark-util-character@2.1.1` | MIT |
| `micromark-util-chunked@2.0.1` | MIT |
| `micromark-util-classify-character@2.0.1` | MIT |
| `micromark-util-combine-extensions@2.0.1` | MIT |
| `micromark-util-decode-numeric-character-reference@2.0.2` | MIT |
| `micromark-util-decode-string@2.0.1` | MIT |
| `micromark-util-edit-map@1.0.0` | MIT |
| `micromark-util-encode@2.0.1` | MIT |
| `micromark-util-html-tag-name@2.0.1` | MIT |
| `micromark-util-normalize-identifier@2.0.1` | MIT |
| `micromark-util-resolve-all@2.0.1` | MIT |
| `micromark-util-sanitize-uri@2.0.1` | MIT |
| `micromark-util-subtokenize@2.1.0` | MIT |
| `micromark-util-symbol@2.0.1` | MIT |
| `micromark-util-types@2.0.3` | MIT |
| `micromark@4.0.3` | MIT |
| `parse-entities@4.0.2` | MIT |
| `property-information@7.2.0` | MIT |
| `react-dom@18.3.1` | MIT |
| `react-markdown@10.1.0` | MIT |
| `react@18.3.1` | MIT |
| `refractor@5.0.0` | MIT |
| `remark-gfm@4.0.1` | MIT |
| `remark-parse@11.0.0` | MIT |
| `remark-rehype@11.1.2` | MIT |
| `remark-stringify@11.0.0` | MIT |
| `rw@1.3.3` | BSD-3-Clause |
| `safer-buffer@2.1.2` | MIT |
| `scheduler@0.23.2` | MIT |
| `space-separated-tokens@2.0.2` | MIT |
| `string-width@7.2.0` | MIT |
| `string-width@8.3.0` | MIT |
| `stringify-entities@4.0.5` | MIT |
| `strip-ansi@7.2.0` | MIT |
| `style-to-object@2.0.2` | MIT |
| `trim-lines@3.0.1` | MIT |
| `trough@2.2.0` | MIT |
| `tslib@2.8.1` | 0BSD |
| `unified@11.0.5` | MIT |
| `unist-util-is@6.0.1` | MIT |
| `unist-util-position@5.0.0` | MIT |
| `unist-util-stringify-position@4.0.0` | MIT |
| `unist-util-visit-parents@6.1.0` | MIT |
| `unist-util-visit@5.2.0` | MIT |
| `vega-typings@2.3.5` | BSD-3-Clause |
| `vfile-message@4.0.4` | MIT |
| `vfile@6.0.3` | MIT |
| `wrap-ansi@9.0.2` | MIT |
| `y18n@5.0.8` | ISC |
| `yargs-parser@22.0.1` | ISC |
| `yargs@18.2.1` | MIT |
| `zwitch@2.0.4` | MIT |

<!-- End of the written list. -->
