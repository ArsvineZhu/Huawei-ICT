#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
layers="$root/.layers"
sdk="$layers/Themelios"
nous="$layers/Nous"
packages="$layers/packages"
mkdir -p "$packages"

checkout() {
  local directory="$1" source="$2" revision="$3" patch="$4"
  if [[ ! -d "$directory/.git" ]]; then
    git clone --no-checkout "$source" "$directory"
    git -C "$directory" checkout --detach "$revision"
  fi
  if [[ "$(git -C "$directory" rev-parse HEAD)" != "$revision" ]]; then
    printf '%s\n' "Expected $revision at $directory" >&2
    return 1
  fi
  if ! git -C "$directory" apply --reverse --check "$patch" >/dev/null 2>&1; then
    git -C "$directory" apply "$patch"
  fi
}

checkout "$sdk" "${ICT_THEMELIOS_SOURCE:-https://github.com/ArsvineZhu/Themelios.git}" \
  dfc4e484ef025587e10d544ed583b97f9aded704 "$root/layers/themelios-mcp.patch"
checkout "$nous" "${ICT_NOUS_SOURCE:-https://github.com/Heptalogos-Devs/Nous.git}" \
  1539cedcbab8a989178e125c69e6e547357f576a "$root/layers/nous-knowledge.patch"

(
  cd "$sdk"
  bun install --frozen-lockfile
  bun run pack:packages --output "$packages" @themelios/application @themelios/transports
)

knowledge="$nous/packages/knowledge"
if [[ ! -e "$knowledge/node_modules" ]]; then
  ln -s "$sdk/node_modules" "$knowledge/node_modules"
fi
(
  cd "$knowledge"
  PATH="$sdk/node_modules/.bin:$PATH" bun run build
  bun pm pack --destination "$packages" --quiet
)
