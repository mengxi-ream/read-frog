/**
 * A tool's name as a request may carry it: letters, digits, `_` and `-`, 64 at
 * most. The tools' own names are such. A model's call is not always to one of
 * them (`functions.read_page`, `multi_tool_use.parallel`): the AI SDK answers
 * such a call with an error for the model to read, and the conversation keeps
 * both under the name the model used. Sent as it is, the name has a Built-in
 * AI step refused, and OpenAI's chat completions, behind most of the user's
 * own gateways, refuse the request, for that step and every one after it;
 * left out, the model would not learn what it did wrong.
 */
export function sendableToolName(name: string): string {
  return (name.replace(/[^\w-]/g, "_") || "_").slice(0, 64)
}
