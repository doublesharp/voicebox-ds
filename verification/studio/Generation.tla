---------------------------- MODULE Generation ----------------------------
EXTENDS Naturals

\* One StudioJobs generation row. A ticket is a callback, NOT permission to
\* synthesize. A pause can leave stale tickets in the serial runner. Two
\* tickets suffice to exercise duplicate dispatch, including after recovery.
VARIABLES status, tickets, due, authorized, attempts, retries, restarted,
          cancelled, takes, adopt, intent, adopted

vars == <<status, tickets, due, authorized, attempts, retries, restarted,
          cancelled, takes, adopt, intent, adopted>>

Waiting == {"scheduled", "paused", "queued"}
Retryable == {"failed", "interrupted"}
Terminal == {"completed", "cancelled"}
More(n) == IF n < 2 THEN n + 1 ELSE 2

Init ==
  /\ status \in {"scheduled", "queued"}
  /\ tickets = IF status = "queued" THEN 1 ELSE 0
  /\ due = FALSE /\ authorized = (status = "queued")
  /\ attempts = 0 /\ retries = 0 /\ restarted = FALSE
  /\ cancelled = FALSE /\ takes = 0
  /\ adopt \in BOOLEAN /\ intent = "current" /\ adopted = FALSE

Tick ==
  /\ ~due /\ due' = TRUE
  /\ UNCHANGED <<status, tickets, authorized, attempts, retries, restarted,
                 cancelled, takes, adopt, intent, adopted>>

\* control_queue: an old timer never resumes a paused job. Resume now
\* deliberately releases scheduled work even before its original time.
Release ==
  /\ (status = "scheduled" /\ due)
  /\ status' = "queued" /\ tickets' = More(tickets)
  /\ UNCHANGED <<due, authorized, attempts, retries, restarted,
                 cancelled, takes, adopt, intent, adopted>>

Resume ==
  /\ status \in {"scheduled", "paused"}
  /\ status' = "queued" /\ tickets' = More(tickets) /\ authorized' = TRUE
  /\ UNCHANGED <<due, attempts, retries, restarted, cancelled, takes, adopt, intent, adopted>>

Pause ==
  /\ status \in {"queued", "scheduled"} /\ status' = "paused"
  /\ UNCHANGED <<tickets, due, authorized, attempts, retries, restarted,
                 cancelled, takes, adopt, intent, adopted>>

\* run: BEGIN IMMEDIATE serializes checking status and starting an attempt.
Dispatch ==
  /\ tickets > 0 /\ tickets' = tickets - 1
  /\ IF status = "queued"
        THEN /\ status' = "running" /\ attempts' = attempts + 1
        ELSE UNCHANGED <<status, attempts>>
  /\ UNCHANGED <<due, authorized, retries, restarted, cancelled, takes, adopt, intent, adopted>>

Cancel ==
  /\ status \in Waiting \cup {"running"}
  /\ status' = IF status = "running" THEN "cancelling" ELSE "cancelled"
  /\ cancelled' = TRUE
  /\ UNCHANGED <<tickets, due, authorized, attempts, retries, restarted, takes, adopt, intent, adopted>>

Drain ==
  /\ status = "cancelling" /\ status' = "cancelled"
  /\ UNCHANGED <<tickets, due, authorized, attempts, retries, restarted,
                 cancelled, takes, adopt, intent, adopted>>

\* Compare the frozen input revision and selection token with the current
\* passage. A lock toggle can change only the token, even if now unlocked.
ChangeIntent ==
  /\ status \notin Terminal /\ intent = "current"
  /\ intent' \in {"edited", "reselected", "locked"}
  /\ UNCHANGED <<status, tickets, due, authorized, attempts, retries, restarted,
                 cancelled, takes, adopt, adopted>>

Commit ==
  /\ status = "running" /\ status' = "completed"
  /\ takes' = takes + 1 /\ adopted' = (adopt /\ intent = "current")
  /\ UNCHANGED <<tickets, due, authorized, attempts, retries, restarted, cancelled, adopt, intent>>

Fail ==
  /\ status = "running" /\ status' = "failed"
  /\ UNCHANGED <<tickets, due, authorized, attempts, retries, restarted, cancelled,
                 takes, adopt, intent, adopted>>

Retry ==
  /\ status \in Retryable /\ retries = 0 /\ retries' = retries + 1
  /\ status' = "queued" /\ tickets' = More(tickets)
  /\ UNCHANGED <<due, authorized, attempts, restarted, cancelled, takes, adopt, intent, adopted>>

\* One process restart. Volatile tickets die. On startup only queued rows
\* receive a new ticket. Scheduled rows still have their timer.
Restart ==
  /\ ~restarted /\ restarted' = TRUE
  /\ status' = CASE status = "running" -> "interrupted"
                  [] status = "cancelling" -> "cancelled"
                  [] OTHER -> status
  /\ tickets' = IF status = "queued" THEN 1 ELSE 0
  /\ UNCHANGED <<due, authorized, attempts, retries, cancelled, takes, adopt, intent, adopted>>

Next == Tick \/ Release \/ Resume \/ Pause \/ Dispatch \/ Cancel \/ Drain
        \/ ChangeIntent \/ Commit \/ Fail \/ Retry \/ Restart
        \/ (status \in (Terminal \cup Retryable) /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars /\ WF_vars(Tick) /\ WF_vars(Release)
        /\ WF_vars(Dispatch) /\ WF_vars(Commit \/ Fail) /\ WF_vars(Drain)

TypeOK ==
  /\ status \in Waiting \cup Retryable \cup Terminal \cup {"running", "cancelling"}
  /\ tickets \in 0..2 /\ retries \in 0..1 /\ attempts \in Nat /\ takes \in Nat
  /\ {due, authorized, restarted, cancelled, adopt, adopted} \subseteq BOOLEAN
  /\ intent \in {"current", "edited", "reselected", "locked"}

UniqueClaim == attempts <= 1 + retries
QueueReady == status = "queued" => tickets > 0 /\ (due \/ authorized)
OneTake == takes = IF status = "completed" THEN 1 ELSE 0
CancelWins == cancelled => (status \in {"cancelling", "cancelled"} /\ takes = 0)
CurrentOnly == adopted <=> (status = "completed" /\ adopt /\ intent = "current")
ClaimGuard == [][attempts' > attempts => (status = "queued" /\ (due \/ authorized))]_vars
PauseGuard == [][status = "paused" => status' \in {"paused", "queued", "cancelled"} /\ (status' = "queued" => Resume)]_vars
Progress == /\ (status = "scheduled" ~> status # "scheduled")
            /\ (status = "queued" ~> status # "queued")
            /\ (status = "running" ~> status # "running")
            /\ (status = "cancelling" ~> status = "cancelled")
=============================================================================
