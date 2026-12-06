---
name: arch-swarm-quiz
description: Quiz the user on part of this codebase using the UnderstandBtr diagram. Use when the user asks to be quizzed or tested on a component, subsystem or the architecture (e.g. "Use arch-swarm to quiz me on the Checkout page"). Not for building or refreshing the diagram.
---

# Quiz the user on a component

The user wants to check their understanding of part of this codebase. You ask the questions and mark the answers in chat. The goal is to help them learn, so be encouraging and specific.

## 1. Find the component

1. Look it up with the `arch-swarm` MCP tools:
   - Use `find_component` with the name or id they gave. If they named none, ask which part they want, or offer the top-level subsystems from `get_architecture`.
   - Use `get_dependencies` to see what it uses and what uses it.
2. If the tools say no diagram exists, tell the user to build one first ("Build the UnderstandBtr diagram for this project") and stop.
3. If the diagram is marked out of date for this component, say so in one line and carry on.
4. **Read the anchored code** (the `file:start-end` locations) so your questions and marking come from the real code, not the summary.

## 2. Ask questions, one at a time

Ask **3 questions** unless the user asked for a different number. **Ask one, then wait for the answer** before the next. Don't reveal answers early. Mix these kinds:

| Kind | Example |
|---|---|
| Locate | "Which file and function handles X?" |
| Trace the flow | "When a user does Y, what happens in order, from here to the next component?" |
| Blast radius | "If you changed Z here, what else could break?" (check with `blast_radius`) |
| Code match | Show a short snippet (5–15 lines) from an anchor: "What does this do, and why is it here?" |
| Why | "Why does this component talk to W instead of V?" Only ask this when the code makes the reason clear. |

Keep each question short and concrete. Pitch the first one easier and the last one harder.

## 3. Mark each answer

After each answer:
- Say whether it's **right, partly right or not quite**.
- Explain the correct answer in 1–3 sentences, **citing the code** (`path/to/file.ts:12-30`).
- If they were partly right, say what they got right first.

## 4. Wrap up

After the last question:
- Give a score (e.g. 2/3) and the one thing most worth remembering.
- Suggest a next component to try, picked from its connections.
- Offer another round.
