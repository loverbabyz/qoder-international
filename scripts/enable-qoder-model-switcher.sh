#!/bin/sh
# Let Orca's chat model picker show Qoder models.
#
# Orca 1.4.320 only has native-chat (ACP) integration for the qoder-cn agent id,
# not the international qoder agent. This installs a small qoderclicn adapter
# that forwards the qoder-cn agent to the already signed-in international
# qodercli, whose ACP session returns the Qoder model catalog.
set -eu

BIN_DIR="${HOME}/.local/bin"
TARGET="${BIN_DIR}/qoderclicn"
MARKER='Managed by qoder-international plugin'
OLD_MARKER='Managed by qoder-accounts plugin'

found=0
if [ -x "${HOME}/.local/bin/qodercli" ]; then found=1; fi
if [ -x "${HOME}/.qoder/local/qodercli" ]; then found=1; fi
if command -v qodercli >/dev/null 2>&1; then found=1; fi
for candidate in "${HOME}"/.qoder/bin/qodercli/qodercli-*; do
  if [ -x "${candidate}" ]; then found=1; fi
done
if [ "${found}" -ne 1 ]; then
  echo "qodercli not found. Install and sign in to Qoder CLI first." >&2
  exit 1
fi

mkdir -p "${BIN_DIR}"
if [ -e "${TARGET}" ] && ! grep -q "${MARKER}" "${TARGET}" 2>/dev/null \
  && ! grep -q "${OLD_MARKER}" "${TARGET}" 2>/dev/null; then
  echo "${TARGET} already exists and is not managed by this script; refusing to overwrite." >&2
  exit 1
fi

cat > "${TARGET}" <<'SHIM'
#!/bin/sh
# Managed by qoder-international plugin. Forwards the qoder-cn ACP agent id
# to the Qoder international CLI so Orca's chat model picker shows Qoder models.
if [ -n "${QODER_CLI_PATH:-}" ] && [ -x "$QODER_CLI_PATH" ]; then exec "$QODER_CLI_PATH" "$@"; fi
for candidate in "$HOME/.local/bin/qodercli" "$HOME/.qoder/local/qodercli"; do
  if [ -x "$candidate" ]; then exec "$candidate" "$@"; fi
done
for candidate in "$HOME/.qoder/bin/qodercli"/qodercli-*; do
  if [ -x "$candidate" ]; then exec "$candidate" "$@"; fi
done
if command -v qodercli >/dev/null 2>&1; then exec qodercli "$@"; fi
echo "qodercli not found; install Qoder CLI first." >&2
exit 127
SHIM
chmod 755 "${TARGET}"

echo "Installed ${TARGET}."
echo "Orca lists the agent as 'Qoder CLI China'. Start a new chat with it and open 模型; Qoder models are available."
