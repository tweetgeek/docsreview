# DocsReview

A tool for reviewing Markdown files written for or by AI agents. The reviewer comments on lines and hands the collected comments to the agent for fixing.

Names in parentheses are the equivalents used in the code.

## Language

**Project** (`project`):
One working directory with a name, added by the reviewer to the list.
_Avoid_: workspace, repository, folder

**Review** (`review`):
A set of comments assigned to one working directory. The same file seen through two different working directories belongs to two independent reviews.
_Avoid_: session, state; do not use as the name of a view or tab

**Working directory** (`root`):
The directory chosen by the reviewer, in which the tool looks for files to review. It defines the identity of the review and is the reference point for all file paths. Each project has exactly one.
_Avoid_: repository, folder

**File** (`file`):
A Markdown (`.md`) file located in the working directory, identified by its path relative to that directory.
_Avoid_: document, page

**Ignored file** (`ignored file`):
A file that git ignores. It is invisible to the reviewer until they turn on showing ignored files or add a comment to it.
_Avoid_: hidden, excluded

**Refresh** (`refresh`):
Reading the list of files and the open file again after they changed on disk. It happens without any action of the reviewer and has nothing to do with a round.
_Avoid_: reload (it means reloading the page), update, sync

**Comment** (`comment`):
A reviewer's remark attached to one line of a file. It is open or resolved; only the reviewer can resolve it.
_Avoid_: note, annotation, thread

**Anchor** (`anchor`):
The reference point of a comment: the line and its content in the version of the file the comment refers to. It is created when the comment is added and replaced with the current state of the file at every handoff.
_Avoid_: position, location, pointer

**Block** (`block`):
The smallest fragment of the rendered document that can be commented on: a heading, a paragraph, a list item, a table row, a quote or a single line of a code block. A comment on a block is attached to its first source line and applies to the whole block.
_Avoid_: element, section, fragment

**Handed-off comment**:
An open comment that was part of the last handoff. This is a property resulting from the handoff, not a third comment status.
_Avoid_: sent, pending

**Comment to check**:
A handed-off comment whose line changed in the current round and which the reviewer has not yet resolved, edited or confirmed as still valid.
_Avoid_: outdated, stale, orphaned

**Output** (`output`):
Text built from all open comments of the review, ready to be pasted to the agent. Each comment has the form `### {path}:{line} > {text}`.
_Avoid_: report, export, summary

**Handoff** (`handoff`):
The moment the reviewer copies the output to give it to the agent. The tool remembers only the last handoff.
_Avoid_: export, send, copy

**Round** (`round`):
The period from one handoff to the next. It covers all files of the review, including those without comments: the changes shown to the reviewer are always the changes of the current round, that is, since the last handoff.
_Avoid_: iteration, cycle, version
