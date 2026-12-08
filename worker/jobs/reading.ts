// Owned by milestone "5 · Reading". Background jobs for Reading.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";
import { processPending } from "../../src/server/reading/process";
import { storage } from "../../src/lib/storage";

let bucketChecked = false;

export const readingJobs: Job[] = [
  {
    // New uploads: metadata, page count, text per page, outline, cover (VITA-115/102).
    name: "reading.process-pdfs",
    everySeconds: 5,
    run: async () => {
      if (!bucketChecked) {
        await storage().ensureBucket();
        bucketChecked = true;
      }
      await processPending(2);
    },
  },
];
