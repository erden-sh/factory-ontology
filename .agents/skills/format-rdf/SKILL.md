---
name: format-rdf
description: Format Turtle (.ttl) and SPARQL (.rq) files in this project the way the owner's VS Code (Mentor extension) formats them. Run after every edit to an RDF or query file, then run the Erden check.
---

# Format RDF files

The owner edits this project in VS Code with the Mentor extension (`faubulous.mentor`), which formats Turtle and SPARQL on save. Write files in any syntactically valid layout, then run this formatter so they come out the way the editor would write them.

```sh
source ~/.nvm/nvm.sh && nvm use 26
node .agents/skills/format-rdf/format.mjs ontology.ttl shapes.ttl examples/*.ttl questions/*.rq
```

It prints each file it changed and exits non-zero if a file doesn't parse.

## How it works

- `format.mjs` uses `@faubulous/mentor-rdf-serializers` 1.13.0, the formatter library the Mentor 0.7.1 extension bundles, with Mentor's default settings: 120 columns, 4-space indent, a space before `.` and `;`, a blank line between subjects. For SPARQL: lowercase keywords, aligned patterns, brace on the same line, separate clauses.
- The library's ES modules don't load in plain Node (directory imports), so it is built locally into `dist/mentor-rdf-serializers.mjs` with esbuild. That build is for this machine only: it is not committed and never shipped, because the library is LGPL-2.1-or-later and may only be linked as a separate, replaceable library, not bundled into something we distribute. Build it before first use, and again after an upgrade:

  ```sh
  cd .agents/skills/format-rdf && npm install
  npx esbuild node_modules/@faubulous/mentor-rdf-serializers/dist/index.js --bundle --platform=node --format=esm --outfile=dist/mentor-rdf-serializers.mjs
  ```

- If the owner changes `mentor.formatting.*` in their VS Code settings, change the options at the top of `format.mjs` to match.

## After formatting

Edits that search for exact text break once a file is reformatted. Make each edit against the file as it is now, confirm it landed (grep for the new text), and run `erden check . --offline`.
