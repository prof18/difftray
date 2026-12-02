import { describe, expect, it, vi } from "vitest";

import {
  closeWindowMenuItemOptions,
  repositoryMenuItemOptions,
  reviewViewMenuItemOptions,
  selectedFileMenuItemOptions,
  settingsMenuItemOptions,
  viewMenuItemOptions
} from "./application-menu-options.js";

describe("viewMenuItemOptions", () => {
  it("includes reload and developer tools actions for dev builds", () => {
    expect(viewMenuItemOptions({ developerToolsEnabled: true })).toEqual([
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "togglefullscreen" }
    ]);
  });

  it("keeps developer actions out of production builds", () => {
    expect(viewMenuItemOptions({ developerToolsEnabled: false })).toEqual([
      { role: "togglefullscreen" }
    ]);
  });

  it("routes repository commands through the shared application command channel", () => {
    const onCommand = vi.fn();
    const items = repositoryMenuItemOptions(onCommand);

    expect(items.map((item) => item.label ?? item.type)).toEqual([
      "Refresh",
      "Worktrees…",
      "Show in Finder",
      "separator",
      "Close Repository",
      "Forget Repository…"
    ]);

    items[1]?.click?.({} as never, undefined, {} as never);
    expect(onCommand).toHaveBeenCalledWith("repository-worktrees");

    expect(items[4]).toMatchObject({
      accelerator: "CommandOrControl+W",
      id: "repository-close",
      label: "Close Repository"
    });
  });

  it("keeps the native close-window action available without conflicting", () => {
    expect(closeWindowMenuItemOptions()).toEqual({
      accelerator: "CommandOrControl+Shift+W",
      label: "Close Window",
      role: "close"
    });
  });

  it("uses the native settings location and shortcut", () => {
    const onCommand = vi.fn();

    expect(settingsMenuItemOptions(onCommand)).toMatchObject({
      accelerator: "CommandOrControl+,",
      label: "Settings…"
    });
  });

  it("exposes the selected file Finder action in the File menu", () => {
    const onCommand = vi.fn();

    const item = selectedFileMenuItemOptions(onCommand);

    expect(item).toMatchObject({
      enabled: false,
      id: "file-show-in-finder",
      label: "Show Selected File in Finder"
    });

    item.click?.({} as never, undefined, {} as never);
    expect(onCommand).toHaveBeenCalledWith("file-show-in-finder");
  });

  it("exposes review display commands in the View menu", () => {
    const onCommand = vi.fn();

    expect(
      reviewViewMenuItemOptions(onCommand).map((item) => item.label ?? item.type)
    ).toEqual([
      "Go to File…",
      "Filter Files",
      "separator",
      "Toggle File List",
      "separator",
      "Use Split Diff",
      "Use Unified Diff",
      "Toggle Wrap Long Lines",
      "Toggle Ignore Whitespace",
      "Toggle Rendered View"
    ]);
  });

  it("sends the ignore whitespace command without a shortcut", () => {
    const onCommand = vi.fn();
    const item = reviewViewMenuItemOptions(onCommand).at(-2);

    expect(item?.label).toBe("Toggle Ignore Whitespace");
    expect(item?.accelerator).toBeUndefined();
    item?.click?.({} as never, undefined, {} as never);
    expect(onCommand).toHaveBeenCalledWith("view-toggle-ignore-whitespace");
  });

  it("sends the rendered view command without a shortcut", () => {
    const onCommand = vi.fn();
    const item = reviewViewMenuItemOptions(onCommand).at(-1);

    expect(item?.label).toBe("Toggle Rendered View");
    expect(item?.id).toBe("view-toggle-rendered-view");
    expect(item?.accelerator).toBeUndefined();
    item?.click?.({} as never, undefined, {} as never);
    expect(onCommand).toHaveBeenCalledWith("view-toggle-rendered-view");
  });

  it("routes file finding commands with their shortcuts", () => {
    const onCommand = vi.fn();
    const [goToFile, filterFiles] = reviewViewMenuItemOptions(onCommand);

    expect(goToFile).toMatchObject({ accelerator: "CommandOrControl+P" });
    expect(filterFiles).toMatchObject({ accelerator: "CommandOrControl+F" });

    goToFile?.click?.({} as never, undefined, {} as never);
    filterFiles?.click?.({} as never, undefined, {} as never);

    expect(onCommand).toHaveBeenNthCalledWith(1, "view-go-to-file");
    expect(onCommand).toHaveBeenNthCalledWith(2, "view-filter-files");
  });
});
