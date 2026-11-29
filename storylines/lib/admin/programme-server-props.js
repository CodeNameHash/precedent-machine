const { buildProgrammePageProps } = require('./programme-page-props');
const { getProgrammeViewCapabilities, getProgrammeViewMode } = require('./programme-view-mode');

async function getProgrammeServerSideProps(rootDir, env = process.env) {
  const viewMode = getProgrammeViewMode(env);
  if (!viewMode) return { notFound: true };

  const props = await buildProgrammePageProps(rootDir);
  if (viewMode === 'preview_read_only') {
    props.savedProposal = null;
    props.savedProposalStale = false;
    props.savedProposalDigest = null;
  }

  return { props: { ...props, viewMode } };
}

module.exports = {
  getProgrammeServerSideProps,
  getProgrammeViewCapabilities,
  getProgrammeViewMode
};
