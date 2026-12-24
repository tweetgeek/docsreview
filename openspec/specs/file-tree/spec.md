# file-tree Specification

## Purpose

Shows which Markdown files a project contains, following the ignore rules that git users expect, so that the reviewer finds the files worth reviewing.

## Requirements

### Requirement: Finding Markdown files
The system SHALL list all regular files of the project whose names end with `.md`, in any letter case and at any depth, ordered by path. Symbolic links, `.git`, `node_modules` and the data directory of the application SHALL always be skipped.

#### Scenario: Files at any depth
- **WHEN** a project contains `README.md`, `docs/adr/0001.md`, `docs/UPPER.MD`, `docs/notes.txt` and `src/index.ts`
- **THEN** the list is `README.md`, `docs/UPPER.MD`, `docs/adr/0001.md`

#### Scenario: Hidden directories
- **WHEN** a project contains `.claude/skills/deploy/SKILL.md`
- **THEN** the file is listed

#### Scenario: Special characters in a name
- **WHEN** a project contains `docs/Rollout plan café #2.md`
- **THEN** the file is listed under exactly that path

#### Scenario: Directories that are always skipped
- **WHEN** `.md` files exist in `.git` and `node_modules` and showing ignored files is on
- **THEN** those files are not listed

#### Scenario: Symbolic links
- **WHEN** a project contains symbolic links to a directory and to a `.md` file
- **THEN** neither the link nor anything behind it is listed

#### Scenario: A subdirectory that cannot be read
- **WHEN** one subdirectory of the project cannot be read
- **THEN** the files outside that subdirectory are listed and no error is shown

#### Scenario: Application data inside a project
- **WHEN** the data directory of the application lies inside the project and contains `.md` files
- **THEN** those files are not listed

### Requirement: Git ignore rules
The system SHALL treat a file as ignored when the `.gitignore` files between the repository root and the file ignore it. The repository root is the nearest directory, from the project upwards, that contains `.git`. Outside a repository only `.gitignore` files inside the project count. Patterns SHALL match regardless of letter case.

#### Scenario: Patterns in the project directory
- **WHEN** `.gitignore` contains `vendor/` and `*.local.md`
- **THEN** `vendor/pkg/README.md` and `CLAUDE.local.md` are ignored and `docs/a.md` is not

#### Scenario: Unusual lines follow git
- **WHEN** `.gitignore` contains `vendor/ ` with a trailing space and the project holds `a/vendor/x.md`
- **THEN** `a/vendor/x.md` is ignored

#### Scenario: Letter case
- **WHEN** `.gitignore` contains `Drafts/` and `*.LOCAL.md`
- **THEN** `drafts/a.md` and `notes.local.md` are ignored

#### Scenario: A subdirectory with its own rules
- **WHEN** `docs/.gitignore` contains `drafts/`
- **THEN** `docs/drafts/a.md` is ignored and `drafts/b.md` is not

#### Scenario: Re-including files
- **WHEN** `.gitignore` contains `*.md` and `!keep.md`, and `docs/.gitignore` contains `!guide.md`
- **THEN** `keep.md` and `docs/guide.md` are not ignored and `other.md` is ignored

#### Scenario: A nested file does not re-include a directory, unlike git
- **WHEN** `.gitignore` contains `sub/` and `p/.gitignore` contains `!sub/`
- **THEN** `p/sub/a.md` is ignored, although git does not ignore it

#### Scenario: A file inside an ignored directory cannot be re-included
- **WHEN** `.gitignore` contains `vendor/` and `!vendor/keep.md`, and `vendor/.gitignore` contains `!keep.md`
- **THEN** `vendor/keep.md` is ignored

#### Scenario: Rules above the project inside a repository
- **WHEN** the project is the `docs` directory of a repository whose root `.gitignore` contains `generated/`
- **THEN** `docs/generated/a.md` is ignored

#### Scenario: A repository root marked by a file
- **WHEN** the repository root contains `.git` as a file, as in a git worktree
- **THEN** its `.gitignore` applies to projects below it

#### Scenario: Rules above the project outside a repository
- **WHEN** the parent directory of the project has a `.gitignore` and no directory from the project upwards contains `.git`
- **THEN** the rules of the parent directory do not apply

#### Scenario: A project inside an ignored directory
- **WHEN** a repository ignores `vendor/` and the project is `vendor/pkg/docs`
- **THEN** every file of the project is ignored

#### Scenario: Only .gitignore files count
- **WHEN** `.git/info/exclude` or the global excludes file of the user matches a `.md` file that no `.gitignore` matches
- **THEN** the file is not ignored

#### Scenario: A broken .gitignore
- **WHEN** a `.gitignore` cannot be read, contains an invalid pattern or contains bytes that are not valid UTF-8
- **THEN** the valid patterns still apply and the remaining files are listed without an error

### Requirement: Showing ignored files
The system SHALL hide ignored files by default. The "Show ignored" switch SHALL show them marked as ignored. The setting SHALL be kept separately for each project and survive a restart.

#### Scenario: Turning the switch on and off
- **WHEN** the reviewer turns "Show ignored" on in a project with an ignored `vendor/pkg/README.md`
- **THEN** the file appears in the tree, marked as ignored
- **AND** it disappears when the switch is turned off

#### Scenario: Setting kept per project
- **WHEN** "Show ignored" is on in project A, off in project B, and the application is restarted
- **THEN** it is still on in A and off in B

#### Scenario: Nothing to show
- **WHEN** a project has no visible `.md` files
- **THEN** the window says so and points to the "Show ignored" switch

### Requirement: File tree
The system SHALL show the files as a tree with directories before files, both sorted by name. Directories can be collapsed. A directory that contains only ignored files SHALL start collapsed when the tree also contains files that are not ignored.

#### Scenario: Order in the tree
- **WHEN** a project contains `b.md`, `a.md` and `docs/c.md`
- **THEN** the tree shows `docs/`, `a.md`, `b.md`

#### Scenario: Ignored directories start collapsed
- **WHEN** showing ignored files is on and the project contains `docs/a.md` and an ignored `vendor/b.md`
- **THEN** `docs/` is expanded and `vendor/` is collapsed

#### Scenario: Collapsed directories are remembered
- **WHEN** the reviewer collapses `docs/` in one project, switches to another project and comes back
- **THEN** `docs/` is still collapsed
