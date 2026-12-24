import { createRequire } from 'node:module';

const TOOL_COMMANDS = new Set([
  'context',
  'search',
  'read',
  'journal',
  'actions',
  'calendar',
  'list',
  'schema',
  'call',
  'batch',
  'rules',
  'bundle',
]);

const HELP = `kontexta — one-click local dashboard + MCP server + no-MCP CLI

Usage:
  kontexta setup [--mode auto|mcp|skill] [--no-mcp|--skill] [--agent a,b] [--no-start] [--no-open] [--yes]
                                     Guided first-time onboarding (detect agents, MCP/Skill, open dashboard)
  kontexta start                     Boot dashboard + MCP on port 23002 (or $PORT)
  kontexta mcp                       Run stdio MCP server (for AI client config)
  kontexta doctor [--skill]          Print environment (and skill bridge) diagnostics
  kontexta doctor install-chromium   Download the Chromium build used for PDF export
  kontexta hooks <status|install|uninstall|enable|disable|reconcile|stage>
                                     Manage coding-agent hooks that feed the journal
  kontexta connect <status|install|uninstall|approval|reconcile>
                                     Register the kxta MCP server in your coding agents
  kontexta brain <connect|status|share|machines|disconnect|push|pull|run>
                                     Connect this machine to a brain on a remote
  kontexta export <file> [--project <slug>|--kb-only] [--kind <k>] [--tag <t>]
                                     Export contexts (files, tags, favorites) to an archive
  kontexta import <file> [--dry-run] Import contexts from an archive (existing paths are overwritten)
  kontexta skill <install|status|uninstall> [--agent a,b|auto|all] [--project] [--force] [--with-rules] [--with-hooks]
                                     Install the zero-daemon kxta agent skill for clients that block MCP

Direct No-MCP Tool Commands (zero Python, zero daemon):
  kontexta context [--compact]       Load profile, 7-day calendar & conflicts
  kontexta search <query> [...]      Search knowledge base & projects
  kontexta read <id...> [...]        Read indexed files (or --outline / --section)
  kontexta journal <note|append|intent> <text|->
                                     Record notes, decisions & topic pivots
  kontexta actions [--status ...]    List open actions & questions
  kontexta calendar [--days N]       View upcoming events & conflicts
  kontexta call <tool> [json | -]    Invoke any MCP tool directly
  kontexta batch                     Run JSONL tool calls from stdin
  kontexta rules [--write [file]]    Write/update the agent rules block
  kontexta bundle [--out <path>]     Export an offline Markdown context briefing

  kontexta --version                 Print version
  kontexta --help                    Print this help
`;

(async () => {
  const arg = process.argv[2];
  if (!arg || arg === '--help' || arg === '-h') {
    process.stdout.write(HELP);
    process.exit(0);
  }
  if (arg === '--version' || arg === '-v') {
    const require = createRequire(import.meta.url);
    const { version } = require('../package.json');
    process.stdout.write(`kontexta ${version}\n`);
    process.exit(0);
  }
  if (arg === 'mcp') {
    const { runMcp } = await import('./mcp.js');
    await runMcp();
    process.exit(0);
  }
  if (TOOL_COMMANDS.has(arg)) {
    const { runTool } = await import('./tool.js');
    process.exit(await runTool([arg, ...process.argv.slice(3)]));
  }
  if (arg === 'doctor') {
    if (process.argv[3] === 'install-chromium') {
      const { installChromium } = await import('./doctor.js');
      process.exit(await installChromium());
    }
    const { runDoctor } = await import('./doctor.js');
    process.exit(await runDoctor(process.argv.slice(3)));
  }
  if (arg === 'hooks') {
    const { runHooks } = await import('./hooks.js');
    process.exit(await runHooks(process.argv.slice(3)));
  }
  if (arg === 'connect') {
    const { runConnect } = await import('./connect.js');
    process.exit(await runConnect(process.argv.slice(3)));
  }
  if (arg === 'brain') {
    const { runBrain } = await import('./brain.js');
    process.exit(await runBrain(process.argv.slice(3)));
  }
  if (arg === 'export' || arg === 'import') {
    const { runTransfer } = await import('./transfer.js');
    process.exit(await runTransfer(arg, process.argv.slice(3)));
  }
  if (arg === 'skill') {
    const { runSkill } = await import('./skill.js');
    process.exit(await runSkill(process.argv.slice(3)));
  }
  if (arg === 'setup') {
    const { runSetup } = await import('./setup.js');
    process.exit(await runSetup(process.argv.slice(3)));
  }
  if (arg === 'start') {
    const { runStart } = await import('./start.js');
    await runStart();
    process.exit(0);
  }
  process.stderr.write(`Unknown command: ${arg}\n`);
  process.stderr.write(HELP);
  process.exit(1);
})();
