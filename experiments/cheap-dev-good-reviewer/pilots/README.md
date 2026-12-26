# Pilots

Used only to adjust the experiment. Their numbers are not part of the final result.

**Pilot 1** (Sonnet alone, with a Sonnet reviewer, with an Opus reviewer): 15 of 15 verified at the first attempt,
no findings. The question was changed.

**Pilot 2** (Haiku alone, Haiku reviewed by Opus, Sonnet alone): again 15 of 15. This time the Opus reviewer
reported a real defect in the CSV export that the hidden tests did not cover: a wrong month boundary in Sydney,
where clocks can change on the first day of a month. The reference solution had the same defect.

The hidden tests were too weak, so two checks were added: that case, and the days around every clock change of
2026 in nine zones. Every branch of both pilots was then checked again, without new agent runs:

| Task | Haiku | Haiku + Opus | Sonnet (all configurations of both pilots) |
|---|---|---|---|
| CSV export | fails | passes, after the review | passes |
| Day listing | fails | passes; the reviewer had no findings | passes |
| Other three | pass | pass | pass |

One run each: this shows that the tests can now tell results apart, not which configuration is better.

**Bias to disclose.** One of the new checks comes from a problem that the Opus reviewer found, which may favour the
reviewed configuration. It stays because the defect is real and the task asks for the calendar of the room. The final
report must show results per task, so that a reader can leave the CSV task out.
