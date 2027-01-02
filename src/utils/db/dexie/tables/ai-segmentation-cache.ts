import { Entity } from "dexie"

export default class AiSegmentationCache extends Entity {
  key!: string // Sha256Hex(answer format, hash of the captions, provider identity)
  result!: string // The AI's answer, as `readSegmentationAnswer` reads it
  createdAt!: Date
}
