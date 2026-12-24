# file-preview Specification

## Purpose

Shows a Markdown file as raw text next to its rendered version, without ever changing it and without reading anything outside the project.

## Requirements

### Requirement: Raw pane
The system SHALL show the source of the open file line by line, with line numbers and highlighted Markdown syntax. Highlighting SHALL NOT change the text.

#### Scenario: Highlighted source
- **WHEN** a file with a heading, inline code, strong text, a list and a fenced code block is open
- **THEN** each of these elements is highlighted in the Raw pane
- **AND** the text of every line equals the line in the file

#### Scenario: Bytes that are not valid UTF-8
- **WHEN** the open file contains bytes that are not valid UTF-8
- **THEN** the file is shown with replacement characters in their place

### Requirement: Render pane
The system SHALL show the rendered Markdown next to the source. Frontmatter SHALL be shown as a table. HTML from the file SHALL be shown as text and images SHALL NOT be loaded.

#### Scenario: Frontmatter
- **WHEN** a file starts with a closed frontmatter block
- **THEN** its keys and values are shown as a table above the rendered body

#### Scenario: HTML and images in a file
- **WHEN** a file contains a `<script>` element, an element with an event handler and an image with a remote address
- **THEN** the HTML is visible as text, no script runs and no request leaves the application

#### Scenario: Aligned table columns
- **WHEN** a file contains a table with left, centre and right aligned columns
- **THEN** the cells of the rendered table have these alignments

### Requirement: Opening files
The system SHALL read a file from disk each time it is opened. The open file SHALL survive a reload of the page.

#### Scenario: Reopening reads from disk again
- **WHEN** a file changes on disk while another file is open, and the reviewer opens it again
- **THEN** both panes show the new content

#### Scenario: Reload with special characters in the name
- **WHEN** `docs/Rollout plan café #2.md` is open and the page is reloaded
- **THEN** the same project and the same file are open

#### Scenario: The file is gone
- **WHEN** the reviewer opens a file that was deleted after the tree was read
- **THEN** the message "The file does not exist." is shown instead of the panes

### Requirement: Links between files
A relative link to a `.md` file of the project SHALL open that file in the same window. Fragment-only links, absolute paths, links that leave the project, other file types and other schemes SHALL do nothing.

#### Scenario: Relative link
- **WHEN** the reviewer clicks a link to `guide.md` in `docs/links.md`
- **THEN** `docs/guide.md` opens in the same window

#### Scenario: Link that leaves the project
- **WHEN** the reviewer clicks a link to `../../outside.md` in `docs/links.md`
- **THEN** the open file does not change

### Requirement: Reading comfort
The system SHALL keep both panes on the same part of the document while scrolling, SHALL limit the pane width on wide windows and SHALL let the reviewer scale the document text from 80% to 200%. The scale SHALL be remembered.

#### Scenario: Scrolling one pane
- **WHEN** the reviewer scrolls the Raw pane of a long file to its middle and then to its end
- **THEN** the Render pane shows the same part of the document each time

#### Scenario: Ultrawide window
- **WHEN** the window is 3440 pixels wide
- **THEN** each pane is at most 900 pixels wide and the panes are centred

#### Scenario: Font size
- **WHEN** the reviewer enlarges the font to 125% and reloads the page
- **THEN** the text of both panes is 125% of its default size and the size of the file tree has not changed

### Requirement: Large files
The system SHALL show a file larger than 1 MB (1,048,576 bytes) as raw text only and SHALL say why.

#### Scenario: File above the limit
- **WHEN** the reviewer opens a file of 1,048,577 bytes
- **THEN** only the Raw pane is shown, with a message about the limit

#### Scenario: File exactly at the limit
- **WHEN** the reviewer opens a file of 1,048,576 bytes
- **THEN** both panes are shown

### Requirement: Reading only inside the project
The backend SHALL return the content only of `.md` files whose real path lies inside the directory of a project on the list. Every other request SHALL be refused without revealing content.

#### Scenario: Path that leaves the project
- **WHEN** a file is requested as `../secret.md`, `docs/../../secret.md` or `/etc/secret.md`
- **THEN** the request is refused as not allowed

#### Scenario: Directory with a similar name
- **WHEN** the project is `/work/app` and a symbolic link in it points to `/work/app-private/a.md`
- **THEN** the request for the link is refused as not allowed

#### Scenario: Symbolic link that leaves the project
- **WHEN** the requested `.md` path is, or passes through, a symbolic link to a place outside the project
- **THEN** the request is refused as not allowed

#### Scenario: Symbolic link inside the project
- **WHEN** the requested `.md` path is a symbolic link to a `.md` file inside the same project
- **THEN** the content of that file is returned

#### Scenario: File that is not Markdown
- **WHEN** the requested path, or the target of a symbolic link with an `.md` name, does not end with `.md`
- **THEN** the request is refused as not allowed

#### Scenario: Missing path and missing file
- **WHEN** a file is requested without a path, or with a path that does not exist in the project
- **THEN** the first request is refused as invalid and the second one answers that the file does not exist

#### Scenario: Unknown project
- **WHEN** a file or a file list is requested for a project that is not on the list
- **THEN** the request answers that the project does not exist and nothing is read from disk

### Requirement: Reviewed files are read-only
The system SHALL NOT create, change, rename or delete anything in the directory of a project.

#### Scenario: Using every function
- **WHEN** the reviewer adds a project, lists and opens its files and switches "Show ignored"
- **THEN** the names, contents and modification times of everything in the directory of the project are unchanged
