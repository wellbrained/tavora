import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

/** The steps of a workflow's `e2e` job, each as its text. */
function e2eSteps(workflow: string): string[] {
  const text = readFileSync(path.join(root, ".github/workflows", workflow), "utf8").replace(/\r\n/g, "\n");
  const job = /^ {2}e2e:\n([\s\S]*?)(?=^ {2}[\w-]+:\n|(?![\s\S]))/m.exec(text)?.[1];
  if (!job) throw new Error(`no e2e job in ${workflow}`);
  const steps = job.slice(job.indexOf("    steps:\n") + "    steps:\n".length);
  // A step starts with "      - "; comment lines between steps are left with the step before.
  return steps.split(/^(?= {6}- )/m).filter((step) => step.startsWith("      - "));
}

describe("the e2e jobs on GitHub's Windows runners", () => {
  // StorSvc runs hard for about a minute some 3 to 10 minutes into a runner's life, and tests running then stall
  // (Release build runs 47428868577 and 47433197023).
  it.each(["ci.yml", "release-build.yml"])("%s stops the Storage Service before anything else runs", (workflow) => {
    const [first] = e2eSteps(workflow);
    expect(first).toContain("name: Stop the Storage Service");
    expect(first).toContain("Set-Service StorSvc -StartupType Disabled");
    expect(first).toContain("Stop-Service StorSvc -Force");
  });
});
