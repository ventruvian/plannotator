/**
 * Annotate server: Org files.
 *
 * An Org file opens as its own highlighted source, like LaTeX: the CLI accepts
 * it (it used to answer "File type not supported: .org"), and /api/plan and
 * /api/doc name it `renderAs: "code"` with the file's RAW text. Through the
 * markdown pipeline a `# comment` became a heading and `* headline` a bullet.
 * Pi mirrors this in apps/pi-extension/server/serverAnnotate-org.test.ts.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startAnnotateServer } from "./annotate";
import { resolveAnnotateTarget } from "../../apps/hook/server/annotate-resolution";
import { NO_BROWSER } from "../../tests/helpers/no-browser";

const MINIMAL_HTML = "<html><body>Plannotator</body></html>";
const ORG = "---\n# a comment\n#+title: Plan\n* TODO Retry policy\n- [ ] ship it\n#+begin_src sh\n# not a heading\n#+end_src\n";

const ENV_KEYS = ["PLANNOTATOR_PORT", "PLANNOTATOR_REMOTE", "PLANNOTATOR_DATA_DIR", "PLANNOTATOR_ANNOTATE_HISTORY", "PLANNOTATOR_BROWSER"] as const;
let dir: string;
let saved: Record<string, string | undefined>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pn-org-"));
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  delete process.env.PLANNOTATOR_PORT;
  process.env.PLANNOTATOR_REMOTE = "0";
  process.env.PLANNOTATOR_DATA_DIR = join(dir, ".data");
  process.env.PLANNOTATOR_ANNOTATE_HISTORY = "0";
  process.env.PLANNOTATOR_BROWSER = NO_BROWSER;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("CLI target resolution", () => {
  test("accepts notes/plan.org and reads its raw text", async () => {
    mkdirSync(join(dir, "notes"));
    writeFileSync(join(dir, "notes", "plan.org"), ORG);
    const result = await resolveAnnotateTarget({
      rawFilePath: "notes/plan.org", projectRoot: dir, noJina: true, renderMarkdown: false, log: () => {},
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.markdown).toBe(ORG);
  });
});

describe("/api/plan", () => {
  test("an .org file is served as code with its raw text", async () => {
    const file = join(dir, "plan.org");
    writeFileSync(file, ORG);
    const server = await startAnnotateServer({ markdown: ORG, filePath: file, htmlContent: MINIMAL_HTML });
    try {
      const json = (await (await fetch(`${server.url}/api/plan`)).json()) as { plan: string; renderAs?: string };
      expect(json.renderAs).toBe("code");
      expect(json.plan).toBe(ORG);
    } finally {
      server.stop();
    }
  });
});

describe("/api/doc", () => {
  test("serves an .org file in a folder as code with its raw text", async () => {
    const file = join(dir, "todo.org");
    writeFileSync(file, ORG);
    const server = await startAnnotateServer({
      markdown: "",
      filePath: dir,
      folderPath: dir,
      mode: "annotate-folder",
      htmlContent: MINIMAL_HTML,
    });
    try {
      const res = await fetch(`${server.url}/api/doc?path=${encodeURIComponent(file)}`);
      const json = (await res.json()) as { renderAs?: string; markdown?: string };
      expect(res.status).toBe(200);
      expect(json.renderAs).toBe("code");
      expect(json.markdown).toBe(ORG);
    } finally {
      server.stop();
    }
  });
});
