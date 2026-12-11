// Live front for WebVOWL. No dependencies; runs in the "live" service of compose.yaml.
//
// It watches one ontology file, converts it to VOWL JSON with the OWL2VOWL
// converter in the engine container, serves the result where WebVOWL looks for
// a preset ontology (data/<name>.json), and tells open pages to reload.
// Every other request passes through to the engine untouched.

import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { basename, dirname, extname } from 'node:path';

const ENGINE = new URL(process.env.ENGINE_URL ?? 'http://engine:8080');
const ONTOLOGY_PATH = process.env.ONTOLOGY_PATH ?? '/work/ontology.ttl';
const PORT = Number(process.env.PORT ?? 8080);

const FILE_NAME = basename(ONTOLOGY_PATH);
// WebVOWL loads "#<name>" from "data/<name>.json".
const NAME = basename(FILE_NAME, extname(FILE_NAME));
const DATA_PATH = `/data/${encodeURIComponent(NAME)}.json`;
const EVENTS_PATH = '/__live/events';

const DEBOUNCE_MS = 120;
const POLL_MS = 1000;

/** What open pages are shown: the last good conversion and the latest error, if any. */
const state = { version: 0, json: null, error: null };
const clients = new Set();

function log(message) {
    console.log(`${new Date().toISOString().slice(11, 19)} ${message}`);
}

// --- Conversion -------------------------------------------------------------

class EngineUnreachable extends Error {}

async function engineFetch(path, init) {
    try {
        return await fetch(new URL(path, ENGINE), init);
    } catch (cause) {
        throw new EngineUnreachable(`WebVOWL engine is not reachable (${cause.cause?.code ?? cause.message})`);
    }
}

async function convert(content) {
    const sessionId = (await (await engineFetch('serverTimeStamp')).text()).trim();
    const form = new FormData();
    form.append('ontology', new Blob([content]), FILE_NAME);
    form.append('sessionId', sessionId);
    const response = await engineFetch('convert', { method: 'POST', body: form });
    const body = await response.text();
    if (response.ok) {
        try {
            JSON.parse(body);
            return body;
        } catch {
            // Fall through: the converter answered, but not with VOWL JSON.
        }
    }
    const status = await engineFetch(`loadingStatus?sessionId=${encodeURIComponent(sessionId)}`)
        .then((r) => r.text())
        .catch(() => '');
    throw new Error(cleanConverterMessage(status) || cleanConverterMessage(body) || `converter answered HTTP ${response.status}`);
}

/** The converter reports progress and errors as HTML fragments. */
function cleanConverterMessage(html) {
    const text = html
        .replace(/<br\s*\/?>|<\/(li|p|div)>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
    return (parserMessage(text) ?? text).slice(0, 2000);
}

// Which of the OWL API's parsers speaks for each file type.
const PARSERS = {
    '.ttl': /turtle/i,
    '.n3': /n3|turtle/i,
    '.nt': /ntriples/i,
    '.trig': /trig/i,
    '.jsonld': /jsonld/i,
    '.owl': /rdfxml/i,
    '.rdf': /rdfxml/i,
    '.xml': /rdfxml|owlxml/i,
    '.owx': /owlxml/i,
    '.ofn': /functional/i,
    '.omn': /manchester/i,
};

/**
 * A file that does not parse makes the OWL API try every parser it has and
 * print a stack trace for each. Keep what the parser for this file type said.
 */
function parserMessage(text) {
    const wanted = PARSERS[extname(FILE_NAME).toLowerCase()];
    if (!wanted || !text.includes('Detailed logs:')) return null;
    const messages = new Set();
    for (const section of text.split(/^-{20,}$/m)) {
        const found = section.match(/^Parser: (.+)\nStack trace:\n(.+)$/m);
        if (!found || !wanted.test(found[1])) continue;
        // The message and the first stack frame share a line, split by a run of spaces.
        const message = found[2].split(/\s{4,}/)[0].trim();
        if (message) messages.add(message);
    }
    return messages.size > 0 ? [...messages].join('\n') : null;
}

// --- Watching ---------------------------------------------------------------

let seenStat = null; // cheap check: skip reading when the file has not been touched
let seenHash = null; // real check: skip converting when the content is the same
let running = false;
let rerun = false;
let timer = null;
let resolveFirstRun;
const firstRun = new Promise((resolve) => (resolveFirstRun = resolve));

function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, DEBOUNCE_MS);
}

async function refresh() {
    if (running) {
        rerun = true;
        return;
    }
    running = true;
    try {
        await refreshOnce();
    } finally {
        running = false;
        resolveFirstRun();
        if (rerun) {
            rerun = false;
            schedule();
        }
    }
}

async function refreshOnce() {
    let info;
    try {
        info = await stat(ONTOLOGY_PATH);
    } catch (error) {
        setError(`Cannot read ${FILE_NAME}: ${error.code ?? error.message}`, `missing:${error.code}`);
        return;
    }
    const statKey = `${info.ino}:${info.size}:${info.mtimeMs}`;
    if (statKey === seenStat) return;

    let content;
    try {
        content = await readFile(ONTOLOGY_PATH);
    } catch (error) {
        setError(`Cannot read ${FILE_NAME}: ${error.code ?? error.message}`, `unreadable:${error.code}`);
        return;
    }
    // Some editors empty the file and then write it; wait for the second event.
    if (content.length === 0) return;

    const hash = createHash('sha256').update(content).digest('hex');
    if (hash === seenHash) {
        seenStat = statKey;
        return;
    }

    const started = Date.now();
    try {
        const json = await convert(content);
        seenStat = statKey;
        seenHash = hash;
        state.json = json;
        state.error = null;
        state.version += 1;
        log(`converted ${FILE_NAME} in ${Date.now() - started} ms (version ${state.version})`);
        broadcast();
    } catch (error) {
        if (error instanceof EngineUnreachable) {
            // Not the file's fault: leave it unseen so the next poll tries again.
            setError(error.message, 'engine');
            return;
        }
        seenStat = statKey;
        seenHash = hash;
        setError(`${FILE_NAME} did not convert:\n${error.message}`, `convert:${hash}`);
    }
}

let lastErrorKey = null;
function setError(message, key) {
    if (key === lastErrorKey && state.error === message) return;
    lastErrorKey = key;
    state.error = message;
    log(message.split('\n').join('\n         '));
    broadcast();
}

function broadcast() {
    if (!state.error) lastErrorKey = null;
    const frame = `event: state\ndata: ${JSON.stringify({ version: state.version, error: state.error })}\n\n`;
    for (const client of clients) client.write(frame);
}

try {
    watch(dirname(ONTOLOGY_PATH), (_event, changed) => {
        if (!changed || changed === FILE_NAME) schedule();
    });
} catch (error) {
    log(`file events are not available (${error.code ?? error.message}); polling only`);
}
// Safety net for mounts that drop events, and the retry when the engine was down.
setInterval(schedule, POLL_MS);
refresh();

// --- Page side --------------------------------------------------------------

/**
 * Runs in the browser, after WebVOWL's scripts and before it starts.
 * Serialized into the page by pageScript(); it must not use anything from this file.
 */
function client(config) {
    const { name, eventsPath, dataPattern } = config;
    const storageKey = `webvowl-live:${name}`;
    let loaded = config.version;
    let stale = false;
    let current = null; // the VOWL JSON the graph on screen was built from

    if (!location.hash) history.replaceState(null, '', `#${name}`);
    const showing = () => location.hash.split('#').pop() === name;

    // --- Layout memory ------------------------------------------------------
    // Converter ids change between conversions, so positions are stored under
    // keys made from IRIs and, for nodes that share an IRI (owl:Thing, literals),
    // from the properties around them.

    function layoutKeys(data) {
        const type = new Map();
        for (const list of [data.class, data.datatype, data.property]) {
            for (const entry of list ?? []) type.set(entry.id, entry.type);
        }
        const nodes = [...(data.classAttribute ?? []), ...(data.datatypeAttribute ?? [])];
        const properties = data.propertyAttribute ?? [];

        const base = new Map();
        const uses = new Map();
        for (const node of nodes) {
            const key = `${type.get(node.id)} ${node.iri ?? ''}`;
            base.set(node.id, key);
            uses.set(key, (uses.get(key) ?? 0) + 1);
        }
        const around = new Map();
        const note = (id, text) => around.set(id, [...(around.get(id) ?? []), text]);
        for (const property of properties) {
            const label = `${type.get(property.id)} ${property.iri ?? ''}`;
            note(property.domain, `${label} > ${base.get(property.range)}`);
            note(property.range, `${label} < ${base.get(property.domain)}`);
        }

        const keys = new Map();
        const taken = new Map();
        const assign = (id, key) => {
            const count = (taken.get(key) ?? 0) + 1;
            taken.set(key, count);
            keys.set(id, count === 1 ? key : `${key} #${count}`);
        };
        for (const node of nodes) {
            let key = base.get(node.id);
            if (uses.get(key) > 1) key += ` [${(around.get(node.id) ?? []).sort().join('; ')}]`;
            assign(node.id, `node ${key}`);
        }
        for (const property of properties) {
            const ends = `${keys.get(property.domain)} | ${keys.get(property.range)}`;
            assign(property.id, `property ${type.get(property.id)} ${property.iri ?? ''} | ${ends}`);
        }
        return keys;
    }

    function readLayout() {
        try {
            return JSON.parse(localStorage.getItem(storageKey));
        } catch {
            return null;
        }
    }

    /** Remember where everything is now. */
    function saveLayout() {
        if (!current || !showing()) return;
        const keys = layoutKeys(current);
        const positions = {};
        const keep = (id, item) => {
            const key = keys.get(id);
            if (key === undefined || !Number.isFinite(item.x) || !Number.isFinite(item.y)) return;
            const pinned = typeof item.pinned === 'function' && item.pinned() === true;
            positions[key] = [Math.round(item.x * 100) / 100, Math.round(item.y * 100) / 100, pinned ? 1 : 0];
        };
        eachPlaced(keep);
        if (Object.keys(positions).length === 0) return;

        const container = document.querySelector('svg.vowlGraph > g');
        const transform = container && d3.transform(container.getAttribute('transform'));
        const view = transform ? { zoom: transform.scale[0], translation: transform.translate } : null;
        try {
            localStorage.setItem(storageKey, JSON.stringify({ positions, view }));
        } catch {
            // Storage is full or blocked; the next load just lays out from scratch.
        }
    }

    /** Put remembered positions into freshly converted VOWL JSON; returns them by element id. */
    function applyLayout(data) {
        const placed = new Map();
        const layout = readLayout();
        if (!layout?.positions) return placed;
        const keys = layoutKeys(data);
        for (const list of [data.classAttribute, data.datatypeAttribute, data.propertyAttribute]) {
            for (const entry of list ?? []) {
                const position = layout.positions[keys.get(entry.id)];
                if (!position) continue;
                entry.pos = [position[0], position[1]];
                if (position[2]) entry.pinned = true;
                placed.set(entry.id, entry.pos);
            }
        }
        if (placed.size > 0 && layout.view) {
            data.settings = { ...data.settings, global: { ...data.settings?.global, ...layout.view } };
        }
        return placed;
    }

    /** The things the force simulation moves: class nodes and property labels. */
    function eachPlaced(visit) {
        d3.selectAll('svg.vowlGraph .node').each((node) => {
            if (node && typeof node.id === 'function' && typeof node.iri === 'function') visit(node.id(), node);
        });
        d3.selectAll('svg.vowlGraph .labelGroup').each((label) => {
            const property = label && typeof label.property === 'function' && label.property();
            if (property && typeof property.id === 'function') visit(property.id(), label);
        });
    }

    /**
     * WebVOWL starts its simulation hot on every load, which pushes even nodes
     * that were given positions far away. Put them back on every frame until
     * the simulation has cooled or the person takes hold of the graph.
     * Things without a remembered position stay free and settle around the rest.
     */
    function holdLayout(placedById) {
        let frames = 0;
        let calm = 0;
        let released = false;
        const release = () => (released = true);
        window.addEventListener('pointerdown', release, { capture: true, once: true });
        const step = () => {
            if (released) return;
            let moved = 0;
            eachPlaced((id, item) => {
                const position = placedById.get(id);
                if (!position || item.fixed) return;
                moved = Math.max(moved, Math.abs(item.x - position[0]), Math.abs(item.y - position[1]));
                item.x = item.px = position[0];
                item.y = item.py = position[1];
            });
            frames += 1;
            calm = moved < 0.25 ? calm + 1 : 0;
            if ((frames > 120 && calm > 60) || frames > 3000) return release();
            requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }

    // WebVOWL fetches its preset ontology with d3.xhr and reads only responseText.
    const xhr = d3.xhr;
    d3.xhr = function (url, mimeType, callback) {
        if (typeof callback !== 'function' || !new RegExp(dataPattern).test(String(url))) {
            return xhr.apply(this, arguments);
        }
        return xhr.call(this, url, mimeType, (error, request) => {
            if (error) return callback(error, request);
            let text = request.responseText;
            let placed = new Map();
            try {
                current = JSON.parse(text);
                const data = JSON.parse(text);
                placed = applyLayout(data);
                text = JSON.stringify(data);
            } catch {
                current = null;
            }
            callback(error, { responseText: text });
            if (placed.size > 0) holdLayout(placed);
        });
    };

    function reload() {
        saveLayout();
        location.reload();
    }
    // Also covers a manual refresh and closing the tab.
    window.addEventListener('pagehide', saveLayout);

    // --- Controls -----------------------------------------------------------

    const panel = 'position:fixed;z-index:99999;font:12px/1.4 system-ui,sans-serif;';
    let errorBox = null;
    function showError(message) {
        if (!message) {
            errorBox?.remove();
            errorBox = null;
            return;
        }
        if (!errorBox) {
            errorBox = document.createElement('pre');
            errorBox.style.cssText = `${panel}left:0;right:0;top:0;margin:0;padding:10px 14px;background:#7f1d1d;color:#fff;font-family:ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;max-height:40vh;overflow:auto;`;
            document.body.appendChild(errorBox);
        }
        errorBox.textContent = message + (loaded ? '\n\nShowing the last version that converted.' : '');
    }

    document.addEventListener('DOMContentLoaded', () => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'New layout';
        button.title = 'Forget the saved node positions and lay the graph out again';
        // Sits in the empty left end of WebVOWL's bottom menu bar.
        button.style.cssText = `${panel}left:10px;bottom:8px;padding:3px 8px;border:1px solid #6b7280;border-radius:4px;background:transparent;color:#e5e7eb;cursor:pointer;`;
        button.addEventListener('click', () => {
            current = null; // keeps pagehide from saving the layout again
            localStorage.removeItem(storageKey);
            location.reload();
        });
        document.body.appendChild(button);
    });

    // --- Updates ------------------------------------------------------------

    const source = new EventSource(eventsPath);
    source.addEventListener('state', (event) => {
        const next = JSON.parse(event.data);
        if (next.version !== loaded) {
            if (showing()) return reload();
            stale = true;
        }
        showError(showing() ? next.error : null);
    });
    window.addEventListener('hashchange', () => {
        if (stale && showing()) location.reload();
    });
}

function pageScript(version) {
    const config = {
        name: NAME,
        version,
        eventsPath: EVENTS_PATH.slice(1),
        dataPattern: `(^|/)data/${NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.json$`,
    };
    // "</" is escaped so nothing in the script can close the tag early.
    const code = `(${client.toString()})(${JSON.stringify(config)});`.replace(/<\//g, '<\\/');
    return `<script>${code}</script>`;
}

async function serveIndex(res) {
    await firstRun;
    const upstream = await engineFetch('index.html');
    const html = await upstream.text();
    const script = pageScript(state.version);
    const at = html.lastIndexOf('</body>');
    const page = at === -1 ? html + script : html.slice(0, at) + script + html.slice(at);
    res.writeHead(upstream.status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page);
}

/**
 * WebVOWL's stylesheet imports a font from Google Fonts, and the browser waits
 * on that request before it starts the app. Drop the import so every reload
 * stays local; the stylesheet's own fallback fonts take over.
 */
async function serveStyles(path, res) {
    const upstream = await engineFetch(path.slice(1));
    const css = (await upstream.text()).replace(/@import\s+url\([^)]*fonts\.googleapis\.com[^)]*\)\s*;?/g, '');
    res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'text/css',
        'cache-control': 'no-cache',
    });
    res.end(css);
}

async function serveData(res) {
    await firstRun;
    if (state.json === null) {
        res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end(state.error ?? 'No conversion yet.');
        return;
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(state.json);
}

function serveEvents(req, res) {
    res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
    });
    res.write(`retry: 1000\nevent: state\ndata: ${JSON.stringify({ version: state.version, error: state.error })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
}

function passThrough(req, res) {
    const upstream = httpRequest(
        {
            hostname: ENGINE.hostname,
            port: ENGINE.port || 80,
            path: req.url,
            method: req.method,
            headers: { ...req.headers, host: ENGINE.host },
        },
        (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        },
    );
    upstream.on('error', (error) => fail(res, error));
    req.pipe(upstream);
}

function fail(res, error) {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`WebVOWL engine error: ${error.message}`);
}

createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (read && (path === '/' || path === '/index.html')) return serveIndex(res).catch((error) => fail(res, error));
    if (read && path === DATA_PATH) return serveData(res).catch((error) => fail(res, error));
    if (read && path.endsWith('.css')) return serveStyles(path, res).catch((error) => fail(res, error));
    if (read && path === EVENTS_PATH) return serveEvents(req, res);
    passThrough(req, res);
}).listen(PORT, () => log(`watching ${ONTOLOGY_PATH}; serving on port ${PORT}`));

// Keep idle event streams open through proxies.
setInterval(() => {
    for (const client of clients) client.write(': keep-alive\n\n');
}, 25000);
