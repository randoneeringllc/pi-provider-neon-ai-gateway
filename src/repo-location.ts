import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { Location, OrgLink } from "./org-store.js";

function isMissing(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException).code;
	return code === "ENOENT" || code === "ENOTDIR";
}

function registeredWorktreeRepository(gitFile: string): string | undefined {
	try {
		const pointer = /^gitdir: (.+)$/mu.exec(readFileSync(gitFile, "utf8"))?.[1]?.trim();
		if (!pointer) return undefined;
		const record = realpathSync(resolve(dirname(gitFile), pointer));
		const worktrees = dirname(record);
		const repository = dirname(worktrees);
		if (basename(worktrees) !== "worktrees" || basename(repository) !== ".git") return undefined;
		const registered = readFileSync(join(record, "gitdir"), "utf8").trim();
		return realpathSync(resolve(record, registered)) === gitFile ? repository : undefined;
	} catch (error) {
		if (isMissing(error)) return undefined;
		throw error;
	}
}

export function locate(cwd: string): Location {
	const start = realpathSync(cwd);
	for (let dir = start; ; dir = dirname(dir)) {
		const candidate = join(dir, ".git");
		try {
			const stat = lstatSync(candidate);
			const repository = stat.isFile() ? registeredWorktreeRepository(candidate) : undefined;
			return { kind: "git", path: repository ?? candidate };
		} catch (error) {
			if (!isMissing(error)) throw error;
		}
		if (dirname(dir) === dir) return { kind: "folder", path: start };
	}
}

export function findLink(links: readonly OrgLink[], cwd: string): OrgLink | undefined {
	const location = locate(cwd);
	if (location.kind === "git") return links.find((link) => link.kind === "git" && link.path === location.path);
	return links
		.filter((link) => link.kind === "folder" &&
			(location.path === link.path || location.path.startsWith(link.path.endsWith(sep) ? link.path : `${link.path}${sep}`)))
		.sort((a, b) => b.path.length - a.path.length)[0];
}
