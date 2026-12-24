# Spec Delta

## ADDED Requirements

### Requirement: Stream of changes
The test server SHALL report changes of a project as a response that stays open and carries one short message for each group of changes, without paths or content. The checks of the token and of the `Host` header SHALL apply to it as to every API request.

#### Scenario: Receiving changes
- **WHEN** an authorised client opens the stream of a project and a `.md` file of the project changes twice, with a pause in between
- **THEN** the answer is 200 and one message arrives after each change

#### Scenario: Access to the stream
- **WHEN** the stream is requested without a token, with the token only in the address, or with a foreign `Host`
- **THEN** the answers are 401, 401 and 403, and no message is sent

#### Scenario: Several clients
- **WHEN** two clients watch two different projects and a file of the first project changes
- **THEN** only the first client gets a message

#### Scenario: A project that cannot be watched
- **WHEN** the stream is requested for a project that is not on the list, or whose directory is gone
- **THEN** the answers are 404 and 400, each with a JSON message
