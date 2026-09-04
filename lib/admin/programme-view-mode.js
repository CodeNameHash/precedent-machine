const CAPABILITIES = Object.freeze({
  local_editor: Object.freeze({
    readOnly: false,
    canSaveProposal: true,
    canEditProposal: true,
    canLoadBriefs: true,
    canLoadFeatures: true,
    canCopyAgentPrompt: true,
    canDownloadRoadmap: true
  }),
  preview_read_only: Object.freeze({
    readOnly: true,
    canSaveProposal: false,
    canEditProposal: false,
    canLoadBriefs: false,
    canLoadFeatures: false,
    canCopyAgentPrompt: false,
    canDownloadRoadmap: true
  })
});

function getProgrammeViewMode(env = process.env) {
  if (env.NODE_ENV === 'development') return 'local_editor';
  if (env.VERCEL_ENV === 'preview') return 'preview_read_only';
  return null;
}

function getProgrammeViewCapabilities(viewMode) {
  return CAPABILITIES[viewMode] || CAPABILITIES.preview_read_only;
}

module.exports = { getProgrammeViewCapabilities, getProgrammeViewMode };
