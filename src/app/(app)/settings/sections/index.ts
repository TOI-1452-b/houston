// Settings modal sections, keyed by the ids in src/lib/settings-sections.ts (which also holds
// their rows for search and deep links). Each section file names its owner.
import { ProfileSection } from "./profile";
import { EmailSection } from "./email";
import { NotificationsSection } from "./notifications";
import { VoiceSection } from "./voice";
import { McpSection } from "./mcp";
import { StorageSection } from "./storage";
import { ModulesSection } from "./modules";
import { SecuritySection } from "./security";
import { ConnectionsSection } from "./connections";
import { NewsSection } from "./news";
import { MailSection } from "./mail";
import { CalendarSection } from "./calendar";
import { ShortcutsSection } from "./shortcuts";
import { HermesSection } from "./hermes";

/** The page's search params (the mail section reads OAuth results from them). */
export type SectionParams = Record<string, string | string[] | undefined>;
type SectionComponent = (p: { params: SectionParams }) => Promise<React.ReactNode> | React.ReactNode;

export const SECTION_COMPONENTS: Record<string, SectionComponent> = {
  profile: ProfileSection,
  email: EmailSection,
  connections: ConnectionsSection,
  hermes: HermesSection,
  notifications: NotificationsSection,
  voice: VoiceSection,
  mcp: McpSection,
  storage: StorageSection,
  modules: ModulesSection,
  security: SecuritySection,
  news: NewsSection,
  mail: MailSection,
  calendar: CalendarSection,
  shortcuts: ShortcutsSection,
};
