"use strict";

const { describe, expect, it, mock } = require("bun:test");

const invocations = [];
const added = [];
const removed = [];
let exposed = null;
let nextInvokeResult = 0;

const ipcRenderer = {
  invoke: (channel) => {
    invocations.push(channel);
    return Promise.resolve(nextInvokeResult);
  },
  on: (channel, listener) => {
    added.push({ channel, listener });
  },
  removeListener: (channel, listener) => {
    removed.push({ channel, listener });
  },
};

const contextBridge = {
  exposeInMainWorld: (name, api) => {
    exposed = { name, api };
  },
};

mock.module("electron", () => ({ contextBridge, ipcRenderer }));

require("../preload.js");

describe("electron preload bridge", () => {
  it("exposes window controls wired to ipcRenderer", async () => {
    expect(exposed?.name).toBe("nyawit");
    const api = exposed?.api;
    expect(api.platform).toBe(process.platform);

    nextInvokeResult = true;
    await api.minimize();
    await api.toggleMaximize();
    await api.close();
    expect(await api.isMaximized()).toBe(true);

    expect(invocations).toEqual([
      "window:minimize",
      "window:toggle-maximize",
      "window:close",
      "window:is-maximized",
    ]);
  });

  it("subscribes and unsubscribes maximize change listeners", () => {
    const api = exposed?.api;
    const values = [];
    const dispose = api.onMaximizedChange((value) => values.push(value));

    expect(added).toHaveLength(1);
    expect(added[0]?.channel).toBe("window:maximized-changed");
    const listener = added[0]?.listener;
    listener({}, 1);
    listener({}, 0);
    listener({}, true);
    expect(values).toEqual([true, false, true]);

    dispose();
    expect(removed).toEqual([
      { channel: "window:maximized-changed", listener },
    ]);
  });
});
