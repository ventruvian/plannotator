import { afterEach, describe, expect, test } from "bun:test";
import {
	getExtraMarkdownExtensions,
	hasLinkedDocExtension,
	setExtraMarkdownExtensions,
} from "./markdownExtensions";

// Module-level registry: every test must leave it empty for the next one.
afterEach(() => {
	setExtraMarkdownExtensions([]);
});

describe("hasLinkedDocExtension", () => {
	test("built-in document extensions are recognized without registration", () => {
		expect(hasLinkedDocExtension("notes.md")).toBe(true);
		expect(hasLinkedDocExtension("guide.mdx")).toBe(true);
		expect(hasLinkedDocExtension("page.html")).toBe(true);
		// Markdown links may carry a fragment; wiki-link targets may not (a
		// fragment-less `[[notes]]` is what gets `.md` appended).
		expect(hasLinkedDocExtension("notes.md#section", { allowFragment: true })).toBe(true);
		expect(hasLinkedDocExtension("notes.md#section")).toBe(false);
		expect(hasLinkedDocExtension("app.ts")).toBe(false);
	});

	// `.org` also ends web and mail addresses: `mailto:ada@gnu.org` must not open as a file.
	test("an Org file is recognized; an address that ends in .org is not", () => {
		for (const file of ["plan.org", "../notes/PLAN.org#next", "/repo/plan.org", "C:\\notes\\plan.org", "file:///repo/plan.org"]) {
			expect(hasLinkedDocExtension(file, { allowFragment: true }), file).toBe(true);
		}
		for (const address of ["mailto:ada@gnu.org", "https://orgmode.org", "//orgmode.org", "irc://irc.gnu.org"]) {
			expect(hasLinkedDocExtension(address, { allowFragment: true }), address).toBe(false);
		}
		// `[[archive.org]]` is the note archive.org.md.
		expect(hasLinkedDocExtension("archive.org", { wikiLink: true })).toBe(false);
		// Every other format keeps its answer; its callers check the scheme.
		expect(hasLinkedDocExtension("https://example.com/notes.md")).toBe(true);
	});

	// #1307: without this the renderer turns `[tour](tour.livemd)` into a dead
	// external link, and `[[tour.livemd]]` into a request for `tour.livemd.md`.
	test("a registered extension makes sibling docs openable", () => {
		expect(hasLinkedDocExtension("tour.livemd")).toBe(false);
		setExtraMarkdownExtensions([".livemd"]);
		expect(hasLinkedDocExtension("tour.livemd")).toBe(true);
		expect(hasLinkedDocExtension("../notebooks/TOUR.LiveMD")).toBe(true);
		expect(hasLinkedDocExtension("tour.livemd#setup", { allowFragment: true })).toBe(true);
		expect(hasLinkedDocExtension("tour.livemd.bin")).toBe(false);
	});

	test("the payload is normalized, so a malformed or denied entry registers nothing", () => {
		setExtraMarkdownExtensions([".env", "livemd", "*.livemd", ".livemd"]);
		expect(getExtraMarkdownExtensions()).toEqual([".livemd"]);
		expect(hasLinkedDocExtension(".env")).toBe(false);
	});

	test("a missing payload clears the registry rather than throwing", () => {
		setExtraMarkdownExtensions([".livemd"]);
		setExtraMarkdownExtensions(undefined);
		expect(getExtraMarkdownExtensions()).toEqual([]);
		expect(hasLinkedDocExtension("tour.livemd")).toBe(false);
	});
});
