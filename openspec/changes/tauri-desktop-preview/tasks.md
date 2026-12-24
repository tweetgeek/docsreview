# Tasks

Test kinds: `core` = `crates/core/tests`, `http` = `crates/test-server/tests`, `ipc` = `src-tauri/tests`, `unit` = Vitest, `e2e` = Playwright. Scenario names refer to the delta specs.

## 1. Tests (red)

- [x] 1.1 Create the compile-only skeleton of design D12: Cargo workspace, the three crates, `src-tauri/tauri.conf.json`, TypeScript signatures of `src/web/types.ts` and `src/web/transport/`, all function bodies `todo!()` or `throw`; ignore `target/` and `src-tauri/gen/` in git. Verify: `cargo test --workspace --no-run` and `npm run typecheck` pass
- [x] 1.2 `core`, `projects.rs`, adding: `new_directory_becomes_active_project_named_after_it`, `known_directory_opens_existing_project`, `symlink_to_known_directory_opens_existing_project`, `unreadable_directory_is_refused_and_changes_nothing` (missing, a file, no permission)
- [x] 1.3 `core`, `projects.rs`, list: `lists_25_projects_in_order_of_adding`, `projects_with_the_same_name_keep_their_paths`, `opening_a_project_with_a_missing_directory_keeps_it_and_names_the_path`
- [x] 1.4 `core`, `persistence.rs`: `list_and_last_opened_survive_restart`, `starts_when_the_last_opened_directory_is_gone`, `concurrent_adds_are_all_stored_without_temporary_files`, `failed_save_keeps_the_previous_list`, `corrupt_list_is_set_aside_with_a_warning`, `unknown_version_is_set_aside`, `show_ignored_is_kept_per_project_after_restart`, `writes_only_to_its_data_directory` (a home with `.docsreview` stays unchanged)
- [x] 1.5 `core`, `scanner.rs`, finding files, ported from `tests/server/scanner.test.ts`: `finds_markdown_at_any_depth_sorted_by_path`, `lists_hidden_directories`, `keeps_special_characters_in_names`, `always_skips_git_and_node_modules`, `skips_symlinks`, `skips_an_unreadable_subdirectory`, `skips_application_data_inside_the_project`
- [x] 1.6 `core`, `ignore_rules.rs`: `root_patterns`, `patterns_ignore_letter_case`, `nested_gitignore_applies_to_its_subtree`, `re_includes_files`, `cannot_re_include_below_an_ignored_directory`, `rules_above_the_project_inside_a_repository`, `git_file_marks_the_repository_root`, `the_repository_root_is_the_nearest_git_directory`, `rules_above_the_project_outside_a_repository_do_not_apply`, `project_inside_an_ignored_directory_is_ignored`, `git_info_exclude_and_global_excludes_do_not_count`, `broken_gitignore_keeps_valid_patterns` (unreadable, invalid pattern, invalid UTF-8), `show_ignored_lists_and_flags_ignored_files`, `unusual_lines_follow_git`
- [x] 1.7 `core`, `files.rs`: `refuses_paths_that_leave_the_project`, `refuses_a_sibling_directory_with_the_same_prefix`, `refuses_symlinks_that_leave_the_project` (file and directory), `reads_a_symlink_inside_the_project`, `refuses_files_that_are_not_markdown` (also as the target of a link), `missing_path_is_invalid_and_missing_file_is_not_found`, `unknown_project_is_not_found`, `limit_is_exactly_1_048_576_bytes`, `invalid_utf8_is_replaced`, `reopening_reads_from_disk_again`, `using_every_operation_leaves_the_project_untouched` (names, contents, modification times)
- [x] 1.8 `http`, `access.rs`, over real sockets: `answers_local_host_names`, `refuses_foreign_missing_and_wrong_port_hosts`, `listens_only_on_loopback`, `refuses_missing_wrong_and_partial_tokens`, `refuses_a_token_in_the_address`, `unknown_api_address_without_a_token_is_401`, `every_operation_checks_the_token_and_the_host`, `does_not_start_without_a_token`
- [x] 1.9 `http`, `api.rs`: `maps_backend_errors_to_400_403_404`, `unknown_api_address_is_404_json`, `invalid_bodies_are_400_and_change_nothing`, `unexpected_errors_are_500_without_details`, `every_operation_answers_the_documented_shape`
- [x] 1.10 `http`, `static_files.rs`: `serves_ui_files_with_content_types_and_falls_back_to_the_start_page`, `stays_inside_the_ui_directory`, `policy_equals_the_application_policy_except_connections`
- [x] 1.11 `ipc`, `contract.rs`, with `tests/fixtures/ipc-contract.json`: `every_contract_command_is_answered` (scenario "Every function works in the window"), `add_project_ignores_a_path_sent_by_the_ui`
- [x] 1.12 `unit`, `tests/web/transport.test.ts`: `tauri transport sends exactly the contract calls`, `http transport sends token, method and address of every operation`, `maps error kinds to ApiError`, `a cancelled choice returns null` in both transports
- [x] 1.13 `unit`, `tests/web/state.test.ts` with a fake transport: `drops files that arrive after switching the project`, `drops a file that arrives after opening another one`, `drops the content of a file of the previous project`, `drops a late answer to opening the previous project`, `drops a failure to list the files of the previous project`, `cancelled adding changes nothing and shows no error`, `falls back to the last opened project for an unknown project in the address`, `a missing directory shows its error instead of the tree`, `switching the project reads its files again`
- [x] 1.14 `unit`, `tests/web/lib.test.ts` and `tests/web/render.test.ts`: change the route tests to project and file, remove comment counts from the tree tests and keep `nests files in directories, directories first, sorted by name`, add `aligned table cells use classes and no inline styles`, and four tests of kept behaviour that are green before the change (`keeps the source line numbers of code blocks below frontmatter`, `puts code lines next to each other so that no extra text appears between them`, `takes the language from the first word of the fence info and leaves it out when there is none`, `does not turn a bare address into a link`); delete the tests of `findBlockIndex` and `needsCheckQuestion` with the code they cover
- [x] 1.15 `unit`, `tests/release/app.test.ts`: `application bundle contains no HTTP, token or path prompt code`, `application depends on neither the test server nor axum` (from `cargo tree`), `capability grants only DocsReview commands and http, https and mailto links`, `policy allows no inline code and no remote sources`, `identifier is pl.tweetgeek.docsreview`
- [x] 1.16 `unit`, `tests/scripts/mutate.test.ts`: `computes the Rust score without unviable mutants`, `fails below the minimum`, `passes when the diff has no mutants`, `fails when the result file is missing or the baseline failed`, `splits files by language`, `mutates what changed since the merge base with origin/main`, `refuses a minimum above the Stryker threshold`
- [x] 1.17 `e2e`: change `playwright.config.ts` and `tests/e2e/prepare.mjs` to start the test server with a separate data directory per spec file; add the helper `addProject(page, dir)`, which answers the prompt; delete `comments.spec.ts` and `round.spec.ts` after moving the cases below
- [x] 1.18 `e2e`, `projects.spec.ts`: `an empty list invites to add the first project`, `adding, cancelling and adding again`, `an unreadable directory shows an error`, `many projects and equal names are listed with their paths`, `switching projects changes the tree, the file and the header`, `switching back shows a file added on disk`, `a project whose directory is gone stays listed and shows an error`, `the corrupt list warning can be dismissed`, `reload keeps projects and the last opened one`
- [x] 1.19 `e2e`, `tree.spec.ts`: `show ignored reveals and hides marked files`, `a project without visible files points to the switch` (from `ignored.spec.ts`), `ignored directories start collapsed`, `collapsed directories are remembered per project`
- [x] 1.20 `e2e`, `preview.spec.ts`: from `comments.spec.ts` the cases of special names after a reload, relative links, Raw highlighting, ultrawide panes and font size; new `frontmatter is a table`, `HTML is text, scripts do not run and nothing is requested`, `aligned columns are aligned`, `scrolling one pane moves the other`, `a link out of the project does nothing`, `a file above 1 MB is raw only and one at the limit has both panes`, `a deleted file shows a message`, `reopening a file shows new content`, `the content policy blocks injected scripts and remote requests`

## 2. Walking skeleton: window, test server and UI on one backend

- [x] 2.1 Load the project list in `docsreview-core` with an injected data directory. Green: 1.4 `corrupt_list_is_set_aside_with_a_warning`, `unknown_version_is_set_aside`
- [x] 2.2 Implement the test server: loopback listener, Host and token checks before routing, error mapping, static files, the policy from `tauri.conf.json`, `GET /api/projects`. Green: 1.8, 1.10, 1.9 `unknown_api_address_is_404_json` and `unexpected_errors_are_500_without_details`
- [x] 2.3 Implement the application shell: `main` window, `list_projects`, capability, content policy, `devCsp`, placeholder icon, `build.rs`. Green: 1.15 except the bundle test, 1.11 for `list_projects`
- [x] 2.4 Implement `src/web/transport/` with the choice at build time, and the npm scripts `build` (`vite build` only), `build:http`, `app:dev`, `app:build` (`tauri build --bundles app`), `lint:rust`, `test:rust`; `test:e2e` builds the test UI and the test server. Green: 1.12, 1.15 bundle test
- [x] 2.5 Start `npm run app:dev` and record in the PR that the window shows the UI and `list_projects` answers. This checks the riskiest assumption before the remaining groups start

## 3. Projects: adding, opening and remembering

- [x] 3.1 Implement adding, opening and saving projects in the core. Green: 1.2, 1.3, the rest of 1.4 except `show_ignored_is_kept_per_project_after_restart`
- [x] 3.2 Add the HTTP routes and the commands, with the native picker opened from an asynchronous Rust command. Green: 1.9 `invalid_bodies_are_400_and_change_nothing`, 1.11 for these commands and `add_project_ignores_a_path_sent_by_the_ui`
- [x] 3.3 Delete the comment components, `DirPicker.vue`, `lib/blocks.ts`, drafts, tabs and live events from the UI; keep `src/core` unchanged. Verify: `npm run typecheck` and `npx vitest run tests/core` pass
- [x] 3.4 Rewrite `state.ts` and `lib/route.ts` for projects; build the project panel, the invitation for an empty list, the header path and the error and warning banners, with texts in `strings.ts`. Green: 1.13, the route tests of 1.14, 1.18 except the cases that need the file tree

## 4. File tree and ignore rules

- [x] 4.1 Port the scanner and the ignore rules to `docsreview-core` as described in design D4. Green: 1.5, 1.6
- [x] 4.2 Add "Show ignored" per project and the file list to the core, HTTP and commands. Green: 1.4 `show_ignored_is_kept_per_project_after_restart`, 1.11 for these commands
- [x] 4.3 Connect the tree, without comment counts and round badges. Green: tree tests of 1.14, 1.19, the rest of 1.18

## 5. File preview

- [x] 5.1 Implement reading files in the core as described in design D5. Green: 1.7
- [x] 5.2 Add the file route and command. Green: the rest of 1.9 and 1.11
- [x] 5.3 Reduce both panes to the preview, compare content instead of a hash, and replace inline table alignment with classes. Green: the rest of 1.14, 1.20
- [x] 5.4 Open external links through the opener plugin with the limited scope. Green: 1.15 capability test again; the click itself is checked in 7.4

## 6. Removing the CLI, gates and documentation

- [x] 6.1 Delete `src/server`, `tests/server`, `tests/helpers/tmp.ts`, `tsconfig.server.json`, `scripts/record-demo.mjs`, `docs/demo.gif` and the unused strings and styles; remove the npm packages of decision O5, move `diff` to `devDependencies`, drop the second compiler run from the `typecheck` script (`src/core` stays covered by `tsconfig.json`), make `package.json` private without `bin`, `files` and the `cli` keyword. Verify: `npm ci && npm run typecheck && npm test && npm run test:e2e` pass and a search for `hono`, `chokidar`, `tsx` and `src/server` finds nothing outside `openspec/` and `.tg/`
- [x] 6.2 Implement `scripts/mutate.mjs` and add `target` to `ignorePatterns` in `stryker.config.json`. Green: 1.16; verify also with one real run on a changed Rust file and one on a changed TypeScript file
- [x] 6.3 Supervisor or owner, not the implementer: run `/tg:setup update` with the values of design D11, before the first full gate of this change. Verify: `.tg/config.yaml` contains them and `mutate-changed.sh` runs both tools
- [x] 6.4 Update `CONTEXT.md`: add "Project" (`project`), one working directory with a name, added by the reviewer to the list; remove "project" from the words to avoid for "Working directory" and say that each project has exactly one. Verify: the terms in the UI, code and README match
- [x] 6.5 Rewrite the README: requirements for building, building and starting the application, adding projects, where data is stored, development and tests, comments returning in a later version and the CLI available under its tag. Update `scripts/github-metadata.sh` (description, `cli` topic replaced by `desktop-app` and `tauri`). Verify: every documented command runs as written
- [x] 6.6 Update `openspec/config.yaml`: replace "server test" with "Rust test" in the tasks rule and quote the second design rule, which YAML now reads as a mapping, so OpenSpec ignores all design rules. Verify: `openspec instructions design --change tauri-desktop-preview` prints no warning

## 7. Checks in the running application

- [ ] 7.1 [qa] In the test mode: empty list, adding two projects, adding one of them again, cancelling, an unreadable path, switching, reload
- [ ] 7.2 [qa] In the test mode: "Show ignored", collapsed directories, both panes with frontmatter, tables, links, scroll sync, font size, a file above 1 MB, a deleted file
- [ ] 7.3 [manual] Build with `npm run app:build` and start the application from Finder, without a terminal and with no Node.js in the `PATH` of the application: the window opens
- [ ] 7.4 [manual] In the built application: add a project with the native picker, cancel the picker once, open files, click an `https` and a `mailto` link; they open in the default applications and the window stays on the file. Also Cmd+click and Alt+click an external link: the click script of the opener plugin skips these, so check that the window still shows the file and note whether the link opens
- [ ] 7.5 [manual] In the built application: quit and start again; the projects, the last opened project, "Show ignored" and the font size are kept, and `~/.docsreview` is unchanged
- [ ] 7.6 [manual] Tag the last commit of `main` that contains the CLI (for example `v0.1.0`) and push the tag; check that the README names the same tag
