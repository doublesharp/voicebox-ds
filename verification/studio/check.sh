#!/usr/bin/env bash
# Opt-in local gate. Run from a backend test environment with Lean and TLC.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
jar=${TLA2TOOLS_JAR:-"$HOME/.local/share/tla2tools/tla2tools.jar"}
python=${PYTHON:-python3}
jobs=${COMPUTE_JOBS:-2}
[[ -r "$jar" ]] || { echo 'Set TLA2TOOLS_JAR to the local tla2tools.jar' >&2; exit 1; }
jar=$(cd "$(dirname "$jar")" && pwd)/$(basename "$jar")
if [[ -d /Volumes/Scratch ]]; then
  scratch=/Volumes/Scratch/voicebox/tmp
  mkdir -p "$scratch"
else
  scratch=${TMPDIR:?Set TMPDIR to a temporary build directory}
fi
work=$(mktemp -d "$scratch/studio-check.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
export TMPDIR="$work" PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$root${PYTHONPATH:+:$PYTHONPATH}"
export ELAN_TOOLCHAIN=${ELAN_TOOLCHAIN:-leanprover/lean4:v4.36.0}
cd "$root"
lean -j "$jobs" -DwarningAsError=true --run "$here/Pronunciation.lean" > "$work/rows" || {
  cat "$work/rows" >&2
  exit 1
}
"$python" "$here/compare.py" < "$work/rows"
"$python" -m pytest -p no:cacheprovider -q -o asyncio_default_fixture_loop_scope=function \
  backend/tests/test_studio_jobs.py backend/tests/test_studio_pronunciation.py \
  -k 'tag_edit or explicit_tag or duplicate_callbacks or matching_is_leftmost or late_generation or cancel_keeps or restore_invalidates or startup_resumes or new_dictionary_prevents'
cp "$here/Generation.tla" "$here/Generation.cfg" "$work/"
cd "$work"
java -XX:+UseParallelGC -Xmx512m -Djava.io.tmpdir="$work" -cp "$jar" tlc2.TLC \
  -workers "$jobs" -config Generation.cfg Generation.tla
