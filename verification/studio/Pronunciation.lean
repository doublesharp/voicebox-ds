import Std

/- A pronunciation tag is a nonempty half-open interval of Unicode code points.
   The Python matcher subsequently checks spelling, word boundaries and voice. -/
namespace Studio

def rebase (old new left right start width : Nat) : Option Nat :=
  let limit := min old new
  if start + width ≤ left then
    if start + right < limit then some start else none
  else if old - min right (limit - left) ≤ start then
    some (start + new - old)
  else none

-- Neither a prefix tag nor a suffix tag may inherit an ambiguous repeated word.
theorem ambiguous (old new left right s w : Nat)
    (h : s + w ≤ left) (overlap : min old new ≤ s + right) :
    rebase old new left right s w = none := by
  simp [rebase, h, Nat.not_lt.mpr overlap]

theorem retained (old new left right s w t : Nat)
    (hl : left ≤ min old new) (hr : right ≤ min old new)
    (hw : 0 < w) (inside : s + w ≤ old)
    (kept : rebase old new left right s w = some t) :
    t < t + w ∧ t + w ≤ new ∧
      ((s + w ≤ left ∧ t = s ∧ s + right < min old new) ∨
       (left ≤ t ∧ old ≤ s + right ∧ t + old = s + new)) := by
  unfold rebase at kept
  dsimp only at kept
  split at kept <;> split at kept <;> simp at kept <;> omega

-- The ranges themselves supply the assumptions about character equality.
theorem sameText (old new left right s w t : Nat) (before after : Nat → Char)
    (hl : left ≤ min old new) (hr : right ≤ min old new)
    (hw : 0 < w) (inside : s + w ≤ old)
    (commonLeft : ∀ i, i < left → before i = after i)
    (commonRight : ∀ i, i < right → before (old - 1 - i) = after (new - 1 - i))
    (kept : rebase old new left right s w = some t) :
    ∀ i, i < w → before (s + i) = after (t + i) := by
  intro i hi
  obtain ⟨_, _, side⟩ := retained old new left right s w t hl hr hw inside kept
  rcases side with ⟨_, rfl, _⟩ | ⟨_, _, _⟩
  · apply commonLeft
    omega
  · have same := commonRight (old - 1 - (s + i)) (by omega)
    rw [show old - 1 - (old - 1 - (s + i)) = s + i by omega,
        show new - 1 - (old - 1 - (s + i)) = t + i by omega] at same
    exact same

-- Two distinct, nonoverlapping tags cannot collide or swap order after an edit.
theorem ordered (old new left right a b u v x y : Nat)
    (hl : left ≤ min old new) (hr : right ≤ min old new)
    (hu : 0 < u) (hv : 0 < v) (apart : a + u ≤ b) (inside : b + v ≤ old)
    (hx : rebase old new left right a u = some x)
    (hy : rebase old new left right b v = some y) :
    x + u ≤ y := by
  have first := retained old new left right a u x hl hr hu (by omega) hx
  have second := retained old new left right b v y hl hr hv inside hy
  omega

def scan (step : Nat → Nat) : Nat → Nat → Nat
  | 0, i => i
  | n + 1, i => scan step n (step i)

-- In pronunciation_input an ordinary alias can end at the next explicit tag,
-- but it cannot jump past it. Even a chain of earlier matches must reach the tag.
theorem reachTag (step : Nat → Nat) (pin : Nat)
    (advance : ∀ i, i < pin → i < step i ∧ step i ≤ pin)
    (start : Nat) (h : start ≤ pin) :
    ∃ n, scan step n start = pin := by
  by_cases atPin : start = pin
  · exact ⟨0, atPin⟩
  obtain ⟨_, upper⟩ := advance start (by omega)
  obtain ⟨n, done⟩ := reachTag step pin advance (step start) upper
  exact ⟨n + 1, done⟩
termination_by pin - start
decreasing_by omega

end Studio

-- Emit the exact proved function on a small domain for comparison with Python.
def main : IO Unit := do
  for old in [1:10] do
    for new in [0:10] do
      for left in [0:min old new + 1] do
        for right in [0:min old new + 1] do
          for start in [0:old] do
            for width in [1:old - start + 1] do
              let value := Studio.rebase old new left right start width
              let out := (value.map toString).getD "-"
              IO.println s!"{old} {new} {left} {right} {start} {width} {out}"
