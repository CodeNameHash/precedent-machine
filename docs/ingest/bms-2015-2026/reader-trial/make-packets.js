'use strict';

// node make-packets.js <directory containing myokardia's prepared files> <output-directory>
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { buildSourceClosure, sourceClosureForModel } = require('../../../../lib/product/source-context');
const { leanClosureForModel, spanAliases } = require('../../../../lib/product/agreement-draft');
const { withExactSpanReferences } = require('../../../../lib/product/ablation-span-references');

const questions = [
 'For amounts other than PSU payments under the payment section, identify who must pay, payment channel, and latest timing. Cite the operative span of the payment section.',
 'Can the company delay settlement of a PSU until the second payroll date after its vesting date? State the timing standard and triggering event. Cite the full_section span of the payment section.',
 'Compare an outstanding unexercised option with an outstanding unvested RSU. What per-share amount does each receive and does either bear interest? Cite the relevant award cross-reference span.',
 'Does the merger waive remaining PSU vesting conditions, including existing acceleration conditions? What is payable per underlying share? Cite the award cross-reference span.',
 'Does the ESPP provision permit increases to existing payroll deductions or purchase elections? Give the exception and identify who may participate. Cite the award cross-reference span.',
 'A PSU holder asserts all vesting conditions disappear and payment is due by the second payroll date after closing. Identify both operative clauses needed to assess the assertion. Cite the award cross-reference span and the payment section chapeau span.',
 'Under the tail provision, if a deal agreement is signed within the tail and closes later, does signing alone make the fee due? Give the ultimate payment deadline, window for signing, and replacement percentage. Cite the cross-reference entry for the fee section.'
];

function main(sourceDirectory, outputDirectory) {
  if (!sourceDirectory || !outputDirectory) throw Error('Expected source and output directories');
  const read = name => JSON.parse(gunzipSync(fs.readFileSync(path.join(sourceDirectory, name + '.json.gz'))));
  const sourceDocument = read('source');
  const agreementStructure = read('structure');
  const nodesById = new Map(agreementStructure.nodes.map(node => [node.node_id, node]));
  const node = agreementStructure.nodes.find(node => node.kind === 'SECTION' && node.reference === '2.04');
  const closure = buildSourceClosure({sourceDocument, agreementStructure, nodeId:node.node_id});
  const lean = leanClosureForModel(sourceClosureForModel(closure), {aliases:spanAliases(closure.spans), nodesById});
  const reference = span => nodesById.get(span.structure_node_id)?.reference || '2.04';
  const portable = span => ({
    span_id:span.span_id, reference:reference(span), start_byte:span.start_byte,
    end_byte:span.end_byte, exact_text:span.exact_text,
  });
  const source_closure = {
    operative:lean.operative.map(portable),
    chapeau:lean.chapeau.filter(span => reference(span) === '2.04').map(portable),
    definitions:lean.definitions.filter(span => reference(span) === '7.03').map(portable),
    full_section:portable(lean.full_section),
    cross_references:lean.cross_references.filter(span => ['2.03','7.03'].includes(reference(span))).map(portable),
  };
  const plain = {
    instructions:'Answer each numbered question from this packet only, in one or two sentences. For each conclusion cite the requested scope and the supplied span_id. If the requested answer cannot be determined, say so.',
    questions, source_closure,
  };
  fs.mkdirSync(outputDirectory, {recursive:true});
  for (const [key, packet] of [['j5',plain], ['r8',withExactSpanReferences(plain)]]) {
    const json = JSON.stringify(packet);
    fs.writeFileSync(path.join(outputDirectory, key + '.json'), json);
    console.log(key, Buffer.byteLength(json), createHash('sha256').update(json).digest('hex'));
  }
}

main(process.argv[2], process.argv[3]);
