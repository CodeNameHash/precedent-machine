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
  void env;
  return null;
}

function getProgrammeViewCapabilities(viewMode) {
  return CAPABILITIES[viewMode] || CAPABILITIES.preview_read_only;
}

module.exports = { getProgrammeViewCapabilities, getProgrammeViewMode };
