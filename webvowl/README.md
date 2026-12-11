# Live WebVOWL view

Shows `ontology.ttl` as a [WebVOWL](https://github.com/VisualDataWeb/WebVOWL) graph and redraws it every time the file is saved.

## Use

Run these from the project folder:

```sh
docker compose -f webvowl/compose.yaml up -d --build   # the first build takes a few minutes
```

Open `http://<host>:8480`. Edit and save `ontology.ttl`; the page reloads with the new graph.

```sh
docker compose -f webvowl/compose.yaml logs -f live    # one line per conversion, with errors
docker compose -f webvowl/compose.yaml down            # stop
```

Nodes stay where they are between saves, including ones you dragged or pinned, and so do zoom and pan. New classes and properties settle around the existing ones. The layout is kept in the browser's local storage, so each browser has its own. **New layout**, at the bottom left, forgets it and lays the graph out from scratch.

If a save does not parse, the page keeps the last good graph and shows the parser's error, with its line number, in a red bar until the next good save.

## How it works

Two containers, defined in `compose.yaml` in this folder:

- `engine` is upstream WebVOWL with its OWL2VOWL converter. Docker builds it from the upstream repository at a pinned commit, so no engine code is kept in this folder.
- `live` runs `live.mjs` on Node 26. It watches the ontology file, sends each new version to the converter, serves the result as WebVOWL's `#ontology` preset, and tells open pages to reload. The script it adds to the page remembers the layout. All other requests go straight to the engine, so the rest of WebVOWL works as usual.

The project folder is mounted read-only. Nothing is written back to it.

## Settings

Set these in the environment or in a `.env` file in this folder.

| Name | Default | Meaning |
| --- | --- | --- |
| `WEBVOWL_PORT` | `8480` | Host port |
| `WEBVOWL_BIND` | `0.0.0.0` | Host address to listen on; use `127.0.0.1` to keep it local |
| `ONTOLOGY_DIR` | `..` (the project folder) | Folder that holds the ontology; a relative path starts from this folder |
| `ONTOLOGY_FILE` | `ontology.ttl` | File to watch inside that folder |
| `WEBVOWL_UID`, `WEBVOWL_GID` | `1000` | User that reads the file; must be able to read it |

To move to a newer WebVOWL, change the commit in `compose.yaml` and run the start command again.

## Limits

Each save reloads the page, so the graph blinks for about a second while WebVOWL starts.

The page makes no requests to other hosts: WebVOWL's Google Fonts import is dropped, so text uses the stylesheet's fallback fonts.
