# desktop-app Specification

## Purpose

Lets the reviewer run DocsReview as an ordinary desktop application, and limits what a reviewed document could do inside its window.

## Requirements

### Requirement: Native window
The system SHALL run as a desktop application in one native window. It SHALL need neither a terminal nor an installed Node.js.

#### Scenario: Starting the application
- **WHEN** the reviewer starts the built application from the file manager on a system where Node.js is not available
- **THEN** the DocsReview window opens and shows the project list or the invitation to add the first project

#### Scenario: Every function works in the window
- **WHEN** the UI in the window lists, adds and opens projects, switches "Show ignored", lists files and opens a file
- **THEN** the backend answers each of these requests with the same data as in the test mode

### Requirement: Native directory picker
The application SHALL let the reviewer choose the directory of a new project only in the directory picker of the operating system. The UI SHALL NOT be able to add a directory by passing its path.

#### Scenario: Adding a project with the picker
- **WHEN** the reviewer clicks "Add project" and chooses a directory in the picker of the operating system
- **THEN** the project is added and opened, and the window stays responsive while the picker is open

#### Scenario: A path sent by the UI
- **WHEN** the UI sends a directory path together with the request to add a project
- **THEN** the path is ignored and only the choice made in the picker counts

### Requirement: External links
A click on an `http`, `https` or `mailto` link in a reviewed file SHALL open it in the default application of the operating system. The DocsReview window SHALL keep showing the file.

#### Scenario: Opening a web page
- **WHEN** the reviewer clicks an `https` link in the Render pane
- **THEN** the page opens in the default browser and the DocsReview window still shows the file

#### Scenario: Other addresses
- **WHEN** the web view asks to open a `file:` address, a local path or an address with another scheme
- **THEN** the request is refused

### Requirement: Limited privileges of the web view
The web view SHALL be able to call only the operations of DocsReview and the opening of external links. A content security policy SHALL block scripts, styles, images and connections that do not come from the application.

#### Scenario: Granted permissions
- **WHEN** the configuration of the application is checked
- **THEN** it grants only the DocsReview operations and opening `http`, `https` and `mailto` links
- **AND** it grants no access to the file system, the shell or the picker

#### Scenario: Content security policy
- **WHEN** a script or a request to a remote address is injected into the page
- **THEN** the policy blocks it

### Requirement: No test mode in the application
The built application SHALL NOT contain the HTTP server or the HTTP and token code of the UI, and SHALL NOT listen on a network port.

#### Scenario: UI in the application
- **WHEN** the UI is built for the application
- **THEN** it contains no HTTP API addresses, no token handling and no way to type a directory path

#### Scenario: Dependencies of the application
- **WHEN** the dependencies of the application are listed
- **THEN** neither the test server nor its HTTP framework is among them
