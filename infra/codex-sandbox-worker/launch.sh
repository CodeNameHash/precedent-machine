#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# -ne 1 || ! "$1" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$ ]]; then
  printf '%s\n' 'PRODUCT_HOSTED_RUN_ID_REQUIRED' >&2
  exit 64
fi

if [[ "${SUPABASE_URL:-}" != 'https://sjumbznveyyiizhwvixj.supabase.co' || -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
  printf '%s\n' 'PRODUCT_HOSTED_PREVIEW_DATABASE_REQUIRED' >&2
  exit 78
fi

# The CLIs the create script installs live in pm-cli (work package 4,
# 2026-10-18): on PATH before any path checks for its binary. Generation
# 8's first wakes exited 78 (PRODUCT_HOSTED_CLAUDE_CLI_REQUIRED) because
# the check ran before this line.
export PATH="/vercel/sandbox/pm-cli/bin:$PATH"

# Ben, 2026-09-14: "Can you flip the codex cli to Claude cli?" The wake names
# the provider; each path checks its own login and nothing else.
case "${PRODUCT_MODEL_PROVIDER:-OPENAI_CODEX_CLI_SUBSCRIPTION}" in
  OPENAI_CODEX_CLI_SUBSCRIPTION)
    if [[ ! -f /vercel/.codex/auth.json ]]; then
      printf '%s\n' 'PRODUCT_HOSTED_CODEX_LOGIN_REQUIRED' >&2
      exit 78
    fi
    ;;
  ANTHROPIC_CLAUDE_CLI_SUBSCRIPTION)
    if [[ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]]; then
      printf '%s\n' 'PRODUCT_HOSTED_CLAUDE_LOGIN_REQUIRED' >&2
      exit 78
    fi
    if ! command -v claude >/dev/null 2>&1; then
      printf '%s\n' 'PRODUCT_HOSTED_CLAUDE_CLI_REQUIRED' >&2
      exit 78
    fi
    ;;
  ANTHROPIC_API)
    # Work package 3 (Ben, 2026-10-17: "done on the key, will be live on
    # your next redploy"): the API key the wake passed from the deployment.
    if [[ -z "${ANTHROPIC_API_KEY:-}" ]]; then
      printf '%s\n' 'PRODUCT_HOSTED_ANTHROPIC_API_KEY_REQUIRED' >&2
      exit 78
    fi
    ;;
  DEEPSEEK_API)
    # 2026-10-23: DeepSeek's Anthropic-compatible endpoint, key passed by the
    # wake from the deployment.
    if [[ -z "${DEEPSEEK_API_KEY:-}" ]]; then
      printf '%s\n' 'PRODUCT_HOSTED_DEEPSEEK_API_KEY_REQUIRED' >&2
      exit 78
    fi
    ;;
  *)
    printf '%s\n' 'PRODUCT_HOSTED_PROVIDER_UNSUPPORTED' >&2
    exit 78
    ;;
esac

# No path sees another path's credential: the API keys, and the optional
# workspace id beside the Anthropic key (work package 11; never required,
# never printed), stay only for their own provider.
unset OPENAI_API_KEY CODEX_API_KEY CODEX_ACCESS_TOKEN
if [[ "${PRODUCT_MODEL_PROVIDER:-}" != 'ANTHROPIC_API' ]]; then
  unset ANTHROPIC_API_KEY ANTHROPIC_WORKSPACE_ID
fi
if [[ "${PRODUCT_MODEL_PROVIDER:-}" != 'DEEPSEEK_API' ]]; then
  unset DEEPSEEK_API_KEY
fi
cd /vercel/sandbox/pm-product

# Work package E3 (Ben's Apollo 13 brief, plan finding (177)): eight
# section loops unless the wake says otherwise (the sections are
# independent and 97 per cent of a generation's call time is output; eight
# streams are a tenth of the Start tier's output budget, finding (181)).
# Concurrent wakes wait for the same account instead of sharing its refresh token.
# The worker's output is kept in the sandbox as well as on the detached
# command (whose log nobody can reach once its id is gone): Metsera
# generation 6 lost two attempts of 3.02 with no record of why.
LOG_FILE="/vercel/sandbox/pm-worker-$1.log"

# Every Claude CLI call the worker makes passes one process-wide gate in
# lib/llm-cli-client.js, which defaults to 2. Behind a gate of two, the
# eight loops waited: in generations 07922e92, 612ed714 and 5fcf3b0e
# (2026-10-28 to 11-01) 80 per cent of recorded call time was queueing
# (a routing call took 4 s in the CLI and 150 s on the record). Open the
# gate to the loop count unless the wake sets it.
export LLM_CLI_MAX_CONCURRENT="${LLM_CLI_MAX_CONCURRENT:-${PRODUCT_HOSTED_WORKERS:-8}}"
exec flock --wait 3600 --conflict-exit-code 75 /vercel/.codex/pm-worker.lock \
  bash -c 'set -o pipefail; node scripts/product-hosted-worker.js --run-id "$1" --actor ben --workers "${PRODUCT_HOSTED_WORKERS:-8}" 2>&1 | tee -a "$2"' bash "$1" "$LOG_FILE"
