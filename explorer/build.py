#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["rdflib>=7"]
# ///
"""Build explorer/index.html: one self-contained page for exploring the ontology.

    uv run explorer/build.py

Reads ontology.ttl, shapes.ttl, the examples and the questions of both layers (the
root and implementation/), and puts them in
template.html as JSON. Nothing about the ontology is written by hand here except
how its sections are grouped into areas (AREAS) and how unnamed sample records
are named (thing_label).
"""
import json
import re
import sys
from pathlib import Path

from rdflib import OWL, RDF, RDFS, Graph, Literal, Namespace, URIRef
from rdflib.collection import Collection
from rdflib.namespace import DCTERMS, SH, XSD

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
E = Namespace("https://erden.sh/o/erden/factory#")
FI = Namespace("https://erden.sh/o/erden/factory-implementation#")
# The abstract factory (root) and the implementation layer (implementation/).
LAYERS = [ROOT, ROOT / "implementation"]

# Areas of the map. Each takes the classes of one or more "# --- Name ---"
# sections of ontology.ttl. A section not listed here becomes its own area.
AREAS = [
    ("People and places", "Who takes part, and where the work belongs.", ["Who and where"]),
    ("Seats and roles", "Where responsibility lives, whoever is at work.", ["Roles and seats", "Seat settings: dated records"]),
    ("Sessions", "The running agents that fill seats for a while.", ["Sessions and holdings"]),
    ("Work and commitments", "What is asked for, owed and decided.", ["Tasks", "Promises and decisions"]),
    ("Workflows", "The boards tasks move across, and the rules for moving.", ["Task states and workflows"]),
    ("Machines", "What the work runs on, and how much it can really do.",
     ["Machines", "What a machine is made of", "Capacity: measured, not counted"]),
    ("Sharing and placement", "Who may use a machine, and why work went where it did.",
     ["Pairing and sharing", "What work needs", "Placement"]),
    ("Storage and system", "Where work keeps its files, and whether a machine runs on its own.",
     ["Records, decisions and readings", "Storage", "System facts", "Tools' bulky data"]),
]

TYPES = {XSD.string: "text", XSD.dateTime: "time", XSD.date: "date", XSD.boolean: "yes or no",
         XSD.integer: "whole number", XSD.decimal: "number"}


def name(node):
    return str(node).split("#", 1)[1]


def is_term(node):
    return isinstance(node, URIRef) and str(node).startswith((str(E), str(FI)))


def load(*paths):
    graph = Graph()
    for path in paths:
        graph.parse(path, format="turtle")
    return graph


onto = load(*(layer / "ontology.ttl" for layer in LAYERS))
shapes = load(*(layer / "shapes.ttl" for layer in LAYERS))
data = load(*(layer / "ontology.ttl" for layer in LAYERS), *(p for layer in LAYERS for p in sorted((layer / "examples").glob("*.ttl"))))


def label(node, graph=data):
    found = graph.value(node, RDFS.label)
    return str(found) if found else None


def comment(node):
    return str(data.value(node, RDFS.comment) or "")


# --- Classes and areas --------------------------------------------------------

classes = sorted({c for c in onto.subjects(RDF.type, OWL.Class) if is_term(c)}, key=str)

section_of, order, section = {}, {}, None
ontology_lines = [line for layer in LAYERS for line in (layer / "ontology.ttl").read_text().splitlines()]
for number, line in enumerate(ontology_lines):
    if found := re.match(r"# --- (.+?) -*$", line):
        section = found[1].strip()
    elif found := re.match(r"(?:e|fi):(\w+) a owl:Class\b", line):
        section_of[found[1]], order[found[1]] = section, number

areas, placed = [], set()
for title, blurb, sections in AREAS:
    members = sorted((c for c, s in section_of.items() if s in sections), key=order.get)
    areas.append({"label": title, "blurb": blurb, "classes": members})
    placed.update(members)
for c in sorted(map(name, classes), key=lambda c: order.get(c, 0)):
    if c in placed:
        continue
    title = section_of.get(c) or "Other"
    print(f"note: {c} is in section {title!r}, which is not in AREAS; giving it its own area", file=sys.stderr)
    area = next((a for a in areas if a["label"] == title), None)
    if not area:
        areas.append(area := {"label": title, "blurb": "", "classes": []})
    area["classes"].append(c)


def parents(c):
    return [p for p in onto.objects(c, RDFS.subClassOf) if is_term(p)]


def named_members(node):
    """A class, or the classes in an anonymous union."""
    if is_term(node):
        return [node]
    union = onto.value(node, OWL.unionOf)
    return list(Collection(onto, union)) if union else []


# --- Shapes: how many, narrower targets, and rules in plain words -------------

limits, rules, choice_sets = {}, {}, set()
for shape in shapes.subjects(RDF.type, SH.NodeShape):
    for c in shapes.objects(shape, SH.targetClass):
        for prop in shapes.objects(shape, SH.property):
            path = shapes.value(prop, SH.path)
            if not is_term(path):
                continue
            entry = limits.setdefault((c, path), {})
            for key, predicate in (("min", SH.minCount), ("max", SH.maxCount)):
                if (value := shapes.value(prop, predicate)) is not None:
                    entry[key] = int(value)
            choices = shapes.value(prop, SH["or"])
            options = [prop, *(Collection(shapes, choices) if choices else [])]
            if targets := [t for option in options if (t := shapes.value(option, SH["class"])) is not None]:
                entry["classes"] = targets
            if shapes.value(prop, SH["in"]) is not None:
                choice_sets.update(onto.objects(path, RDFS.range))
        for sparql in shapes.objects(shape, SH.sparql):
            if message := shapes.value(sparql, SH.message):
                rules.setdefault(c, set()).add(str(message))

# --- Properties ---------------------------------------------------------------

props, edges, attributes = {}, [], {}
for kind in (OWL.ObjectProperty, OWL.DatatypeProperty):
    for p in sorted(onto.subjects(RDF.type, kind), key=str):
        if not is_term(p):
            continue
        props[name(p)] = {"label": label(p), "comment": comment(p)}
        one = (p, RDF.type, OWL.FunctionalProperty) in onto
        target = onto.value(p, RDFS.range)
        for domain in (d for node in onto.objects(p, RDFS.domain) for d in named_members(node)):
            entry = limits.get((domain, p), {})
            how_many = {"min": entry.get("min", 0), "max": 1 if one else entry.get("max")}
            if kind == OWL.ObjectProperty:
                for t in entry.get("classes", [target]):
                    edges.append({"s": name(domain), "p": name(p), "t": name(t), **how_many})
            else:
                attributes.setdefault(domain, []).append({"p": name(p), "type": TYPES.get(target, name(target)), **how_many})

# --- Things: the ontology's own individuals and the sample's ------------------

things = {}
for c in classes:
    for thing in data.subjects(RDF.type, c):
        if is_term(thing):
            things[thing] = c


def clean(value):
    if isinstance(value, Literal):
        if value.datatype in (XSD.decimal, XSD.integer):
            return f"{value.toPython():f}".rstrip("0").rstrip(".") if value.datatype == XSD.decimal else str(value)
        if value.datatype == XSD.boolean:
            return "yes" if value.toPython() else "no"
    return str(value)


def day(value):
    when = value.toPython()
    return f"{when:%b} {when.day}"


def thing_label(thing):
    """A name people can read, also for sample records that have no label."""
    if found := label(thing) or data.value(thing, FI.machineName):
        return str(found)
    get = lambda p: data.value(thing, E[p]) or data.value(thing, FI[p])
    of = lambda p: thing_label(get(p))
    try:
        match name(things[thing]):
            case "Holding":
                return f"{of('bySession')} in {of('ofSeat')}"
            case "SeatSettings":
                return f"{of('forSeat')} settings, from {day(get('effectiveFrom'))}"
            case "WorkflowChoice":
                return f"{of('chosenWorkflow')} for {of('chosenFor')}"
            case "StateChange":
                return f"{of('ofTask')}: {of('toState')}, {get('changedAt').toPython():%b %-d, %H:%M}"
            case "HardwareRecord":
                return f"{of('forMachine')} hardware, from {day(get('effectiveFrom'))}"
            case "CapacityMeasurement":
                return f"{of('forMachine')} measured, {day(get('measuredAt'))}"
            case "LoadReading":
                return f"{of('forMachine')} load, {get('readAt').toPython():%b %-d, %H:%M}"
            case "CoreGroup":
                hardware = next(data.subjects(FI.hasCoreGroup, thing))
                return f"{get('coreKind')} ×{get('cpuCount')} ({thing_label(data.value(hardware, FI.forMachine))})"
            case "CoreScore":
                return f"{of('forCoreGroup')}: {clean(get('capacity'))}"
            case "Gpu":
                return str(get("gpuModel"))
            case "Pairing":
                return f"{of('pairs')} with {of('withDeployment')}, {day(get('requestedAt'))}"
            case "MachineSettings":
                return f"{of('forMachine')} settings, from {day(get('effectiveFrom'))}"
            case "CapacityShare":
                return f"Share: {of('forPairing')}"
            case "MachineNeeds":
                return f"Machine needs of {of('appliesTo')}"
            case "Placement":
                return f"{of('forWork')} on {of('onCompute')}"
    except (AttributeError, KeyError, StopIteration, TypeError):
        pass  # A record missing what its name is made from: fall back to its id.
    return name(thing).removeprefix("sample-").replace("-", " ").capitalize()


def cell(value):
    """A value for the page: a link to a thing or class, or plain text."""
    if value is None:
        return None
    if value in things:
        return {"id": name(value)}
    if value in classes:
        return {"cls": name(value)}
    if isinstance(value, Literal) and value.datatype == XSD.dateTime:
        return {"time": str(value)}
    return {"text": clean(value)}


thing_json = {}
for thing, c in sorted(things.items(), key=lambda item: str(item[0])):
    facts = [[name(p), cell(o)] for p, o in data.predicate_objects(thing) if is_term(p)]
    facts.sort(key=lambda fact: (list(props).index(fact[0]), json.dumps(fact[1])))
    thing_json[name(thing)] = {
        "label": thing_label(thing), "cls": name(c), "comment": comment(thing), "facts": facts,
        "sample": (thing, RDF.type, None) not in onto,
    }

class_json = {}
for c in classes:
    children = sorted((name(k) for k in onto.subjects(RDFS.subClassOf, c)), key=lambda k: order.get(k, 0))
    class_json[name(c)] = {
        "label": label(c), "comment": comment(c), "parents": sorted(map(name, parents(c))), "children": children,
        "kind": "choices" if c in choice_sets else "umbrella" if children else "concept",
        "attributes": attributes.get(c, []), "rules": sorted(rules.get(c, [])),
    }

# --- Questions, answered from the sample --------------------------------------

# The only inference the questions need: a thing is also of its class's parents.
inferred = Graph()
inferred += data
grew = True
while grew:
    new = [(s, RDF.type, p) for s, _, c in inferred.triples((None, RDF.type, None)) for p in parents(c)]
    new = [t for t in new if t not in inferred]
    grew = bool(new)
    for triple in new:
        inferred.add(triple)

questions, wrong = [], 0
for path in sorted(p for layer in LAYERS for p in (layer / "questions").glob("*.rq")):
    text = path.read_text()
    tag = lambda key: (re.search(rf"^# @{key}\s+(.+)$", text, re.M) or ["", ""])[1].strip()
    result = inferred.query(text)
    rows = [[cell(value) for value in row] for row in result]
    expected = re.fullmatch(r"rows == (\d+)", tag("expect"))
    if expected and int(expected[1]) != len(rows):
        wrong += 1
        print(f"warning: {path.name} expects {expected[1]} rows, got {len(rows)}", file=sys.stderr)
    questions.append({
        "id": path.stem, "ask": tag("ask"), "why": tag("from"),
        "columns": [re.sub(r"(?<=[a-z])(?=[A-Z])", " ", str(v)).lower() for v in result.vars], "rows": rows,
        "query": "\n".join(line for line in text.splitlines() if not line.startswith("# @")).strip(),
    })

# --- Write --------------------------------------------------------------------

head = next(onto.subjects(RDF.type, OWL.Ontology))
payload = {
    "iri": str(head), "title": str(onto.value(head, DCTERMS.title)), "about": comment(head),
    "modified": str(onto.value(head, DCTERMS.modified)), "ruleCount": sum(map(len, rules.values())),
    "areas": areas, "classes": class_json, "props": props, "edges": edges, "things": thing_json, "questions": questions,
}
embedded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
page = (HERE / "template.html").read_text().replace("__DATA__", embedded, 1)
(HERE / "index.html").write_text(page)
print(f"explorer/index.html: {len(classes)} concepts, {len(props)} properties, {len(things)} things, "
      f"{len(questions)} questions ({wrong} with an unexpected row count), {len(page) // 1024} KB")
