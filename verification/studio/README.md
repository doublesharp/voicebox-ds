# Studio verification

Run `bash verification/studio/check.sh` from a backend test environment with
Python 3.12, NumPy, SoundFile, pytest, pytest-asyncio, Lean 4.36.0 and Java 21.
Point `TLA2TOOLS_JAR` to a local TLC installation if it is outside
`~/.local/share/tla2tools/tla2tools.jar`. The script accepts `PYTHON` and uses
Scratch or the supplied `TMPDIR` for transient files. These checks run locally
on demand. They do not load a speech model or call a service.

## Pronunciation tags

`Pronunciation.lean` uses Unicode code-point offsets and half-open intervals.
For an edit with known common prefix and suffix lengths, the proofs show that
a retained span lies within the new text, consists of the same characters and
preserves order and separation from other retained spans. The ambiguous prefix
case is dropped if the shorter text also contains that span in its common
suffix. This matters when reducing “Mira in Mira” to “Mira”.

The scanner proof assumes each step advances at least one code point and stops
at or before the next explicit tag. Under those conditions it reaches that
tag. Spelling, word boundaries, voice eligibility and the sound of the output
remain separate checks. The executable runs the proved offset function for
all span inputs up through nine code points. `compare.py` checks each result
against `backend/studio/pronunciation.py`. The tests also exercise the actual
text scanner and common-prefix and suffix calculation.

## Generation queue

`Generation.tla` models one persisted generation job in
`backend/studio/jobs.py`. It explores immediate and scheduled starts, timer
expiry, pause, manual resume, cancellation, failure, retry, restart, stale
callbacks and changes to the user's selection. TLC checks that each explicit
attempt can be claimed only once, cancellation prevents publication, one take
is saved on success, and only a current request can replace a selection.

The model bounds pending callbacks at two, retries at one and restarts at one.
The claim and publication transactions are atomic. Restart discards workers.
Progress assumes a responsive clock, scheduler and worker under weak fairness.
Paused jobs may wait indefinitely. The model does not cover multiple server
processes sharing a database, permanent I/O failure or inference accuracy.
SQLite tests exercise representative interleavings in the real job code.
