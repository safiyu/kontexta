---
name: kontexta
description: Access the user's Kontexta (kxta) knowledge base, journal, calendar, projects and Hands via the zero-daemon CLI (`kontexta`). Use whenever the user mentions kxta/Kontexta, their notes/KB, journal, profile, calendar events, actions, or when CLAUDE.md / AGENTS.md / KONTEXTA.md rules reference kxta tools in environments where MCP servers are disabled.
---

# Kontexta (kxta) — No-MCP CLI Mode

Use `kontexta` directly when native `mcp__kxta__*` tools are unavailable (for example, org policy blocks custom MCP servers). Every command runs statelessly in-process against the local vault — **no Python, no localhost ports, no `npx`, and no background daemons required**. If native `mcp__kxta__*` tools ARE available in this session, prefer them.

## Top 12 Commands (Cheatsheet)

### Read-Only Commands (Safe for Auto-Allowlist)
```bash
kontexta context --compact                         # Turn-1 profile, 7d calendar, conflicts, nudges
kontexta search "<query>"                          # Hybrid FTS + vector search (dictionary-first)
kontexta search "<query>" --scope kb --bodies      # Prompt-ready XML bundle across KB hits
kontexta search "<pattern>" --regex                # Regex match for URLs, IDs, or symbols
kontexta read <id> [id2 ...]                       # Batch-read files by numeric ID
kontexta read <id> --outline                       # Heading outline before partial read
kontexta read <id> --section "<Heading>"           # Read a single heading body
kontexta actions [--status open|done|all]          # List open tasks & questions
kontexta calendar [--days 7] [--conflicts]         # List upcoming events or schedule conflicts
kontexta list                                      # List all available MCP tools
kontexta schema <tool>                             # Full JSON input schema for rare tools
```

### Write & Universal Commands
```bash
kontexta journal note "<decision>" --tags t1,t2    # Log a decision / observation
kontexta journal intent "<new-topic>"              # Log a topic pivot
kontexta journal append - <<'EOF'                  # Append stdin text to today's journal file
<entry>
EOF

kontexta call <tool> '<json-args>'                 # Invoke any MCP tool directly
kontexta call files_create - <<'EOF'               # Pass long / quote-heavy JSON via stdin
{"files":[{"destination":"knowledge","kind":"note","title":"My Note","content":"...","tags":["arch"]}]}
EOF

kontexta batch <<'EOF'                             # Execute multiple JSONL tool calls in one process
{"tool":"files_describe","args":{"id":12}}
{"tool":"files_describe","args":{"id":15}}
EOF

kontexta rules --write [CLAUDE.md|AGENTS.md]       # Write/refresh versioned bridge rules block
kontexta bundle --out .kontexta/briefing.md        # Export single-file Markdown snapshot (for zero-shell fallback)
```

## Core Workflow Rules

- **Session start:** On turn 1 (unless already injected by a `SessionStart` hook), run `kontexta context --compact`. Print a 1–3 line greeting (date, profile, conflicts); skip the greeting if the user's first message is a task.
- **All KB writes go through kontexta:** Use `kontexta call files_create`, `kontexta call files_update`, or `kontexta journal ...`. Never edit KB files directly with raw filesystem tools, and never drop diagrams/notes/specs directly in a code repo (use `"destination": "knowledge"`).
- **Search before reading:** Run `kontexta search` (or `--regex`), inspect snippets or `--outline`, then batch IDs into `kontexta read id1 id2` rather than looping single reads.
- **Diagrams:** Create `.mmd` files via `files_create` with `"format": "mmd"` and `"destination": "knowledge"`. Never use fenced mermaid inside `.md`.
- **Act on `journal.suggested_action`:** If a tool response includes `journal.suggested_action`, act on it before your next call or pass `"journal_acknowledge": true` inside the next call's JSON args.
- **Hands confirmation:** Approval tokens from confirm-required Hands tools persist across stateless CLI invocations for 60s. After user confirmation, run:
  `kontexta call hands_confirm '{"token":"<token>"}'`
- **Destructive / side-effectful tools** (`files_delete`, `folders_delete`, `files_restore`, `admin_commit_backup`, `calendar_entities_delete`, `hands_confirm`, ...) require explicit user confirmation first.

## Org Allowlist Pattern (For Administrators)

Organizations allowing skills + shell access while disabling MCP can safely allowlist read-only commands without prompting:
- `Bash(kontexta context:*)`, `Bash(kontexta search:*)`, `Bash(kontexta read:*)`, `Bash(kontexta actions:*)`, `Bash(kontexta calendar:*)`, `Bash(kontexta list:*)`, `Bash(kontexta schema:*)`

## Legacy Python Fallback (Only If `kontexta` CLI Is Absent)

If `kontexta` is not installed on `PATH`, the Python bridge in `scripts/kxta.py` remains bundled next to this file:

```bash
python3 ~/.claude/skills/kontexta/scripts/kxta.py context
python3 ~/.claude/skills/kontexta/scripts/kxta.py call <tool> '<json-args>'
```

Prefer installing the `kontexta` binary locally and running `kontexta doctor --skill` to verify direct offline execution.
