#!/bin/sh
# Sets the GitHub repository description and topics. Review before running (needs `gh auth login`).
set -e
gh repo edit tweetgeek/docsreview \
  --description "Local desktop app for reviewing Markdown files written for and by AI agents: raw and rendered side by side." \
  --add-topic markdown --add-topic review --add-topic ai-agents --add-topic llm \
  --add-topic documentation --add-topic code-review --add-topic vue \
  --add-topic typescript --add-topic local-first --add-topic desktop-app --add-topic tauri \
  --remove-topic cli
