// Owned by milestone "10 · Notes". Background jobs for Notes.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";
import { purgeDeleted } from "../../src/server/notes/service";
import { deleteObjects } from "../../src/server/notes/storage";

export const notesJobs: Job[] = [
  {
    // "Recently deleted" keeps notes for 30 days, then they and their files are removed.
    name: "notes.purge-deleted",
    everySeconds: 6 * 3600,
    run: async () => {
      const keys = await purgeDeleted();
      await deleteObjects(keys);
    },
  },
];
