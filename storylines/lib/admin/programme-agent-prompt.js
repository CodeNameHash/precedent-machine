function formatPromptList(values) {
  return values?.length ? values.join(', ') : 'None';
}

function buildAgentPrompt(brief) {
  if (!brief) return '';
  const checked = brief.review_state === 'checked';
  const lines = [
    `${checked ? 'Implement' : 'Review'} workstream brief ${brief.workstream_id}: ${brief.title}.`,
    '',
    `Status: ${checked ? 'execution-ready after independent brief review' : 'drafted for review, do not implement'}.`,
    checked ? 'Goal: deliver only the owned branch-sized outcome.' : 'Goal: find concrete defects before execution.',
    '',
    'Authority',
    `- Repository: ${brief.base_repository || 'Not set'}`,
    `- Base commit: ${brief.base_commit || 'Not set'}`,
    `- ${checked ? 'Branch' : 'Proposed branch'}: ${brief.branch || 'Not set'}`,
    `- Owner: ${brief.owner || 'Unassigned'}`,
    '',
    checked ? 'Execution boundary' : 'Scope summary',
    `- Files owned: ${formatPromptList(brief.files_owned)}`,
    `- Read-only inputs: ${formatPromptList(brief.files_read_only)}`,
    `- Start after: ${formatPromptList(brief.start_after)}`,
    `- Completion requires: ${formatPromptList(brief.completion_requires)}`,
    '',
    'Acceptance commands',
    ...(brief.acceptance_commands || []).map((command) => `- ${command}`),
    '',
    'Instructions'
  ];
  if (!checked) {
    lines.push(
      '- Do not implement.',
      '- Audit scope, dependencies, file ownership, acceptance criteria, acceptance commands and hidden assumptions.',
      '- Return only concrete defects and exact proposed edits.',
      '- Do not change legal taxonomy or expand scope.'
    );
  } else {
    lines.push(
      '- Read the full JSON brief before editing.',
      '- Change only files in files_owned. Treat files_read_only as read-only.',
      '- Do not expand scope or make an unresolved legal classification.',
      '- Run every acceptance command.',
      '- Commit and push the branch. Do not merge.',
      '- Return the commit SHA, changed files, command results and any exact blocker using return_contract.'
    );
  }
  return [
    ...lines,
    '',
    'Full brief JSON follows.',
    JSON.stringify(brief, null, 2)
  ].join('\n');
}

module.exports = {
  buildAgentPrompt
};
