---
status: accepted
---

# A round is defined by the handoff, and only the last one is remembered

The reviewer needs to see what the agent changed in response to the last output, including in the second and later rounds. That is why clicking "Copy" is a handoff: it stores the content of all visible review files as a reference point and moves the anchors of open comments to the current state of the files. Highlights, "line changed" and "was: …" always describe changes since the last handoff. Older reference points are not stored.

## Options considered

- **Reference point taken from the oldest open comment in a file (no concept of a round).** Simpler, but in the second round it is impossible to tell the agent's new changes from those already seen, and changes in files without comments are invisible.
- **A separate "End round" button.** Copying stays free of side effects, but the reviewer has to remember an extra step, and the reference point can drift from what the agent actually received.
- **History of all rounds.** A full trail of changes, but it requires storing copies of the files from every round and a UI for browsing them; git already keeps file history.

## Consequences

- "Copy" has a side effect. Clicking it again before looking at the agent's fixes starts a new round and loses the highlights of unseen changes. A prompt about comments to check partly guards against this.
- The original content of a line from more than one round ago is not available in the tool.
- Manually selecting and copying the output text is not a handoff.
