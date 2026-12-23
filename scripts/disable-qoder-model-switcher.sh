#!/bin/sh
# Remove the qoderclicn adapter installed by enable-qoder-model-switcher.sh.
set -eu

TARGET="${HOME}/.local/bin/qoderclicn"
MARKER='Managed by qoder-international plugin'
OLD_MARKER='Managed by qoder-accounts plugin'

if [ ! -e "${TARGET}" ]; then
  echo "${TARGET} is not installed; nothing to remove."
  exit 0
fi
if ! grep -q "${MARKER}" "${TARGET}" 2>/dev/null \
  && ! grep -q "${OLD_MARKER}" "${TARGET}" 2>/dev/null; then
  echo "${TARGET} was not installed by this script; refusing to remove it." >&2
  exit 1
fi
rm -f "${TARGET}"
echo "Removed ${TARGET}. Restart Orca if 'Qoder CLI China' stays listed."
