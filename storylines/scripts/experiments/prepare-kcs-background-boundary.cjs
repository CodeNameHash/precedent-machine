'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {openOrdinarySourceStructuralDocument}=require('../../lib/storylines/ordinary-source-structural-profile');
const {buildBackgroundSection}=require('../../lib/storylines/background-section-source');
const {createLocalSourceBundle,saveLocalSourceBundle,loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const root=path.resolve(__dirname,'../..');
const oldFile=path.join(root,'.extract-runs/kcs-instruction13-bound-continuation-20261019/local-source-bundle.json');
const destination=path.join(root,'.extract-runs/kcs-background-v15-20261019');
const hash=b=>createHash('sha256').update(b).digest('hex');
const originalBytes=fs.readFileSync(oldFile),old=JSON.parse(originalBytes),p=old.package_document;
const document=openOrdinarySourceStructuralDocument(p).document;
const selected=buildBackgroundSection({document,canonicalBytes:Buffer.from(p.canonical_utf8_base64,'base64'),rawBytes:Buffer.from(p.exact_response_bytes_base64,'base64')});
assert.equal(selected.source_units.length,99);
assert.deepEqual(selected.source_units,old.source_units.slice(0,99));
assert.equal(selected.ordered_section.end_byte,375885);
const bundle=createLocalSourceBundle({transactionId:old.transaction_id,admissionSetId:old.admission_set_id,
  packageDocument:p,sourceUnits:selected.source_units,orderedSection:selected.ordered_section,sourceGaps:[]});
assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
saveLocalSourceBundle({directory:destination,bundle});
assert.equal(loadLocalSourceBundle({directory:destination}).bundle.bundle_id,bundle.bundle_id);
const receipt={schema:'kcs-background-boundary-review/1',old_file:oldFile,old_file_sha256:hash(originalBytes),
  original_bundle_id:old.bundle_id,corrected_bundle_id:bundle.bundle_id,original_units:183,corrected_units:99,
  exact_prefix:true,received_prefix_units:23,received_prefix_identical:true,
  boundary:selected.ordered_section.structural_provenance,
  filing:{issuer:'Kansas City Southern',issuer_cik:p.sec_identity.issuer_cik,accession:p.sec_identity.accession_number,
    form:'DEFM14A',document_date:'2021-11-03',filing_date:null,
    filing_date_note:'Saved filing body states document date November3. Filing-date index metadata not retained; last-modified is not treated as filing date.',
    parties:['Kansas City Southern','Canadian Pacific Railway Limited','Cygnus Merger Sub 1 Corporation','Cygnus Merger Sub 2 Corporation'],
    transaction:'September15,2021 acquisition agreement;2.884CPRLshares+$90perKCScommonshare, preferredshares$37.50cash.',
    source_url:p.validated_final_url,document_id:p.document_id,raw_sha256:p.raw_sha256,canonical_sha256:p.canonical_sha256},
  scope:'Background ends after September15 signing/CN termination payments, before Board recommendation and reasons. Reasons and post-transaction Board composition excluded. No claim that later supplements are covered.',
  responses_reused:0,provider_calls:0,acceptance:false};
fs.writeFileSync(path.join(destination,'boundary-review.json'),JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600});
assert.equal(hash(fs.readFileSync(oldFile)),hash(originalBytes));
console.log(JSON.stringify({destination,bundle_id:bundle.bundle_id,units:99,provider_calls:0}));
