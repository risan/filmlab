interface Reply {
  id: number;
  result?: unknown;
  error?: string;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

interface Limits {
  /** An idle worker is stopped after this time, to give its memory back. */
  idleMs?: number;
  /** A worker that does not answer within this time is replaced, so one bad file cannot block the others. */
  timeoutMs?: number;
}

/** Sends jobs to a worker and matches the answers. */
export class WorkerClient {
  private worker?: Worker;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private idleTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly create: () => Worker,
    private readonly limits: Limits = {},
  ) {}

  request<T>(message: object): Promise<T> {
    clearTimeout(this.idleTimer);
    const worker = (this.worker ??= this.start());
    const id = this.nextId++;
    const { timeoutMs } = this.limits;

    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => this.fail(new Error("The worker took too long")), timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage({ ...message, id });
    });
  }

  private start(): Worker {
    const worker = this.create();
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const job = this.pending.get(data.id);
      this.pending.delete(data.id);
      clearTimeout(job?.timer);

      if (data.error === undefined) {
        job?.resolve(data.result as never);
      } else {
        job?.reject(new Error(data.error));
      }

      if (this.pending.size === 0 && this.limits.idleMs !== undefined) {
        this.idleTimer = setTimeout(() => this.stop(), this.limits.idleMs);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.fail(new Error(event.message || "The worker stopped"));
    };

    return worker;
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = undefined;
  }

  /** Stops the worker. Everybody who still waits for an answer gets the error. */
  fail(error: Error): void {
    this.stop();
    const jobs = [...this.pending.values()];
    this.pending.clear();

    for (const job of jobs) {
      clearTimeout(job.timer);
      job.reject(error);
    }
  }
}

/** Worker side: answers each job with its result or its error. */
export function serve<T extends object>(
  handle: (message: T) => Promise<{ result: unknown; transfer?: Transferable[] }>,
): void {
  self.onmessage = async ({ data }: MessageEvent<T & { id: number }>) => {
    try {
      const { result, transfer } = await handle(data);
      self.postMessage({ id: data.id, result }, { transfer: transfer ?? [] });
    } catch (error) {
      self.postMessage({
        id: data.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
