// Module seed steps. Each must be idempotent. Register one line per module.
import { seedAnalytics } from "./analytics";
import { seedProjects } from "./projects";
import { seedNews } from "./news";
import { seedReading } from "./reading";
import { seedCalendar } from "./calendar";
import { seedMail } from "./mail";
import { seedNotes } from "./notes";
import { seedReminders } from "./reminders";
import { seedAuth } from "./auth";

export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [seedAnalytics, seedProjects, seedNews, seedReading, seedCalendar, seedMail, seedNotes, seedReminders, seedAuth];
