# Open points

Things this ontology works around, leaves open on purpose, or doesn't know yet. Each entry says how we know, what we do today, and what changes when it's resolved. Update an entry when its status changes; don't delete it until the change is made in the ontology.

## Erden can't do this yet

Checked against Erden CLI 0.2.2 (`erden check . --offline`). Erden reports each as "outside what Erden reasons over yet".

| Gap | How we know | What we do today | When Erden supports it | Tracking |
| --- | --- | --- | --- | --- |
| `owl:AllDifferent`, `owl:differentFrom`, `owl:sameAs` are not reasoned | `unreasoned/owl:AllDifferent` finding on an `owl:AllDifferent` axiom | Not stated. SHACL `sh:maxCount 1` and `sh:in` catch the data mistakes that would make two members of a fixed set the same (base roles, state categories, holder modes, holding ends, promise outcomes, actors, default states) | State each fixed set as `owl:AllDifferent` in `ontology.ttl` | [erden-sh/erden#65](https://github.com/erden-sh/erden/issues/65) |
| Anonymous individuals (blank nodes) are refused | `CHECK_OUTSIDE_PROFILE` (`anonymous-individual`) on `[] a e:Seat …` | Data must name every individual. Rules compare nodes with `sameTerm`, not `STR`, so they already handle blank nodes | Nothing to change in the rules; drop this note | [erden-sh/erden#66](https://github.com/erden-sh/erden/issues/66) |
| `xsd:dateTimeStamp` is unsupported | `unreasoned/unsupported-datatype` on ranges and literals | Timestamps are `xsd:dateTime`. **A timestamp without a time zone means UTC.** Writers should always add one (`Z` for UTC); the sample does | Switch every timestamp range to `xsd:dateTimeStamp` so a missing time zone is an error | [erden-sh/erden#67](https://github.com/erden-sh/erden/issues/67) |
| Exact and minimum cardinalities are refused | `OUTSIDE_PROFILE` on `owl:cardinality` / `owl:minCardinality` | OWL states "at most one" (functional properties); "exactly one" and "at least one" are SHACL `sh:minCount` in `shapes.ttl` | Add the matching restrictions to `ontology.ttl` | [erden-sh/erden#68](https://github.com/erden-sh/erden/issues/68) |
| Union ranges are not reasoned | `unreasoned/union-range` on `e:scope` | Named superclasses: `e:Scope` (deployment, stream, task). Since 0.2.0 the domains of `e:replaces`, `e:effectiveFrom` and `e:statement` are the named classes `e:Replaceable`, `e:Dated` and `e:Stated`, which higher layers join as subclasses (the implementation layer does) | Keep the superclasses: they are also the extension points, so keep them even when union ranges are reasoned | [erden-sh/erden#69](https://github.com/erden-sh/erden/issues/69) |
| No separate source for sample data | Only `sources.ontology` is loaded for shapes and questions | `examples/sample-deployment.ttl` (and `implementation/examples/sample-machines.ttl` in that layer) is listed as an ontology source and ships in the package. Higher layers' samples reuse it, so moving it changes their fixtures too | Move them to the fixtures source | [erden-sh/erden#61](https://github.com/erden-sh/erden/issues/61) |
| Questions can only expect a row count in the released CLI | 0.2.2 rejects `@expect results <file>` | Each question checks `rows == N` | Give each question an exact expected-results file | Supported on Erden main (`85b1d54`), not released |
| Dublin Core is typed for RDF, not OWL | `annotation/plain-rdf-property` findings on `@erden/dcmi-terms` | The five `dct:` terms used are declared as annotation properties in `ontology.ttl` | Depend on the OWL adapter package and drop the local declarations | [erden-sh/erden#60](https://github.com/erden-sh/erden/issues/60) |
| `owl:versionInfo` on the ontology is refused | `CHECK_OUTSIDE_PROFILE` (`annotation/owl:versionInfo`) on `owl:versionInfo "0.2.0"`; the check stops with exit 3 | The version is only the package version given to `erden pack` and `erden publish` (0.1.0; 0.2.0 adds the extension points; the machines moved to `@erden/factory-implementation`). `dct:modified` dates each change inside the ontology | State `owl:versionInfo` (and `owl:versionIRI` if supported) in `ontology.ttl` to match the package version | Not filed yet |
| SHACL, `sx:`, owl, rdfs, xsd have no registry packages | Registry lookup returns 404 | Used without a dependency | Add them as dependencies | [erden-sh/erden#59](https://github.com/erden-sh/erden/issues/59) |

## Layers

Since 2026-12-17 this repo holds two layers, both published: `@erden/factory` 0.2.0 and `@erden/factory-implementation` 0.1.0. The root is the abstract factory, `@erden/factory`. `implementation/` is `@erden/factory-implementation` (machines, capacity, pairing, placement; namespace `fi:`), which depends on `@erden/factory` ^0.2.0. Higher layers never redefine a factory term; they join its extension points.

| Point | What we do today | What changes it |
| --- | --- | --- |
| Manifests must not be group-writable | Erden 0.2.2 reports `CHECK_MANIFEST_UNAVAILABLE` ("could not be located or read") when `erden.config.json` is mode 664, and `PACK_PROJECT_LOCK_INVALID` when `erden.lock` is; git recreates files that way on checkout here. Local post-checkout and post-merge hooks (in .git/hooks, not committed) set both to 644 | Report it to Erden: the message should name the file mode |
| Disjointness across layers | Each layer states its own `owl:AllDisjointClasses`; a machine and a session are not stated disjoint, because the factory's list cannot be added to from another layer | Pairwise `owl:disjointWith` between layers, if a real mix-up shows up |
| Software domain layer | `software/` is `@erden/factory-software` on `@erden/factory` and `@erden/factory-implementation`, from the Dec 11 team-layer report: roles, the broker and code change workflows, exact heads, approval requests, and check runs. A gate run (`sw:GateRun`) is placed on compute through `sw:gatePlacement`, so it takes capacity like any work; a CI run (`sw:CiRun`) is separate, and merging needs the reviewer's approval of the exact head and CI green on it | The report's base gaps still stand where 0.2 did not close them: a seat doing work itself, two boards per stream, a person's decision, a session holding two seats |
| Not in any layer yet | Session inboxes and `factory send`; several accounts assigned by usage and cache; several factories on one machine; sandboxes and the secrets gateway | Implementation or context layer terms when a deployment needs them recorded |
| Implementation locks the abstract factory at 0.2.0 | `@erden/factory-implementation` 0.2.1 pins `@erden/factory` 0.2.0, so a layer on both resolves 0.2.0, not the licensed 0.2.1 | Relock implementation on its next release |
| Layers for one kind of machine | `machines/` holds small layers on `@erden/factory-implementation`, one concern each: `@erden/factory-macos` (FileVault, automatic login, launch domain), `@erden/factory-xcode` and `@erden/factory-pnpm` (tool data). Anyone can publish their own the same way, or build on ours | Linux, Docker, cloud and small-device layers when a deployment needs them |
| Compute that is not a machine (serverless, container tasks) | Pairing and placement name `fi:Compute`; `fi:Machine` is its only kind here, and only placements on a machine must keep load readings. Tested with a pool that is not a machine: it pairs and takes placements | A later layer adds an elastic kind as a subclass of `fi:Compute`, with its own capacity records (size per run, concurrency limit, cost) and how placement chooses among such compute |
| Context layer | `context/` is `@erden/factory-context` on `@erden/factory` only (it uses no implementation terms): artifacts, what each session is given (loadings with how much of each item it saw) and annotations with route and reach. `cx:location` is a string because Erden 0.2.2 does not reason over `xsd:anyURI` values | Switch `cx:location` to `xsd:anyURI` when Erden supports it; record what is unknown about older sessions with the unknowns layer |

## Left to higher-level layers, on purpose

- **Who starts a new holder for an empty seat**, and when a session counts as stopped (timeouts, heartbeats). This layer records that a session stopped (`e:stoppedAt`); deciding it is implementation.
- **Progress records beyond a note**: checkpoints with files and links. This layer has the checkpoint transition and its note.
- **Comments, threads, reactions and attachments on tasks.** Expected to follow the same append-only pattern: a comment is an event on a task, and edits and deletions are new events.
- **Messages between sessions.** A handover is a task here; message delivery belongs to an implementation layer.

## Decided, not changed

- **Property labels "has scope" and "has holder mode."** They read differently from other properties ("of role", "in stream"). Kept, because the first review asked for property labels distinct from the class labels "scope" and "holder mode". Revisit if the naming pattern gets a written rule.

## Unknown

- **Whether OWL tools other than Erden read this ontology the same way.** Only Erden has checked it. Mentor in VS Code validates the ontology file's own shape, not the data.
