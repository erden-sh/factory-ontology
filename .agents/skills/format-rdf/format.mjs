// Formats .ttl and .rq files in place with the formatter the Mentor VS Code
// extension (faubulous.mentor) bundles, using its default settings: 120
// columns, 4-space indent, a blank line between subjects.
// Usage: node format.mjs <file>... (prints each file it changed)
import { readFileSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';

const library = new URL('./dist/mentor-rdf-serializers.mjs', import.meta.url);
if (!existsSync(library)) {
    console.error('Build the formatter library first: see SKILL.md, "How it works".');
    process.exit(2);
}
const { TurtleFormatter, SparqlFormatter } = await import(library.href);

// Mentor's defaults (mentor.formatting.common.* and .sparql.*).
const common = { maxLineWidth: 120, indent: '    ', spaceBeforePunctuation: true, blankLinesBetweenSubjects: true };
const sparql = { ...common, uppercaseKeywords: false, alignPatterns: true, sameBraceLine: true, separateClauses: true };
let failed = false;
for (const file of process.argv.slice(2)) {
    const input = readFileSync(file, 'utf8');
    const formatter = file.endsWith('.rq') ? new SparqlFormatter() : new TurtleFormatter();
    try {
        const result = file.endsWith('.rq') ? formatter.formatFromText(input, sparql) : formatter.format(input, common);
        const output = typeof result === 'string' ? result : result.output;
        if (typeof output !== 'string' || output.trim() === '') throw new Error('formatter returned nothing');
        if (output !== input) {
            writeFileSync(file, output);
            console.log(`formatted ${file}`);
        }
    } catch (error) {
        failed = true;
        console.error(`${file}: ${error.message}`);
    }
}
process.exit(failed ? 1 : 0);
