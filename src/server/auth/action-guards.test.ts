// Every exported server action must check the owner first (QA AUTH-1): Next runs a server action on
// whatever page it is posted to, including public ones like /login, so the page gate doesn't protect it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
/** Files with their own, stricter checks (verified owner, or the setup actor for /setup). */
const OWN_GUARDS: Record<string, RegExp> = {
  "src/server/auth/actions.ts": /\bassertOwner(OrDevBypass)?\(\)/,
  "src/app/(auth)/setup/actions.ts": /\b(actor|ownerOnly|mailActor|whoIsCalling)\(\)/,
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const actionFiles = walk(join(ROOT, "src")).filter((f) => /^\s*["']use server["'];?/.test(readFileSync(f, "utf8")));

describe("server actions", () => {
  it("finds the action files", () => {
    expect(actionFiles.length).toBeGreaterThan(10);
  });

  for (const file of actionFiles) {
    const rel = relative(ROOT, file);
    it(`${rel}: every exported action checks the owner first`, () => {
      const src = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const missing: string[] = [];
      for (const st of sf.statements) {
        if (!ts.isFunctionDeclaration(st) || !st.body || !st.name) continue;
        if (!ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
        const own = OWN_GUARDS[rel];
        const ok = own ? own.test(st.body.getText(sf)) : st.body.statements[0]?.getText(sf).startsWith("await assertOwnerOrDevBypass(");
        if (!ok) missing.push(st.name.text);
      }
      expect(missing, `add "await assertOwnerOrDevBypass();" as the first line of: ${missing.join(", ")}`).toEqual([]);
    });
  }
});
