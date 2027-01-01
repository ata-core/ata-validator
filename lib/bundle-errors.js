'use strict';

// The error bodies of one compact bundle, with what repeats in them written
// once. Works on the text the error generator wrote, before the schema's own
// text is decoded (lib/schema-text.js): until then no name, message or pattern
// of a schema can hold a character of the code matched here.

// Every check of an error body reports with one of these. The path, the
// params and the message are expressions; the text has no raw line break
// inside a literal, so a report never runs past its line. Errors that carry
// more fields than these seven are not matched and stay as written.
const REPORT = /_e\.push\(\{code:'(ATA\d{4})',keyword:('\w+'),instancePath:([^\n]*?),schemaPath:('[^\n]*?'),params:([^\n]*?),message:([^\n]*?),docUrl:'https:\/\/ata-validator\.com\/e\/\1'\}\)/g;
const STOP = '});if(!_all)return{valid:false,errors:_e}';
const CP_LEN = /const _cpLen=\(s,e=s\.length\)=>\{[^\n]*return s\.length\}\n/g;
// Takes the same seven values in the order the literal evaluated them. Written
// once for all codes: one function per code came out larger compressed in a
// bundle of a few schemas.
const REPORT_FN = `function _ep(e,c,k,p,s,a,m){e.push({code:c,keyword:k,instancePath:p,schemaPath:s,params:a,message:m,docUrl:'https://ata-validator.com/e/'+c})}\n`;

// A bundle asks for every error, so a check never stops the walk. Only the
// functions of anyOf and oneOf branches are asked for less, each on a line of
// its own that names its path `_bpth`, and a definition's function where one
// of them calls it: a body that holds both keeps every stop.
function dropStops(body) {
  if (!body.includes('_bpth')) return body.split(STOP).join('})');
  const lines = body.split('\n');
  const inBranch = (line) => line.includes('_bpth');
  if (lines.some((line) => !inBranch(line) && /function \w*\([^)]*\b_all\b/.test(line))) return body;
  return lines.map((line) => (inBranch(line) ? line : line.split(STOP).join('})'))).join('\n');
}

// A text with every report written as a call of `name`.
function sharedReports(text, name) {
  return text.replace(REPORT, (_, code, keyword, path, schemaPath, params, message) =>
    `${name}(_e,'${code}',${keyword},${path},${schemaPath},${params},${message})`);
}

// Returns { decls, bodies }: what to declare at module scope, and the bodies
// that read it.
function shareReports(bodies) {
  const shared = bodies.map((body) => {
    let text = dropStops(body);
    if (text.split('_cpLen').length === 2) text = text.replace(CP_LEN, '');
    return sharedReports(text.replace(/\n\s+/g, '\n'), '_ep');
  });
  return { decls: shared.some((text) => text.includes('_ep(_e,')) ? REPORT_FN : '', bodies: shared };
}

module.exports = { shareReports, sharedReports };
