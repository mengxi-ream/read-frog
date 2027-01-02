/**
 * Migration script from v167 to v168
 * - `videoSubtitles.aiSegmentation` was a switch, and becomes "off", "short" or "whole": whether
 *   the AI cuts the captions that come without punctuation, and how long a line may be before its
 *   sentence is broken, twice as long on "whole". On is "short", as lines were short before.
 * - New installs start on "short" from this version. A switch that was off stays off.
 *
 * Idempotent: a config that already has one of the three is returned by identity.
 *
 * Cloud sync reads the switch an older version wrote the same way (`READ_CONVERSIONS` imports
 * `readSegmentationSwitch` from here).
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants, helpers, or shared
 * types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function readSegmentationSwitch(isOn: boolean): "off" | "short" {
  return isOn ? "short" : "off"
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.videoSubtitles) ||
    typeof oldConfig.videoSubtitles.aiSegmentation !== "boolean"
  ) {
    return oldConfig
  }

  const { videoSubtitles } = oldConfig
  return {
    ...oldConfig,
    videoSubtitles: {
      ...videoSubtitles,
      aiSegmentation: readSegmentationSwitch(videoSubtitles.aiSegmentation),
    },
  }
}
