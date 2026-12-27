import { readFileSync } from "node:fs";
import { data, Evaluator, Lexer, Parser } from "@actions/expressions";
import { expect, test } from "bun:test";

type Workflow = {
  name: string;
  on: {
    schedule?: { cron: string }[];
    workflow_run?: { workflows: string[]; branches?: string[]; types: string[] };
  };
  jobs: Record<string, { if: string; steps: { uses?: string; with?: { ref?: string } }[] }>;
};

function workflow(name: string) {
  const path = new URL(`../.github/workflows/${name}.yml`, import.meta.url);
  return Bun.YAML.parse(readFileSync(path, "utf8")) as Workflow;
}

const repository = "misty-step/cloudpost";
const scheduled = ["community", "local-discovery", "records", "research"];
const upstream: Record<string, string> = {
  local: "local-discovery",
  stories: "local",
  research: "site-sweep",
};

// Evaluate the real job conditions without dispatching a publication or reading credentials.
for (const name of [...scheduled, "site-sweep", "local", "stories"]) {
  test(`${name} follows the default branch and rejects unrelated runs`, () => {
    const file = workflow(name);
    const job = Object.values(file.jobs)[0];
    const condition = new Parser(new Lexer(job.if).lex().tokens, ["github"], []).parse();
    const checkout = job.steps.find(step => step.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with?.ref).toBeUndefined(); // Use the triggering revision.

    for (const branch of ["master", "renamed"]) {
      const ref = "refs/heads/" + branch;
      function accepts(event_name: string, run?: object, trigger = ref) {
        const event = { repository: { default_branch: branch }, workflow_run: run };
        const github = { repository, ref: trigger, event, event_name };
        const context = JSON.parse(JSON.stringify({ github }), data.reviver);
        return new Evaluator(condition, context).evaluate().coerceString() === "true";
      }

      expect(Object.hasOwn(file.on, "workflow_dispatch")).toBeTrue();
      expect(accepts("workflow_dispatch")).toBeTrue();
      expect(accepts("workflow_dispatch", undefined, "refs/heads/other")).toBeFalse();
      expect(accepts("workflow_dispatch", undefined, "refs/tags/" + branch)).toBeFalse();
      if (scheduled.includes(name)) {
        expect(file.on.schedule?.length).toBeGreaterThan(0);
        expect(accepts("schedule")).toBeTrue();
      }
      if (!upstream[name]) continue;
      const trigger = file.on.workflow_run!;
      expect(trigger.workflows).toContain(workflow(upstream[name]).name);
      expect(trigger.types).toContain("completed");
      if (trigger.branches) expect(trigger.branches).toContain(branch);
      const run = {
        event: name === "local" ? "schedule" : "workflow_dispatch",
        head_branch: branch, head_repository: { full_name: repository }, conclusion: "success",
      };
      expect(accepts("workflow_run", run)).toBeTrue();
      expect(accepts("workflow_run", { ...run, head_branch: "other" })).toBeFalse();
      expect(accepts("workflow_run", { ...run, head_repository: { full_name: "other/repo" } })).toBeFalse();
      if (name === "research") expect(accepts("workflow_run", { ...run, conclusion: "failure" })).toBeFalse();
      if (name === "stories") expect(accepts("workflow_run", { ...run, conclusion: "skipped" })).toBeFalse();
    }
  });
}
