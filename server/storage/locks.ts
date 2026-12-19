/**
 * In-process keyed mutex.
 *
 * One lock per canonical resource (conversation, attachment, user registry)
 * guarantees that read-modify-write cycles on Markdown files cannot interleave.
 * Multi-process deployment is unsupported: this lock is process-local by design.
 */
export class KeyedLock {
  private queues = new Map<string, Promise<void>>();

  run<T>(key: string, task: () => Promise<T> | T): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail: Promise<void> = result.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(key, tail);
    void tail.finally(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return result;
  }

  get size(): number {
    return this.queues.size;
  }
}
