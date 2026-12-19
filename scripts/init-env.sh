#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
ENV_TEMPLATE="${ROOT_DIR}/.env.example"
AUTHENTIK_ENV_FILE="${ROOT_DIR}/.env.authentik"
AUTHENTIK_TEMPLATE="${ROOT_DIR}/.env.authentik.example"

force=false
if [[ "${1:-}" == "--force" ]]; then
  force=true
fi

for template in "${ENV_TEMPLATE}" "${AUTHENTIK_TEMPLATE}"; do
  if [[ ! -f "${template}" ]]; then
    echo "error: ${template} not found" >&2
    exit 1
  fi
done

set_var() {
  local file="$1" key="$2" value="$3" tmp
  tmp="$(mktemp)"
  while IFS= read -r line || [[ -n "${line}" ]]; do
    if [[ "${line}" == "${key}="* ]]; then
      printf '%s=%s\n' "${key}" "${value}" >> "${tmp}"
    else
      printf '%s\n' "${line}" >> "${tmp}"
    fi
  done < "${file}"
  mv "${tmp}" "${file}"
}

random_b64() {
  openssl rand -base64 "$1" | tr -d '\n' | tr '/+' '-_'
}

generate_env=false
generate_authentik=false
if [[ ! -f "${ENV_FILE}" || "${force}" == "true" ]]; then
  generate_env=true
fi
if [[ ! -f "${AUTHENTIK_ENV_FILE}" || "${force}" == "true" ]]; then
  generate_authentik=true
fi

if [[ "${generate_env}" == "false" && "${generate_authentik}" == "false" ]]; then
  echo "Env files already exist — leaving them alone (use --force to regenerate)."
  exit 0
fi

if [[ "${generate_env}" == "true" ]]; then
  cp "${ENV_TEMPLATE}" "${ENV_FILE}"
  set_var "${ENV_FILE}" DB_PASSWORD "$(random_b64 36)"
  set_var "${ENV_FILE}" AUTH_SECRET "$(random_b64 32)"
  set_var "${ENV_FILE}" OIDC_CLIENT_ID "$(openssl rand -hex 16)"
  set_var "${ENV_FILE}" OIDC_CLIENT_SECRET "$(random_b64 48)"
  set_var "${ENV_FILE}" EVIDENCE_SIGNING_KEY "$(openssl genpkey -algorithm ED25519 | openssl pkey -outform DER | base64 | tr -d '\n')"
  set_var "${ENV_FILE}" SECRETS_MASTER_KEY "$(random_b64 32)"
  set_var "${ENV_FILE}" RUNNER_TOKEN "$(random_b64 32)"
  chmod 600 "${ENV_FILE}"
  echo "Generated ${ENV_FILE} with random secrets."
fi

if [[ "${generate_authentik}" == "true" ]]; then
  cp "${AUTHENTIK_TEMPLATE}" "${AUTHENTIK_ENV_FILE}"
  set_var "${AUTHENTIK_ENV_FILE}" PG_PASS "$(random_b64 36)"
  set_var "${AUTHENTIK_ENV_FILE}" AUTHENTIK_SECRET_KEY "$(random_b64 60)"
  set_var "${AUTHENTIK_ENV_FILE}" PORTAL_USER_PASSWORD "$(random_b64 24)"
  chmod 600 "${AUTHENTIK_ENV_FILE}"
  echo "Generated ${AUTHENTIK_ENV_FILE} with random secrets."
fi

echo "The bundled Authentik blueprint will create the OAuth2 provider with client id"
echo "$(grep '^OIDC_CLIENT_ID=' "${ENV_FILE}" | cut -d= -f2) on first boot."
echo "Using another IdP? Set OIDC_* in .env and skip docker-compose.authentik.yml."
echo "Portal login: $(grep '^PORTAL_USER=' "${AUTHENTIK_ENV_FILE}" | cut -d= -f2) / $(grep '^PORTAL_USER_PASSWORD=' "${AUTHENTIK_ENV_FILE}" | cut -d= -f2)"
