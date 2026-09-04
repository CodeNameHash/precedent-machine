const GENERATED_BLOCKER_PREFIX = 'Generated work';

function isExternalWorkstream(workstream) {
  return workstream?.id?.startsWith('DA-') || workstream?.lane === 'deal_terms_external';
}

function buildRowIndex(roadmap) {
  const byId = new Map();
  for (const workstream of roadmap.workstreams || []) {
    byId.set(workstream.id, workstream);
    for (const child of workstream.children || []) {
      byId.set(child.id, child);
    }
  }
  for (const dependency of Object.values(roadmap.external_dependencies || {})) {
    byId.set(dependency.id, dependency);
  }
  return byId;
}

function classifyDependency(id, byId) {
  const dependency = byId.get(id);
  if (!dependency) return { id, name: id, kind: 'unknown', status: null };
  return {
    id,
    name: dependency.name || id,
    kind: isExternalWorkstream(dependency) ? 'external' : 'internal',
    status: dependency.status
  };
}

function splitDependencies(workstream, roadmap) {
  const byId = buildRowIndex(roadmap);
  const parent = (roadmap.workstreams || []).find((row) => (
    (row.children || []).some((child) => child.id === workstream.id)
  ));
  const effectiveStartAfter = [...new Set([
    ...(parent?.start_after || []),
    ...(workstream.start_after || [])
  ])];
  return {
    startAfter: effectiveStartAfter.map((id) => classifyDependency(id, byId)),
    completionRequires: (workstream.completion_requires || []).map((id) => classifyDependency(id, byId))
  };
}

function getWorkstreamDecisionBlockers(workstream, roadmap) {
  const decisionsById = new Map((roadmap.decision_gates || []).map((decision) => [decision.id, decision]));
  return (workstream.decision_requires || [])
    .map((id) => decisionsById.get(id))
    .filter(Boolean)
    .filter((decision) => decision.status !== 'approved')
    .map((decision) => ({ ...decision, kind: 'decision' }));
}

function getExternalDependencyBlockers(workstream, roadmap, kinds = ['startAfter', 'completionRequires']) {
  const dependencies = splitDependencies(workstream, roadmap);
  return kinds
    .flatMap((kind) => dependencies[kind] || [])
    .filter((item) => item.kind === 'external')
    .filter((item) => item.status !== 'complete');
}

function dedupeById(values) {
  const seen = new Set();
  return values.filter((value) => {
    if (seen.has(value.id)) return false;
    seen.add(value.id);
    return true;
  });
}

function formatBlockerList(values) {
  return values.map((value) => value.id).join(', ');
}

function formatDecisionBlockerList(values) {
  return values.map((value) => `${value.id} (${value.status})`).join(', ');
}

function formatCloseBlockerList(values) {
  return values.map((value) => (
    value.kind === 'decision' ? `${value.id} (${value.status})` : value.id
  )).join(', ');
}

function getChildProgressState(child, roadmap) {
  const dependencies = splitDependencies(child, roadmap);
  const startBlockers = dedupeById(dependencies.startAfter.filter((item) => item.status !== 'complete'));
  const closeDependencyBlockers = dedupeById(dependencies.completionRequires.filter((item) => item.status !== 'complete'));
  const decisionBlockers = getWorkstreamDecisionBlockers(child, roadmap);
  const runnable = child.status !== 'complete' && child.status !== 'blocked' && startBlockers.length === 0;
  const closeBlockers = dedupeById([...closeDependencyBlockers, ...decisionBlockers]);
  let executionLabel = 'Not started';
  if (child.status === 'complete') {
    executionLabel = 'Complete';
  } else if (child.status === 'in_progress') {
    executionLabel = startBlockers.length
      ? `In progress, start blocked by ${formatBlockerList(startBlockers)}`
      : (closeBlockers.length ? `In progress, close blocked by ${formatCloseBlockerList(closeBlockers)}` : 'In progress');
  } else if (child.status === 'blocked') {
    executionLabel = startBlockers.length
      ? `Blocked from start by ${formatBlockerList(startBlockers)}`
      : (closeBlockers.length ? `Blocked from close by ${formatCloseBlockerList(closeBlockers)}` : 'Blocked now');
  } else if (startBlockers.length) {
    executionLabel = `Blocked from start by ${formatBlockerList(startBlockers)}`;
  } else if (closeBlockers.length) {
    executionLabel = `Runnable now, blocked from close by ${formatCloseBlockerList(closeBlockers)}`;
  } else if (runnable) {
    executionLabel = 'Runnable now';
  }
  return {
    startBlockers,
    closeDependencyBlockers,
    decisionBlockers,
    closeBlockers,
    runnable,
    active: child.status === 'in_progress',
    blocked: child.status === 'blocked',
    executionLabel
  };
}

function isBlockedTaskProgress(progress) {
  return Boolean(progress?.blocked || progress?.startBlockers?.length || progress?.closeBlockers?.length);
}

function deriveGroupStatus(workstream, roadmap, generatedSummary) {
  const children = workstream.children || [];
  const parentDecisionBlockers = getWorkstreamDecisionBlockers(workstream, roadmap);
  const parentExternalBlockers = getExternalDependencyBlockers(workstream, roadmap, ['startAfter', 'completionRequires']);
  const childStates = children
    .filter((child) => child.status !== 'complete')
    .map((child) => ({ child, state: getChildProgressState(child, roadmap) }));
  const runnableChildren = childStates.filter(({ state }) => state.runnable).map(({ child }) => child.id);
  const activeChildren = childStates.filter(({ state }) => state.active).map(({ child }) => child.id);
  const blockedChildren = childStates.filter(({ state }) => state.blocked).map(({ child }) => child.id);
  const nestedExternalBlockers = dedupeById(childStates.flatMap(({ child, state }) => (
    [...state.startBlockers, ...state.closeDependencyBlockers]
      .filter((item) => item.kind === 'external')
      .map((item) => ({ ...item, id: `${child.id} → ${item.id}` }))
  )));
  const nestedDecisionBlockers = dedupeById(childStates.flatMap(({ child, state }) => (
    state.decisionBlockers.map((item) => ({ ...item, id: `${child.id} → ${item.id}` }))
  )));
  const allComplete = children.length > 0 && children.every((child) => child.status === 'complete');
  const generatedMissing = generatedSummary?.missing?.length ? generatedSummary.missing : [];
  const generatedBlockingCount = generatedSummary?.blockingCount || 0;
  const generatedBlockingStates = generatedSummary?.blockingStates || [];
  const generatedUnknownCount = generatedSummary?.unknownCount || 0;
  const generatedUnknownStates = generatedSummary?.unknownStates || [];
  const generatedValidationError = generatedSummary?.validationError || null;
  const generatedReady = !workstream.generated_children || generatedSummary?.ready;

  let status = 'not_started';
  if (allComplete && generatedReady && parentDecisionBlockers.length === 0 && parentExternalBlockers.length === 0) {
    status = 'complete';
  } else if (activeChildren.length || children.some((child) => child.status === 'complete')) {
    status = 'in_progress';
  } else if (
    !activeChildren.length
    && !runnableChildren.length
    && (
      blockedChildren.length
      || parentDecisionBlockers.length
      || parentExternalBlockers.length
      || generatedMissing.length
      || generatedBlockingCount
      || generatedUnknownCount
      || nestedDecisionBlockers.length
      || nestedExternalBlockers.length
    )
  ) {
    status = 'blocked';
  }

  const closeBlockerParts = [];
  if (parentDecisionBlockers.length) closeBlockerParts.push(`decision ${formatDecisionBlockerList(parentDecisionBlockers)}`);
  if (parentExternalBlockers.length) closeBlockerParts.push(`external ${formatBlockerList(parentExternalBlockers)}`);
  if (nestedDecisionBlockers.length) closeBlockerParts.push(`nested decision ${formatDecisionBlockerList(nestedDecisionBlockers)}`);
  if (nestedExternalBlockers.length) closeBlockerParts.push(`nested external ${formatBlockerList(nestedExternalBlockers)}`);
  if (generatedMissing.length) closeBlockerParts.push(`${GENERATED_BLOCKER_PREFIX.toLowerCase()} missing ${generatedMissing.join(', ')}`);
  if (generatedBlockingCount) closeBlockerParts.push(`${GENERATED_BLOCKER_PREFIX.toLowerCase()} outcomes ${generatedBlockingCount}`);
  if (generatedBlockingStates.length) closeBlockerParts.push(`${GENERATED_BLOCKER_PREFIX.toLowerCase()} states ${generatedBlockingStates.join(', ')}`);
  if (generatedUnknownCount) closeBlockerParts.push(`${GENERATED_BLOCKER_PREFIX.toLowerCase()} unknown ${generatedUnknownCount}`);
  if (generatedUnknownStates.length) closeBlockerParts.push(`${GENERATED_BLOCKER_PREFIX.toLowerCase()} unknown states ${generatedUnknownStates.join(', ')}`);
  if (generatedValidationError) closeBlockerParts.push(`${GENERATED_BLOCKER_PREFIX.toLowerCase()} invalid ${generatedValidationError}`);
  if (blockedChildren.length) closeBlockerParts.push(`blocked child ${blockedChildren.join(', ')}`);
  const closeBlockerText = closeBlockerParts.length ? closeBlockerParts.join(' · ') : null;
  const blocker = status === 'blocked'
    ? (closeBlockerText ? `Blocked now: ${closeBlockerText}` : null)
    : (closeBlockerText ? `Close blockers: ${closeBlockerText}` : null);
  const blockingChildChain = childStates.find(({ state }) => state.startBlockers.length || state.closeBlockers.length || state.blocked);
  const nextRunnableChild = runnableChildren.find((id) => id !== blockingChildChain?.child?.id) || null;

  return {
    status,
    decisionBlockers: parentDecisionBlockers,
    externalBlockers: dedupeById([...parentExternalBlockers, ...nestedExternalBlockers]),
    nestedDecisionBlockers,
    nestedExternalBlockers,
    runnableChildren,
    activeChildren,
    blockedChildren,
    nextRunnableChild,
    blockingChildId: blockingChildChain?.child?.id || null,
    blockingChildLabel: blockingChildChain
      ? `${blockingChildChain.child.id}: ${blockingChildChain.state.executionLabel}`
      : null,
    closeBlockerText,
    blocker
  };
}

function countDerivedBlockedExecutables(workstreams, roadmap, derivedMeta = {}) {
  return workstreams.reduce((count, workstream) => {
    if (!(workstream.children || []).length) {
      const derived = derivedMeta?.[workstream.id];
      return count + ((workstream.status !== 'complete' && (derived?.decisionBlockers?.length || derived?.externalBlockers?.length || derived?.status === 'blocked')) ? 1 : 0);
    }
    return count + (workstream.children || []).filter((child) => isBlockedTaskProgress(getChildProgressState(child, roadmap))).length;
  }, 0);
}

function countDerivedBlockedGroups(workstreams, derivedMeta = {}) {
  return workstreams.filter((workstream) => (workstream.children || []).length && derivedMeta?.[workstream.id]?.status === 'blocked').length;
}

module.exports = {
  buildRowIndex,
  countDerivedBlockedExecutables,
  countDerivedBlockedGroups,
  deriveGroupStatus,
  getChildProgressState,
  getExternalDependencyBlockers,
  getWorkstreamDecisionBlockers,
  isBlockedTaskProgress,
  isExternalWorkstream,
  splitDependencies
};
