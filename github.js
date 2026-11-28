// Minimal GitHub "Git data" client: read a branch's files, commit many changes at once.
// Every save is a real commit, so the repo history is the version history.

export class GitHub {
  constructor({ owner, repo, branch = "main", token, api = "https://api.github.com" }) {
    Object.assign(this, { owner, repo, branch, token, api });
  }

  async req(method, path, body) {
    const r = await fetch(`${this.api}/repos/${this.owner}/${this.repo}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    if (!r.ok) {
      const e = new Error(`GitHub ${method} ${path}: ${r.status}`);
      e.status = r.status;
      try { e.detail = (await r.json()).message; } catch { /* ignore */ }
      throw e;
    }
    return r.status === 204 ? null : r.json();
  }

  /** Current commit sha of the branch. */
  async head() {
    return (await this.req("GET", `/git/ref/heads/${encodeURIComponent(this.branch)}`)).object.sha;
  }

  /** {path: blobSha} for every file at a commit. */
  async tree(commitSha) {
    const commit = await this.req("GET", `/git/commits/${commitSha}`);
    const t = await this.req("GET", `/git/trees/${commit.tree.sha}?recursive=1`);
    if (t.truncated) throw new Error("Repository too large to list in one go");
    const files = {};
    for (const e of t.tree) if (e.type === "blob") files[e.path] = e.sha;
    return { treeSha: commit.tree.sha, files };
  }

  async blobText(sha) {
    const b = await this.req("GET", `/git/blobs/${sha}`);
    const bin = atob(b.content.replace(/\n/g, ""));
    return new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
  }

  /**
   * One commit on top of `parentSha` with `changes` = [{path, text}] (text null = delete).
   * Returns the new commit sha, or throws {status: 422} if the branch moved meanwhile
   * (someone else saved): the caller then merges and tries again. Never force-pushes.
   */
  async commit(parentSha, parentTreeSha, changes, message) {
    const tree = changes.map(c => c.text === null
      ? { path: c.path, mode: "100644", type: "blob", sha: null }
      : { path: c.path, mode: "100644", type: "blob", content: c.text });
    const t = await this.req("POST", `/git/trees`, { base_tree: parentTreeSha, tree });
    const commit = await this.req("POST", `/git/commits`, { message, tree: t.sha, parents: [parentSha] });
    await this.req("PATCH", `/git/refs/heads/${encodeURIComponent(this.branch)}`, { sha: commit.sha, force: false });
    return { commitSha: commit.sha, treeSha: t.sha };
  }

  /** Commits that touched a file, newest first: [{sha, date, message}]. */
  async history(path) {
    const list = await this.req("GET", `/commits?sha=${encodeURIComponent(this.branch)}&path=${encodeURIComponent(path)}&per_page=50`);
    return list.map(c => ({ sha: c.sha, date: c.commit.author?.date || c.commit.committer?.date, message: c.commit.message }));
  }

  /** File text at a commit, or null if it didn't exist there. */
  async fileAt(path, commitSha) {
    const { files } = await this.tree(commitSha);
    return files[path] ? this.blobText(files[path]) : null;
  }
}
