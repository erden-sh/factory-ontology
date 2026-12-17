# Ontology explorer

One self-contained page for demos and for getting to know the ontology. Open `index.html` in a browser; it needs no server and makes no requests.

- **Concepts**: every class, grouped by area, with a page for each: what it means, what it links to, what is recorded on it, and the mistakes the checks catch.
- **Walkthrough**: seven steps through the sample deployment. The left and right arrow keys move between steps.
- **Questions**: the competency questions, with their answers from the sample.

After changing the ontology, shapes, examples or questions, build it again from the project folder:

```sh
uv run explorer/build.py
```

Edit `template.html`, not `index.html`, which is generated. Definitions, links, rules, records and answers come from the source files. Written by hand: the grouping into areas (in `build.py`), and the introduction and walkthrough text (in `template.html`), so reread those when the sample changes.
