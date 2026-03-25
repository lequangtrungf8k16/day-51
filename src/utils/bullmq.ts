import { ConnectionOptions, Queue, Worker, Job } from "bullmq";
import IORedis from "ioredis";

const connectionQueue = new IORedis({
  port: 6378,
  maxRetriesPerRequest: null,
});
const connectionWorker = new IORedis({
  port: 6378,
  maxRetriesPerRequest: null,
});

export const bullMq = {
  createQueue: (name: string) => {
    const queue = new Queue(name, {
      connection: connectionQueue as ConnectionOptions,
      defaultJobOptions: {
        removeOnComplete: 3,
        removeOnFail: 3,
      },
    });
    return queue;
  },
  // eslint-disable-next-line no-unused-vars
  createWorker: (name: string, callback: (job: Job) => Promise<unknown>) => {
    const worker = new Worker(name, callback, {
      connection: connectionWorker as ConnectionOptions,
    });
    return worker;
  },
};
