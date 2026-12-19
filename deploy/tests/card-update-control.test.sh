#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR=$(realpath "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)")
function_source=$(awk '/^write_card_update_control\(\)/ {capture=1} capture {print} capture && /^}$/ {exit}' "${ROOT_DIR}/deploy/scripts/gymflow-ops")
[[ -n ${function_source} ]]
eval "${function_source}"
fixture=$(mktemp -d)
trap 'rm -rf -- "${fixture}"' EXIT
# No real root, /etc, Docker or credentials. Emulate root ownership only for
# fixtures; file creation/mode/atomic replacement/symlink protection are real.
stat() { if [[ $1 == -c && $2 == '%u' ]]; then printf '0\n'; else command stat "$@"; fi; }
write_card_update_control true "${fixture}/controls"
[[ $(cat "${fixture}/controls/card-update.json") == '{"version":1,"enabled":true,"acceptProviderRetryRisk":true}' ]]
[[ $(command stat -c '%a' "${fixture}/controls/card-update.json") == 644 ]]
write_card_update_control false "${fixture}/controls"
[[ $(cat "${fixture}/controls/card-update.json") == '{"version":1,"enabled":false,"acceptProviderRetryRisk":false}' ]]
if write_card_update_control invalid "${fixture}/controls"; then exit 1; fi
ln -s "${fixture}/controls" "${fixture}/unsafe-directory"
if [[ -L ${fixture}/unsafe-directory ]]; then
  if write_card_update_control true "${fixture}/unsafe-directory"; then exit 1; fi
else
  [[ ${OSTYPE} == msys* || ${OSTYPE} == cygwin* ]] || exit 1
  echo 'Native symlinks unavailable on this host; Linux CI must exercise symlink guards.'
fi
mv "${fixture}/controls/card-update.json" "${fixture}/original.json"
ln -s "${fixture}/original.json" "${fixture}/controls/card-update.json"
if [[ -L ${fixture}/controls/card-update.json ]]; then
  if write_card_update_control true "${fixture}/controls"; then exit 1; fi
fi
[[ $(cat "${fixture}/original.json") == '{"version":1,"enabled":false,"acceptProviderRetryRisk":false}' ]]
[[ ${function_source} != *'.env'* && ${function_source} != *'docker'* && ${function_source} != *'restart-app)'* ]]
echo 'Card-update non-secret operator controls passed; no real root/provider operations.'

connect_source=$(awk '/^write_connect_control\(\)/ {capture=1} capture {print} capture && /^}$/ {exit}' "${ROOT_DIR}/deploy/scripts/gymflow-ops")
[[ -n ${connect_source} ]]
eval "${connect_source}"
controls="${fixture}/connect-controls"
unset BALY_CONNECT_TRAINEE_ID
if write_connect_control true "${controls}"; then exit 1; fi
BALY_CONNECT_TRAINEE_ID='unsafe/id'
if write_connect_control true "${controls}"; then exit 1; fi
BALY_CONNECT_TRAINEE_ID='test-trainee'
write_connect_control true "${controls}"
first=$(cat "${controls}/connect.json")
[[ ${first} == *'"enabled":true,"trainee":"test-trainee"'* ]]
write_connect_control true "${controls}"
[[ $(cat "${controls}/connect.json") != "${first}" ]]
unset BALY_CONNECT_TRAINEE_ID
write_connect_control false "${controls}"
[[ $(cat "${controls}/connect.json") == *'"enabled":false,"trainee":""'* ]]
[[ ! -e ${controls}/card-update.json ]]
echo 'Connect operator controls passed.'
