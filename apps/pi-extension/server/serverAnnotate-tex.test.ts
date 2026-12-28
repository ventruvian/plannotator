/**
 * Annotate server (Pi/Node): LaTeX (.tex/.sty/.bib) and Org (.org) sources.
 *
 * Node mirror of packages/server/annotate.tex.test.ts. Both runtimes must name
 * such a file `renderAs: "code"` and serve its raw text, or the same .tex
 * opens as highlighted source under Claude Code and as broken markdown under Pi.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startAnnotateServer } from "./serverAnnotate.ts";
import { isAnnotatableTextPath } from "../generated/resolve-file.ts";
import { NO_BROWSER } from "../../../tests/helpers/no-browser.ts";

const MINIMAL_HTML = "<html><body>editor</body></html>";
const TEX = "---\n% a comment\n\\title{Paper}\n\\begin{document}\n# not a heading\n$E = mc^2$\n\\end{document}\n";

describe("pi annotate server: LaTeX and Org sources", () => {
	const ENV_KEYS = ["PLANNOTATOR_PORT", "PLANNOTATOR_REMOTE", "PLANNOTATOR_DATA_DIR", "PLANNOTATOR_ANNOTATE_HISTORY", "PLANNOTATOR_BROWSER"] as const;
	let dir: string;
	let saved: Record<string, string | undefined>;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pn-pi-tex-"));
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

	test.each(["main.tex", "plan.org"])("the annotate command accepts %s (it answered \"File type not supported\")", (name) => {
		expect(isAnnotatableTextPath(join(dir, "paper", name))).toBe(true);
	});

	test.each(["main.tex", "plan.org"])("/api/plan names %s code and keeps the raw text", async (name) => {
		const file = join(dir, name);
		writeFileSync(file, TEX, "utf-8");
		const server = await startAnnotateServer({ markdown: TEX, filePath: file, htmlContent: MINIMAL_HTML });
		try {
			const json = (await (await fetch(`${server.url}/api/plan`)).json()) as { plan: string; renderAs?: string };
			expect(json.renderAs).toBe("code");
			expect(json.plan).toBe(TEX);
		} finally {
			server.stop();
		}
	});

	test("/api/doc serves a .bib file in a folder as code with its raw text", async () => {
		const file = join(dir, "refs.bib");
		const bib = "@article{dunn2026, title={Indexing}}\n";
		writeFileSync(file, bib, "utf-8");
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
			expect(json.markdown).toBe(bib);
		} finally {
			server.stop();
		}
	});
});
