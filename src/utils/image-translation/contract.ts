import { MangaUsageSchema } from "@read-frog/api-contract"
import { z } from "zod"

// `imageTranslation.translate` as the API answers it: a copy of what @read-frog/api-contract has
// since 0.62.0, still to be replaced by it. `ImageTranslationResult` isn't in the package.

export const ImageTranslationKindSchema = z.enum(["standard", "advanced"])
export type ImageTranslationKind = z.infer<typeof ImageTranslationKindSchema>

/**
 * A picture whose long side is more than this many times its short side isn't drawn again: what
 * comes back has about one megapixel whatever its shape, and the text of a long picture would be
 * too small to read.
 */
export const IMAGE_REDRAW_MAX_ASPECT = 3

export interface ImageTranslationInput {
  kind: ImageTranslationKind
  /** Lowercase hex SHA-256 of the file's bytes, those `image` carries. */
  fingerprint: string
  targetLanguage: string
  /**
   * The file, base64. Left out to ask whether the server has the answer already. The server takes
   * a picture with see-through parts to lie on white: one shown on another colour is sent laid on
   * that.
   */
  image?: string
}

/** #rrggbb */
const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/)

/** One passage and how its original was set. Every length is in the picture's pixels. */
export const ImageTextSchema = z.object({
  id: z.int().min(0),
  /** The passage's box: its middle, and its size along and across the text before it is turned. */
  cx: z.number(),
  cy: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  /** Degrees, clockwise. */
  angle: z.number(),
  /** The original was set in columns, read from right to left. */
  vertical: z.boolean(),
  lineCount: z.int().min(1),
  /** The height of one line of the original; the width of a column when `vertical`. */
  lineHeight: z.number().positive(),
  align: z.enum(["left", "center", "right"]).catch("left"),
  /** How far a line may run past the box's ends, along the text, before it meets anything. */
  roomLeft: z.number().min(0),
  roomRight: z.number().min(0),
  color: colorSchema,
  background: colorSchema,
  /** What is behind the text isn't even: write it with a thin outline in `background`. */
  outline: z.boolean(),
  /** A CSS font-weight. */
  weight: z.int(),
  source: z.string(),
  text: z.string(),
})
export type ImageText = z.infer<typeof ImageTextSchema>

const mediaTypeSchema = z.enum(["image/webp", "image/png", "image/jpeg"])

/**
 * A piece of the picture with lettering of one passage erased, see-through wherever nothing was.
 * A passage may have several. They are drawn only together with its translation.
 */
export const ImagePatchSchema = z.object({
  textId: z.int().min(0),
  x: z.int().min(0),
  y: z.int().min(0),
  width: z.int().min(1),
  height: z.int().min(1),
  mediaType: mediaTypeSchema,
  data: z.string().min(1),
})
export type ImagePatch = z.infer<typeof ImagePatchSchema>

/** One part with the result, then `done`. A part of a type this build doesn't know is passed over. */
export const ImageTranslationPartSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("translated"),
    width: z.int().min(1),
    height: z.int().min(1),
    texts: z.array(ImageTextSchema),
    patches: z.array(ImagePatchSchema),
  }),
  z.object({
    type: z.literal("redrawn"),
    width: z.int().min(1),
    height: z.int().min(1),
    mediaType: mediaTypeSchema,
    data: z.string().min(1),
  }),
  z.object({
    type: z.literal("done"),
    pages: z.int().min(0),
    charged: z.int().min(0),
    cached: z.boolean(),
    usage: MangaUsageSchema.optional(),
  }),
])
export type ImageTranslationPart = z.infer<typeof ImageTranslationPartSchema>
/** What a picture's translation is: its passages, or the whole picture drawn again. */
export type ImageTranslationResult = Exclude<ImageTranslationPart, { type: "done" }>

/** Data of IMAGE_TRANSLATION_PLAN_REQUIRED. */
export const ImageTranslationPlanRequiredDataSchema = z.object({
  requiredPlan: z.enum(["pro", "ultra"]),
})
