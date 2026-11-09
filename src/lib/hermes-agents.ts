// Hermes agents with cards on the Agents tab. Bernie is Hermes on the Mac;
// Shinny, Edward and Lucy are Hermes profiles on the PC. Mark (Mac) and Rich (PC)
// are the Sterling Cooper marketing team, Hermes profiles "mark" and "rich". Each host's exporter writes
// the agent's snapshot to shared/<id>/subagents.json (hermesSubagentsFileFor
// in runtime-config). No node imports here: client components use it too.
export const HERMES_AGENT_NAMES: Record<string, string> = {
  bernie: "Bernie",
  shinny: "Shinny",
  edward: "Edward",
  lucy: "Lucy",
  mark: "Mark",
  rich: "Rich",
};

// Own keys only: ids reach the API from query strings and become share paths.
export function isHermesAgent(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(HERMES_AGENT_NAMES, id);
}

// Snapshots in the same shape that are not Hermes agents (no card, no Summon):
// "claude" = local-model subagents Claude Code spawns via the local-subagents
// MCP, exported by H:\programz\local-subagents\mc-export.py on the PC.
export const SUBAGENT_FEED_NAMES: Record<string, string> = { ...HERMES_AGENT_NAMES, claude: "Claude" };

export function hasSubagentFeed(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(SUBAGENT_FEED_NAMES, id);
}
