import Head from 'next/head';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './programme.module.css';
import { storylinesRoot } from '../../../storylines/lib/root.js';
const { buildAgentPrompt } = require('../../../storylines/lib/admin/programme-agent-prompt');
const { getProgrammeViewCapabilities } = require('../../../storylines/lib/admin/programme-view-mode');
const { getPlainEnglishDescription } = require('../../../storylines/lib/admin/programme-description');
const {
  countDerivedBlockedExecutables,
  countDerivedBlockedGroups,
  deriveGroupStatus,
  getChildProgressState,
  getExternalDependencyBlockers,
  getWorkstreamDecisionBlockers,
  isExternalWorkstream,
  splitDependencies
} = require('../../../storylines/lib/admin/programme-derivation');

const GATES = ['M0', 'M1', 'M2', 'M3', 'M4'];

const LANE_LABELS = {
  programme: 'Programme design',
  shared_foundation: 'Shared foundation',
  core_product: 'Core product',
  core_deal_facts: 'Overview facts',
  sale_process: 'Sale Process',
  deal_terms: 'Deal Terms integration',
  closing: 'Closing',
  opinions_projections: 'Opinions + Projections',
  management_interests: 'Management + Interests',
  operations: 'Security + access',
  proof_and_release: 'Proof + release',
  public_scale: 'Public scale',
  deal_terms_external: 'Deal Terms producer'
};

const STATUS_LABELS = {
  not_started: 'Not started',
  in_progress: 'In progress',
  blocked: 'Blocked',
  complete: 'Complete',
  external: 'External'
};
const DECISION_STATUS_ORDER = ['open', 'approved', 'rejected', 'superseded'];

function getVisibleWorkstreams(roadmap) {
  return roadmap.workstreams.filter((workstream) => !isExternalWorkstream(workstream));
}

function getInternalDependencyIds(workstream, roadmap) {
  const dependencies = splitDependencies(workstream, roadmap);
  return {
    startAfter: dependencies.startAfter.filter((item) => item.kind === 'internal').map((item) => item.id),
    completionRequires: dependencies.completionRequires.filter((item) => item.kind === 'internal').map((item) => item.id)
  };
}

function dependencySummary(row, roadmap) {
  const internalDependencies = getInternalDependencyIds(row, roadmap);
  return {
    startAfter: internalDependencies.startAfter,
    completionRequires: internalDependencies.completionRequires,
    all: [...internalDependencies.startAfter, ...internalDependencies.completionRequires]
  };
}

function searchableWorkstreamText(workstream, roadmap) {
  const dependencies = splitDependencies(workstream, roadmap);
  const dependencyText = [...dependencies.startAfter, ...dependencies.completionRequires]
    .flatMap((item) => [item.id, item.name, item.kind, item.status])
    .filter(Boolean);
  const childText = getChildTasks(workstream).flatMap((child) => [
    child.id,
    child.name,
    ...(child.start_after || []),
    ...(child.completion_requires || []),
    ...(child.decision_requires || [])
  ]);
  return [
    workstream.id,
    workstream.name,
    LANE_LABELS[workstream.lane] || workstream.lane,
    ...(workstream.decision_requires || []),
    ...dependencyText,
    ...childText
  ].filter(Boolean).join(' ').toLowerCase();
}

function getChildTasks(workstream) {
  return workstream.children || [];
}

function hasChildren(workstream) {
  return getChildTasks(workstream).length > 0;
}

function childSelectionId(parentId, childId) {
  return `${parentId}::${childId}`;
}

function parseSelectionId(value) {
  if (!value) return null;
  const [parentId, childId] = value.split('::');
  if (!childId) return { kind: 'workstream', workstreamId: parentId };
  return { kind: 'child', workstreamId: parentId, childId };
}

function findSelection(roadmap, selectionId) {
  const parsed = parseSelectionId(selectionId);
  if (!parsed) return null;
  const workstream = roadmap.workstreams.find((item) => item.id === parsed.workstreamId);
  if (!workstream) return null;
  if (parsed.kind === 'workstream') return { ...parsed, workstream };
  const child = getChildTasks(workstream).find((item) => item.id === parsed.childId);
  if (!child) return null;
  return { ...parsed, workstream, child };
}

function getExecutableTaskCount(workstreams) {
  return workstreams.reduce((count, workstream) => count + (hasChildren(workstream) ? getChildTasks(workstream).length : 1), 0);
}

function getExecutableBriefCount(workstreams, briefState) {
  return workstreams.reduce((count, workstream) => {
    if (!hasChildren(workstream)) return count + (workstream.brief_review_state === briefState ? 1 : 0);
    return count + getChildTasks(workstream).filter((child) => child.brief_review_state === briefState).length;
  }, 0);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function estimateLabel(workstream) {
  if (workstream.min_days !== null && workstream.max_days !== null) {
    return workstream.min_days === workstream.max_days
      ? `${workstream.min_days} days`
      : `${workstream.min_days}-${workstream.max_days} days`;
  }
  if (workstream.estimate_kind === 'external') return workstream.external_date || 'Date needed';
  if (workstream.estimate_kind === 'measured') return 'Awaiting five-deal manual-manifest pilot';
  if (workstream.estimate_kind === 'formula') return 'Calculated later';
  return 'Estimate incomplete';
}

function formatRange(min, max) {
  if (min == null || max == null) return 'Estimate pending';
  return min === max ? `${min} focused days` : `${min}-${max} focused days`;
}

function describeGeneratedSummary(summary) {
  if (!summary) return 'No generated-work contract.';
  const parts = [];
  if (summary.missing.length) parts.push(`missing artefacts ${summary.missing.join(', ')}`);
  if (summary.resultCount) parts.push(`${summary.resultCount} result file${summary.resultCount === 1 ? '' : 's'}`);
  if (summary.memberCount) parts.push(`${summary.memberCount} member outcome${summary.memberCount === 1 ? '' : 's'}`);
  if (summary.blockingCount) parts.push(`${summary.blockingCount} blocking`);
  if (summary.acceptedCount) parts.push(`${summary.acceptedCount} accepted`);
  if (summary.unknownCount) parts.push(`${summary.unknownCount} unknown`);
  if (summary.validationError) parts.push(`invalid ${summary.validationError}`);
  return parts.length ? parts.join(' · ') : 'Generated artefacts not present yet.';
}

function getGeneratedStageLine(workstream, summary) {
  if (!workstream.generated_children) return null;
  return `Generated work: ${describeGeneratedSummary(summary)}`;
}

function getStageLabel(workstream, roadmap) {
  const milestone = (roadmap?.milestones || []).find((row) => row.id === workstream.gate);
  if (milestone?.id === 'M4') return 'After launch';
  if (milestone?.id === 'M3' || workstream.lane === 'public_scale') return 'Public launch';
  return 'Internal proof';
}

function findApprovalFlow(workstream, approvalFlowsByWorkstream) {
  return approvalFlowsByWorkstream?.[workstream.id] || null;
}

function formatApprovalFlow(flow) {
  if (!flow) return null;
  return `Approval: ${[
    flow.candidateChildId || 'candidate child needed',
    flow.decisionId || 'decision needed',
    flow.verifierChildId || 'verifier child needed',
    flow.approvalRecordPath || 'approval record path needed'
  ].join(' → ')}`;
}

function getDecisionTaskBlocks(decision, roadmap, approvalFlowsByWorkstream) {
  return (roadmap.workstreams || [])
    .filter((workstream) => !isExternalWorkstream(workstream))
    .flatMap((workstream) => {
      const directChildren = getChildTasks(workstream).filter((child) => (child.decision_requires || []).includes(decision.id));
      const approvalFlow = findApprovalFlow(workstream, approvalFlowsByWorkstream);
      const flowBlocks = approvalFlow?.decisionId === decision.id
        ? [
            approvalFlow.candidateChildId ? `${workstream.id} · ${approvalFlow.candidateChildId} prepares candidate` : null,
            approvalFlow.verifierChildId ? `${workstream.id} · ${approvalFlow.verifierChildId} verifies approval` : null
          ].filter(Boolean)
        : [];
      return [
        ...directChildren.map((child) => `${workstream.id} · ${child.id} requires decision`),
        ...flowBlocks
      ];
    });
}

function getTimingDetailLines(workstream, childChain) {
  const lines = [];
  if (hasChildren(workstream)) {
    if (childChain?.path?.length) {
      lines.push(`Build chain: ${childChain.path.join(' → ')} · ${formatRange(childChain.min, childChain.max)}`);
    }
  }
  if (workstream.estimate_kind === 'formula') {
    lines.push(`Measured execution later: ${workstream.estimate_basis}`);
  } else if (workstream.estimate_kind === 'measured') {
    lines.push(`Measured stage: ${workstream.estimate_basis}`);
  } else if (workstream.estimate_kind === 'staged') {
    lines.push(`Stage basis: ${workstream.estimate_basis}`);
  } else if (!hasChildren(workstream) && workstream.estimate_basis) {
    lines.push(`Basis: ${workstream.estimate_basis}`);
  }
  return lines;
}

function getChildChain(workstream) {
  const children = getChildTasks(workstream);
  if (!children.length) return null;
  const byId = new Map(children.map((child) => [child.id, child]));
  const memo = new Map();
  function visit(id, trail = new Set()) {
    if (memo.has(id)) return memo.get(id);
    const child = byId.get(id);
    if (!child || trail.has(id)) return { min: 0, max: 0, path: [] };
    const nextTrail = new Set(trail).add(id);
    const deps = [...(child.start_after || []), ...(child.completion_requires || [])].filter((dep) => byId.has(dep));
    const depChains = deps.map((dep) => visit(dep, nextTrail));
    const bestDep = depChains.reduce((best, current) => (current.max > (best?.max ?? -1) ? current : best), null);
    const ownMin = child.status === 'complete' ? 0 : (child.min_days ?? 0);
    const ownMax = child.status === 'complete' ? 0 : (child.max_days ?? ownMin);
    const result = {
      min: (bestDep?.min ?? 0) + ownMin,
      max: (bestDep?.max ?? 0) + ownMax,
      path: [...(bestDep?.path || []), id]
    };
    memo.set(id, result);
    return result;
  }
  const candidates = children.filter((child) => child.status !== 'complete');
  if (!candidates.length) return null;
  return candidates
    .map((child) => visit(child.id))
    .reduce((best, current) => (current.max > (best?.max ?? -1) ? current : best), null);
}

function deriveWorkstreamMeta(roadmap, generatedSummaries, approvalFlowsByWorkstream) {
  return Object.fromEntries(roadmap.workstreams.map((workstream) => {
    if (!hasChildren(workstream)) {
      const childChain = null;
      return [workstream.id, {
        status: workstream.status,
        decisionBlockers: getWorkstreamDecisionBlockers(workstream, roadmap),
        externalBlockers: getExternalDependencyBlockers(workstream, roadmap),
        childChain,
        blocker: getWorkstreamDecisionBlockers(workstream, roadmap)[0]
          ? `Decision block: ${getWorkstreamDecisionBlockers(workstream, roadmap).map((item) => item.id).join(', ')}`
          : (getExternalDependencyBlockers(workstream, roadmap)[0]
            ? `External block: ${getExternalDependencyBlockers(workstream, roadmap).map((item) => item.id).join(', ')}`
            : null),
        timingDetails: getTimingDetailLines(workstream, childChain),
        generatedLine: null,
        stageLabel: getStageLabel(workstream, roadmap),
        approvalLine: null
      }];
    }
    const childChain = getChildChain(workstream);
    const groupDerived = deriveGroupStatus(workstream, roadmap, generatedSummaries?.[workstream.id] || null);
    const approvalFlow = findApprovalFlow(workstream, approvalFlowsByWorkstream);
    return [workstream.id, {
      ...groupDerived,
      childChain,
      timingDetails: getTimingDetailLines(workstream, childChain),
      generatedLine: getGeneratedStageLine(workstream, generatedSummaries?.[workstream.id] || null),
      stageLabel: getStageLabel(workstream, roadmap),
      approvalFlow,
      approvalLine: formatApprovalFlow(approvalFlow)
    }];
  }));
}

function formatLabel(value) {
  if (value == null || value === '') return 'None';
  return String(value).replaceAll('_', ' ');
}

function formatFeatureValue(value) {
  if (value == null || value === '') return 'None';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, nested]) => nested != null && (!Array.isArray(nested) || nested.length))
      .map(([key, nested]) => `${formatLabel(key)}: ${formatFeatureValue(nested)}`)
      .join(' · ') || 'None';
  }
  return String(value);
}

function getDecisionStatusCounts(decisions) {
  return DECISION_STATUS_ORDER.reduce((counts, status) => ({ ...counts, [status]: decisions.filter((decision) => decision.status === status).length }), {});
}

function getDecisionBlockersForMilestone(milestone, decisionsById) {
  return (milestone?.decision_requires || [])
    .map((id) => decisionsById.get(id))
    .filter(Boolean)
    .filter((decision) => decision.status !== 'approved');
}

function getCurrentMilestone(roadmap, gateFilter) {
  if (gateFilter !== 'all') return roadmap.milestones.find((milestone) => milestone.id === gateFilter) || null;
  return roadmap.milestones.find((milestone) => {
    const required = milestone.decision_requires || [];
    return required.length && required.some((decisionId) => {
      const decision = roadmap.decision_gates?.find((item) => item.id === decisionId);
      return decision && decision.status !== 'approved';
    });
  }) || roadmap.milestones[0] || null;
}

function getDecisionBlocks(decision, roadmap) {
  const milestones = (roadmap.milestones || []).filter((milestone) => (milestone.decision_requires || []).includes(decision.id));
  return milestones.map((milestone) => `${milestone.id} ${milestone.name}`);
}

function getDecisionDependencySummary(decision, decisionsById) {
  return (decision.depends_on || []).map((id) => {
    const match = decisionsById.get(id);
    return match ? `${match.id} ${match.name}` : id;
  });
}

function getFeatureLifecycleLabel(feature) {
  const horizonLabel = formatLabel(feature.horizon);
  const statusLabel = formatLabel(feature.status);
  return `${horizonLabel} · ${statusLabel}`;
}

function getFeatureProducerSummary(feature) {
  const kind = feature.producer_kind || 'unspecified';
  if (kind === 'local_workstream') {
    return {
      label: 'Local DS workstream',
      detail: formatFeatureValue(feature.producer_ref || feature.depends_on_workstreams)
    };
  }
  if (kind === 'federated') {
    return {
      label: 'Federated dependency',
      detail: 'DS consumes released producer output. External Deal Terms work is not run in this programme view.'
    };
  }
  if (kind === 'future_unassigned') {
    return {
      label: 'Future external or unassigned work',
      detail: 'Tracked as a future dependency. Not a live DS build task.'
    };
  }
  if (kind === 'external') {
    return {
      label: 'External dependency',
      detail: 'Not a DS build task.'
    };
  }
  return {
    label: formatLabel(kind),
    detail: feature.producer || 'No producer summary'
  };
}

function downloadJson(filename, value) {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function buildProposalPayload({ suppliedRoadmap, roadmap, scopeNotes, newIdeas, expectedSavedDigest }) {
  const changedTasks = roadmap.workstreams.filter((workstream) => {
    const original = suppliedRoadmap.workstreams.find((item) => item.id === workstream.id);
    return !same(workstream, original) || Boolean(scopeNotes[workstream.id]);
  });
  const childTaskChanges = roadmap.workstreams.flatMap((workstream) => {
    const original = suppliedRoadmap.workstreams.find((item) => item.id === workstream.id);
    const originalChildren = new Map(getChildTasks(original).map((child) => [child.id, child]));
    return getChildTasks(workstream)
      .filter((child) => !same(child, originalChildren.get(child.id)) || Boolean(scopeNotes[childSelectionId(workstream.id, child.id)]))
      .map((child) => ({
        parent_id: workstream.id,
        child_id: child.id,
        before: originalChildren.get(child.id) || null,
        proposed: child,
        scope_note: scopeNotes[childSelectionId(workstream.id, child.id)] || null
      }));
  });
  return {
    schema_version: 1,
    based_on: {
      roadmap_updated_on: suppliedRoadmap.updated_on,
      roadmap_schema_version: suppliedRoadmap.schema_version,
      roadmap_digest: suppliedRoadmap.roadmap_digest
    },
    expected_saved_digest: expectedSavedDigest,
    task_changes: changedTasks.map((workstream) => ({
      id: workstream.id,
      before: suppliedRoadmap.workstreams.find((item) => item.id === workstream.id),
      proposed: workstream,
      scope_note: scopeNotes[workstream.id] || null
    })),
    child_task_changes: childTaskChanges,
    feature_additions: newIdeas
  };
}

function applySavedProposal(baseRoadmap, proposal) {
  const roadmap = clone(baseRoadmap);
  const scopeNotes = {};
  for (const change of proposal?.task_changes || []) {
    roadmap.workstreams = (roadmap.workstreams || []).map((workstream) => workstream.id === change.id ? change.proposed : workstream);
    if (change.scope_note) scopeNotes[change.id] = change.scope_note;
  }
  for (const change of proposal?.child_task_changes || []) {
    roadmap.workstreams = (roadmap.workstreams || []).map((workstream) => {
      if (workstream.id !== change.parent_id) return workstream;
      return {
        ...workstream,
        children: (workstream.children || []).map((child) => child.id === change.child_id ? change.proposed : child)
      };
    });
    if (change.scope_note) scopeNotes[`${change.parent_id}::${change.child_id}`] = change.scope_note;
  }
  return {
    roadmap,
    scopeNotes,
    featureAdditions: proposal?.feature_additions || []
  };
}

function DependencyList({ title, values }) {
  if (!values.length) return null;
  return (
    <div className={styles.dependencyLine}>
      <span>{title}</span>
      {values.map((value) => typeof value === 'string' ? value : `${value.id} ${value.name}`).join(', ')}
    </div>
  );
}

function ChildDependencyList({ title, values }) {
  if (!values.length) return null;
  return (
    <div className={styles.dependencyLine}>
      <span>{title}</span>
      {values.join(', ')}
    </div>
  );
}

function DependencyChips({ values }) {
  if (!values?.length) return null;
  return (
    <div className={styles.dependencyChips}>
      {values.map((value) => (
        <span key={value.id} className={styles.dependencyChip}>{value.id}</span>
      ))}
    </div>
  );
}

function TaskCard({ workstream, roadmap, selected, changed, onSelect, childCount, expanded, onToggleChildren, derived }) {
  const internalDependencies = dependencySummary(workstream, roadmap);
  const isGroup = hasChildren(workstream);
  const childLabel = workstream.generated_children
    ? `${childCount} control tasks + generated tranches`
    : `${childCount} child task${childCount === 1 ? '' : 's'}`;
  return (
    <div className={styles.taskCluster}>
      <button
        className={`${styles.taskCard} ${styles[`status_${derived.status}`]} ${selected ? styles.selected : ''} ${isGroup ? styles.groupCard : ''}`}
        onClick={() => onSelect(workstream.id)}
        type="button"
      >
        <span className={styles.taskTopline}>
          <strong>{workstream.id}</strong>
          <span>{isGroup ? `Programme group · ${STATUS_LABELS[derived.status] || derived.status}` : STATUS_LABELS[derived.status]}</span>
        </span>
        <span className={styles.taskName}>{workstream.name}</span>
        <span className={styles.taskSummary}>{getPlainEnglishDescription(workstream)}</span>
        <span className={styles.taskDetail}>Stage: {derived.stageLabel}</span>
        <span className={styles.taskTiming}>{isGroup ? childLabel : `Estimate: ${estimateLabel(workstream).replace('days', 'focused days')}`}</span>
        {derived.timingDetails?.map((line) => <span key={line} className={styles.taskDetail}>{line}</span>)}
        {derived.nextRunnableChild ? <span className={styles.taskDetail}>Next runnable child: {derived.nextRunnableChild}</span> : null}
        {derived.blockingChildLabel ? <span className={styles.taskDetail}>Blocking child chain: {derived.blockingChildLabel}</span> : null}
        {derived.generatedLine ? <span className={styles.taskDetail}>{derived.generatedLine}</span> : null}
        {derived.approvalLine ? <span className={styles.taskDetail}>{derived.approvalLine}</span> : null}
        {!derived.blockingChildLabel && derived.blocker ? <span className={styles.taskBlocker}>{derived.blocker}</span> : null}
        {derived.externalBlockers?.length ? <DependencyChips values={derived.externalBlockers} /> : null}
        {internalDependencies.startAfter.length ? <span className={styles.taskDependency}>After {internalDependencies.startAfter.join(', ')}</span> : null}
        {internalDependencies.completionRequires.length ? <span className={styles.taskDependency}>Needs {internalDependencies.completionRequires.join(', ')}</span> : null}
        {changed ? <span className={styles.changedMark}>Proposed edit</span> : null}
      </button>
      {childCount ? (
        <button className={styles.childToggle} type="button" onClick={() => onToggleChildren(workstream.id)} aria-expanded={expanded}>
          {expanded ? 'Hide child tasks' : 'Show child tasks'} · {childCount}
        </button>
      ) : null}
    </div>
  );
}

function ReadOnlyField({ label, value }) {
  return (
    <div className={styles.readOnlyField}>
      <span>{label}</span>
      <p>{value || 'None'}</p>
    </div>
  );
}

function TaskEditor({ workstream, roadmap, note, onChange, onNoteChange, onClose, onReset, changed, derived }) {
  if (!workstream) {
    return (
      <aside className={styles.inspectorEmpty}>
        <p>Select a task.</p>
        <span>Its scope, dependencies and estimate will appear here.</span>
      </aside>
    );
  }

  const setList = (field, value) => {
    onChange(field, value.split(',').map((item) => item.trim()).filter(Boolean));
  };
  const dependencies = splitDependencies(workstream, roadmap);
  const internalStart = dependencies.startAfter.filter((item) => item.kind === 'internal');
  const internalClose = dependencies.completionRequires.filter((item) => item.kind === 'internal');
  const externalStart = dependencies.startAfter.filter((item) => item.kind === 'external');
  const externalClose = dependencies.completionRequires.filter((item) => item.kind === 'external');
  const childTasks = getChildTasks(workstream);
  const isDerivedGroup = hasChildren(workstream);
  const approvalLine = derived.approvalLine;

  return (
    <aside className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <div>
          <span className={styles.eyebrow}>{workstream.id} · {workstream.gate}</span>
          <h2>{workstream.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close task editor">Close</button>
      </div>

      {isDerivedGroup ? (
        <div className={styles.readOnlyGrid}>
          <ReadOnlyField label="Name" value={workstream.name} />
          <ReadOnlyField label="Derived status" value={STATUS_LABELS[derived.status] || derived.status} />
          <ReadOnlyField label="Gate" value={workstream.gate} />
          <ReadOnlyField label="Stage" value={derived.stageLabel} />
          <ReadOnlyField label="Estimate" value={estimateLabel(workstream)} />
          <ReadOnlyField label="Start after" value={workstream.start_after.join(', ')} />
          <ReadOnlyField label="Must finish before this closes" value={workstream.completion_requires.join(', ')} />
          <ReadOnlyField label="Runnable now" value={derived.runnableChildren?.join(', ')} />
          <ReadOnlyField label="Next runnable child" value={derived.nextRunnableChild} />
          <ReadOnlyField label="Blocking child chain" value={derived.blockingChildLabel} />
          <ReadOnlyField label="Close blockers" value={derived.closeBlockerText} />
        </div>
      ) : (
        <>
          <label>
            Name
            <input value={workstream.name} onChange={(event) => onChange('name', event.target.value)} />
          </label>

          <div className={styles.fieldPair}>
            <label>
              Status
              <select value={workstream.status} onChange={(event) => onChange('status', event.target.value)}>
                {Object.entries(STATUS_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <label>
              Gate
              <select value={workstream.gate} onChange={(event) => onChange('gate', event.target.value)}>
                {GATES.map((gate) => <option value={gate} key={gate}>{gate}</option>)}
              </select>
            </label>
          </div>

          {['fixed', 'staged'].includes(workstream.estimate_kind) ? (
            <div className={styles.fieldPair}>
              <label>
                Minimum days
                <input
                  type="number"
                  min="0"
                  value={workstream.min_days ?? ''}
                  onChange={(event) => onChange('min_days', event.target.value === '' ? null : Number(event.target.value))}
                />
              </label>
              <label>
                Maximum days
                <input
                  type="number"
                  min="0"
                  value={workstream.max_days ?? ''}
                  onChange={(event) => onChange('max_days', event.target.value === '' ? null : Number(event.target.value))}
                />
              </label>
            </div>
          ) : null}
          {workstream.estimate_kind === 'external' ? (
            <label>
              External target date
              <input type="date" value={workstream.external_date || ''} onChange={(event) => onChange('external_date', event.target.value || null)} />
            </label>
          ) : null}

          <label>
            Start after
            <input value={workstream.start_after.join(', ')} onChange={(event) => setList('start_after', event.target.value)} />
          </label>
          <label>
            Must finish before this closes
            <input value={workstream.completion_requires.join(', ')} onChange={(event) => setList('completion_requires', event.target.value)} />
          </label>
        </>
      )}
      <label>
        Scope proposal
        <textarea
          rows="5"
          value={note || ''}
          placeholder="Describe the proposed scope change and why it is needed."
          onChange={(event) => onNoteChange(event.target.value)}
        />
      </label>

      <div className={styles.referenceBlock}>
        <span>Estimate basis</span>
        <p>{workstream.estimate_basis}</p>
        {derived.timingDetails?.length ? (
          <>
            <span>Stage timing</span>
            <div className={styles.childList}>
              {derived.timingDetails.map((line) => <p key={line}>{line}</p>)}
            </div>
          </>
        ) : null}
        {derived.blocker ? (
          <>
            <span>Blocker reason</span>
            <p>{derived.blocker}</p>
          </>
        ) : null}
        {isDerivedGroup && derived.runnableChildren?.length ? (
          <>
            <span>Runnable child tasks</span>
            <p>{derived.runnableChildren.join(', ')}</p>
          </>
        ) : null}
        {derived.generatedLine ? (
          <>
            <span>Generated work</span>
            <p>{derived.generatedLine}</p>
          </>
        ) : null}
        {approvalLine ? (
          <>
            <span>Approval path</span>
            <p>{approvalLine}</p>
          </>
        ) : null}
        <DependencyList title="Internal start after" values={internalStart} />
        <DependencyList title="Internal close blockers" values={internalClose} />
        <DependencyList title="External input before start" values={externalStart} />
        <DependencyList title="External input before close" values={externalClose} />
        <span>Brief</span>
        <p>{workstream.brief_path || 'Owned by the external producer.'}</p>
        {childTasks.length ? (
          <>
            <span>Child tasks</span>
            <div className={styles.childList}>
              {childTasks.map((child) => <p key={child.id}>{child.id} · {child.name}</p>)}
              <p>Select a child task in Flow or Tasks to copy its agent prompt.</p>
            </div>
          </>
        ) : null}
        {workstream.generated_children ? (
          <>
            <span>Generated scale tasks</span>
            <div className={styles.childList}>
              <p>Plan: {workstream.generated_children.plan_path}</p>
              <p>IDs: {workstream.generated_children.id_pattern}</p>
              <p>Results: {workstream.generated_children.result_root}</p>
              <p>Completion evidence: {workstream.generated_children.completion_evidence_path}</p>
              <p>Reducer: {workstream.generated_children.completion_reducer_child_id}</p>
              <p>Terminal outcomes: {workstream.generated_children.terminal_outcomes.join(', ')}</p>
              <p>Open outcome: {workstream.generated_children.non_terminal_outcomes.join(', ')}</p>
            </div>
          </>
        ) : null}
      </div>

      {changed ? <button className={styles.resetButton} type="button" onClick={onReset}>Discard this proposal</button> : null}
    </aside>
  );
}

function TaskDetails({ workstream, roadmap, onClose, derived }) {
  const dependencies = splitDependencies(workstream, roadmap);
  const internalStart = dependencies.startAfter.filter((item) => item.kind === 'internal');
  const internalClose = dependencies.completionRequires.filter((item) => item.kind === 'internal');
  const externalStart = dependencies.startAfter.filter((item) => item.kind === 'external');
  const externalClose = dependencies.completionRequires.filter((item) => item.kind === 'external');

  return (
    <aside className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <div>
          <span className={styles.eyebrow}>{workstream.id} · {workstream.gate} · task details</span>
          <h2>{workstream.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close task details">Close</button>
      </div>
      <div className={styles.readOnlyGrid}>
        <ReadOnlyField label="What this does" value={getPlainEnglishDescription(workstream)} />
        <ReadOnlyField label="Status" value={STATUS_LABELS[derived.status] || derived.status} />
        <ReadOnlyField label="Stage" value={derived.stageLabel} />
        <ReadOnlyField label="Estimate" value={estimateLabel(workstream)} />
        <ReadOnlyField label="Start after" value={(workstream.start_after || []).join(', ')} />
        <ReadOnlyField label="Must finish before this closes" value={(workstream.completion_requires || []).join(', ')} />
        <ReadOnlyField label="Next available step" value={derived.nextRunnableChild} />
        <ReadOnlyField label="Close blockers" value={derived.closeBlockerText} />
      </div>
      <div className={styles.referenceBlock}>
        <span>Estimate basis</span>
        <p>{workstream.estimate_basis}</p>
        {derived.blocker ? <><span>Blocker reason</span><p>{derived.blocker}</p></> : null}
        <DependencyList title="Internal start dependencies" values={internalStart} />
        <DependencyList title="Internal close dependencies" values={internalClose} />
        <DependencyList title="External input before start" values={externalStart} />
        <DependencyList title="External input before close" values={externalClose} />
      </div>
    </aside>
  );
}

function FlowView({ roadmap, initialRoadmap, query, gateFilter, selectedId, setSelectedId, expandedIds, onToggleChildren, onOpenDecisions, derivedMeta }) {
  const visibleWorkstreams = useMemo(() => getVisibleWorkstreams(roadmap), [roadmap]);
  const decisionsById = useMemo(() => new Map((roadmap.decision_gates || []).map((decision) => [decision.id, decision])), [roadmap]);
  const currentMilestone = useMemo(() => getCurrentMilestone(roadmap, gateFilter), [roadmap, gateFilter]);
  const openDecisionBlockers = useMemo(() => getDecisionBlockersForMilestone(currentMilestone, decisionsById), [currentMilestone, decisionsById]);
  const lanes = useMemo(() => {
    const laneMap = new Map();
    for (const workstream of visibleWorkstreams) {
      if (gateFilter !== 'all' && workstream.gate !== gateFilter) continue;
      if (query && !searchableWorkstreamText(workstream, roadmap).includes(query)) continue;
      if (!laneMap.has(workstream.lane)) laneMap.set(workstream.lane, []);
      laneMap.get(workstream.lane).push(workstream);
    }
    return [...laneMap.entries()];
  }, [visibleWorkstreams, query, gateFilter, roadmap]);

  return (
    <div className={styles.flowScroll}>
      {currentMilestone && openDecisionBlockers.length ? (
        <div className={styles.flowDecisionCallout}>
          <strong>{openDecisionBlockers.length} open decision{openDecisionBlockers.length === 1 ? '' : 's'}</strong>
          <span>block {currentMilestone.id} {currentMilestone.name}</span>
          <button type="button" onClick={() => onOpenDecisions(currentMilestone.id)}>View in Decisions</button>
        </div>
      ) : null}
      <div className={styles.flowGrid}>
        <div className={`${styles.flowCell} ${styles.laneCorner}`}>Workstream</div>
        {roadmap.milestones.map((milestone) => (
          <div className={`${styles.flowCell} ${styles.gateHead}`} key={milestone.id}>
            <span>{milestone.id}</span>
            <strong>{milestone.name}</strong>
          </div>
        ))}
        {lanes.map(([lane, workstreams]) => (
          <div className={styles.laneRow} key={lane}>
            <div className={`${styles.flowCell} ${styles.laneHead}`}>
              <strong>{LANE_LABELS[lane] || lane}</strong>
              <span>{workstreams.length} group{workstreams.length === 1 ? '' : 's'} · {getExecutableTaskCount(workstreams)} task{getExecutableTaskCount(workstreams) === 1 ? '' : 's'}</span>
            </div>
            {roadmap.milestones.map((milestone) => {
              const tasks = workstreams.filter((workstream) => workstream.gate === milestone.id);
              return (
                <div className={`${styles.flowCell} ${styles.gateCell} ${tasks.length ? '' : styles.emptyGateCell}`} key={milestone.id}>
                  <div className={styles.gateCellHeader}>
                    <span>{milestone.id}</span>
                    <strong>{milestone.name}</strong>
                  </div>
                  {tasks.map((workstream) => (
                    <div className={styles.flowStep} key={workstream.id}>
                      <TaskCard
                        workstream={workstream}
                        roadmap={roadmap}
                        selected={selectedId === workstream.id}
                        changed={!same(workstream, initialRoadmap.workstreams.find((item) => item.id === workstream.id))}
                        onSelect={setSelectedId}
                        childCount={getChildTasks(workstream).length}
                        expanded={expandedIds.includes(workstream.id)}
                        onToggleChildren={onToggleChildren}
                        derived={derivedMeta[workstream.id]}
                      />
                      {expandedIds.includes(workstream.id) ? (
                        <div className={styles.childRail}>
                          {getChildTasks(workstream).map((child) => (
                            <button className={`${styles.childCard} ${selectedId === childSelectionId(workstream.id, child.id) ? styles.selectedChild : ''}`} type="button" key={child.id} onClick={() => setSelectedId(childSelectionId(workstream.id, child.id))}>
                              {(() => {
                                const progress = getChildProgressState(child, roadmap);
                              return (
                                <>
                                  <strong>{child.id}</strong>
                                  <span>{child.name}</span>
                                  <span className={styles.childSummary}>{getPlainEnglishDescription(child)}</span>
                                  <small>{progress.executionLabel}</small>
                                  <small>{child.min_days !== null && child.max_days !== null ? `${child.min_days}-${child.max_days} focused days` : 'Estimate pending'}</small>
                                  <small>Start after: {(child.start_after || []).join(', ') || 'None'}</small>
                                    <small>Close blockers: {[...(child.completion_requires || []), ...(child.decision_requires || [])].join(', ') || 'None'}</small>
                                  </>
                                );
                              })()}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function DecisionRegister({ roadmap, approvalFlowsByWorkstream, query, milestoneFilter, onOpenFlow }) {
  const [expandedDecisionId, setExpandedDecisionId] = useState(null);
  const decisions = useMemo(() => roadmap.decision_gates || [], [roadmap]);
  const decisionsById = useMemo(() => new Map(decisions.map((decision) => [decision.id, decision])), [decisions]);
  const counts = useMemo(() => getDecisionStatusCounts(decisions), [decisions]);
  const visible = decisions.filter((decision) => {
    const blocks = getDecisionBlocks(decision, roadmap);
    const taskBlocks = getDecisionTaskBlocks(decision, roadmap, approvalFlowsByWorkstream);
    if (milestoneFilter !== 'all' && !blocks.some((value) => value.startsWith(`${milestoneFilter} `))) return false;
    return !query || `${decision.id} ${decision.name} ${decision.status} ${decision.authority || ''} ${decision.authority_ref || ''} ${blocks.join(' ')} ${taskBlocks.join(' ')}`.toLowerCase().includes(query);
  });

  return (
    <section className={styles.decisionLayout}>
      <div className={styles.decisionIntro}>
        <strong>Decision gates from ROADMAP</strong>
        <span>Open items block milestone progress until the named authority decides them.</span>
      </div>
      <div className={styles.decisionSummary}>
        {DECISION_STATUS_ORDER.map((status) => (
          <div key={status}>
            <strong>{counts[status] || 0}</strong>
            <span>{formatLabel(status)}</span>
          </div>
        ))}
      </div>
      <div className={styles.decisionTable}>
        {visible.map((decision) => {
          const expanded = expandedDecisionId === decision.id;
          const blocks = getDecisionBlocks(decision, roadmap);
          const dependencies = getDecisionDependencySummary(decision, decisionsById);
          const taskBlocks = getDecisionTaskBlocks(decision, roadmap, approvalFlowsByWorkstream);
          return (
            <article key={decision.id} className={`${styles.decisionCard} ${expanded ? styles.decisionCardExpanded : ''}`}>
              <button
                className={styles.decisionToggle}
                type="button"
                onClick={() => setExpandedDecisionId(expanded ? null : decision.id)}
                aria-expanded={expanded}
              >
                <span>{decision.id}</span>
                <div>
                  <h3>{decision.name}</h3>
                  <p>{taskBlocks.length ? `Blocks ${taskBlocks.join(', ')}` : blocks.length ? `Blocks ${blocks.join(', ')}` : 'No linked task block recorded.'}</p>
                </div>
                <div>
                  <strong>{formatLabel(decision.status)}</strong>
                  <span>{decision.authority || 'No authority set'}</span>
                </div>
              </button>
              {expanded ? (
                <div className={styles.decisionInspector}>
                  <div className={styles.featureMetaGrid}>
                    <div>
                      <span>Status</span>
                      <p>{formatLabel(decision.status)}</p>
                    </div>
                    <div>
                      <span>Task blocks</span>
                      <p>{taskBlocks.length ? taskBlocks.join(', ') : 'None'}</p>
                    </div>
                    <div>
                      <span>Milestone blocks</span>
                      <p>{blocks.length ? blocks.join(', ') : 'None'}</p>
                    </div>
                    <div>
                      <span>Depends on</span>
                      <p>{dependencies.length ? dependencies.join(', ') : 'None'}</p>
                    </div>
                    <div>
                      <span>Authority</span>
                      <p>{decision.authority || 'None'}</p>
                    </div>
                  </div>
                  <div className={styles.featureRuleBlock}>
                    <span>Authority source</span>
                    <p>{decision.authority_ref || 'None'}</p>
                  </div>
                  <div className={styles.featureMetaGrid}>
                    <div>
                      <span>Decided on</span>
                      <p>{decision.decided_on || 'Pending'}</p>
                    </div>
                    <div>
                      <span>Evidence</span>
                      <p>{decision.evidence_ref || 'Pending'}</p>
                    </div>
                  </div>
                  {blocks.length ? (
                    <button className={styles.inlineDecisionLink} type="button" onClick={() => onOpenFlow(blocks[0].split(' ')[0])}>
                      Open blocking milestone in Flow
                    </button>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function TaskTable({ roadmap, initialRoadmap, query, gateFilter, selectedId, setSelectedId, expandedIds, onToggleChildren, derivedMeta }) {
  const rows = getVisibleWorkstreams(roadmap).filter((workstream) => {
    if (gateFilter !== 'all' && workstream.gate !== gateFilter) return false;
    return !query || searchableWorkstreamText(workstream, roadmap).includes(query);
  });
  return (
    <div className={styles.tableWrap}>
      <table className={styles.taskTable}>
        <thead><tr><th>ID</th><th>Task</th><th>Lane</th><th>Status</th><th>Estimate</th><th>Dependencies</th></tr></thead>
        <tbody>
          {rows.map((workstream) => {
            const changed = !same(workstream, initialRoadmap.workstreams.find((item) => item.id === workstream.id));
            const childTasks = getChildTasks(workstream);
            const internalDependencies = dependencySummary(workstream, roadmap);
            const derived = derivedMeta[workstream.id];
            return (
              <Fragment key={workstream.id}>
              <tr className={selectedId === workstream.id ? styles.activeRow : ''} onClick={() => setSelectedId(workstream.id)}>
                <td><strong>{workstream.id}</strong>{changed ? <i>Edited</i> : null}</td>
                <td>{workstream.name}{workstream.generated_children ? ' · generated tranches after frozen plan' : ''}{childTasks.length ? <button className={styles.inlineChildToggle} type="button" onClick={(event) => { event.stopPropagation(); onToggleChildren(workstream.id); }}>{expandedIds.includes(workstream.id) ? 'Hide children' : 'Show children'}</button> : null}</td>
                <td>{LANE_LABELS[workstream.lane] || workstream.lane}</td>
                <td>{childTasks.length ? `Group · ${STATUS_LABELS[derived.status] || derived.status}` : STATUS_LABELS[derived.status] || derived.status}</td>
                <td>{[estimateLabel(workstream), `Stage: ${derived.stageLabel}`, ...(derived.timingDetails || []), derived.generatedLine, derived.approvalLine].filter(Boolean).join(' · ')}</td>
                <td>{[derived.blocker, internalDependencies.all.join(', ') || 'None'].filter(Boolean).join(' · ')}</td>
              </tr>
              {expandedIds.includes(workstream.id) ? childTasks.map((child) => {
                const progress = getChildProgressState(child, roadmap);
                return (
                <tr
                  className={`${styles.childTableRow} ${selectedId === childSelectionId(workstream.id, child.id) ? styles.activeRow : ''}`}
                  key={child.id}
                  onClick={() => setSelectedId(childSelectionId(workstream.id, child.id))}
                >
                  <td><strong>{child.id}</strong></td>
                  <td>{child.name}</td>
                  <td>Child task</td>
                  <td>{progress.executionLabel}</td>
                  <td>{child.min_days !== null && child.max_days !== null ? `Estimate: ${child.min_days}-${child.max_days} focused days` : 'Estimate pending'}</td>
                  <td>{[`Start: ${(child.start_after || []).join(', ') || 'None'}`, `Close: ${[...(child.completion_requires || []), ...(child.decision_requires || [])].join(', ') || 'None'}`].join(' · ')}</td>
                </tr>
                );
              }) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FeatureRegister({ features, featureSummary, query, horizon, onHorizon, newIdeas, setNewIdeas, loading, loadError }) {
  const [expandedFeatureId, setExpandedFeatureId] = useState(null);
  const [draft, setDraft] = useState({ name: '', module: '', horizon: 'future', note: '' });
  const loadedFeatures = Array.isArray(features?.features) ? features.features : [];
  const loadedFeatureTotal = loadedFeatures.length || featureSummary?.total || 0;
  const allFeatures = [...loadedFeatures, ...newIdeas];
  const horizonCounts = loadedFeatures.length
    ? allFeatures.reduce((counts, feature) => ({ ...counts, [feature.horizon]: (counts[feature.horizon] || 0) + 1 }), {})
    : Object.fromEntries(Object.entries(featureSummary?.horizonCounts || {}).map(([key, value]) => [key, value + (newIdeas.filter((idea) => idea.horizon === key).length)]));
  const visible = allFeatures.filter((feature) => {
    if (horizon !== 'all' && feature.horizon !== horizon) return false;
    return !query || `${feature.id} ${feature.name} ${feature.module} ${feature.surface || ''}`.toLowerCase().includes(query);
  });

  function addIdea(event) {
    event.preventDefault();
    if (!draft.name.trim()) return;
    setNewIdeas((ideas) => [...ideas, { ...draft, id: `IDEA-${String(ideas.length + 1).padStart(3, '0')}`, status: 'proposal_only' }]);
    setDraft({ name: '', module: '', horizon: 'future', note: '' });
  }

  return (
    <div className={styles.featureLayout}>
      <section>
        <div className={styles.featureIntro}>
          <strong>Proof, public launch and future proposals</strong>
          <span>This is the durable idea register. Adding an idea does not authorise implementation.</span>
        </div>
        <div className={styles.subnav}>
          {['all', 'proof', 'public_scale', 'future'].map((value) => (
            <button className={horizon === value ? styles.activeSubnav : ''} type="button" onClick={() => onHorizon(value)} key={value}>
              {value === 'all' ? `All ${loadedFeatureTotal + newIdeas.length}` : `${value.replace('_', ' ')} ${horizonCounts[value] || 0}`}
            </button>
          ))}
        </div>
        {loading ? <p className={styles.fieldHint}>Loading feature register.</p> : null}
        {loadError ? <p className={styles.fieldHint}>Feature load failed: {loadError}</p> : null}
        {!loading && !loadError && !loadedFeatures.length ? <p className={styles.fieldHint}>Feature register loads on demand.</p> : null}
        <div className={styles.featureTable}>
          {visible.map((feature) => {
            const expanded = expandedFeatureId === feature.id;
            const producerSummary = getFeatureProducerSummary(feature);
            return (
              <article key={feature.id} className={`${styles.featureCard} ${expanded ? styles.featureCardExpanded : ''}`}>
                <button
                  className={styles.featureToggle}
                  type="button"
                  onClick={() => setExpandedFeatureId(expanded ? null : feature.id)}
                  aria-expanded={expanded}
                >
                  <span>{feature.id}</span>
                  <div>
                    <h3>{feature.name}</h3>
                    <p>{feature.surface || feature.note || 'No surface summary.'}</p>
                  </div>
                  <div>
                    <strong>{formatLabel(feature.module)}</strong>
                    <span>{getFeatureLifecycleLabel(feature)}</span>
                  </div>
                </button>
                {expanded ? (
                  <div className={styles.featureInspector}>
                    <div className={styles.featureMetaGrid}>
                      <div>
                        <span>Lifecycle status</span>
                        <p>{getFeatureLifecycleLabel(feature)}</p>
                      </div>
                      <div>
                        <span>Delivery status</span>
                        <p>{formatLabel(feature.delivery_status)}</p>
                      </div>
                      <div>
                        <span>Producer kind</span>
                        <p>{producerSummary.label}</p>
                      </div>
                      <div>
                        <span>Producer ref</span>
                        <p>{formatFeatureValue(feature.producer_ref)}</p>
                      </div>
                    </div>
                    <div className={styles.featureRuleBlock}>
                      <span>Producer summary</span>
                      <p>{producerSummary.detail}</p>
                    </div>
                    <div className={styles.featureMetaGrid}>
                      <div>
                        <span>Source docs</span>
                        <p>{formatFeatureValue(feature.source_documents)}</p>
                      </div>
                      <div>
                        <span>Dependencies</span>
                        <p>{formatFeatureValue(feature.depends_on_workstreams)}</p>
                      </div>
                      <div>
                        <span>Feature deps</span>
                        <p>{formatFeatureValue(feature.depends_on_features)}</p>
                      </div>
                      <div>
                        <span>External deps</span>
                        <p>{formatFeatureValue(feature.depends_on_external)}</p>
                      </div>
                    </div>
                    <div className={styles.featureRuleBlock}>
                      <span>Evidence rule</span>
                      <p>{feature.evidence_rule || 'None'}</p>
                    </div>
                    <div className={styles.featureRuleBlock}>
                      <span>Correction rule</span>
                      <p>{feature.correction_rule || 'None'}</p>
                    </div>
                    {feature.pass_test ? (
                      <div className={styles.featureRuleBlock}>
                        <span>Pass test</span>
                        <p>{feature.pass_test}</p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>
      <form className={styles.ideaForm} onSubmit={addIdea}>
        <span className={styles.eyebrow}>Proposal only</span>
        <h2>Add an idea</h2>
        <label>Name<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>Module<input value={draft.module} onChange={(event) => setDraft({ ...draft, module: event.target.value })} placeholder="For example, closing" /></label>
        <label>Horizon<select value={draft.horizon} onChange={(event) => setDraft({ ...draft, horizon: event.target.value })}><option value="proof">Proof</option><option value="public_scale">Public launch</option><option value="future">Future</option></select></label>
        <label>Why<textarea rows="5" value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label>
        <button type="submit">Add to proposal</button>
      </form>
    </div>
  );
}

function FeatureSummary({ featureSummary }) {
  return (
    <section className={styles.featureLayout}>
      <div>
        <div className={styles.featureIntro}>
          <strong>Feature register summary</strong>
          <span>The preview shows totals only. Open the local editor to review or propose individual features.</span>
        </div>
        <div className={styles.metrics}>
          <div><strong>{featureSummary?.total || 0}</strong><span>all features</span></div>
          <div><strong>{featureSummary?.horizonCounts?.proof || 0}</strong><span>internal proof</span></div>
          <div><strong>{featureSummary?.horizonCounts?.public_scale || 0}</strong><span>public launch</span></div>
          <div><strong>{featureSummary?.horizonCounts?.future || 0}</strong><span>future</span></div>
        </div>
      </div>
    </section>
  );
}

function ChildTaskEditor({ workstream, roadmap, child, brief, briefState, briefLoadError, briefLoading, approvalRecordPath, note, onChange, onNoteChange, onClose, onReset, onCopyPrompt, copied, changed }) {
  const setList = (field, value) => {
    onChange(field, value.split(',').map((item) => item.trim()).filter(Boolean));
  };
  const progress = getChildProgressState(child, roadmap);
  return (
    <aside className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <div>
          <span className={styles.eyebrow}>{workstream.id} group · child task</span>
          <h2>{child.id} · {child.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close child task editor">Close</button>
      </div>

      <div className={styles.referenceBlock}>
        <span>Parent group</span>
        <p>{workstream.id} · {workstream.name}</p>
        <span>Stage</span>
        <p>{getStageLabel(workstream, roadmap)}</p>
        <span>Execution state</span>
        <p>{progress.executionLabel}</p>
      </div>

      <div className={styles.fieldPair}>
        <label>
          Status
          <select value={child.status} onChange={(event) => onChange('status', event.target.value)}>
            {Object.entries(STATUS_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <label>
          Owner
          <input value={child.owner || ''} onChange={(event) => onChange('owner', event.target.value || null)} />
        </label>
      </div>

      <div className={styles.fieldPair}>
        <label>
          Minimum days
          <input
            type="number"
            min="0"
            value={child.min_days ?? ''}
            onChange={(event) => onChange('min_days', event.target.value === '' ? null : Number(event.target.value))}
          />
        </label>
        <label>
          Maximum days
          <input
            type="number"
            min="0"
            value={child.max_days ?? ''}
            onChange={(event) => onChange('max_days', event.target.value === '' ? null : Number(event.target.value))}
          />
        </label>
      </div>

      <label>
        Start after
        <input value={(child.start_after || []).join(', ')} onChange={(event) => setList('start_after', event.target.value)} />
      </label>
      <label>
        Must finish before this closes
        <input value={(child.completion_requires || []).join(', ')} onChange={(event) => setList('completion_requires', event.target.value)} />
      </label>
      <div className={styles.readOnlyField}>
        <span>Decision requires</span>
        <p>{(child.decision_requires || []).join(', ') || 'None'}</p>
      </div>
      <label>
        Scope proposal
        <textarea
          rows="5"
          value={note || ''}
          placeholder="Describe the proposed scope change and why it is needed."
          onChange={(event) => onNoteChange(event.target.value)}
        />
      </label>

      <div className={styles.referenceBlock}>
        <span>Child branch</span>
        <p>{child.branch || 'No branch yet'}</p>
        <span>Brief</span>
        <p>{child.brief_path || 'No child brief linked.'}</p>
        <ChildDependencyList title="Start after" values={child.start_after || []} />
        <ChildDependencyList title="Close blockers" values={[...(child.completion_requires || []), ...(child.decision_requires || [])]} />
        <ChildDependencyList title="Live start blockers" values={progress.startBlockers.map((item) => item.id)} />
        <ChildDependencyList title="Live close blockers" values={progress.closeBlockers.map((item) => item.id)} />
        {approvalRecordPath ? <ReadOnlyField label="Approval record input" value={approvalRecordPath} /> : null}
      </div>

      <button className={styles.promptButton} type="button" onClick={onCopyPrompt} disabled={!brief}>
        {copied
          ? 'Agent prompt copied'
          : briefLoading
            ? 'Loading brief'
            : brief
              ? brief.review_state === 'checked' ? 'Copy implementation prompt' : 'Copy brief-review prompt'
              : child.brief_path
                ? 'Load brief to copy prompt'
                : 'Draft brief not ready'}
      </button>
      {briefLoadError ? <p className={styles.fieldHint}>Brief load failed: {briefLoadError}</p> : null}
      {!brief && !briefLoadError && child.brief_path ? <p className={styles.fieldHint}>Brief loads on demand. Review state: {briefState || child.brief_review_state || 'unknown'}.</p> : null}

      {changed ? <button className={styles.resetButton} type="button" onClick={onReset}>Discard this proposal</button> : null}
    </aside>
  );
}

function ChildTaskDetails({ workstream, roadmap, child, onClose }) {
  const progress = getChildProgressState(child, roadmap);
  return (
    <aside className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <div>
          <span className={styles.eyebrow}>{workstream.id} group · step details</span>
          <h2>{child.id} · {child.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close step details">Close</button>
      </div>
      <div className={styles.readOnlyGrid}>
        <ReadOnlyField label="What this does" value={getPlainEnglishDescription(child)} />
        <ReadOnlyField label="Status" value={progress.executionLabel} />
        <ReadOnlyField label="Stage" value={getStageLabel(workstream, roadmap)} />
        <ReadOnlyField label="Estimate" value={child.min_days !== null && child.max_days !== null ? `${child.min_days}-${child.max_days} focused days` : 'Estimate pending'} />
        <ReadOnlyField label="Start after" value={(child.start_after || []).join(', ')} />
        <ReadOnlyField label="Must finish before this closes" value={[...(child.completion_requires || []), ...(child.decision_requires || [])].join(', ')} />
        <ReadOnlyField label="Current start blockers" value={progress.startBlockers.map((item) => item.id).join(', ')} />
        <ReadOnlyField label="Current close blockers" value={progress.closeBlockers.map((item) => item.id).join(', ')} />
      </div>
    </aside>
  );
}

export default function ProgrammeAdmin({ roadmap: suppliedRoadmap, featureSummary, approvalFlowsByWorkstream, generated_summaries, savedProposal, savedProposalStale, savedProposalDigest, viewMode = 'local_editor' }) {
  const capabilities = getProgrammeViewCapabilities(viewMode);
  const restored = useMemo(() => capabilities.canEditProposal && savedProposal && !savedProposalStale ? applySavedProposal(suppliedRoadmap, savedProposal) : { roadmap: clone(suppliedRoadmap), scopeNotes: {}, featureAdditions: [] }, [capabilities.canEditProposal, savedProposal, savedProposalStale, suppliedRoadmap]);
  const [roadmap, setRoadmap] = useState(() => restored.roadmap);
  const [view, setView] = useState('flow');
  const [queryInput, setQueryInput] = useState('');
  const [gateFilter, setGateFilter] = useState('all');
  const [featureHorizon, setFeatureHorizon] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [scopeNotes, setScopeNotes] = useState(() => restored.scopeNotes);
  const [newIdeas, setNewIdeas] = useState(() => restored.featureAdditions);
  const [expandedIds, setExpandedIds] = useState([]);
  const [copiedBriefId, setCopiedBriefId] = useState(null);
  const [loadedBriefs, setLoadedBriefs] = useState({});
  const [loadedBriefDigests, setLoadedBriefDigests] = useState({});
  const [briefLoadErrors, setBriefLoadErrors] = useState({});
  const [briefLoadingIds, setBriefLoadingIds] = useState({});
  const [loadedFeatures, setLoadedFeatures] = useState(null);
  const [loadedFeaturesDigest, setLoadedFeaturesDigest] = useState(null);
  const [featuresLoading, setFeaturesLoading] = useState(false);
  const [featuresLoadError, setFeaturesLoadError] = useState(null);
  const [saveState, setSaveState] = useState(savedProposal && !savedProposalStale ? 'saved' : 'idle');
  const [saveMessage, setSaveMessage] = useState(savedProposalStale ? 'Saved local proposal is stale against the current roadmap and was not restored.' : savedProposal ? 'Saved local proposal restored from docs/reports/programme-change-proposal.json.' : 'Canonical roadmap remains unchanged until agent review applies a saved proposal manually.');
  const loadedBriefsRef = useRef(loadedBriefs);
  const briefLoadingIdsRef = useRef(briefLoadingIds);
  const loadedFeaturesRef = useRef(loadedFeatures);
  const featuresLoadingRef = useRef(featuresLoading);
  useEffect(() => { loadedBriefsRef.current = loadedBriefs; }, [loadedBriefs]);
  useEffect(() => { briefLoadingIdsRef.current = briefLoadingIds; }, [briefLoadingIds]);
  useEffect(() => { loadedFeaturesRef.current = loadedFeatures; }, [loadedFeatures]);
  useEffect(() => { featuresLoadingRef.current = featuresLoading; }, [featuresLoading]);
  const query = queryInput.trim().toLowerCase();
  const derivedMeta = useMemo(() => deriveWorkstreamMeta(roadmap, generated_summaries || {}, approvalFlowsByWorkstream), [roadmap, generated_summaries, approvalFlowsByWorkstream]);
  const selected = findSelection(roadmap, selectedId);
  const originalSelected = findSelection(suppliedRoadmap, selectedId);
  const visibleWorkstreams = useMemo(() => getVisibleWorkstreams(roadmap), [roadmap]);
  const proposalPayload = useMemo(() => buildProposalPayload({ suppliedRoadmap, roadmap, scopeNotes, newIdeas, expectedSavedDigest: savedProposalDigest }), [suppliedRoadmap, roadmap, scopeNotes, newIdeas, savedProposalDigest]);
  const changedTasks = proposalPayload.task_changes;
  const childTaskChanges = proposalPayload.child_task_changes;
  const proposedChangeCount = changedTasks.length + childTaskChanges.length + newIdeas.length;
  const selectedChildId = selected?.kind === 'child' ? selected.child.id : null;
  const executableTaskCount = useMemo(() => getExecutableTaskCount(visibleWorkstreams), [visibleWorkstreams]);
  const groupCount = visibleWorkstreams.filter((workstream) => hasChildren(workstream)).length;
  const completeCount = useMemo(() => visibleWorkstreams.reduce((count, workstream) => {
    if (!hasChildren(workstream)) return count + (workstream.status === 'complete' ? 1 : 0);
    return count + getChildTasks(workstream).filter((child) => child.status === 'complete').length;
  }, 0), [visibleWorkstreams]);
  const draftedBriefCount = useMemo(() => getExecutableBriefCount(visibleWorkstreams, 'drafted'), [visibleWorkstreams]);
  const checkedBriefCount = useMemo(() => getExecutableBriefCount(visibleWorkstreams, 'checked'), [visibleWorkstreams]);
  const blockedExecutableCount = useMemo(() => countDerivedBlockedExecutables(visibleWorkstreams, roadmap, derivedMeta), [visibleWorkstreams, roadmap, derivedMeta]);
  const blockedGroupCount = useMemo(() => countDerivedBlockedGroups(visibleWorkstreams, derivedMeta), [visibleWorkstreams, derivedMeta]);
  const decisionCounts = useMemo(() => getDecisionStatusCounts(roadmap.decision_gates || []), [roadmap.decision_gates]);

  function editSelected(field, value) {
    if (!capabilities.canEditProposal) return;
    const parsed = parseSelectionId(selectedId);
    if (!parsed || parsed.kind !== 'workstream') return;
    setRoadmap((current) => ({
      ...current,
      workstreams: current.workstreams.map((workstream) => workstream.id === parsed.workstreamId ? { ...workstream, [field]: value } : workstream)
    }));
  }

  function editSelectedChild(field, value) {
    if (!capabilities.canEditProposal) return;
    const parsed = parseSelectionId(selectedId);
    if (!parsed || parsed.kind !== 'child') return;
    setRoadmap((current) => ({
      ...current,
      workstreams: current.workstreams.map((workstream) => {
        if (workstream.id !== parsed.workstreamId) return workstream;
        return {
          ...workstream,
          children: getChildTasks(workstream).map((child) => child.id === parsed.childId ? { ...child, [field]: value } : child)
        };
      })
    }));
  }

  function resetSelected() {
    if (!capabilities.canEditProposal) return;
    const parsed = parseSelectionId(selectedId);
    if (!parsed || !originalSelected) return;
    setRoadmap((current) => ({
      ...current,
      workstreams: current.workstreams.map((workstream) => {
        if (workstream.id !== parsed.workstreamId) return workstream;
        if (parsed.kind === 'workstream') return clone(originalSelected.workstream);
        return {
          ...workstream,
          children: getChildTasks(workstream).map((child) => child.id === parsed.childId ? clone(originalSelected.child) : child)
        };
      })
    }));
    setScopeNotes((notes) => ({ ...notes, [selectedId]: '' }));
  }

  function exportProposal() {
    downloadJson('programme-change-proposal.json', proposalPayload);
  }

  function exportRoadmap() {
    if (!capabilities.canDownloadRoadmap) return;
    downloadJson('deal-storylines-roadmap-view.json', suppliedRoadmap);
  }

  async function saveProposal() {
    if (!capabilities.canSaveProposal) return;
    setSaveState('saving');
    setSaveMessage('Saving local proposal to docs/reports/programme-change-proposal.json. Canonical roadmap remains unchanged.');
    try {
      const response = await fetch('/api/storylines/admin/programme-proposal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(proposalPayload)
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.detail || payload?.error || `save failed with ${response.status}`);
      setSaveState('saved');
      setSaveMessage('Saved locally to docs/reports/programme-change-proposal.json. Canonical roadmap remains unchanged until agent review.');
    } catch (error) {
      setSaveState('error');
      setSaveMessage(`Local save failed: ${error.message}`);
    }
  }

  function toggleChildren(id) {
    setExpandedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  const loadBrief = useCallback(async (briefId, { force = false } = {}) => {
    if (!capabilities.canLoadBriefs) return null;
    if (!briefId || (!force && loadedBriefsRef.current[briefId]) || briefLoadingIdsRef.current[briefId]) return loadedBriefsRef.current[briefId] || null;
    setBriefLoadingIds((current) => ({ ...current, [briefId]: true }));
    setBriefLoadErrors((current) => ({ ...current, [briefId]: null }));
    try {
      const response = await fetch(`/api/storylines/admin/programme-brief?id=${encodeURIComponent(briefId)}`);
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.detail || payload?.error || `brief load failed with ${response.status}`);
      setLoadedBriefs((current) => ({ ...current, [briefId]: payload.brief }));
      setLoadedBriefDigests((current) => ({ ...current, [briefId]: payload.digest || null }));
      return payload.brief;
    } catch (error) {
      setBriefLoadErrors((current) => ({ ...current, [briefId]: error.message }));
      return null;
    } finally {
      setBriefLoadingIds((current) => ({ ...current, [briefId]: false }));
    }
  }, [capabilities.canLoadBriefs]);

  useEffect(() => {
    if (capabilities.canLoadBriefs && selectedChildId) loadBrief(selectedChildId);
  }, [capabilities.canLoadBriefs, selectedChildId, loadBrief]);

  const loadFeatures = useCallback(async () => {
    if (!capabilities.canLoadFeatures) return null;
    if (featuresLoadingRef.current) return loadedFeaturesRef.current;
    setFeaturesLoading(true);
    setFeaturesLoadError(null);
    try {
      const response = await fetch('/api/storylines/admin/programme-features', { headers: { Accept: 'application/json' } });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.detail || payload?.error || `feature load failed with ${response.status}`);
      setLoadedFeatures(payload);
      setLoadedFeaturesDigest(payload?.digest || null);
      return payload;
    } catch (error) {
      setFeaturesLoadError(error.message);
      return null;
    } finally {
      setFeaturesLoading(false);
    }
  }, [capabilities.canLoadFeatures]);

  useEffect(() => {
    if (capabilities.canLoadFeatures && view === 'features') loadFeatures();
  }, [capabilities.canLoadFeatures, view, loadFeatures]);

  async function copyAgentPrompt(briefId) {
    if (!capabilities.canCopyAgentPrompt) return;
    const brief = await loadBrief(briefId, { force: true });
    if (!brief) return;
    await navigator.clipboard.writeText(buildAgentPrompt(brief));
    setCopiedBriefId(brief.workstream_id);
  }

  return (
    <div className={styles.shell}>
      <Head><title>Product programme</title></Head>
      <aside className={styles.rail}>
        <div className={styles.brand}>M&amp;A<br />PROGRAMME</div>
        <nav>
          <button className={view === 'flow' ? styles.activeNav : ''} onClick={() => setView('flow')} type="button">Flow</button>
          <button className={view === 'tasks' ? styles.activeNav : ''} onClick={() => setView('tasks')} type="button">Tasks</button>
          <button className={view === 'features' ? styles.activeNav : ''} onClick={() => setView('features')} type="button">Features</button>
          <button className={view === 'decisions' ? styles.activeNav : ''} onClick={() => setView('decisions')} type="button">Decisions</button>
        </nav>
        <div className={styles.railFoot}>
          <span>Plan state</span>
          <strong>{roadmap.plan_state.replace('_', ' ')}</strong>
        </div>
      </aside>

      <main className={styles.main}>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>{capabilities.readOnly ? 'Product development · read-only preview' : 'Product development · local planning view'}</span>
            <h1>{view === 'features' ? 'Feature register' : view === 'decisions' ? 'Decision register' : 'Programme roadmap'}</h1>
          </div>
          <div className={styles.headerActions}>
            {capabilities.canSaveProposal ? (
              <>
                <button className={styles.exportButton} type="button" onClick={saveProposal} disabled={!proposedChangeCount || saveState === 'saving'}>
                  {saveState === 'saving'
                    ? 'Saving proposal'
                    : proposedChangeCount
                      ? `Save ${proposedChangeCount} proposed change${proposedChangeCount === 1 ? '' : 's'}`
                      : 'Save proposal'}
                </button>
                <button className={styles.secondaryButton} type="button" onClick={exportProposal} disabled={!proposedChangeCount}>
                  Download export
                </button>
              </>
            ) : capabilities.canDownloadRoadmap ? (
              <button className={styles.secondaryButton} type="button" onClick={exportRoadmap}>Download roadmap view</button>
            ) : null}
          </div>
        </header>

        {capabilities.readOnly ? (
          <section className={styles.blocker}>
            <strong>Read-only preview.</strong>
            <span>This page shows the current programme. Changes are available only in the local editor.</span>
          </section>
        ) : (
          <section className={styles.blocker}>
            <strong>Local proposal only.</strong>
            <span>{saveMessage}</span>
          </section>
        )}

        <section className={styles.metrics}>
          <div><strong>{executableTaskCount}</strong><span>executable tasks</span></div>
          <div><strong>{groupCount}</strong><span>programme groups</span></div>
          <div><strong>{draftedBriefCount}</strong><span>briefs ready for review</span></div>
          <div><strong>{checkedBriefCount}</strong><span>checked for build</span></div>
          <div><strong>{completeCount}</strong><span>complete</span></div>
          <div><strong>{blockedExecutableCount}</strong><span>blocked tasks</span></div>
          <div><strong>{view === 'decisions' ? (decisionCounts.open || 0) : blockedGroupCount}</strong><span>{view === 'decisions' ? 'open decisions' : 'blocked groups'}</span></div>
        </section>

        <section className={styles.blocker}>
          <strong>Dates are not yet honest.</strong>
          <span>Tasks show focused-work estimates, not calendar dates. The internal-proof date stays unset until the representative run measures throughput and the exact 50-deal input is fixed.</span>
        </section>

        <section className={styles.programmeLegend}>
          <span><strong>Internal proof</strong> First complete release on the fixed 50-deal set.</span>
          <span><strong>Public launch</strong> Later coverage and operating scale.</span>
          <span><strong>External input</strong> A dependency only. This view tracks team-owned work.</span>
        </section>

        {view !== 'features' && view !== 'decisions' ? (
          <section className={styles.gateStrip}>
            {roadmap.milestones.map((milestone) => (
              <button className={gateFilter === milestone.id ? styles.activeGate : ''} type="button" onClick={() => setGateFilter(gateFilter === milestone.id ? 'all' : milestone.id)} key={milestone.id}>
                <span>{milestone.id}</span>
                <strong>{milestone.name}</strong>
                <small>{milestone.build_and_integration_days ? `${milestone.build_and_integration_days.min}-${milestone.build_and_integration_days.max} focused days, plus repair` : 'Date set by dependency'}</small>
              </button>
            ))}
          </section>
        ) : null}

        <div className={styles.toolbar}>
          <input value={queryInput} onChange={(event) => setQueryInput(event.target.value)} placeholder="Filter by task, lane, feature or decision" aria-label="Filter programme" />
          {gateFilter !== 'all' ? <button type="button" onClick={() => setGateFilter('all')}>Clear {gateFilter}</button> : null}
        </div>

        <div className={`${styles.workspace} ${selected && view !== 'features' && view !== 'decisions' ? styles.withInspector : ''}`}>
          <section className={styles.canvas}>
            {view === 'flow' ? (
              <FlowView
                roadmap={roadmap}
                initialRoadmap={suppliedRoadmap}
                query={query}
                gateFilter={gateFilter}
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                expandedIds={expandedIds}
                onToggleChildren={toggleChildren}
                derivedMeta={derivedMeta}
                onOpenDecisions={(milestoneId) => {
                  setGateFilter(milestoneId || 'all');
                  setSelectedId(null);
                  setView('decisions');
                }}
              />
            ) : null}
            {view === 'tasks' ? (
              <TaskTable roadmap={roadmap} initialRoadmap={suppliedRoadmap} query={query} gateFilter={gateFilter} selectedId={selectedId} setSelectedId={setSelectedId} expandedIds={expandedIds} onToggleChildren={toggleChildren} derivedMeta={derivedMeta} />
            ) : null}
            {view === 'features' ? (
              capabilities.canLoadFeatures
                ? <FeatureRegister features={loadedFeatures} featureSummary={featureSummary} query={query} horizon={featureHorizon} onHorizon={setFeatureHorizon} newIdeas={newIdeas} setNewIdeas={setNewIdeas} loading={featuresLoading} loadError={featuresLoadError} />
                : <FeatureSummary featureSummary={featureSummary} />
            ) : null}
            {view === 'decisions' ? (
              <DecisionRegister
                roadmap={roadmap}
                approvalFlowsByWorkstream={approvalFlowsByWorkstream}
                query={query}
                milestoneFilter={gateFilter}
                onOpenFlow={(milestoneId) => {
                  setGateFilter(milestoneId || 'all');
                  setView('flow');
                }}
              />
            ) : null}
          </section>
          {view !== 'features' && view !== 'decisions' && selected ? (
            selected.kind === 'child' ? (
              capabilities.readOnly ? <ChildTaskDetails workstream={selected.workstream} roadmap={roadmap} child={selected.child} onClose={() => setSelectedId(null)} /> : <ChildTaskEditor
                workstream={selected.workstream}
                roadmap={roadmap}
                child={selected.child}
                brief={loadedBriefs[selected.child.id] || null}
                briefState={loadedBriefs[selected.child.id]?.review_state || selected.child.brief_review_state || null}
                briefLoadError={briefLoadErrors[selected.child.id] || null}
                briefLoading={Boolean(briefLoadingIds[selected.child.id])}
                approvalRecordPath={(() => {
                  const loadedBrief = loadedBriefs[selected.child.id]?.brief;
                  return (loadedBrief?.files_read_only || []).find((value) => /approval\.json$/i.test(value)) || null;
                })()}
                note={scopeNotes[selectedId]}
                onChange={editSelectedChild}
                onNoteChange={(value) => setScopeNotes((notes) => ({ ...notes, [selectedId]: value }))}
                onClose={() => setSelectedId(null)}
                onReset={resetSelected}
                onCopyPrompt={() => copyAgentPrompt(selected.child.id)}
                copied={copiedBriefId === selected.child.id}
                changed={!same(selected.child, originalSelected?.child) || Boolean(scopeNotes[selectedId])}
              />
            ) : (
              capabilities.readOnly ? <TaskDetails workstream={selected.workstream} roadmap={roadmap} onClose={() => setSelectedId(null)} derived={derivedMeta[selected.workstream.id]} /> : <TaskEditor
                workstream={selected.workstream}
                roadmap={roadmap}
                note={scopeNotes[selectedId]}
                onChange={editSelected}
                onNoteChange={(value) => setScopeNotes((notes) => ({ ...notes, [selectedId]: value }))}
                onClose={() => setSelectedId(null)}
                onReset={resetSelected}
                derived={derivedMeta[selected.workstream.id]}
                changed={!same(selected.workstream, originalSelected?.workstream) || Boolean(scopeNotes[selectedId])}
              />
            )
          ) : null}
        </div>
      </main>
    </div>
  );
}

export async function getServerSideProps() {
  const { getProgrammeServerSideProps } = require('../../../storylines/lib/admin/programme-server-props');
  return getProgrammeServerSideProps(storylinesRoot(), process.env);
}
