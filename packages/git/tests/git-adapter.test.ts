import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import {
  findGitRepository,
  getGitStatus,
  getWorktreeInfo,
  listBranchRefs,
  listRecentCommits,
  loadCommitSubject,
  loadBranchDiffs,
  loadBranchDiffSummaries,
  loadBranchFileDiff,
  loadBranchFileDiffSummary,
  loadCommitDiffs,
  loadCommitDiffSummaries,
  loadCommitFileDiff,
  loadCommitFileDiffSummary,
  loadRasterImageSnapshot,
  loadWorkingTreeDiffs,
  loadWorkingTreeDiffSummaries,
  loadWorkingTreeFileDiff,
  loadWorkingTreeFileDiffSummary,
  rasterImageSnapshotWithinSizeLimit,
  parseStatusPorcelainV2
} from "../src/index.js";

const execFileAsync = promisify(execFile);
const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map(async (tempRoot) => {
      await rm(tempRoot, { force: true, recursive: true });
    })
  );
});

describe("Git repository detection", () => {
  it("returns null outside a Git repository", async () => {
    const tempRoot = await createTempRoot();

    await expect(findGitRepository(tempRoot)).resolves.toBeNull();
  });

  it("finds the repository root from a nested path", async () => {
    const repo = await createRepo();
    const nestedPath = path.join(repo, "packages", "app");
    await mkdir(nestedPath, { recursive: true });

    await expect(findGitRepository(nestedPath)).resolves.toEqual({
      gitDir: path.join(repo, ".git"),
      root: repo
    });
  });
});

describe("Raster image snapshots", () => {
  it("loads bounded PNG snapshots from the worktree", async () => {
    const repo = await createRepo();
    const bytes = pngFixture(320, 180);
    await writeFile(path.join(repo, "preview.png"), bytes);

    await expect(
      loadRasterImageSnapshot(repo, {
        kind: "worktree",
        path: "preview.png"
      })
    ).resolves.toEqual({
      bytes,
      height: 180,
      mimeType: "image/png",
      width: 320
    });
  });

  it("loads committed PNG snapshots without UTF-8 corruption", async () => {
    const repo = await createRepo();
    const bytes = pngFixture(320, 180);
    await writeFile(path.join(repo, "preview.png"), bytes);
    await git(repo, "add", "preview.png");
    await git(repo, "commit", "-m", "add image preview");

    await expect(
      loadRasterImageSnapshot(repo, {
        kind: "git",
        path: "preview.png",
        ref: "HEAD"
      })
    ).resolves.toEqual({
      bytes,
      height: 180,
      mimeType: "image/png",
      width: 320
    });
  });

  it("rejects non-images and oversized raster payloads", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "not-image.bin"), Buffer.from([0, 1, 2, 3]));
    await writeFile(path.join(repo, "huge.png"), Buffer.alloc(4 * 1024 * 1024 + 1));

    await expect(
      loadRasterImageSnapshot(repo, {
        kind: "worktree",
        path: "not-image.bin"
      })
    ).resolves.toBeUndefined();
    await expect(
      rasterImageSnapshotWithinSizeLimit(repo, {
        kind: "worktree",
        path: "huge.png"
      })
    ).resolves.toBe(false);
    await expect(
      loadRasterImageSnapshot(repo, {
        kind: "worktree",
        path: "huge.png"
      })
    ).resolves.toBeUndefined();
  });

  it("recognizes static JPEG and WebP dimensions", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "preview.jpg"), jpegFixture(320, 180));
    await writeFile(path.join(repo, "preview.webp"), webpFixture(640, 360));

    await expect(
      loadRasterImageSnapshot(repo, { kind: "worktree", path: "preview.jpg" })
    ).resolves.toMatchObject({ height: 180, mimeType: "image/jpeg", width: 320 });
    await expect(
      loadRasterImageSnapshot(repo, { kind: "worktree", path: "preview.webp" })
    ).resolves.toMatchObject({ height: 360, mimeType: "image/webp", width: 640 });
  });

  it("rejects animated and excessive-pixel images", async () => {
    const repo = await createRepo();
    const animatedWebp = webpFixture(320, 180);
    animatedWebp[20] = 0x02;
    const animatedPng = Buffer.concat([pngFixture(320, 180), pngChunk("acTL")]);
    await writeFile(path.join(repo, "animated.webp"), animatedWebp);
    await writeFile(path.join(repo, "animated.png"), animatedPng);
    await writeFile(path.join(repo, "huge-pixels.png"), pngFixture(4000, 3000));

    await expect(
      loadRasterImageSnapshot(repo, { kind: "worktree", path: "animated.webp" })
    ).resolves.toBeUndefined();
    await expect(
      loadRasterImageSnapshot(repo, { kind: "worktree", path: "animated.png" })
    ).resolves.toBeUndefined();
    await expect(
      loadRasterImageSnapshot(repo, { kind: "worktree", path: "huge-pixels.png" })
    ).resolves.toBeUndefined();
  });
});

describe("Git worktree detection", () => {
  it("describes the main worktree", async () => {
    const repo = await createRepo();

    await expect(getWorktreeInfo(repo)).resolves.toEqual({
      commonGitDir: path.join(repo, ".git"),
      gitDir: path.join(repo, ".git"),
      isLinkedWorktree: false,
      root: repo
    });
  });

  it("detects a linked worktree", async () => {
    const repo = await createRepo();
    const linkedParent = await createTempRoot();
    const linkedWorktree = path.join(linkedParent, "linked-worktree");
    await git(repo, "worktree", "add", "-b", "feature/test", linkedWorktree);

    const info = await getWorktreeInfo(linkedWorktree);

    expect(info.root).toBe(linkedWorktree);
    expect(info.commonGitDir).toBe(path.join(repo, ".git"));
    expect(info.gitDir).toContain(path.join(repo, ".git", "worktrees"));
    expect(info.isLinkedWorktree).toBe(true);
  });
});

describe("Git status parsing", () => {
  it("parses porcelain-v2 ordinary, rename, and untracked records", () => {
    const status = parseStatusPorcelainV2(
      [
        "1 .M N... 100644 100644 100644 aaa bbb src/changed.ts",
        "2 R. N... 100644 100644 100644 aaa bbb R100 src/new-name.ts",
        "src/old-name.ts",
        "? src/untracked.ts",
        ""
      ].join("\0")
    );

    expect(status).toEqual([
      expect.objectContaining({
        path: "src/changed.ts",
        status: "modified",
        workingTreeStatus: "modified"
      }),
      expect.objectContaining({
        path: "src/new-name.ts",
        previousPath: "src/old-name.ts",
        status: "renamed"
      }),
      expect.objectContaining({
        path: "src/untracked.ts",
        status: "untracked"
      })
    ]);
  });

  it("loads status from a real repository", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "changed\n");
    await writeFile(path.join(repo, "untracked.txt"), "new\n");

    const status = await getGitStatus(repo);

    expect(status).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "tracked.txt", status: "modified" }),
        expect.objectContaining({ path: "untracked.txt", status: "untracked" })
      ])
    );
  });
});

describe("working tree diff loading", () => {
  it("reuses committed blob fingerprints when summaries reload an unchanged repository", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "changed\n");
    await git(repo, "mv", "tracked.txt", "renamed.txt");
    await writeFile(path.join(repo, "renamed.txt"), "changed after rename\n");

    const first = await loadWorkingTreeDiffSummaries(repo);
    const tracePath = path.join(await createTempRoot(), "git-trace.log");
    const previousTrace = process.env.GIT_TRACE;
    process.env.GIT_TRACE = tracePath;

    let second: Awaited<ReturnType<typeof loadWorkingTreeDiffSummaries>>;
    try {
      second = await loadWorkingTreeDiffSummaries(repo);
    } finally {
      if (previousTrace === undefined) {
        delete process.env.GIT_TRACE;
      } else {
        process.env.GIT_TRACE = previousTrace;
      }
    }

    const blobReads = (await readFile(tracePath, "utf8"))
      .split("\n")
      .filter((line) => / git (?:-C \S+ )?(?:show|cat-file) /.test(line));

    expect(second.files).toEqual(first.files);
    expect(blobReads).toEqual([]);
  });

  it("loads added files from a repository before the first commit", async () => {
    const repo = await createUnbornRepo();
    await writeFile(path.join(repo, "staged.txt"), "staged\n");
    await git(repo, "add", "staged.txt");
    await writeFile(path.join(repo, "untracked.txt"), "untracked\n");

    const result = await loadWorkingTreeDiffs(repo);
    const summary = await loadWorkingTreeDiffSummaries(repo);

    expect(result.reviewTarget).toEqual({
      headRefName: "main",
      headSha: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
      kind: "working_tree",
      projectId: repo
    });
    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          newText: "staged\n",
          patch: expect.stringContaining("+staged")
        }),
        newPath: "staged.txt",
        status: "added"
      }),
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          newText: "untracked\n",
          patch: expect.stringContaining("+untracked")
        }),
        newPath: "untracked.txt",
        status: "added"
      })
    ]);
    expect(summary.reviewTarget).toEqual(result.reviewTarget);
    expect(summary.files.map((file) => file.newPath)).toEqual([
      "staged.txt",
      "untracked.txt"
    ]);
  });

  it("returns no files for a clean working tree", async () => {
    const repo = await createRepo();

    await expect(loadWorkingTreeDiffs(repo)).resolves.toEqual(
      expect.objectContaining({
        files: []
      })
    );
  });

  it("reports progress while loading changed files", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "changed\n");
    const progressEvents: {
      readonly loadedFiles?: number;
      readonly path?: string;
      readonly phase: string;
      readonly totalFiles?: number;
    }[] = [];

    const result = await loadWorkingTreeDiffs(repo, {
      onProgress: (progress) => {
        progressEvents.push(progress);
      }
    });

    expect(result.files).toEqual([
      expect.objectContaining({
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
    expect(progressEvents.map((event) => event.phase)).toEqual(
      expect.arrayContaining(["resolving_target", "scanning_files", "loading_files"])
    );
    expect(progressEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          loadedFiles: 0,
          phase: "loading_files",
          totalFiles: 1
        }),
        expect.objectContaining({
          loadedFiles: 1,
          path: "tracked.txt",
          phase: "loading_files",
          totalFiles: 1
        })
      ])
    );
  });

  it("loads lightweight summaries before selected working tree file details", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "changed\n");

    const summary = await loadWorkingTreeDiffSummaries(repo);
    const selectedSummary = await loadWorkingTreeFileDiffSummary(repo, "tracked.txt");
    const detail = await loadWorkingTreeFileDiff(repo, "tracked.txt");

    expect(summary.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({ kind: "binary" }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
    expect(selectedSummary).toEqual(summary.files[0]);
    expect(summary.files[0]?.content).not.toEqual(
      expect.objectContaining({ patch: expect.any(String) })
    );
    expect(detail).toEqual(
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+changed")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    );
  });

  it.each([
    ["", 0],
    ["one\n", 1],
    ["one\ntwo", 2],
    ["one\r\ntwo\r\n", 2],
    ["\n\n", 2],
    ["binary\0\n", 0]
  ])("counts untracked lines before loading details: %j", async (text, additions) => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "new.txt"), text);

    const summaries = await loadWorkingTreeDiffSummaries(repo);
    const summary = summaries.files.find((file) => file.newPath === "new.txt");

    expect(summary).toEqual(
      expect.objectContaining({
        additions,
        deletions: 0,
        content: {
          kind: "binary",
          byteSize: Buffer.byteLength(text),
          digest: createHash("sha256").update(text).digest("hex")
        }
      })
    );
    await expect(loadWorkingTreeFileDiffSummary(repo, "new.txt")).resolves.toEqual(
      summary
    );
  });

  it("keeps rename metadata when loading selected working tree file details", async () => {
    const repo = await createRepo();
    await git(repo, "mv", "tracked.txt", "renamed.txt");

    const summary = await loadWorkingTreeFileDiffSummary(
      repo,
      "renamed.txt",
      "tracked.txt"
    );
    const detail = await loadWorkingTreeFileDiff(repo, "renamed.txt", "tracked.txt");

    expect(summary).toEqual(
      expect.objectContaining({
        newPath: "renamed.txt",
        oldPath: "tracked.txt",
        status: "renamed"
      })
    );
    expect(detail).toEqual(
      expect.objectContaining({
        newPath: "renamed.txt",
        oldPath: "tracked.txt",
        status: "renamed"
      })
    );
  });

  it("loads modified, deleted, and untracked text files", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "modified.txt"), "before\n");
    await git(repo, "add", "modified.txt");
    await git(repo, "commit", "-m", "add modified fixture");
    await git(repo, "rm", "tracked.txt");
    await writeFile(path.join(repo, "modified.txt"), "after\n");
    await writeFile(path.join(repo, "untracked.txt"), "new\n");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.reviewTarget).toEqual(
      expect.objectContaining({
        headRefName: "main",
        kind: "working_tree",
        projectId: repo
      })
    );
    expect(result.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          content: expect.objectContaining({
            kind: "text",
            patch: expect.stringContaining("+after")
          }),
          newPath: "modified.txt",
          status: "modified"
        }),
        expect.objectContaining({
          newPath: "tracked.txt",
          status: "deleted"
        }),
        expect.objectContaining({
          content: expect.objectContaining({
            kind: "text",
            patch: expect.stringContaining("+new")
          }),
          newPath: "untracked.txt",
          status: "added"
        })
      ])
    );
  });

  it("loads staged-only tracked files", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "staged\n");
    await git(repo, "add", "tracked.txt");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+staged")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
  });

  it("loads mixed staged and unstaged files as final working-tree content", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "staged\n");
    await git(repo, "add", "tracked.txt");
    await writeFile(path.join(repo, "tracked.txt"), "working tree\n");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          newText: "working tree\n",
          patch: expect.stringContaining("+working tree")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
  });

  it("loads staged added tracked files", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "added.txt"), "added\n");
    await git(repo, "add", "added.txt");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+added")
        }),
        newPath: "added.txt",
        status: "added"
      })
    ]);
  });

  it("loads Git-reported renames", async () => {
    const repo = await createRepo();
    await git(repo, "mv", "tracked.txt", "renamed.txt");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        newPath: "renamed.txt",
        oldPath: "tracked.txt",
        status: "renamed"
      })
    ]);
  });

  it("loads case-only renames when Git reports them", async () => {
    const repo = await createRepo();
    await git(repo, "mv", "tracked.txt", "TRACKED.txt");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        newPath: "TRACKED.txt",
        oldPath: "tracked.txt",
        status: "renamed"
      })
    ]);
  });

  it("loads paths with spaces and unicode through NUL-delimited Git output", async () => {
    const repo = await createRepo();
    const nestedDirectory = path.join(repo, "space dir");
    const relativePath = "space dir/über file.txt";
    await mkdir(nestedDirectory);
    await writeFile(path.join(repo, relativePath), "before\n");
    await git(repo, "add", relativePath);
    await git(repo, "commit", "-m", "add unicode path");
    await writeFile(path.join(repo, relativePath), "after\n");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+after")
        }),
        newPath: relativePath,
        status: "modified"
      })
    ]);
  });

  it("fingerprints untracked binary files by bytes", async () => {
    const repo = await createRepo();
    const bytes = Buffer.from([0, 1, 2, 3, 255]);
    await writeFile(path.join(repo, "image.bin"), bytes);

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          byteSize: bytes.byteLength,
          digest: sha256(bytes),
          kind: "binary"
        },
        newPath: "image.bin",
        status: "added"
      })
    ]);
  });

  it("fingerprints tracked binary modifications by final content bytes", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "image.bin"), Buffer.from([0, 1, 2]));
    await git(repo, "add", "image.bin");
    await git(repo, "commit", "-m", "add binary fixture");
    const changedBytes = Buffer.from([0, 1, 3]);
    await writeFile(path.join(repo, "image.bin"), changedBytes);

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          byteSize: changedBytes.byteLength,
          digest: sha256(changedBytes),
          kind: "binary"
        },
        newPath: "image.bin",
        status: "modified"
      })
    ]);
  });

  it("fingerprints tracked binary deletions by old content bytes", async () => {
    const repo = await createRepo();
    const bytes = Buffer.from([0, 1, 2]);
    await writeFile(path.join(repo, "image.bin"), bytes);
    await git(repo, "add", "image.bin");
    await git(repo, "commit", "-m", "add binary fixture");
    await git(repo, "rm", "image.bin");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          byteSize: bytes.byteLength,
          digest: sha256(bytes),
          kind: "binary"
        },
        newPath: "image.bin",
        status: "deleted"
      })
    ]);
  });

  it("treats oversized tracked text changes as fingerprint-only content", async () => {
    const repo = await createRepo();
    const originalBytes = Buffer.alloc(2_200_000, "a");
    const changedBytes = Buffer.concat([Buffer.from("changed\n"), originalBytes]);
    await writeFile(path.join(repo, "large.txt"), originalBytes);
    await git(repo, "add", "large.txt");
    await git(repo, "commit", "-m", "add large text fixture");
    await writeFile(path.join(repo, "large.txt"), changedBytes);

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          byteSize: changedBytes.byteLength,
          digest: sha256(changedBytes),
          kind: "binary"
        },
        newPath: "large.txt",
        status: "modified"
      })
    ]);
  });

  it("loads aggregate oversized tracked patches as per-file fingerprints", async () => {
    const repo = await createRepo();
    const originalBytes = Buffer.alloc(2_200_000, "m");
    const changedBytes = Buffer.concat([Buffer.from("changed\n"), originalBytes]);
    const fileNames = Array.from({ length: 10 }, (_, index) => `large-${index}.txt`);

    for (const fileName of fileNames) {
      await writeFile(path.join(repo, fileName), originalBytes);
    }
    await git(repo, "add", ...fileNames);
    await git(repo, "commit", "-m", "add large text fixtures");

    for (const fileName of fileNames) {
      await writeFile(path.join(repo, fileName), changedBytes);
    }

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toHaveLength(fileNames.length);
    expect(result.files).toEqual(
      expect.arrayContaining(
        fileNames.map((fileName) =>
          expect.objectContaining({
            content: {
              byteSize: changedBytes.byteLength,
              digest: sha256(changedBytes),
              kind: "binary"
            },
            newPath: fileName,
            status: "modified"
          })
        )
      )
    );
  });

  it("loads mode-only changes explicitly", async () => {
    const repo = await createRepo();
    await chmod(path.join(repo, "tracked.txt"), 0o755);

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: { kind: "mode_only" },
        newMode: "100755",
        newPath: "tracked.txt",
        oldMode: "100644",
        status: "mode_changed"
      })
    ]);
  });

  it("loads untracked symlinks without reading the link target", async () => {
    const repo = await createRepo();
    const outsideFile = path.join(await createTempRoot(), "outside.txt");
    await writeFile(outsideFile, "outside secret\n");
    await symlink(outsideFile, path.join(repo, "outside-link"));

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          kind: "symlink",
          newTarget: outsideFile
        },
        newMode: "120000",
        newPath: "outside-link",
        status: "added"
      })
    ]);
  });

  it("counts the changed lines of a file with a non-ASCII name", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "caffè.txt"), "one\n");
    await git(repo, "add", ".");

    expect((await loadWorkingTreeDiffSummaries(repo)).files).toEqual([
      expect.objectContaining({ additions: 1, deletions: 0, newPath: "caffè.txt" })
    ]);
  });

  it("treats oversized untracked text files as fingerprint-only content", async () => {
    const repo = await createRepo();
    const bytes = Buffer.alloc(2_200_000, "u");
    await writeFile(path.join(repo, "large-untracked.txt"), bytes);

    const result = await loadWorkingTreeDiffs(repo);
    const summary = await loadWorkingTreeDiffSummaries(repo);

    expect(summary.files).toEqual([
      expect.objectContaining({
        additions: 0,
        deletions: 0,
        content: { kind: "binary", byteSize: bytes.byteLength, digest: sha256(bytes) }
      })
    ]);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          byteSize: bytes.byteLength,
          digest: sha256(bytes),
          kind: "binary"
        },
        newPath: "large-untracked.txt",
        status: "added"
      })
    ]);
  });

  it("loads symlink target changes explicitly", async () => {
    const repo = await createRepo();
    await symlink("old-target", path.join(repo, "linked"));
    await git(repo, "add", "linked");
    await git(repo, "commit", "-m", "add symlink fixture");
    await rm(path.join(repo, "linked"));
    await symlink("new-target", path.join(repo, "linked"));

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          kind: "symlink",
          newTarget: "new-target",
          oldTarget: "old-target"
        },
        newMode: "120000",
        newPath: "linked",
        oldMode: "120000",
        status: "modified"
      })
    ]);
  });

  it("loads submodule pointer changes explicitly", async () => {
    const repo = await createRepo();
    const submoduleRepo = await createRepo();
    await git(
      repo,
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      submoduleRepo,
      "vendor/module"
    );
    await git(repo, "commit", "-m", "add submodule fixture");
    const submodulePath = path.join(repo, "vendor", "module");
    const oldCommit = await gitOutput(repo, "rev-parse", "HEAD:vendor/module");
    await writeFile(path.join(submodulePath, "tracked.txt"), "advanced\n");
    await git(submodulePath, "commit", "-am", "advance submodule");
    const newCommit = await gitOutput(submodulePath, "rev-parse", "HEAD");

    const result = await loadWorkingTreeDiffs(repo);

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          kind: "submodule",
          newCommit,
          oldCommit
        },
        newMode: "160000",
        newPath: "vendor/module",
        oldMode: "160000",
        status: "modified"
      })
    ]);
  });

  it("ignores untracked directories reported by Git", async () => {
    const repo = await createRepo();
    const nestedRepo = path.join(repo, "nested-repo");
    await mkdir(nestedRepo);
    await git(nestedRepo, "init", "--initial-branch=main");

    await expect(loadWorkingTreeDiffs(repo)).resolves.toEqual(
      expect.objectContaining({
        files: []
      })
    );
  });

  it("loads old and new text snapshots for modified files", async () => {
    const repo = await createRepo();
    const originalLines = Array.from(
      { length: 16 },
      (_, index) => `original line ${index + 1}`
    );
    await writeFile(path.join(repo, "context.txt"), `${originalLines.join("\n")}\n`);
    await git(repo, "add", "context.txt");
    await git(repo, "commit", "-m", "add context fixture");
    const changedLines = [...originalLines];
    changedLines[7] = "changed line 8";
    await writeFile(path.join(repo, "context.txt"), `${changedLines.join("\n")}\n`);

    const result = await loadWorkingTreeDiffs(repo);
    const file = result.files.find((candidate) => candidate.newPath === "context.txt");

    expect(file?.content).toMatchObject({
      kind: "text",
      newText: expect.stringContaining("changed line 8"),
      oldText: expect.stringContaining("original line 8"),
      patch: expect.stringContaining("+changed line 8")
    });
    expect(file?.content).toMatchObject({
      patch: expect.not.stringContaining("original line 2")
    });
  });
});

describe("branch diff loading", () => {
  it("lists local and remote branch refs for branch selection", async () => {
    const repo = await createRepo();
    await git(repo, "checkout", "-b", "feature/change");
    await git(repo, "update-ref", "refs/remotes/origin/main", "main");
    await git(
      repo,
      "symbolic-ref",
      "refs/remotes/origin/HEAD",
      "refs/remotes/origin/main"
    );

    await expect(listBranchRefs(repo)).resolves.toEqual([
      "feature/change",
      "main",
      "origin/main"
    ]);
  });

  it("compares merge-base to HEAD for a branch", async () => {
    const repo = await createRepo();
    await git(repo, "checkout", "-b", "feature/change");
    await writeFile(path.join(repo, "tracked.txt"), "branch\n");
    await git(repo, "commit", "-am", "change tracked");
    const headSha = await gitOutput(repo, "rev-parse", "HEAD");
    const mergeBaseSha = await gitOutput(repo, "merge-base", "main", "HEAD");

    const result = await loadBranchDiffs(repo, "main");

    expect(result.reviewTarget).toEqual({
      baseRefName: "main",
      baseSha: mergeBaseSha,
      headRefName: "feature/change",
      headSha,
      kind: "branch",
      mergeBaseSha,
      projectId: repo
    });
    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+branch")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
  });

  it("loads branch summaries separately from selected file details", async () => {
    const repo = await createRepo();
    await git(repo, "checkout", "-b", "feature/change");
    await writeFile(path.join(repo, "tracked.txt"), "branch\n");
    await git(repo, "commit", "-am", "change tracked");

    const summary = await loadBranchDiffSummaries(repo, "main");
    const selectedSummary = await loadBranchFileDiffSummary(repo, "main", "tracked.txt");
    const detail = await loadBranchFileDiff(repo, "main", "tracked.txt");

    expect(summary.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({ kind: "binary" }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
    expect(selectedSummary).toEqual(summary.files[0]);
    expect(detail).toEqual(
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+branch")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    );
  });

  it("loads committed binary content identity in branch diffs", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "image.bin"), Buffer.from([0, 1, 2]));
    await git(repo, "add", "image.bin");
    await git(repo, "commit", "-m", "add binary fixture");
    await git(repo, "checkout", "-b", "feature/binary");
    const changedBytes = Buffer.from([0, 1, 4]);
    await writeFile(path.join(repo, "image.bin"), changedBytes);
    await git(repo, "commit", "-am", "change binary fixture");

    const result = await loadBranchDiffs(repo, "main");

    expect(result.files).toEqual([
      expect.objectContaining({
        content: {
          byteSize: changedBytes.byteLength,
          digest: sha256(changedBytes),
          kind: "binary"
        },
        newPath: "image.bin",
        status: "modified"
      })
    ]);
  });

  it("changes review target identity when the base ref moves", async () => {
    const repo = await createRepo();
    await git(repo, "checkout", "-b", "feature/change");
    await writeFile(path.join(repo, "tracked.txt"), "branch\n");
    await git(repo, "commit", "-am", "change tracked on branch");
    const before = await loadBranchDiffs(repo, "main");
    await git(repo, "checkout", "main");
    await writeFile(path.join(repo, "base-only.txt"), "base\n");
    await git(repo, "add", "base-only.txt");
    await git(repo, "commit", "-m", "move base");
    await git(repo, "checkout", "feature/change");

    const after = await loadBranchDiffs(repo, "main");

    expect(after.reviewTarget.baseSha).not.toBe(before.reviewTarget.baseSha);
    expect(after.reviewTarget.mergeBaseSha).toBe(before.reviewTarget.mergeBaseSha);
  });

  it("throws a clear error when the base ref is missing", async () => {
    const repo = await createRepo();

    await expect(loadBranchDiffs(repo, "missing/base")).rejects.toThrow(
      /Unable to resolve base ref/
    );
  });
});

describe("commit diff loading", () => {
  it("loads the subject of a selected commit even when it is no longer recent", async () => {
    const repo = await createRepo();
    const selectedSha = await gitOutput(repo, "rev-parse", "HEAD");
    await writeFile(path.join(repo, "tracked.txt"), "newer\n");
    await git(repo, "commit", "-am", "newer commit");

    await expect(loadCommitSubject(repo, selectedSha)).resolves.toBe("initial");
    await expect(loadCommitSubject(repo, "missing-ref")).resolves.toBeNull();
  });

  it("lists recent commits for commit selection with a bounded limit", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "second\n");
    await git(repo, "commit", "-am", "second commit");
    const secondSha = await gitOutput(repo, "rev-parse", "HEAD");
    const secondShortSha = await gitOutput(repo, "rev-parse", "--short=12", "HEAD");
    const secondAuthoredAt = await gitOutput(repo, "show", "-s", "--format=%aI", "HEAD");
    await writeFile(path.join(repo, "tracked.txt"), "third\n");
    await git(repo, "commit", "-am", "third commit");
    const thirdSha = await gitOutput(repo, "rev-parse", "HEAD");
    const thirdAuthoredAt = await gitOutput(repo, "show", "-s", "--format=%aI", "HEAD");

    await expect(listRecentCommits(repo, { limit: 2 })).resolves.toEqual([
      {
        authoredAt: thirdAuthoredAt,
        sha: thirdSha,
        shortSha: expect.any(String),
        subject: "third commit"
      },
      {
        authoredAt: secondAuthoredAt,
        sha: secondSha,
        shortSha: secondShortSha,
        subject: "second commit"
      }
    ]);
  });

  it("compares the selected commit against its first parent", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "commit target\n");
    await git(repo, "commit", "-am", "change tracked for commit review");
    const commitSha = await gitOutput(repo, "rev-parse", "HEAD");
    const commitShortSha = await gitOutput(repo, "rev-parse", "--short=12", "HEAD");
    const parentSha = await gitOutput(repo, "rev-parse", "HEAD^");

    const result = await loadCommitDiffs(repo, commitSha);

    expect(result.reviewTarget).toEqual({
      commitSha,
      commitShortSha,
      commitSubject: "change tracked for commit review",
      headSha: commitSha,
      kind: "commit",
      parentSha,
      projectId: repo
    });
    expect(result.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+commit target")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
  });

  it("loads commit summaries separately from selected file details", async () => {
    const repo = await createRepo();
    await writeFile(path.join(repo, "tracked.txt"), "commit summary\n");
    await git(repo, "commit", "-am", "commit summary");
    const commitSha = await gitOutput(repo, "rev-parse", "HEAD");

    const summary = await loadCommitDiffSummaries(repo, commitSha);
    const selectedSummary = await loadCommitFileDiffSummary(
      repo,
      commitSha,
      "tracked.txt"
    );
    const detail = await loadCommitFileDiff(repo, commitSha, "tracked.txt");

    expect(summary.files).toEqual([
      expect.objectContaining({
        content: expect.objectContaining({ kind: "binary" }),
        newPath: "tracked.txt",
        status: "modified"
      })
    ]);
    expect(selectedSummary).toEqual(summary.files[0]);
    expect(detail).toEqual(
      expect.objectContaining({
        content: expect.objectContaining({
          kind: "text",
          patch: expect.stringContaining("+commit summary")
        }),
        newPath: "tracked.txt",
        status: "modified"
      })
    );
  });
});

async function createTempRoot(): Promise<string> {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "difftray-git-"));
  const realTempRoot = await realpath(tempRoot);
  tempRoots.push(realTempRoot);
  return realTempRoot;
}

async function createRepo(): Promise<string> {
  const repo = await createTempRoot();
  await git(repo, "init", "--initial-branch=main");
  await git(repo, "config", "user.email", "difftray@example.test");
  await git(repo, "config", "user.name", "Difftray Test");
  await writeFile(path.join(repo, "tracked.txt"), "initial\n");
  await git(repo, "add", "tracked.txt");
  await git(repo, "commit", "-m", "initial");
  return repo;
}

async function createUnbornRepo(): Promise<string> {
  const repo = await createTempRoot();
  await git(repo, "init", "--initial-branch=main");
  await git(repo, "config", "user.email", "difftray@example.test");
  await git(repo, "config", "user.name", "Difftray Test");
  return repo;
}

async function git(cwd: string, ...args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

async function gitOutput(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, encoding: "utf8" });
  return stdout.trim();
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function pngFixture(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function pngChunk(type: string): Buffer {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(0, 0);
  bytes.write(type, 4, "ascii");
  return bytes;
}

function jpegFixture(width: number, height: number): Buffer {
  const bytes = Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x08,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff
  ]);
  return bytes;
}

function webpFixture(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF", 0, "ascii");
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8X", 12, "ascii");
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}
