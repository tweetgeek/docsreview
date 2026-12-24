# test-http-mode Specification

## Purpose

Gives automated browser tests and QA the real UI and backend over HTTP, because the native window cannot be driven by Playwright, while keeping other programs and web pages away from the files.

## Requirements

### Requirement: Access only from the local machine
The test server SHALL listen only on `127.0.0.1` and SHALL answer API requests only when the `Host` header names `127.0.0.1` or `localhost` with the port of the server.

#### Scenario: Local host names
- **WHEN** a request with a valid token has the `Host` `127.0.0.1:<port>` or `localhost:<port>`
- **THEN** it is answered

#### Scenario: Foreign host name
- **WHEN** a request with a valid token has the `Host` `evil.example:<port>`, `127.0.0.1.evil.example:<port>`, a local name with another port, or no `Host`
- **THEN** the answer is 403 and no data is returned

#### Scenario: Listening address
- **WHEN** the test server is running
- **THEN** it listens on `127.0.0.1` and on no other address

### Requirement: Token
Every API request SHALL carry the token of the server in the `Authorization: Bearer` header. The server SHALL NOT start without a token.

#### Scenario: Missing or wrong token
- **WHEN** an API request has no token, a wrong token, or a token that is only the beginning of the right one
- **THEN** the answer is 401 and no data is returned

#### Scenario: Token in the address
- **WHEN** an API request carries the right token only as a query parameter
- **THEN** the answer is 401

#### Scenario: Unknown API address without a token
- **WHEN** a request without a token asks for an API address that does not exist
- **THEN** the answer is 401

#### Scenario: Start without a token
- **WHEN** the server is started with a missing or empty token
- **THEN** it exits with an error and does not listen

### Requirement: Errors over HTTP
The API SHALL answer errors as JSON with a message: 400 for invalid requests, 403 for paths that are not allowed, 404 for things that do not exist. Unexpected errors SHALL answer 500 without internal details.

#### Scenario: Errors of the backend
- **WHEN** a file is requested without a path, outside the project, or under a name that does not exist
- **THEN** the answers are 400, 403 and 404, each with a JSON message

#### Scenario: Unknown API address
- **WHEN** an authorised request asks for an API address that does not exist
- **THEN** the answer is 404 with a JSON message

#### Scenario: Invalid body
- **WHEN** the body of a request is not a JSON object or a field has the wrong type
- **THEN** the answer is 400 and nothing changes

#### Scenario: Unexpected error
- **WHEN** the project list cannot be read from disk because of a system error
- **THEN** the answer is 500 with a general message that contains no path

### Requirement: Serving the UI
The test server SHALL serve the UI built for the test mode under the same content security policy as the application, except for the address of the API. It SHALL NOT serve files from outside the directory of the UI.

#### Scenario: UI files
- **WHEN** a browser asks for `/`, for a script of the UI and for an unknown address
- **THEN** it gets the start page, the script with its content type and the start page

#### Scenario: Leaving the UI directory
- **WHEN** a browser asks for `/..%2Fsecret.txt` or `/../secret.txt`
- **THEN** the content of `secret.txt` is not returned

#### Scenario: Content security policy
- **WHEN** the start page is served
- **THEN** its content security policy equals the policy of the application except for the allowed connections, which are limited to the server itself

### Requirement: Adding a project by path in the test mode
In the test mode "Add project" SHALL ask for the path of a directory instead of opening the picker of the operating system. The result SHALL be the same as for a directory chosen in the picker.

#### Scenario: Entering a path
- **WHEN** a test clicks "Add project" and enters the path of a directory
- **THEN** the project is added and opened

#### Scenario: Cancelling
- **WHEN** a test clicks "Add project" and cancels
- **THEN** the project list stays as it was
