(function (globalScope) {
  // Codex共通基盤と整合しやすい軽量イベントバス（UI Intent / State Notification 契約）
  function createEventBus() {
    const listeners = new Map();
    const history = [];

    return {
      on(eventName, handler) {
        if (!listeners.has(eventName)) {
          listeners.set(eventName, new Set());
        }
        listeners.get(eventName).add(handler);
        return () => this.off(eventName, handler);
      },
      off(eventName, handler) {
        const set = listeners.get(eventName);
        if (set) set.delete(handler);
      },
      emit(eventName, payload) {
        const entry = { eventName, payload: payload || {}, timestamp: Date.now() };
        history.push(entry);
        if (history.length > 100) history.shift();

        const set = listeners.get(eventName);
        if (set) {
          for (const fn of set) fn(entry.payload, entry);
        }
        const wildcard = listeners.get("*");
        if (wildcard) {
          for (const fn of wildcard) fn(entry);
        }
      },
      getHistory() {
        return history.slice();
      }
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createEventBus };
  }
  if (globalScope) {
    globalScope.ITCS = globalScope.ITCS || {};
    globalScope.ITCS.createEventBus = createEventBus;
  }
})(typeof window !== "undefined" ? window : globalThis);
