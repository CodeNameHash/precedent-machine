'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {gunzipSync}=require('node:zlib');
const {DatabaseSync}=require('node:sqlite');
const {withExactSpanReferences}=require('../../../../lib/product/span-text-references');
const [file,first,second,dir]=process.argv.slice(2);
const db=new DatabaseSync(file,{readOnly:true});
const questions=[
  'A: Is withholding limited to payments under enumerated sections?',
  'A: Are Permitted Sale Proceeds as well as the Spin-Off mentioned?',
  'A: Is the recipient of remitted deductions the applicable Taxing Authority?',
  'A: For shares cancelled under 3.2(b), does the opening appraisal rule expressly include or exclude them?',
  'A: A holder loses appraisal after the Effective Time. Is the default conversion dated when the right was lost or as of the Effective Time?',
  'A: Who may direct appraisal negotiations and can directions bind the Company before the Effective Time?',
  'A: What prior consent is needed to offer settlement and may it be unreasonably delayed?',
  'A: Is cash on hand for appraisal shares returned to Parent automatically or upon demand?',
  'B: List the ONLY two payment sections in the withholding authorization.',
  'B: To whom must the Withholding Agent reasonably cooperate and for what purpose?',
  'B: Does a mere deduction suffice to treat the amount as paid? Name the remittance qualification.',
  'Across A and B: which clause explicitly obligates reasonable cooperation to reduce withholding? Cite both requested operative roles.'
];
const input={source_closure:{operative:[],chapeau:[],full_section:[],definitions:[],cross_references:[]}};
for(const [id,party,ref,alias] of [[first,'A','3.7','h'],[first,'A','3.8','k'],[second,'B','2.5','m']]) {
  const row=db.prepare('SELECT start,end,body_gz FROM research_agreements JOIN research_agreement_sections USING(deal_id) WHERE deal_id=? AND reference=? AND part=1 ORDER BY start LIMIT 1').get(id,ref);
  const span={id:alias,deal:party,section:ref,start:row.start,end:row.end,exact_text:gunzipSync(row.body_gz).subarray(row.start,row.end).toString('utf8')};
  input.source_closure.operative.push(span);
  input.source_closure.full_section.push({...span,id:alias+'F'});
}
db.close();
const directions='Use only this packet. For questions 4 through 8 cite the full_section role requested by counsel, for question 11 cite the full_section role, and for every other question cite the operative role. Give the answers and span IDs. Do not infer a duty from silence.';
for(const [name,request] of [['a',input],['b',withExactSpanReferences(input)]]) fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify({directions,questions,request},null,0));
