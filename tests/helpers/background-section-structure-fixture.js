const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore } = require('../../lib/storylines/released-shared-source-core');

const SEC_URL = 'https://www.sec.gov/Archives/edgar/data/0000000001/000000000126000001/example.htm';

function defaultHtml({ duplicateFullHeading = false, includeFullHeading = true, falseFurniture = false,
  internalSubheading = false, multilineParagraph = false, styledDivHeadings = false } = {}) {
  const fullHeading = styledDivHeadings
    ? '<div style="margin-left:20pt;margin-top:12pt;width:436pt;line-height:12pt;font-weight:bold"><font>Background of the Merger</font></div>'
    : '<p style="margin-top:18pt;margin-left:4%"><b><a name="background"></a>Background of the Merger</b></p>';
  const endHeading = styledDivHeadings
    ? '<div style="margin-left:20pt;margin-top:12pt;width:436pt;line-height:12pt;font-weight:bold"><font>Recommendation of the Board</font></div>'
    : '<p style="margin-top:18pt;margin-left:4%"><b><i><a name="recommendation"></a>Recommendation of the Board</i></b></p>';
  return `<!doctype html><html><body>
<p><b><a href="#background">Background of the Merger</a></b></p>
<p><b>Background of the Merger</b></p>
<p>Summary text that is outside the full narrative.</p>
${includeFullHeading ? fullHeading : ''}
<p>On 3 September, Café Alpha made an initial approach.</p>
${multilineParagraph ? '<p>First part of one paragraph.<br>Second part of the same paragraph.</p>' : ''}
${internalSubheading ? '<p style="margin-top:12pt;margin-left:2%"><b>Negotiations with Party Alpha</b></p><p>The process continued beneath the internal subheading.</p>' : ''}
<p>${falseFurniture ? '35' : 'The board met and discussed several paths.'}</p>
${falseFurniture ? '<p>Table of Contents</p>' : ''}
<p style="page-break-before:always"></p><hr>
<p align="center">34</p><h5><a href="#toc">Table of Contents</a></h5>
<p>The narrative continued after the page furniture.</p>
${duplicateFullHeading ? `${fullHeading}<p>A second candidate makes the section ambiguous.</p>` : ''}
${endHeading}
<p>Material after the selected section.</p>
</body></html>`;
}

async function createBackgroundSourceFixture(options = {}) {
  const rawBytes = Buffer.from(options.html || defaultHtml(options), 'utf8');
  const core = createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date('2026-09-05T12:00:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(rawBytes, {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-length': String(rawBytes.length) }
    })
  });
  const transactionId = await core.registerTransaction({
    target_identity: '0000000001',
    transaction_anchor: {
      issuer_cik: '0000000001',
      accession_number: '0000000001-26-000001',
      document_role: 'MERGER_PROXY_DEFINITIVE'
    },
    announced_transaction_ordinal: 0
  });
  const admissionSetId = await core.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: SEC_URL, source_role: 'MERGER_PROXY_DEFINITIVE' }]
  });
  const admission = await core.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonicalBytes = await core.readCanonicalBytes(document.admitted_source_id);
  return { core, transactionId, admissionSetId, document, canonicalBytes, rawBytes };
}

module.exports = { createBackgroundSourceFixture, defaultHtml };
