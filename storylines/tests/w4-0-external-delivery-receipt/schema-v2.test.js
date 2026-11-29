const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats');

const rootDir = path.resolve(__dirname, '..', '..');
const schema = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs/contracts/deal-terms-external-delivery-receipt.schema.json'), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

function sha256(char = 'a') {
  return char.repeat(64);
}

function gitSha(char = 'b') {
  return char.repeat(40);
}

function boundArtifact(overrides = {}) {
  return {
    path: 'docs/reports/example.json',
    sha256: sha256('a'),
    bytes: 123,
    git_blob_sha: gitSha('b'),
    git_object_type: 'blob',
    ...overrides
  };
}

function verifierArtifact(overrides = {}) {
  return {
    ...boundArtifact(),
    entry_command: 'node verify.mjs package.json',
    contract_version: '1.2.0',
    ...overrides
  };
}

function commandResult(overrides = {}) {
  return {
    result: 'passed',
    verified_at: '2026-09-04T12:00:00Z',
    command: 'node verify.mjs package.json',
    exit_code: 0,
    stdout_sha256: sha256('c'),
    stderr_sha256: sha256('d'),
    stdout_bytes: 456,
    stderr_bytes: 0,
    ...overrides
  };
}

function coordFile(overrides = {}) {
  return {
    ...boundArtifact({
      path: 'docs/reports/external-delivery-receipts/coordination/PROTOCOL.md',
      source_path: 'docs/codex-program/handoffs/deal-terms/PROTOCOL.md',
      tree_path: 'docs/codex-program/handoffs/deal-terms/PROTOCOL.md'
    }),
    ...overrides
  };
}

function coordinationEvidence() {
  return {
    repository: 'CodeNameHash/precedent-machine',
    branch: 'coord/deal-terms',
    commit_sha: gitSha('e'),
    commit_tree_state: 'clean_commit',
    protocol: coordFile(),
    pins: coordFile({
      path: 'docs/reports/external-delivery-receipts/coordination/PINS.md',
      source_path: 'docs/codex-program/handoffs/deal-terms/PINS.md',
      tree_path: 'docs/codex-program/handoffs/deal-terms/PINS.md',
      sha256: sha256('f'),
      git_blob_sha: gitSha('1')
    }),
    messages: [
      {
        ...coordFile({
          path: 'docs/reports/external-delivery-receipts/coordination/A-0009-gate-split.md',
          source_path: 'docs/codex-program/handoffs/deal-terms/outbox/A-0009-gate-split.md',
          tree_path: 'docs/codex-program/handoffs/deal-terms/outbox/A-0009-gate-split.md',
          sha256: sha256('9'),
          git_blob_sha: gitSha('2')
        }),
        message_id: 'A-0009'
      }
    ]
  };
}

function baseReceipt(evidenceClass) {
  return {
    schema_version: 2,
    receipt_type: 'DEAL_TERMS_EXTERNAL_EVIDENCE_RECEIPT/V2',
    evidence_class: evidenceClass,
    receipt_id: `sha256:${sha256('0')}`,
    recorded_at: '2026-09-04T12:00:00Z',
    external_dependency_id: evidenceClass === 'package_delivery' ? 'DA-R5G' : evidenceClass === 'producer_gate_evidence' ? 'DA-I50' : 'DA-C3'
  };
}

function packageReceipt(overrides = {}) {
  return {
    ...baseReceipt('package_delivery'),
    producer_claim: {
      milestone_id: 'DA-R5G',
      claim_state: 'delivered',
      claimed_by_message_id: 'A-0009',
      package_scope: 'five_deal_internal_display',
      expected_transaction_count: 5,
      supersedes_receipt_id: null,
      claimed_package: boundArtifact(),
      claimed_verifier: verifierArtifact(),
      claimed_verifier_run: commandResult()
    },
    consumer_derivation: {
      coordination_evidence: coordinationEvidence(),
      package_binding: {
        ...boundArtifact(),
        schema_version: '1.2.0',
        release_manifest_id: 'release-123',
        release_sequence: 3,
        release_state: 'LEGAL_GATE_PASSED_INTERNAL',
        corpus_id: 'corpus-123',
        deal_ids: ['deal-1', 'deal-2', 'deal-3', 'deal-4', 'deal-5'],
        module_set: ['summary', 'search']
      },
      verifier_binding: verifierArtifact(),
      consumer_verification: commandResult()
    },
    milestone_closure: {
      local_milestone_id: 'DA-R5G',
      closure_state: 'closed',
      reason_codes: ['verified'],
      milestone_policy: {
        external_milestone_id: 'DA-R5G',
        package_scope: 'five_deal_internal_display',
        exact_transaction_count: 5
      }
    },
    ...overrides
  };
}

function gateReceipt(overrides = {}) {
  return {
    ...baseReceipt('producer_gate_evidence'),
    producer_claim: {
      milestone_id: 'DA-I50',
      claim_state: 'delivered',
      claimed_by_message_id: 'A-0009',
      outcome: 'PASSED',
      producer_repository: 'CodeNameHash/precedent-machine',
      producer_branch: 'codex/recover-m7-20260812',
      producer_commit_sha: gitSha('3'),
      governing_record: {
        path: 'docs/codex-program/notes/I50-gate.json',
        schema_id: 'I50_GATE/V1',
        record_id: 'i50-gate-1',
        bytes: 77,
        sha256: sha256('4')
      },
      evidence_digest: sha256('5'),
      supersedes_receipt_id: null,
      ben_approval_id: null
    },
    consumer_derivation: {
      coordination_evidence: coordinationEvidence(),
      named_artifacts: [boundArtifact({ path: 'docs/codex-program/notes/I50-gate.json' })],
      consumer_verification: commandResult()
    },
    milestone_closure: {
      local_milestone_id: 'DA-I50',
      closure_state: 'closed',
      reason_codes: ['verified'],
      milestone_policy: {
        external_milestone_id: 'DA-I50',
        evidence_class: 'producer_gate_evidence',
        required_ben_approval: false
      }
    },
    ...overrides
  };
}

function contractReceipt(overrides = {}) {
  return {
    ...baseReceipt('contract_or_information_delivery'),
    producer_claim: {
      milestone_id: 'DA-C3',
      claim_state: 'delivered',
      claimed_by_message_id: 'A-0007',
      delivery_kind: 'contract_draft',
      artifact_summary: 'Consumer-ready package contract draft 3'
    },
    consumer_derivation: {
      coordination_evidence: coordinationEvidence(),
      named_artifacts: [boundArtifact({ path: 'docs/codex-program/handoffs/deal-terms/contract/deal-terms-package.schema.json' })]
    },
    milestone_closure: {
      local_milestone_id: 'DA-C3',
      closure_state: 'closed',
      reason_codes: ['verified'],
      milestone_policy: {
        external_milestone_id: 'DA-C3',
        evidence_class: 'contract_or_information_delivery'
      }
    },
    ...overrides
  };
}

function assertValid(value) {
  const pass = validate(value);
  assert.equal(pass, true, JSON.stringify(validate.errors, null, 2));
}

function assertInvalid(value, pattern) {
  const pass = validate(value);
  assert.equal(pass, false, 'expected schema rejection');
  const detail = JSON.stringify(validate.errors, null, 2);
  assert.match(detail, pattern);
}

test('schema accepts a valid package-delivery receipt', () => {
  assertValid(packageReceipt());
});

test('schema accepts a valid producer-gate receipt', () => {
  assertValid(gateReceipt());
});

test('schema accepts a valid contract-or-information receipt', () => {
  assertValid(contractReceipt());
});

test('schema rejects cross-class package fields on a gate receipt', () => {
  const value = gateReceipt();
  value.producer_claim.package_scope = 'shared_fifty_internal';
  assertInvalid(value, /oneOf|additionalProperties|package_scope/);
});

test('schema rejects DA-I50 as a package-delivery row', () => {
  const value = packageReceipt();
  value.producer_claim.milestone_id = 'DA-I50';
  value.milestone_closure.local_milestone_id = 'DA-I50';
  value.milestone_closure.milestone_policy.external_milestone_id = 'DA-I50';
  assertInvalid(value, /DA-I50|enum|oneOf/);
});

test('schema requires ben_approval_id for DA-LG gate rows', () => {
  const value = gateReceipt({
    producer_claim: {
      ...gateReceipt().producer_claim,
      milestone_id: 'DA-LG',
      ben_approval_id: null
    },
    milestone_closure: {
      ...gateReceipt().milestone_closure,
      local_milestone_id: 'DA-LG',
      milestone_policy: {
        external_milestone_id: 'DA-LG',
        evidence_class: 'producer_gate_evidence',
        required_ben_approval: true
      }
    }
  });
  assertInvalid(value, /ben_approval_id|string|oneOf/);
});

test('schema requires ben_approval_id for DA-PA gate rows', () => {
  const base = gateReceipt();
  const value = {
    ...base,
    producer_claim: {
      ...base.producer_claim,
      milestone_id: 'DA-PA',
      ben_approval_id: null
    },
    milestone_closure: {
      ...base.milestone_closure,
      local_milestone_id: 'DA-PA',
      milestone_policy: {
        external_milestone_id: 'DA-PA',
        evidence_class: 'producer_gate_evidence',
        required_ben_approval: true
      }
    }
  };
  assertInvalid(value, /ben_approval_id|string|oneOf/);
});

test('schema enforces R5G internal-display semantics', () => {
  const value = packageReceipt();
  value.producer_claim.package_scope = 'five_deal_review_only';
  assertInvalid(value, /five_deal_internal_display|const/);
});

test('schema rejects unsafe repository paths where the schema can', () => {
  const value = packageReceipt();
  value.producer_claim.claimed_package.path = '../escape.json';
  assertInvalid(value, /pattern|path/);
});

test('schema rejects malformed digest, byte and git bindings where the schema can', () => {
  const value = packageReceipt();
  value.producer_claim.claimed_package.sha256 = 'bad-digest';
  value.producer_claim.claimed_package.bytes = 0;
  value.producer_claim.claimed_package.git_blob_sha = 'short';
  assertInvalid(value, /sha256|minimum|git_blob_sha/);
});

test('schema rejects contract receipts that try to carry package consumer derivation fields', () => {
  const value = contractReceipt();
  value.consumer_derivation.package_binding = packageReceipt().consumer_derivation.package_binding;
  assertInvalid(value, /oneOf|additionalProperties|package_binding/);
});
