# Spec Delta

## MODIFIED Requirements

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
- **WHEN** a project has no visible `.md` files and the open file has not been deleted
- **THEN** the window says so and points to the "Show ignored" switch
