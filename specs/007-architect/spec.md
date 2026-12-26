# 007 - Architect

Status: Approved (2026-12-26), not started · Depends on: 005 for the app, 006 for choosing the AI

## Goal
The user goes from an idea to a run without writing a task file by hand. Whoever already has specs skips this.

## Start of a project
After choosing a folder, Cadenza asks one question: **"Do you already have the specs?"**
1. **Yes, ready for Cadenza**: choose the folder with the task files, as today.
2. **Yes, in another format**: choose the documents (Markdown or text). The Architect turns them into tasks and asks only
   about what is missing.
3. **No, let's write them**: describe the idea in the chat.

When the folder already has valid task files, Cadenza says so and offers them first. An empty folder is accepted:
Cadenza offers to create the git repository.

## One chat
There is a single chat per project, with the Architect. The conversation is on one side and the resulting plan on the other: the tasks,
their order as a graph, and what proves each one.

- It reads the project before asking. It asks one question at a time, only when the answer changes the plan, with a suggested answer.
- The plan appears early and changes as the conversation goes on. The user can also edit a task directly.
- The conversation is kept: closing the app loses nothing, and the user can come back to add tasks later.

## What it writes
For each task: a file in the format of 001 (title, description, dependencies, acceptance commands), plus the
**tests that prove it**. Tests are written here, before the code and by a different agent from the dev, and are protected
during the run. Next to each test file, a plain sentence says what it checks, so that people who do not read code can
judge it.

- The Architect never writes the product's code. It can read the project and write only in a draft folder.
- Drafts are checked with `cadenza check`, and each acceptance command must fail before the work, as in 001.
- Two tasks that change the same files are put in order or joined.

## Approval
Nothing runs before the user approves. Approval shows the number of tasks and the most agent sessions they can use. It then
copies the drafts into the project and makes one commit, which the screen announces first, because agents work from commits.
Asking for a change goes back to the chat.

## Acceptance criteria
1. From an empty folder and a two-line idea, a person reaches an approved plan with at least 3 tasks and finishes the
   run without opening a text editor.
2. A folder with valid task files goes to "New run" without passing through the chat.
3. A plain document with requirements becomes valid tasks, and every requirement is in a task or listed as left out.
4. Before approval, nothing in the project changes outside the draft folder.
5. Closing and reopening the app in the middle keeps the conversation and the plan.
6. A test that already passes before the work is pointed out and fixed before approval.

## Out of scope
Several chats at once, voice, images, changing the plan while a run is active.

## Risks
- An AI writes the tests and another AI satisfies them: both can misread the user in the same way. The plain sentences
  and the approval are the protection, so they must be easy to read.
