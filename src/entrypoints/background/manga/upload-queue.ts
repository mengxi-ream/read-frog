export interface MangaRate {
  burst: number
  refillMs: number
}

/**
 * This long after the server first had no room for a page, it is too busy, and the page fails.
 * The wait before that is for tokens this queue knows the account doesn't have yet: a few long
 * strips take a minute of it, and nothing is wrong.
 */
export const MANGA_MAX_BUSY_WAIT_MS = 30_000

/** A place is kept this long for a page's picture, which takes its time on a slow line. */
const MAX_KEPT_MS = 10_000

/** The page being read is 0, any other on screen 1, and those ahead count on from there. */
const LAST_ON_SCREEN = 1

export class MangaQueueBusyError extends Error {
  constructor() {
    super("Waited too long for a turn")
    this.name = "MangaQueueBusyError"
  }
}

interface Waiter {
  id: string
  cost: number
  priority: number
  /** When it came, which breaks ties of priority: first come, first served. */
  order: number
  deadline: number
  /** Null while the page's picture is on its way: when its turn comes, its tokens are kept for it. */
  turn: { resolve: () => void; reject: (error: unknown) => void } | null
}

/**
 * The account's token bucket, kept here as the server keeps it, so requests go out when the
 * server will take them and `MANGA_RATE_LIMITED` stays rare: another device can still cause it,
 * and so can a busy GPU. One for the browser: every tab's pages count against the same account.
 *
 * Two counts. `tokens` is what the server has, as far as this browser knows: refilled, never
 * more than the burst, less what requests took when they reached it. `held` is what requests on
 * their way may still take: a probe goes out holding its tokens, and only its answer tells
 * whether the server took them (it translated the page) or not (it had the page whole in its
 * cache, refused first, or doesn't know the page, and then the upload that follows holds them
 * on until the server has all of it). A request goes when the tokens not held cover its cost.
 * Counting held tokens as taken would start their refill when the request went, and while the
 * bucket was full the count here would run ahead of the server's: the next page would go before
 * its tokens were there, all of its picture only to be refused.
 *
 * A request for a page costs `min(pages, burst)` tokens; the first probe for one in `answered`
 * (index.ts) holds none, and doesn't wait for its turn. Waiting requests go in priority order,
 * lowest number first. The head of the line waits for its tokens even when a cheaper page behind
 * it could go now: the page nearer the reader comes first, as the design asks. So a page is in
 * the line before its picture is here (`expect`), and those further away whose pictures come
 * sooner go with the tokens it leaves.
 *
 * Tokens may go below zero: after a refusal the server said how long until `cost` tokens are
 * there, and the count is set so that it reaches `cost` then.
 */
export class MangaUploadQueue {
  private tokens: number
  private held = 0
  private stamp: number
  private waiters: Waiter[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private nextOrder = 0

  constructor(
    private rate: MangaRate,
    private readonly onChange: () => void = () => {},
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = rate.burst
    this.stamp = now()
  }

  get currentRate(): MangaRate {
    return this.rate
  }

  setRate(rate: MangaRate): void {
    if (rate.burst === this.rate.burst && rate.refillMs === this.rate.refillMs) return
    this.refill()
    this.rate = rate
    this.tokens = Math.min(this.tokens, rate.burst)
    for (const waiter of this.waiters) waiter.cost = Math.min(waiter.cost, rate.burst)
    this.pump()
  }

  /** The tokens a request for a page counting `pages` takes. */
  costOf(pages: number): number {
    return Math.max(1, Math.min(pages, this.rate.burst))
  }

  /**
   * Resolves when the request may go, holding `cost` tokens until `take` or `release` says what
   * the server did with them; rejects with `MangaQueueBusyError` at `deadline`.
   */
  acquire(id: string, cost: number, priority: number, deadline: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.join({ id, cost, priority, deadline, turn: { resolve, reject } })
    })
  }

  /**
   * Keeps a place in the line for a page whose picture is still to come: until `acquire` or
   * `cancel`, or for `MAX_KEPT_MS`.
   */
  expect(id: string, cost: number, priority: number): void {
    this.join({ id, cost, priority, deadline: this.now() + MAX_KEPT_MS, turn: null })
  }

  private join(waiter: Omit<Waiter, "order">): void {
    this.waiters = this.waiters.filter(({ id }) => id !== waiter.id)
    const cost = Math.min(waiter.cost, this.rate.burst)
    this.waiters.push({ ...waiter, cost, order: this.nextOrder++ })
    this.pump()
  }

  setPriority(id: string, priority: number): void {
    const waiter = this.waiters.find((candidate) => candidate.id === id)
    if (!waiter || waiter.priority === priority) return
    waiter.priority = priority
    this.pump()
  }

  /** Takes a request out of the line, or the place kept for one; false when it was not in it. */
  cancel(id: string, reason: unknown): boolean {
    const index = this.waiters.findIndex((candidate) => candidate.id === id)
    if (index === -1) return false
    const [waiter] = this.waiters.splice(index, 1)
    waiter!.turn?.reject(reason)
    this.pump()
    return true
  }

  isWaiting(id: string): boolean {
    return this.waiters.some((candidate) => candidate.id === id && candidate.turn !== null)
  }

  /** The server took held tokens: it has an upload, or translated the page a probe asked for. */
  take(cost: number): void {
    this.refill()
    this.held = Math.max(0, this.held - cost)
    this.tokens -= cost
    this.pump()
  }

  /** Held tokens the server didn't take: it refused first, or the request was stopped. */
  release(cost: number): void {
    this.held = Math.max(0, this.held - cost)
    this.pump()
  }

  /** Taken tokens the server didn't take after all: it answered from its cache, or refused. */
  giveBack(cost: number): void {
    this.refill()
    this.tokens = Math.min(this.rate.burst, this.tokens + cost)
    this.pump()
  }

  /**
   * The server had no room for a request of `cost` tokens, `taken` or still held here: they are
   * there in `retryAfterMs`. The caller puts it back in the line, and only that lets the line
   * move on: whatever waits behind it would otherwise go in its place.
   */
  rateLimited(cost: number, retryAfterMs: number, taken: boolean): void {
    this.refill()
    if (taken) this.tokens += cost
    else this.held = Math.max(0, this.held - cost)
    this.tokens = Math.min(this.tokens, cost - retryAfterMs / this.rate.refillMs)
  }

  /** When the waiting request `id` should go, as things stand; null when it is not waiting. */
  startsAt(id: string): number | null {
    this.refill()
    // As if the held requests were taken now: they settle within a request's time.
    let free = this.tokens - this.held
    let at = this.now()
    for (const waiter of this.sorted()) {
      if (free < waiter.cost) {
        at += (waiter.cost - free) * this.rate.refillMs
        free = waiter.cost
      }
      free -= waiter.cost
      if (waiter.id === id) return at
    }
    return null
  }

  /**
   * In the order they go. What is on screen and can go never waits for a picture that isn't here:
   * the tokens of pages still to come are only kept from those further away than the screen.
   */
  private sorted(): Waiter[] {
    const rank = ({ priority, turn }: Waiter) =>
      turn ? priority : Math.max(priority, LAST_ON_SCREEN + 0.5)
    return [...this.waiters].sort((a, b) => rank(a) - rank(b) || a.order - b.order)
  }

  private refill(): void {
    const now = this.now()
    if (now > this.stamp) {
      this.tokens = Math.min(this.rate.burst, this.tokens + (now - this.stamp) / this.rate.refillMs)
    }
    this.stamp = now
  }

  private pump(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.refill()
    const now = this.now()
    for (const waiter of this.waiters.filter((candidate) => candidate.deadline <= now)) {
      this.waiters.splice(this.waiters.indexOf(waiter), 1)
      waiter.turn?.reject(new MangaQueueBusyError())
    }
    let kept = 0
    let head: Waiter | undefined
    for (const waiter of this.sorted()) {
      if (this.tokens - this.held - kept < waiter.cost) {
        head = waiter
        break
      }
      if (waiter.turn) {
        this.held += waiter.cost
        this.waiters.splice(this.waiters.indexOf(waiter), 1)
        waiter.turn.resolve()
      } else {
        kept += waiter.cost
      }
    }
    if (head) {
      // The bucket fills to the burst at most: past that, the head waits for a held request to
      // settle, or for a picture that tokens are kept for, and both pump again.
      const needed = head.cost + this.held + kept
      const refillIn =
        needed <= this.rate.burst
          ? (needed - this.tokens) * this.rate.refillMs
          : Number.POSITIVE_INFINITY
      const deadlineIn = Math.min(...this.waiters.map((waiter) => waiter.deadline)) - now
      const wait = Math.min(refillIn, deadlineIn)
      if (Number.isFinite(wait)) {
        this.timer = setTimeout(() => this.pump(), Math.max(0, Math.ceil(wait)))
      }
    }
    this.onChange()
  }
}
