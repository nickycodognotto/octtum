# 008 - Team conversation

Status: Draft; direction approved on 2026-12-26 · Depends on: 004, 006

## Goal
Dev and reviewer talk until they agree, the user can follow and join in, and a dev knows what the previous one left.

## Dev and reviewer
- Today the reviewer writes once and never sees the answer. Now there are up to **two rounds**: the reviewer points out problems, the dev
  fixes or explains why not, and the reviewer checks the answer. It stops earlier when nothing is left.
- What remains after two rounds is shown to the user as an open point. The acceptance commands still decide whether the task passes.
- The reviewer still cannot edit files. Each agent keeps its own session; Cadenza carries the messages.

## Chat on the task
- The task page shows the conversation as one chat: dev, reviewer, Cadenza (test results) and user, each clearly named.
- The user can write at any time. The message is delivered at the next turn of the agent it is for, and the screen says so.

## Notes between devs
Devs do not chat freely: it costs a lot and mixes contexts. When a task passes, its dev leaves a note of at most 10 lines
(what exists, how to use it, what to watch out for), given to the devs of the tasks that depend on it.

## Comparisons (002)
Rounds and notes are part of a configuration, off unless asked for, so earlier results stay comparable. Hidden tests are
never quoted in messages.

## Acceptance criteria
1. A reviewer whose point was refused with a reason sees the reason and can accept it.
2. The conversation never goes past two rounds, and the largest number of sessions shown before starting counts them.
3. A message from the user reaches the right agent and appears in the chat, also after closing and reopening.
4. A dependent task receives the notes of the tasks it needs, and only those.
