/**
 * Whether a call of a Chat tool runs, waits for the user, or is not offered
 * to the model at all. One rule for every tool, whoever made it: what a tool
 * does decides how it starts, and the user can change it tool by tool.
 *
 * What a tool does is what it says of itself in MCP's tool annotations. MCP's
 * own defaults decide for a tool that says nothing: it is taken to change
 * things (`readOnlyHint` defaults to false), and a change it makes is taken to
 * destroy (`destructiveHint` defaults to true). So a tool that does not say it
 * only reads, or only adds, waits for the user until they say otherwise.
 */

/**
 * - `read`: only reads.
 * - `create`: adds and changes nothing there was before.
 * - `change`: may change or delete what is there.
 */
export type ToolEffect = "read" | "create" | "change"

/**
 * - `allow`: a call runs as the model makes it.
 * - `ask`: a call waits until the user allows it.
 * - `off`: the model is not given the tool.
 */
export type ToolPermission = "allow" | "ask" | "off"

export const TOOL_PERMISSIONS = ["allow", "ask", "off"] as const satisfies readonly ToolPermission[]

export interface ToolAnnotationsLike {
  readOnlyHint?: boolean
  destructiveHint?: boolean
}

export function toolEffect(annotations: ToolAnnotationsLike | undefined): ToolEffect {
  if (annotations?.readOnlyHint === true) return "read"
  return annotations?.destructiveHint === false ? "create" : "change"
}

/** What a tool does until the user says otherwise: only a change waits for them. */
export function defaultToolPermission(effect: ToolEffect): ToolPermission {
  return effect === "change" ? "ask" : "allow"
}

/**
 * The user's choices, by tool name: each as they set it, whether or not it is
 * the tool's default. A tool they have not set goes by its default.
 */
export type ToolPermissionChoices = Readonly<Record<string, ToolPermission>>

export function toolPermission(
  name: string,
  effect: ToolEffect,
  choices: ToolPermissionChoices,
): ToolPermission {
  return Object.hasOwn(choices, name) ? choices[name]! : defaultToolPermission(effect)
}
