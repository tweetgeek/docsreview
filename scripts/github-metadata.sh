#!/bin/sh
# Sets the GitHub repository description and topics. Review before running (needs `gh auth login`).
set -e
gh repo edit tweetgeek/docsreview \
  --description "Local tool for reviewing Markdown files written for and by AI agents: comment on lines, copy the output, paste it back to the agent." \
  --add-topic markdown --add-topic review --add-topic ai-agents --add-topic llm \
  --add-topic documentation --add-topic code-review --add-topic cli --add-topic vue \
  --add-topic typescript --add-topic local-first
