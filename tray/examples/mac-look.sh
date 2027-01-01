#!/bin/sh
# Every picture of the Mac painter, dark and light at Retina size and one plain, with no
# window, no server and no store; then the folder they are in.
# Run: sh tray/examples/mac-look.sh [folder]
set -e
cd "$(dirname "$0")/.."
out="${1:-${TMPDIR:-/tmp}/askerdo-look}"
mkdir -p "$out"
cargo build --quiet --example popup_preview --example console_preview --example mark_preview
run() { name="$1"; shift; cargo run --quiet --example "$name" -- "$@"; }
for look in dark light; do
  run popup_preview "$out/popup-$look.png" "$look" 192 over
  run popup_preview "$out/kinds-$look.png" "$look" 192 all
  run popup_preview "$out/long-$look.png" "$look" 192 long
  run popup_preview "$out/named-$look.png" "$look" 192 named all
  run popup_preview "$out/named-long-$look.png" "$look" 192 named long
  run console_preview "$out/activity-$look.png" "$look" 192
  run console_preview "$out/filtered-$look.png" "$look" 192 harbor
done
run popup_preview "$out/popup-plain.png" dark 96 over
run mark_preview "$out/mark.png"
open "$out"
