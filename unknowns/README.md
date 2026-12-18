# @erden/unknowns

Say what your data does not say.

RDF and OWL assume an open world: a missing statement means only that nobody
stated it. A query that counts, or checks whether something exists, reads that
silence as "none", which is wrong unless someone actually checked. This layer
records the difference for one thing and one property at a time.

## The three records

| Record | Says | A query reads an absent value as |
|---|---|---|
| `u:Complete` | The values stated are all there are, as of `u:asOf`, found by `u:method`. | none |
| `u:Gap` | Values may exist but are not in the data, for a `u:reason`. | undetermined |
| `u:NoValuePossible` | No value can exist; asking is a category mistake. | not applicable |

With no record at all, the answer is undetermined, the same as a gap.

Each record names its thing with `u:about` and its property with
`u:onProperty`, the property's full IRI as a string. A string keeps the
property out of OWL 2 punning and out of the reasoner.

## Reasons for a gap

`u:Reasons` is a SKOS concept scheme with six top concepts: not collected, not
known, withheld, inaccessible, deleted and excluded. Add your own narrower
reasons with `skos:broader`; the shapes accept any concept under a top concept.

## Changing your mind

Records are only added. A later record about the same thing and property
names the one it replaces with `u:supersedes`; the earlier record stays on
record but is no longer current. The shapes reject two current records about
the same values, a record that supersedes one about different values, a
supersession loop, and a current no-value record next to a stated value.

## A query that respects it

Which runs are known to have used no tools?

```sparql
PREFIX u: <https://erden.sh/o/erden/unknowns#>
PREFIX ex: <https://example.org/>

SELECT ?run WHERE {
    ?c a u:Complete ; u:about ?run ; u:onProperty "https://example.org/usedTool" .
    FILTER NOT EXISTS { ?newer u:supersedes ?c }
    FILTER NOT EXISTS { ?run ex:usedTool ?tool }
}
```

A worked example, with four runs and the questions it answers, is in `unknowns-example`, a separate
layer that depends on this one, in https://github.com/erden-sh/factory-ontology.

## License

CC BY 4.0, © 2026 Ingenio Ventures Inc.
