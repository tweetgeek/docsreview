# Spec Delta

## Purpose

Keeps the open file and the file tree of the active project in step with the disk, so that the reviewer sees the changes of an agent without reloading anything.

## ADDED Requirements

### Requirement: Refreshing the open file
The system SHALL show the new content of the open file in both panes after the file changes on disk, without any action of the reviewer. A refresh SHALL keep the scroll position of both panes.

#### Scenario: The open file changes
- **WHEN** another program changes the content of the open file
- **THEN** the Raw pane and the Render pane show the new content

#### Scenario: Reading position
- **WHEN** the reviewer has scrolled a long file to its middle and a line near its end changes
- **THEN** both panes show the change and neither pane has scrolled

#### Scenario: Another file changes
- **WHEN** a `.md` file that is not open changes
- **THEN** the panes stay untouched, including text selected in them

### Requirement: The open file disappears
The system SHALL show the message "The file does not exist." instead of the panes when the open file is deleted or renamed. It SHALL NOT open another file in its place.

#### Scenario: The open file is deleted
- **WHEN** the open file is deleted and the project has other files
- **THEN** the message "The file does not exist." replaces the panes
- **AND** the file leaves the tree and no other file is opened

#### Scenario: The open file is renamed
- **WHEN** the open file `a.md` is renamed to `b.md`
- **THEN** the tree shows `b.md` instead of `a.md`
- **AND** the message "The file does not exist." replaces the panes

#### Scenario: The only file is deleted
- **WHEN** the open file is the only visible file of the project and it is deleted
- **THEN** the message "The file does not exist." is shown

#### Scenario: The file comes back
- **WHEN** a deleted open file is created again under the same path
- **THEN** both panes show its content

#### Scenario: The open file becomes ignored
- **WHEN** a changed `.gitignore` starts to ignore the open file, and other files stay visible
- **THEN** the file leaves the tree and the panes still show it

### Requirement: Refreshing the file tree
The system SHALL update the file tree after `.md` files or directories are added, deleted, renamed or moved in the active project. A refresh SHALL keep collapsed directories collapsed and SHALL NOT add an entry to the navigation history.

#### Scenario: Adding, deleting and renaming files
- **WHEN** another program adds `new.md`, deletes `old.md` and renames `a.md` to `b.md`
- **THEN** the tree contains `new.md` and `b.md` and contains neither `old.md` nor `a.md`

#### Scenario: Renaming a directory
- **WHEN** the directory `docs` with `.md` files is renamed to `guides`
- **THEN** the tree shows the same files under `guides/`

#### Scenario: Collapsed directories
- **WHEN** the reviewer has collapsed `docs/` and a file is added to the project
- **THEN** the tree contains the new file and `docs/` is still collapsed

#### Scenario: Navigation history
- **WHEN** the reviewer switches from project A to project B, files of B change and the reviewer goes back
- **THEN** project A is open

#### Scenario: The first file of an empty project
- **WHEN** a project without `.md` files is open and `plan.md` is added to it
- **THEN** the tree shows `plan.md`
- **AND** no file is opened and the window asks to select one

### Requirement: Refreshing after ignore rules change
The system SHALL update the list of visible files after a `.gitignore` in the active project is added, changed or deleted.

#### Scenario: A .gitignore in the project
- **WHEN** the line `drafts/` is added to the `.gitignore` of the project and removed again
- **THEN** the files in `drafts/` leave the tree and then come back

### Requirement: Grouping changes
The system SHALL group changes that follow each other within 100 milliseconds into one refresh. While changes keep coming, a refresh SHALL start no later than one second after the first change that is not shown yet.

#### Scenario: A burst of changes
- **WHEN** 50 changes arrive with no pause between them
- **THEN** the window is refreshed once, after the last of them

#### Scenario: Continuous writing
- **WHEN** changes keep arriving without a pause of 100 milliseconds for several seconds
- **THEN** the window is refreshed about once per second and not only at the end

#### Scenario: Changes during a refresh
- **WHEN** several changes arrive while a refresh is still reading a large project
- **THEN** that refresh is completed and shown, and exactly one more follows it

### Requirement: What is watched
The system SHALL refresh after changes anywhere in the active project except in `.git`, `node_modules` and the data directory of the application. A subdirectory that cannot be read SHALL NOT stop the refresh for the rest of the project.

#### Scenario: Skipped directories
- **WHEN** `.md` files change in `.git`, in a nested `node_modules` and in a data directory that lies inside the project
- **THEN** no refresh takes place

#### Scenario: Files that are not Markdown
- **WHEN** a file such as `src/index.ts` is created, changed in place and deleted
- **THEN** no refresh takes place

#### Scenario: Atomic save of another file
- **WHEN** such a file is saved through a temporary file that is renamed over it
- **THEN** a refresh may take place, and the window shows no change when nothing that it shows has changed

#### Scenario: An unreadable subdirectory
- **WHEN** one subdirectory of the project cannot be read and a `.md` file outside it changes
- **THEN** the window shows the change and no error

### Requirement: Watching the active project only
The system SHALL refresh only the active project. After the reviewer switches projects, changes of the previous one SHALL have no effect on the window.

#### Scenario: After switching the project
- **WHEN** the reviewer switches from project A to project B and a file of B changes
- **THEN** the window shows the change

#### Scenario: Changes of the previous project
- **WHEN** a file of project A changes after the reviewer has switched to project B
- **THEN** the window still shows the tree and the file of B, and nothing is read again

#### Scenario: Switching quickly
- **WHEN** the reviewer switches from A to B before the watching of A has started
- **THEN** changes of B are shown and changes of A are not

#### Scenario: A change while the project is being opened
- **WHEN** a file changes after its project started to open and before its tree is shown
- **THEN** the window ends up showing the state after the change
- **AND** the first file is open, as after opening any project with files

### Requirement: When a project cannot be watched
The system SHALL keep working when changes cannot be watched and SHALL tell the reviewer that the window does not follow the disk.

#### Scenario: Watching does not start
- **WHEN** the files of a project can be read and watching them fails to start
- **THEN** the tree and the file are shown, with a dismissible message that changes on disk will not appear by themselves

#### Scenario: The directory of the project disappears and returns
- **WHEN** on macOS the directory of the active project is deleted and later created again with `.md` files
- **THEN** an error with the path of the directory replaces the tree, and the tree returns together with the directory
