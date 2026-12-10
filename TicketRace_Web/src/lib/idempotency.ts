function uuidFromRandomBytes(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40 // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80 // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** UUID v4 for the Idempotency-Key header. */
export function newIdempotencyKey(): string {
  // randomUUID only exists in secure contexts (https or localhost).
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : uuidFromRandomBytes()
}

/**
 * Keeps one Idempotency-Key per user action until that action gets a final
 * answer, so pressing "retry" after a network failure or 503 never creates a
 * duplicate hold or a double charge.
 */
export class IdempotencyKeys {
  private readonly keys = new Map<string, string>()

  keyFor(action: string): string {
    let key = this.keys.get(action)
    if (!key) {
      key = newIdempotencyKey()
      this.keys.set(action, key)
    }
    return key
  }

  /** Call once the server gave a definitive answer for the action. */
  settle(action: string) {
    this.keys.delete(action)
  }
}
