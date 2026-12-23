interface Reply {
  id: number;
  result?: unknown;
  error?: string;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

/** Sends jobs to a worker and matches the answers. An idle worker can be stopped to give its memory back. */
export class WorkerClient {
  private worker?: Worker;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private idleTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly create: () => Worker,
    private readonly idleMs?: number,
  ) {}

  request<T>(message: object): Promise<T> {
    clearTimeout(this.idleTimer);
    const worker = (this.worker ??= this.start());
    const id = this.nextId++;

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ ...message, id });
    });
  }

  private start(): Worker {
    const worker = this.create();
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const job = this.pending.get(data.id);
      this.pending.delete(data.id);

      if (data.error === undefined) {
        job?.resolve(data.result as never);
      } else {
        job?.reject(new Error(data.error));
      }

      if (this.pending.size === 0 && this.idleMs !== undefined) {
        this.idleTimer = setTimeout(() => this.stop(), this.idleMs);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.stop();
      const jobs = [...this.pending.values()];
      this.pending.clear();

      for (const job of jobs) {
        job.reject(new Error(event.message || "The worker stopped"));
      }
    };

    return worker;
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = undefined;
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
