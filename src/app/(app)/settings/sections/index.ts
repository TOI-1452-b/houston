import { ProfileSection } from "./profile";
import { EmailSection } from "./email";
import { NotificationsSection } from "./notifications";
import { VoiceSection } from "./voice";
import { McpSection } from "./mcp";
import { StorageSection } from "./storage";
import { ModulesSection } from "./modules";
import { SecuritySection } from "./security";

export const SECTION_COMPONENTS: Record<string, () => Promise<React.ReactNode> | React.ReactNode> = {
  profile: ProfileSection,
  email: EmailSection,
  notifications: NotificationsSection,
  voice: VoiceSection,
  mcp: McpSection,
  storage: StorageSection,
  modules: ModulesSection,
  security: SecuritySection,
};
