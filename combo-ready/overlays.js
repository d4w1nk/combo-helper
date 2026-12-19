"use strict";

window.ComboReadyOverlays = class ComboReadyOverlays {
  constructor(onChange, onError) {
    this.onChange = onChange;
    this.onError = onError;
    this.open = new Map();
    this.wanted = new Map();
    this.mover = null;
    this.unlockedFor = undefined;
    this.updating = false;
    this.retryAfter = 0;
  }

  update(entries, mover) {
    // Companion can keep 16 widget windows open per plugin.
    this.wanted = new Map(entries.slice(0, 16).map(entry => [entry.id, entry]));
    this.mover = mover;
    void this.sync();
  }

  canMove(id) {
    return Boolean(id) && this.unlockedFor === id && this.open.has(id);
  }

  needsUpdate() {
    return this.unlockedFor !== this.mover || this.wanted.size !== this.open.size
      || [...this.wanted].some(([id, entry]) => this.open.get(id)?.key !== entry.key);
  }

  async sync() {
    if (this.updating || !this.needsUpdate() || Date.now() < this.retryAfter) return;
    this.updating = true;
    try {
      while (this.needsUpdate()) {
        const wanted = this.wanted;
        const mover = this.mover;
        if (this.unlockedFor !== null && this.unlockedFor !== mover) {
          await a2.widgets.lock(true);
          this.unlockedFor = null;
        }
        for (const [id, current] of this.open) {
          if (wanted.has(id)) continue;
          await a2.widgets.close(id);
          this.open.delete(id);
          await a2.widgets.send(id, {
            ...current, moving: false, animation: "off", visible: false, progress: false, countdown: null,
          }).catch(() => {});
        }
        for (const [id, entry] of wanted) {
          if (!this.open.has(id)) {
            await a2.widgets.open(id, { width: 92, height: 92 });
            this.open.set(id, null);
          }
          if (this.open.get(id)?.key !== entry.key) {
            await a2.widgets.send(id, entry);
            this.open.set(id, entry);
          }
        }
        if (mover !== null && this.unlockedFor !== mover) {
          await a2.widgets.lock(false);
          this.unlockedFor = mover;
        }
        this.onChange();
      }
    } catch {
      this.retryAfter = Date.now() + 1500;
      this.onError();
    } finally {
      this.updating = false;
    }
  }
};
