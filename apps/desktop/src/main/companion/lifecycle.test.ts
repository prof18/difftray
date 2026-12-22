import {
  COMPANION_PROTOCOL_VERSION,
  type CompanionServerEvent
} from "@difftray/companion-protocol";
import type { AppSettingsRecord } from "@difftray/storage";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CompanionLifecycleController,
  CompanionWorkspaceChangeBroadcaster,
  companionAdvertisementServiceConfig,
  type CompanionAdvertisementInput,
  type CompanionAdvertiser,
  type CompanionDiscoveryState
} from "./lifecycle.js";
import type { CompanionServer } from "./server.js";

describe("CompanionLifecycleController", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the server and advertises mDNS when enabled", async () => {
    const server = fakeServer({ port: 48620 });
    const advertisements: CompanionAdvertisementInput[] = [];
    const advertiser = fakeAdvertiser(advertisements);
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => advertiser,
      createServer: () => server,
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));

    expect(server.start).toHaveBeenCalledWith(48620);
    expect(advertisements).toEqual([
      {
        port: 48620,
        serverId: "server-id",
        serverName: "Integration Mac"
      }
    ]);
    expect(advertiser.publish).toHaveBeenCalledWith(
      {
        port: 48620,
        serverId: "server-id",
        serverName: "Integration Mac"
      },
      expect.any(Function)
    );
    expect(controller.state).toEqual({
      enabled: true,
      port: 48620,
      status: "running"
    });
  });

  it("walks the companion port range without mutating the persisted preferred port", async () => {
    const first = fakeServer({
      error: Object.assign(new Error("port busy"), { code: "EADDRINUSE" })
    });
    const second = fakeServer({ port: 48621 });
    const servers = [first, second];
    const advertisements: CompanionAdvertisementInput[] = [];
    const persistedSettings = settings({
      companionEnabled: true,
      companionPort: 48620
    });
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => fakeAdvertiser(advertisements),
      createServer: () => {
        const server = servers.shift();

        if (!server) {
          throw new Error("Unexpected server start");
        }

        return server;
      },
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(persistedSettings);

    expect(first.start).toHaveBeenCalledWith(48620);
    expect(first.stop).toHaveBeenCalledOnce();
    expect(second.start).toHaveBeenCalledWith(48621);
    expect(advertisements).toEqual([
      {
        port: 48621,
        serverId: "server-id",
        serverName: "Integration Mac"
      }
    ]);
    expect(persistedSettings.companionPort).toBe(48620);
    expect(controller.state).toMatchObject({ port: 48621, status: "running" });
  });

  it("broadcasts shutdown and stops advertising when disabled", async () => {
    const advertisement = { stop: vi.fn() };
    const advertiser = fakeAdvertiser([], advertisement);
    const server = fakeServer({ port: 48620 });
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => advertiser,
      createServer: () => server,
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    await controller.applySettings(settings({ companionEnabled: false }));

    expect(server.broadcast).toHaveBeenCalledWith({ kind: "server_stopping" });
    expect(advertisement.stop).toHaveBeenCalledOnce();
    expect(advertiser.destroy).toHaveBeenCalledOnce();
    expect(server.stop).toHaveBeenCalledOnce();
    expect(controller.state).toEqual({
      enabled: false,
      status: "stopped"
    });
  });

  it("stops the server also when the shutdown cannot be broadcast", async () => {
    const server = fakeServer();
    server.broadcast.mockImplementation(() => {
      throw new Error("database is locked");
    });
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => fakeAdvertiser([]),
      createServer: () => server,
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    await controller.applySettings(settings({ companionEnabled: false }));

    expect(server.stop).toHaveBeenCalledOnce();
  });

  it("does not let an older teardown stop the state of a re-enabled server", async () => {
    let finishTeardown: (() => void) | undefined;
    const teardown = new Promise<void>((resolve) => {
      finishTeardown = resolve;
    });
    const oldAdvertisement = { stop: vi.fn(() => teardown) };
    const oldAdvertiser = fakeAdvertiser([], oldAdvertisement);
    const callbacks: ((state: CompanionDiscoveryState) => void)[] = [];
    const newAdvertiser = fakeAdvertiser([], undefined, callbacks);
    const oldServer = fakeServer();
    const newServer = fakeServer();
    const servers = [oldServer, newServer];
    const advertisers = [oldAdvertiser, newAdvertiser];
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => advertisers.shift() ?? fakeAdvertiser([]),
      createServer: () => servers.shift() ?? fakeServer(),
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    const stopping = controller.applySettings(settings({ companionEnabled: false }));
    await vi.waitFor(() => expect(oldAdvertisement.stop).toHaveBeenCalledOnce());
    // Both servers must never take messages at the same time.
    expect(oldServer.stop).toHaveBeenCalledOnce();
    await controller.applySettings(settings({ companionEnabled: true }));
    callbacks[0]?.({ status: "advertising", name: "Integration Mac" });
    finishTeardown?.();
    await stopping;

    expect(oldServer.stop).toHaveBeenCalledOnce();
    expect(newServer.stop).not.toHaveBeenCalled();
    expect(controller.state).toEqual({ enabled: true, port: 48620, status: "running" });
    expect(controller.discoveryState).toEqual({
      status: "advertising",
      name: "Integration Mac"
    });
  });

  it("stays stopped when disabled during the initial discovery probe", async () => {
    let resolveProbe: (result: "allowed") => void = () => {
      throw new Error("Probe resolver was not initialized");
    };
    const probe = new Promise<"allowed">((resolve) => {
      resolveProbe = resolve;
    });
    const probeLocalNetwork = vi.fn(() => probe);
    const controller = new CompanionLifecycleController({
      createAdvertiser: () => fakeAdvertiser([]),
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      probeLocalNetwork,
      serverIdentity: () => serverIdentity
    });

    const startup = controller.applySettings(settings({ companionEnabled: true }));
    await vi.waitFor(() => expect(probeLocalNetwork).toHaveBeenCalledOnce());
    await controller.applySettings(settings({ companionEnabled: false }));
    resolveProbe("allowed");
    await startup;

    expect(controller.state).toEqual({
      enabled: false,
      status: "stopped"
    });
  });

  it("starts a fresh server after disabling during a pending server start", async () => {
    let resolveStart: (result: { port: number }) => void = () => {
      throw new Error("Start resolver was not initialized");
    };
    const pendingStart = new Promise<{ port: number }>((resolve) => {
      resolveStart = resolve;
    });
    const staleServer = fakeServer();
    staleServer.start.mockImplementationOnce(() => pendingStart);
    const freshServer = fakeServer();
    const servers = [staleServer, freshServer];
    const createAdvertiser = vi.fn(() => fakeAdvertiser([]));
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser,
      createServer: () => {
        const server = servers.shift();
        if (!server) throw new Error("Unexpected server start");
        return server;
      },
      serverIdentity: () => serverIdentity
    });

    const startup = controller.applySettings(settings({ companionEnabled: true }));
    await vi.waitFor(() => expect(staleServer.start).toHaveBeenCalledOnce());
    await controller.applySettings(settings({ companionEnabled: false }));
    resolveStart({ port: 48620 });
    await startup;
    await controller.applySettings(settings({ companionEnabled: true }));

    expect(staleServer.stop).toHaveBeenCalledOnce();
    expect(freshServer.start).toHaveBeenCalledOnce();
    expect(createAdvertiser).toHaveBeenCalledOnce();
    expect(controller.state).toEqual({ enabled: true, port: 48620, status: "running" });
  });

  it("disconnects a revoked device from the active server", async () => {
    const server = fakeServer({ port: 48620 });
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => fakeAdvertiser([]),
      createServer: () => server,
      serverIdentity: () => serverIdentity
    });

    controller.revokeDevice("device-1");
    expect(server.revokeDevice).not.toHaveBeenCalled();

    await controller.applySettings(settings({ companionEnabled: true }));
    controller.revokeDevice("device-1");

    expect(server.revokeDevice).toHaveBeenCalledWith("device-1");
  });

  it("reports startup errors when no allowed companion port is available", async () => {
    const servers = Array.from({ length: 10 }, () =>
      fakeServer({
        error: Object.assign(new Error("port busy"), { code: "EADDRINUSE" })
      })
    );
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => fakeAdvertiser([]),
      createServer: () => {
        const server = servers.shift();

        if (!server) {
          throw new Error("Unexpected server start");
        }

        return server;
      },
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));

    expect(controller.state).toEqual({
      enabled: true,
      errorMessage: "No companion port is available in 48620-48629.",
      status: "error"
    });
  });

  it("probes local network access before publishing", async () => {
    const order: string[] = [];
    const advertiser = fakeAdvertiser([]);
    advertiser.publish.mockImplementation((input, onState) => {
      order.push("publish");
      onState({ status: "starting", name: input.serverName });
      return { stop: vi.fn() };
    });
    const controller = new CompanionLifecycleController({
      createAdvertiser: () => advertiser,
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      probeLocalNetwork: vi.fn(async () => {
        order.push("probe");
        return "allowed" as const;
      }),
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));

    expect(order).toEqual(["probe", "publish"]);
  });

  it("reports a blocked probe and retries publication on the next interval", async () => {
    vi.useFakeTimers();
    const states: CompanionDiscoveryState[] = [];
    const advertiser = fakeAdvertiser([]);
    const probeLocalNetwork = vi
      .fn<() => Promise<"allowed" | "blocked">>()
      .mockResolvedValueOnce("blocked")
      .mockResolvedValueOnce("allowed");
    const controller = new CompanionLifecycleController({
      createAdvertiser: () => advertiser,
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      onDiscoveryStateChanged: (state) => states.push(state),
      probeLocalNetwork,
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));

    expect(controller.discoveryState).toEqual({
      status: "blocked",
      name: "Integration Mac",
      errorCode: "local_network_probe"
    });
    expect(advertiser.publish).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);

    expect(advertiser.publish).toHaveBeenCalledOnce();
    expect(states).toContainEqual({
      status: "blocked",
      name: "Integration Mac",
      errorCode: "local_network_probe"
    });
  });

  it("detects permission revocation while advertising", async () => {
    vi.useFakeTimers();
    const callbacks: ((state: CompanionDiscoveryState) => void)[] = [];
    const states: CompanionDiscoveryState[] = [];
    const probeLocalNetwork = vi
      .fn<() => Promise<"allowed" | "blocked">>()
      .mockResolvedValueOnce("allowed")
      .mockResolvedValueOnce("blocked");
    const controller = new CompanionLifecycleController({
      createAdvertiser: () => fakeAdvertiser([], undefined, callbacks),
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      onDiscoveryStateChanged: (state) => states.push(state),
      probeLocalNetwork,
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    callbacks[0]?.({ status: "advertising", name: "Integration Mac" });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(controller.discoveryState).toEqual({
      status: "blocked",
      name: "Integration Mac",
      errorCode: "local_network_probe"
    });
    expect(states.at(-1)).toEqual(controller.discoveryState);
  });

  it("discards an in-flight republish when stopped", async () => {
    vi.useFakeTimers();
    let resolveRepublishProbe: ((result: "allowed") => void) | undefined;
    const republishProbe = new Promise<"allowed">((resolve) => {
      resolveRepublishProbe = resolve;
    });
    const probeLocalNetwork = vi
      .fn<() => Promise<"allowed">>()
      .mockResolvedValueOnce("allowed")
      .mockImplementationOnce(() => republishProbe);
    const callbacks: ((state: CompanionDiscoveryState) => void)[] = [];
    const initialAdvertiser = fakeAdvertiser([], undefined, callbacks);
    const newAdvertiser = fakeAdvertiser([]);
    const advertisers = [initialAdvertiser, newAdvertiser];
    const states: CompanionDiscoveryState[] = [];
    const controller = new CompanionLifecycleController({
      createAdvertiser: () => advertisers.shift() ?? fakeAdvertiser([]),
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      onDiscoveryStateChanged: (state) => states.push(state),
      probeLocalNetwork,
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    callbacks[0]?.({
      status: "blocked",
      name: "Integration Mac",
      errorCode: "EHOSTUNREACH"
    });
    await vi.advanceTimersByTimeAsync(60_000);

    await controller.stop();
    resolveRepublishProbe?.("allowed");
    await Promise.resolve();
    await Promise.resolve();

    expect(newAdvertiser.destroy).toHaveBeenCalledOnce();
    expect(states.at(-1)).toEqual({ status: "stopped" });
  });

  it("keeps advertising when network addresses are unchanged", async () => {
    vi.useFakeTimers();
    const callbacks: ((state: CompanionDiscoveryState) => void)[] = [];
    const createAdvertiser = vi.fn(() => fakeAdvertiser([], undefined, callbacks));
    const controller = new CompanionLifecycleController({
      createAdvertiser,
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      probeLocalNetwork: async () => "allowed",
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    callbacks[0]?.({ status: "advertising", name: "Integration Mac" });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(createAdvertiser).toHaveBeenCalledOnce();
  });

  it("re-advertises when network addresses change", async () => {
    vi.useFakeTimers();
    let addresses: readonly string[] = ["192.0.2.1"];
    const callbacks: ((state: CompanionDiscoveryState) => void)[] = [];
    const createAdvertiser = vi.fn(() => fakeAdvertiser([], undefined, callbacks));
    const controller = new CompanionLifecycleController({
      createAdvertiser,
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => addresses,
      probeLocalNetwork: async () => "allowed",
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    callbacks[0]?.({ status: "advertising", name: "Integration Mac" });
    addresses = ["198.51.100.2"];
    await vi.advanceTimersByTimeAsync(60_000);

    expect(createAdvertiser).toHaveBeenCalledTimes(2);
  });

  it("increments the Bonjour name after silent publication failures", async () => {
    vi.useFakeTimers();
    const advertisements: CompanionAdvertisementInput[] = [];
    const callbacks: ((state: CompanionDiscoveryState) => void)[] = [];
    const controller = new CompanionLifecycleController({
      createAdvertiser: () => fakeAdvertiser(advertisements, undefined, callbacks),
      createServer: () => fakeServer({ port: 48620 }),
      listNetworkAddresses: () => ["192.0.2.1"],
      probeLocalNetwork: async () => "allowed",
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    callbacks[0]?.({
      status: "failed",
      name: "Integration Mac",
      errorCode: "not_published"
    });
    await vi.advanceTimersByTimeAsync(60_000);
    callbacks[1]?.({
      status: "failed",
      name: "Integration Mac (2)",
      errorCode: "not_published"
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(advertisements.map((advertisement) => advertisement.serverName)).toEqual([
      "Integration Mac",
      "Integration Mac (2)",
      "Integration Mac (3)"
    ]);
  });

  it("clears discovery polling and reports stopped", async () => {
    vi.useFakeTimers();
    const states: CompanionDiscoveryState[] = [];
    const controller = new CompanionLifecycleController({
      ...allowedDiscoveryOptions,
      createAdvertiser: () => fakeAdvertiser([]),
      createServer: () => fakeServer({ port: 48620 }),
      onDiscoveryStateChanged: (state) => states.push(state),
      serverIdentity: () => serverIdentity
    });

    await controller.applySettings(settings({ companionEnabled: true }));
    expect(vi.getTimerCount()).toBe(1);

    await controller.stop();

    expect(vi.getTimerCount()).toBe(0);
    expect(controller.discoveryState).toEqual({ status: "stopped" });
    expect(states.at(-1)).toEqual({ status: "stopped" });
  });

  it("builds the protocol mDNS service config", () => {
    expect(
      companionAdvertisementServiceConfig({
        port: 48621,
        serverId: "server-id",
        serverName: "Integration Mac"
      })
    ).toEqual({
      name: "Integration Mac",
      port: 48621,
      protocol: "tcp",
      txt: {
        id: "server-id",
        port: "48621",
        pv: String(COMPANION_PROTOCOL_VERSION)
      },
      type: "difftray"
    });
  });
});

describe("CompanionWorkspaceChangeBroadcaster", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces workspace change broadcasts per project", async () => {
    vi.useFakeTimers();
    const broadcast = vi.fn();
    const broadcaster = new CompanionWorkspaceChangeBroadcaster({
      broadcast,
      debounceMs: 1_000
    });

    broadcaster.notify("project-1", "filesystem");
    broadcaster.notify("project-1", "filesystem");
    broadcaster.notify("project-2", "filesystem");

    await vi.advanceTimersByTimeAsync(999);
    expect(broadcast).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(broadcast).toHaveBeenCalledTimes(2);
    expect(broadcast).toHaveBeenCalledWith("project-1", "filesystem");
    expect(broadcast).toHaveBeenCalledWith("project-2", "filesystem");
  });

  it("can cancel pending workspace change broadcasts", async () => {
    vi.useFakeTimers();
    const broadcast = vi.fn();
    const broadcaster = new CompanionWorkspaceChangeBroadcaster({
      broadcast,
      debounceMs: 1_000
    });

    broadcaster.notify("project-1", "filesystem");
    broadcaster.dispose();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(broadcast).not.toHaveBeenCalled();
  });
});

const serverIdentity = {
  appVersion: "0.0.0-test",
  serverId: "server-id",
  serverName: "Integration Mac",
  serverPublicKey: "server-public-key"
};

const allowedDiscoveryOptions = {
  listNetworkAddresses: () => ["192.0.2.1"],
  probeLocalNetwork: async () => "allowed" as const
};

function settings(input: Partial<AppSettingsRecord>): AppSettingsRecord {
  return {
    autoCollapseHunksOver: 120,
    companionEnabled: false,
    companionPort: 48620,
    defaultDiffMode: "split",
    hideWhitespaceOnlyChanges: false,
    renderMatchingFiles: false,
    notifyOnDrift: true,
    reviewResetTrigger: "diff_content",
    showGeneratedFiles: false,
    showSinceReview: true,
    themeMode: "system",
    wrapDiffLines: true,
    ...input
  };
}

function fakeServer(
  input: { readonly error?: Error; readonly port?: number } = {}
): CompanionServer & {
  readonly broadcast: ReturnType<typeof vi.fn>;
  readonly revokeDevice: ReturnType<typeof vi.fn>;
  readonly start: ReturnType<typeof vi.fn>;
  readonly stop: ReturnType<typeof vi.fn>;
} {
  return {
    broadcast: vi.fn<(event: CompanionServerEvent) => void>(),
    revokeDevice: vi.fn<(deviceId: string) => void>(),
    start: vi.fn(async (port: number) => {
      if (input.error) {
        throw input.error;
      }

      return { port: input.port ?? port };
    }),
    stop: vi.fn(async () => undefined)
  };
}

function fakeAdvertiser(
  advertisements: CompanionAdvertisementInput[],
  advertisement = { stop: vi.fn() },
  discoveryCallbacks: ((state: CompanionDiscoveryState) => void)[] = []
): CompanionAdvertiser & {
  readonly destroy: ReturnType<typeof vi.fn>;
  readonly publish: ReturnType<typeof vi.fn>;
} {
  return {
    destroy: vi.fn(async () => undefined),
    publish: vi.fn(
      (
        input: CompanionAdvertisementInput,
        onState: (state: CompanionDiscoveryState) => void
      ) => {
        advertisements.push(input);
        discoveryCallbacks.push(onState);

        return advertisement;
      }
    )
  };
}
