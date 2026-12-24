# project-list Specification

## Purpose

Lets the reviewer keep a permanent list of projects, each being one working directory with a name, and move between them in one window.

## Requirements

### Requirement: Adding a project
The system SHALL add a project from a directory chosen by the reviewer, name it after that directory and open it. One directory SHALL belong to at most one project; directories are compared by their real path.

#### Scenario: A new directory becomes a project
- **WHEN** the reviewer adds the directory `/work/handbook`, which is not on the list
- **THEN** a project named `handbook` appears on the list
- **AND** it becomes the active project

#### Scenario: A directory that is already a project
- **WHEN** the reviewer adds a directory that is already on the list
- **THEN** the existing project becomes active
- **AND** the list has no second entry for that directory

#### Scenario: The same directory through a symbolic link
- **WHEN** the reviewer adds a symbolic link that points to the directory of an existing project
- **THEN** the existing project becomes active
- **AND** the list has no second entry for that directory

#### Scenario: Choosing a directory is cancelled
- **WHEN** the reviewer cancels choosing a directory
- **THEN** the list and the active project stay as they were
- **AND** no error is shown

#### Scenario: A directory that cannot be read
- **WHEN** the chosen path does not exist, is not a directory or cannot be read
- **THEN** the system shows an error that contains the path
- **AND** the list and the active project stay as they were

### Requirement: Project list panel
The system SHALL show every project in a permanent panel, in the order in which the projects were added, and SHALL mark the active one. The list SHALL NOT be truncated.

#### Scenario: Many projects
- **WHEN** the reviewer has added 25 projects
- **THEN** the panel lists all 25 in the order in which they were added
- **AND** each of them can be opened

#### Scenario: Projects with the same name
- **WHEN** two projects come from different directories that are both named `docs`
- **THEN** both are listed
- **AND** the full path of each is available on its entry

#### Scenario: No projects yet
- **WHEN** the project list is empty
- **THEN** the window invites the reviewer to add the first project and offers a button that does it
- **AND** no file tree is shown

### Requirement: Opening a project
The system SHALL have at most one active project. Opening a project SHALL read its files from disk, show its file tree and open its first file.

#### Scenario: Switching to another project
- **WHEN** the reviewer clicks a project that is not active
- **THEN** its file tree replaces the previous one and its first file is open
- **AND** the header shows the path of its working directory

#### Scenario: Switching reads from disk again
- **WHEN** a `.md` file is added to a project while another project is active, and the reviewer switches back
- **THEN** the tree contains the new file

#### Scenario: A slow answer from the previous project
- **WHEN** the reviewer switches from project A to project B and the files of A arrive after the files of B
- **THEN** the window still shows the tree and the file of B

#### Scenario: The directory of a project is gone
- **WHEN** the reviewer opens a project whose directory no longer exists or cannot be read
- **THEN** the project stays on the list and becomes active
- **AND** an error with the path of the directory is shown instead of the file tree

### Requirement: Remembering projects
The system SHALL keep the project list and the last opened project across restarts. A save SHALL replace the stored list as a whole, so that an interrupted save never leaves a partial list.

#### Scenario: Restart
- **WHEN** the application is closed and started again
- **THEN** the same projects are listed in the same order
- **AND** the last opened project is active

#### Scenario: The last opened directory is gone at start
- **WHEN** the application starts and the directory of the last opened project no longer exists
- **THEN** the project list is shown and an error names the missing directory

#### Scenario: Changes made at the same time
- **WHEN** several projects are added at the same time
- **THEN** all of them are on the stored list
- **AND** no temporary files are left next to it

#### Scenario: A save fails
- **WHEN** the stored list cannot be replaced
- **THEN** the system reports an error
- **AND** the previously stored list is still complete

#### Scenario: A corrupt list
- **WHEN** the stored list is not valid or has an unknown version
- **THEN** the application starts with an empty list
- **AND** the corrupt file is kept under another name, which a dismissible warning mentions

### Requirement: Own data directory
The system SHALL store its data only in its own data directory. It SHALL NOT read or change `~/.docsreview`, where the CLI stored its data.

#### Scenario: Data left by the CLI
- **WHEN** the application runs for the first time and `~/.docsreview` contains recent directories and reviews
- **THEN** the project list is empty
- **AND** `~/.docsreview` is unchanged
