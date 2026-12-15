import Head from 'next/head';
import { useState } from 'react';
import styles from './launch-plan.module.css';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation.js';
import { storylinesRoot } from '../../../storylines/lib/root.js';

const STATE_LABEL = {
  complete: 'Complete',
  in_progress: 'In progress',
  not_started: 'Not started',
  deferred: 'Deferred'
};

const STATE_CLASS = {
  complete: styles.completeState,
  in_progress: styles.inProgressState,
  not_started: styles.notStartedState,
  deferred: styles.notStartedState
};

export default function LaunchPlan({ plan, authenticationRequired = false }) {
  const phases = plan?.phases || [];
  const namedIndex = phases.findIndex(phase => plan?.currentPhase?.startsWith(phase.label + ','));
  const currentIndex = namedIndex >= 0 ? namedIndex
    : Math.max(0, phases.findIndex((phase) => phase.state !== 'complete'));
  const [openPhase, setOpenPhase] = useState(phases[currentIndex]?.id || null);
  if (authenticationRequired) return <><Head><title>Reviewer access | Deal Storylines</title></Head>
    <main className={styles.authRequired}>
    <h1>Reviewer access required</h1><p>Reload this page with the saved review credentials.</p>
  </main></>;
  return (
    <>
      <Head>
        <title>Deal Storylines launch plan</title>
        <meta name="robots" content="noindex,nofollow" />
      </Head>
      <ProductNavigation pathname="/storylines/admin/launch-plan" privateTools />
      <main className={styles.shell}>
        <aside className={styles.rail}>
          <div className={styles.brand}>DEAL<br />STORYLINES</div>
          <div className={styles.railCopy}>
            <span>Internal launch</span>
            <strong>{plan.currentPhase || 'Phase pending'}</strong>
          </div>
          <div className={styles.railOutcome}>
            <span>Product outcome</span>
            <strong>Five deals</strong>
            <p>existing-deal pilot, then Ben reviews before deal six</p>
          </div>
          <p className={styles.source}>Read-only from {plan.sourcePath}</p>
        </aside>

        <section className={styles.content}>
          <header className={styles.header}>
            <div>
              <span className={styles.eyebrow}>Internal launch checklist</span>
              <h1>One route from source to reviewed product.</h1>
            </div>
            <div className={styles.verified}>
              <span>Last verified</span>
              <strong>{plan.lastVerified || 'Not recorded'}</strong>
            </div>
          </header>

          <div className={styles.metrics}>
            <article>
              <span>Current state</span>
              <strong>{plan.currentPhase || 'Not recorded'}</strong>
            </article>
            <article>
              <span>Active tasks complete</span>
              <strong>{plan.counts.completeTasks} / {plan.counts.activeTasks}</strong>
              <small>{plan.counts.remainingTasks} remaining. {plan.counts.deferredTasks} explicitly deferred.</small>
            </article>
            <article>
              <span>Phases complete</span>
              <strong>{plan.counts.completePhases} / {plan.counts.phases}</strong>
            </article>
            <article>
              <span>Forecast</span>
              <strong>{plan.forecast || 'Not recorded'}</strong>
            </article>
          </div>

          <section className={styles.observed}>
            <span>Recent observed product result</span>
            <p>{plan.observedResult || 'No verified product result recorded.'}</p>
          </section>

          {plan.reconciliation && <section className={styles.observed} aria-label="Plan reconciliation">
            <span>What remains</span>
            <p>{plan.reconciliation}</p>
          </section>}

          {plan.extractionTestResult && <section className={styles.observed} aria-label="Extraction test result">
            <span>Latest extraction tests</span>
            <p>{plan.extractionTestResult}</p>
          </section>}

          {plan.productWorkOrder?.length > 0 && (
            <section className={styles.savedResults} aria-label="Current product work order">
              <div>
                <span className={styles.eyebrow}>Current product work order</span>
                <p>Concise chronology. Complete detail when needed. Search alongside page work.</p>
              </div>
              <ol>
                {plan.productWorkOrder.map((step, index) => <li key={index}>{step}</li>)}
              </ol>
            </section>
          )}

          {plan.savedEvaluationResults && (
            <section className={styles.savedResults} aria-label="Saved evaluation results">
              <div>
                <span className={styles.eyebrow}>Saved evaluation results</span>
                <p>{plan.savedEvaluationResults.note}</p>
              </div>
              <ul>
                {plan.savedEvaluationResults.items.map((item) => (
                  <li key={item.href}><a href={item.href}>{item.label}</a></li>
                ))}
              </ul>
            </section>
          )}

          <section className={styles.workspace}>
            <div className={styles.phaseList}>
              <div className={styles.sectionTitle}>
                <span>Delivery</span>
                <strong>{plan.status}</strong>
              </div>
              {plan.phases.map((phase) => {
                const open = openPhase === phase.id;
                return (
                  <article className={styles.phase} key={phase.id}>
                    <button
                      aria-expanded={open}
                      className={styles.phaseButton}
                      onClick={() => setOpenPhase(open ? null : phase.id)}
                      type="button"
                    >
                      <span className={`${styles.stateMark} ${STATE_CLASS[phase.state]}`} />
                      <span className={styles.phaseName}>
                        <small>{phase.label}</small>
                        <strong>{phase.title.replace(`${phase.label}. `, '')}</strong>
                      </span>
                      <span className={styles.phaseMeta}>
                        <small>{STATE_LABEL[phase.state]}</small>
                        <strong>{phase.tasks.filter((task) => task.complete).length}/{phase.tasks.length}</strong>
                      </span>
                    </button>
                    {open && (
                      <div className={styles.phaseBody}>
                        <div className={styles.phaseFacts}>
                          <p><span>Dependency</span>{phase.dependency}</p>
                          <p><span>Estimate</span>{phase.estimate}</p>
                        </div>
                        <ol className={styles.tasks}>
                          {phase.tasks.map((task, index) => (
                            <li className={task.complete ? styles.taskComplete : ''} key={`${phase.id}-${index}`}>
                              <span>{task.complete ? 'Done' : task.state === 'deferred' ? 'Deferred' : String(index + 1).padStart(2, '0')}</span>
                              <p>{task.text}</p>
                            </li>
                          ))}
                        </ol>
                        <div className={styles.exit}>
                          <span>Phase exit</span>
                          {phase.exit.map((line, index) => <p key={`${phase.id}-exit-${index}`}>{line}</p>)}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            <aside className={styles.outcomes}>
              <span className={styles.eyebrow}>Release outcome</span>
              <h2>Twelve features for the five-deal pilot. The 50-deal expansion is deferred.</h2>
              <ol>
                {plan.outcomes.map((outcome, index) => (
                  <li key={outcome}><span>{String(index + 1).padStart(2, '0')}</span>{outcome}</li>
                ))}
              </ol>
            </aside>
          </section>
        </section>
      </main>
    </>
  );
}

export async function getServerSideProps(context) {
  const { getLaunchPlanServerSideProps } = require('../../../storylines/lib/admin/launch-plan');
  return getLaunchPlanServerSideProps(storylinesRoot(), process.env, context.req.method, context);
}
