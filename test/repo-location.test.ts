import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findLink, locate } from "../src/repo-location.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", [
	"-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", ...args,
], { cwd, stdio: "pipe" });

describe("repository matching", () => {
	let root: string;
	let repo: string;
	const matches = (cwd: string) => findLink([{ kind: "git", path: join(repo, ".git"), org: "kaneo" }], cwd)?.org;
	beforeEach(() => {
		root = realpathSync(mkdtempSync(join(tmpdir(), "pi-neon-repo-")));
		repo = join(root, "kaneo");
		mkdirSync(join(repo, "apps", "web"), { recursive: true });
		git(repo, "init", "-q");
		git(repo, "commit", "-q", "--allow-empty", "-m", "init");
	});
	afterEach(() => { rmSync(root, { recursive: true, force: true }); });

	it("matches the root, subfolders, the git directory, and a symlinked path", () => {
		symlinkSync(repo, join(root, "alias"));
		for (const cwd of [repo, join(repo, "apps", "web"), join(repo, ".git"), join(root, "alias", "apps")]) {
			expect(matches(cwd), cwd).toBe("kaneo");
		}
		expect(locate(join(repo, "apps"))).toEqual({ kind: "git", path: join(repo, ".git") });
	});

	it("matches a registered worktree elsewhere, and links made from it", () => {
		const tree = join(root, "elsewhere");
		git(repo, "worktree", "add", "-q", tree);
		expect(matches(tree)).toBe("kaneo");
		expect(locate(tree)).toEqual({ kind: "git", path: join(repo, ".git") });
	});

	it("does not match another folder, a clone, a nested repository, or a submodule", () => {
		const clone = join(root, "clone");
		git(root, "clone", "-q", repo, clone);
		const nested = join(repo, "nested");
		mkdirSync(nested);
		git(nested, "init", "-q");
		git(repo, "submodule", "add", "-q", clone, "sub");
		for (const cwd of [root, clone, nested, join(repo, "sub")]) expect(matches(cwd), cwd).toBeUndefined();
	});

	it("rejects folders that claim to belong to the repository", () => {
		git(repo, "worktree", "add", "-q", join(root, "real"));
		const claim = (name: string, content: string) => {
			const dir = join(root, name);
			mkdirSync(dir);
			writeFileSync(join(dir, ".git"), content);
			return dir;
		};
		const direct = claim("direct", `gitdir: ${join(repo, ".git")}\n`);
		const stolen = claim("stolen", `gitdir: ${join(repo, ".git", "worktrees", "real")}\n`);
		const forged = claim("forged", "gitdir: ./meta\n");
		mkdirSync(join(forged, "meta"));
		writeFileSync(join(forged, "meta", "commondir"), `${join(repo, ".git")}\n`);
		writeFileSync(join(forged, "meta", "gitdir"), `${join(forged, ".git")}\n`);
		const linked = join(root, "linked");
		mkdirSync(linked);
		symlinkSync(join(repo, ".git"), join(linked, ".git"));
		for (const cwd of [direct, stolen, forged, linked]) expect(matches(cwd), cwd).toBeUndefined();
	});

	it("matches folders outside git by the longest path, at folder boundaries", () => {
		const work = join(root, "work");
		mkdirSync(join(work, "deep", "er"), { recursive: true });
		mkdirSync(join(root, "work-other"));
		const links = [
			{ kind: "folder", path: work, org: "a" },
			{ kind: "folder", path: join(work, "deep"), org: "b" },
		] as const;
		expect(findLink(links, work)?.org).toBe("a");
		expect(findLink(links, join(work, "deep", "er"))?.org).toBe("b");
		expect(findLink(links, join(root, "work-other"))).toBeUndefined();
		expect(locate(work)).toEqual({ kind: "folder", path: work });
	});
});
