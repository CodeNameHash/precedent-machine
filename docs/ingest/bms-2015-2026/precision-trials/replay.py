"""Replay registered legal extraction and review ablations without provider calls."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor


HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get('PRECISION_CHECKOUT', HERE.parents[3])).resolve()


def run_fixture(trial, alternative):
    args = [os.environ.get('NODE_BIN', 'node')]
    if alternative:
        args += ['--require', str(HERE / 'intervention.cjs')]
    args += ['--test', '--test-isolation=none', '--test-reporter=tap',
             '--test-name-pattern=' + trial['test_pattern'], trial['test']]
    proc = subprocess.run(args, cwd=ROOT, env={**os.environ, 'PRECISION_INTERVENTION': trial['id']},
                          capture_output=True, text=True, timeout=120)
    matched = re.findall(r'^(?:not )?ok [0-9]+ - (.+)$', proc.stdout, re.M)
    failures = re.findall(r'^not ok [0-9]+ - (.+)$', proc.stdout, re.M)
    assertions = proc.stdout.count("code: 'ERR_ASSERTION'")
    if not matched or (proc.returncode and len(failures) != assertions):
        raise ValueError(trial['id'] + ' did not run its assertions\n' + proc.stderr + proc.stdout[:4000])
    return {'matched': matched, 'failed_assertions': failures}


def compare(trial):
    retained = run_fixture(trial, False)
    if retained['failed_assertions']:
        raise ValueError('Baseline failed for ' + trial['id'])
    alternative = run_fixture(trial, True)
    if retained['matched'] != alternative['matched']:
        raise ValueError('Unpaired fixture selection for ' + trial['id'])
    return dict(id=trial['id'], result='alternative_lost_assertion' if alternative['failed_assertions']
                else 'fixture_did_not_distinguish', retained=retained, alternative=alternative,
                tested_module_sha256=hashlib.sha256((ROOT / trial['module']).read_bytes()).hexdigest())


if __name__ == '__main__':
    trials = json.loads((HERE / 'hypotheses.json').read_text())
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(compare, trials))
    print(json.dumps(dict(protocol='paired in-memory legal and review behaviour ablations v1',
                          results=results), indent=2, ensure_ascii=False))
