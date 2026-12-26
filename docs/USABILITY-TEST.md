# Usability test

The interface is only done when people who have never seen it can use it. Needs 3 people who have not seen Octtum. About 10 minutes each.

Prepare: remove `~/octtum-sample` if it is there, run `octtum ui`, give the person the start screen.
Say only: "This hands programming tasks to AI agents. Think out loud. I will not help."

1. "Get the example running." Time from the start screen until the run is in progress. **Goal: under 3 minutes.**
2. Open a run that has a task in "Needs you". "What needs you, and why?" Time to a correct answer.
   **Goal: under 10 seconds.** A task whose check is `false` gets there without a real failure.
3. "What would you do now?" Note the first thing they click.
4. "Where is the work the agents did? Is it already in the project?" Note what they believe.

| Person | 1: time | 2: time | 3: first click | 4: right? | Where they got stuck |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

Problems found and what was changed:
