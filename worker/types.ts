export type Job = {
  /** Unique name, also the worker_heartbeats id. */
  name: string;
  /** Run every N seconds. */
  everySeconds: number;
  run: () => Promise<void>;
};
