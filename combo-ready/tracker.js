"use strict";

window.ComboReadyTracker = (() => {
  const MAX_TIMER_MS = 3_600_000;
  const MAX_TRACKED = 256;
  const MAX_SAVED = 4096;
  const HIT_SYNC_MS = 1200;
  const EFFECT_SOURCE_WAIT_MS = 220;
  const HIT_FALLBACK_GROUPS = new Set([14080000, 14360000]);
  const SELF_BUFF_SKILLS = new Set([14220000, 14380000]);
  // Cooldowns 0.3.6 groups these two effect IDs under Precision.
  const PRECISION_BUFF = new Set([140900071, 140900171]);
  const buffKey = id => PRECISION_BUFF.has(id) ? 140900071 : id;
  const isId = value => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
  const identity = character => character?.name
    ? JSON.stringify([character.serverId ?? null, character.name]) : null;
  const cooldownKey = (character, slot, group) => `${character}:${slot}:${group}`;
  const skillGroup = skill => ComboReadySkills.groupOf(skill) ?? skill - skill % 10_000;

  function remember(entries, key, value, limit = MAX_TRACKED) {
    entries.delete(key);
    entries.set(key, value);
    if (entries.size > limit) entries.delete(entries.keys().next().value);
  }

  return class ComboReadyTracker {
    static supportsSelfBuff(group) {
      return SELF_BUFF_SKILLS.has(group);
    }

    constructor() {
      this.running = false;
      this.character = null;
      this.effects = new Map();
      this.pendingApplications = new Map();
      this.cooldowns = new Map();
      this.manualTimers = new Map();
      this.savedCooldowns = new Map();
      this.generation = 0;
      this.reset(Date.now());
    }

    reset(at) {
      this.generation += 1;
      this.boundary = at;
      this.clockOffset = null;
      this.defeated = false;
      this.effects.clear();
      this.pendingApplications.clear();
      this.cooldowns.clear();
      this.manualTimers.clear();
    }

    game(running, at) {
      if (running !== this.running) {
        this.running = running;
        this.reset(at);
      }
    }

    bind(character, at) {
      const next = identity(character);
      if (next !== this.character) {
        this.character = next;
        this.reset(at);
      }
    }

    applySettings(settings) {
      const skills = new Map(settings.map(skill => [skill.key, skill]));
      for (const [slot, timer] of this.manualTimers) {
        const skill = skills.get(slot);
        if (timer.group !== skill?.value || skill.manualMs == null) this.manualTimers.delete(slot);
      }
    }

    loadCooldowns(records, now) {
      if (!Array.isArray(records)) return;
      for (const record of records.slice(-MAX_SAVED)) {
        if (!record) continue;
        const { character, slot, group, at, readyAt, source, viaBuff } = record;
        if (typeof character !== "string" || !character || character.length > 256
            || typeof slot !== "string" || !/^(skillA|skillB|condition-[1-9]\d*)$/.test(slot) || !isId(group)
            || !Number.isSafeInteger(at) || at <= 0 || at > now + 5000
            || !Number.isSafeInteger(readyAt) || readyAt < at
            || (source !== "Manual" && source !== "Game")) continue;
        const timer = { character, slot, group, at, readyAt, source };
        if (source === "Manual" && viaBuff === true) timer.viaBuff = true;
        remember(this.savedCooldowns, cooldownKey(character, slot, group), timer, MAX_SAVED);
      }
    }

    recordCooldowns(settings) {
      if (!this.running || !this.character) return false;
      let changed = false;
      for (const { key: slot, value: group } of settings) {
        const cooldown = this.liveCooldown(slot, group);
        if (!cooldown || !Number.isSafeInteger(cooldown.readyAt)) continue;
        const key = cooldownKey(this.character, slot, group);
        const saved = this.savedCooldowns.get(key);
        if (saved && (saved.at > cooldown.at
            || (saved.at === cooldown.at && saved.readyAt === cooldown.readyAt
              && saved.source === cooldown.source && saved.viaBuff === cooldown.viaBuff))) continue;
        remember(this.savedCooldowns, key, { character: this.character, slot, group, ...cooldown }, MAX_SAVED);
        changed = true;
      }
      return changed;
    }

    eventTime(meta, now) {
      const at = meta?.at;
      const who = identity(meta?.character);
      if (!this.running || !this.character || (who && who !== this.character)) return null;
      return Number.isSafeInteger(at) && at >= this.boundary && Math.abs(now - at) <= 5000 ? at : null;
    }

    effect(data, at, added, sourced = false) {
      const { instance, abnormal, length, end } = data ?? {};
      const before = this.effects.get(instance);
      if (!isId(instance) || !isId(abnormal) || before?.at > at
          || (before?.removed && (!added || before.at === at))) return;
      if (!Number.isSafeInteger(length) || length < 0 || length > MAX_TIMER_MS
          || !Number.isSafeInteger(end) || end <= 0) return;
      if (added && length > 0) this.clockOffset = end - length - at;
      if (this.clockOffset === null) return;
      const expires = end - this.clockOffset;
      if (expires - at > MAX_TIMER_MS) return;
      const previousSkill = before?.id === abnormal && !before.removed ? before.skill : null;
      const duplicate = added && before?.id === abnormal && before.end === end && Math.abs(at - before.at) <= 100;
      const skill = sourced
        ? (isId(data.entity) && data.caster === data.entity && isId(data.skill) ? data.skill : null)
        : (!added || duplicate ? previousSkill : null);
      remember(this.effects, instance, { id: abnormal, at, end, expires, removed: false, skill });
      if (added && length > 0 && expires > at) {
        const pending = this.pendingApplications.get(instance);
        const fresh = !before || before.removed || before.id !== abnormal || before.end !== end;
        if (fresh) {
          this.queueApplication(instance, abnormal, end, at, data, sourced);
        } else if (pending?.id === abnormal && pending.end === end && sourced) {
          this.addApplicationSource(pending, data);
        }
      }
      if (skill && expires > at && (sourced || (!added && before && expires - before.expires > 350))) {
        return { id: abnormal, skill };
      }
    }

    queueApplication(instance, id, end, at, data, sourced) {
      const entry = { id, end, at, caster: "unknown", skill: null };
      if (sourced) this.addApplicationSource(entry, data);
      remember(this.pendingApplications, instance, entry);
    }

    addApplicationSource(entry, data) {
      if (isId(data.entity) && isId(data.caster)) entry.caster = data.entity === data.caster ? "self" : "other";
      if (isId(data.skill)) entry.skill = data.skill;
    }

    takeApplications(now) {
      const ready = [];
      for (const [instance, entry] of this.pendingApplications) {
        if (entry.caster === "unknown" && now - entry.at < EFFECT_SOURCE_WAIT_MS) continue;
        this.pendingApplications.delete(instance);
        const effect = this.effects.get(instance);
        if (effect?.id === entry.id && !effect.removed && effect.expires > now) ready.push(entry);
      }
      return ready;
    }

    selfBuff(application, settings) {
      if (application.caster === "other" || this.defeated) return false;
      const group = application.skill ? skillGroup(application.skill) : null;
      let started = false;
      for (const condition of settings) {
        if (!SELF_BUFF_SKILLS.has(condition.value) || !Number.isSafeInteger(condition.manualMs) || condition.manualMs <= 0) continue;
        if (group !== null && group !== condition.value) continue;
        const explicit = condition.trigger === "self-buff";
        const matches = explicit ? condition.effectId === application.id
          : application.caster === "self" && group === condition.value;
        if (!matches || this.remaining(condition, application.at).ms > 0) continue;
        started = this.startTimer(condition, application.at, "buff") || started;
      }
      return started;
    }

    remove(entries, at) {
      for (const { instance } of entries) {
        const effect = this.effects.get(instance);
        if (effect && at >= effect.at) {
          effect.at = at;
          effect.removed = true;
        }
      }
    }

    cooldown(data, at) {
      const started = [];
      for (const { group, ms } of data?.skills ?? []) {
        const previous = this.cooldowns.get(group);
        if (!isId(group) || !Number.isSafeInteger(ms) || ms < 0 || ms > MAX_TIMER_MS
            || previous?.at > at) continue;
        const readyAt = at + ms;
        const newTimer = ms > 0 && (!previous || previous.readyAt <= at || readyAt > previous.readyAt + 300);
        if (newTimer) started.push({ group, ms });
        const startedAt = newTimer ? at : ms > 0 ? previous?.startedAt : null;
        remember(this.cooldowns, group, { at, readyAt, startedAt });
      }
      return started;
    }

    cast(skill, at, settings, released) {
      if (!isId(skill)) return false;
      const group = skillGroup(skill);
      return this.startManual(group, at, settings, released ? "release" : "cast", skill);
    }

    startManual(group, at, settings, source, exact = group) {
      let started = false;
      for (const condition of settings) {
        const { value, manualMs: ms, trigger } = condition;
        if (!isId(value) || (value !== group && value !== exact) || !Number.isSafeInteger(ms) || ms < 0
            || trigger === "self-buff") continue;
        started = this.startTimer(condition, at, source) || started;
      }
      return started;
    }

    startTimer({ key: slot, value, manualMs: ms }, at, source) {
      const actual = this.cooldowns.get(value);
      if (actual?.at > at || (source === "buff" && actual?.at === at)) return false;
      if (source === "hit" && actual?.readyAt > at && at - actual.startedAt <= HIT_SYNC_MS) return false;
      const previous = this.manualTimers.get(slot);
      if (previous?.group === value) {
        const gap = at - previous.at;
        // One skill use may arrive as a cast, a release, an effect, and a hit.
        if (gap <= 0 || (gap <= HIT_SYNC_MS && (source !== previous.source || source === "hit" || source === "buff"))) return false;
      }
      this.manualTimers.set(slot, { group: value, at, readyAt: at + ms, source, previousReport: actual });
      return true;
    }

    ownHit(data, at, settings) {
      const { actor, target, flags, skill } = data ?? {};
      if (!isId(actor) || !isId(target) || actor === target || !isId(skill) || skill % 10 !== 0
          || !Number.isSafeInteger(flags) || ![4, 5, 6, 7].includes(flags & 0x0f)) return false;
      const group = ComboReadySkills.groupOf(skill);
      return HIT_FALLBACK_GROUPS.has(group) && this.startManual(group, at, settings, "hit");
    }

    buffStatuses(now) {
      const statuses = new Map();
      for (const effect of this.effects.values()) {
        const id = buffKey(effect.id);
        if (!statuses.has(id)) statuses.set(id, 0);
        if (!effect.removed) statuses.set(id, Math.max(statuses.get(id), effect.expires - now));
      }
      return statuses;
    }

    conditionStatus(condition, buffs, now) {
      if (!isId(condition.value)) return { ready: false };
      if (condition.kind === "buff") {
        const ms = buffs.get(buffKey(condition.value)) ?? null;
        return { ms, ready: ms > 0 };
      }
      const state = this.remaining(condition, now);
      return { ...state, ready: state.ms === 0 };
    }

    liveCooldown(slot, group) {
      const actual = this.cooldowns.get(group);
      const timer = this.manualTimers.get(slot);
      if (timer?.group === group && !this.hasMatchingReport(actual, timer)) {
        const deadline = { at: timer.at, readyAt: timer.readyAt, source: "Manual" };
        if (timer.source === "buff") deadline.viaBuff = true;
        return deadline;
      }
      return actual ? { at: actual.at, readyAt: actual.readyAt, source: "Game" } : null;
    }

    remaining({ key: slot, value: group, manualMs }, now) {
      const manual = manualMs != null;
      const live = this.liveCooldown(slot, group);
      const knownCharacter = this.running && this.character;
      const saved = knownCharacter ? this.savedCooldowns.get(cooldownKey(this.character, slot, group)) : null;
      const useSaved = saved && (manual || saved.source === "Game") && (!live || saved.at > live.at);
      const entry = useSaved ? saved : live;
      const noCooldown = !entry && ComboReadySkills.byGroup.get(group)?.noCooldown === true;
      const estimated = !!(knownCharacter && manual && isId(group) && !entry && !noCooldown);
      return {
        ms: entry ? Math.max(0, entry.readyAt - now) : noCooldown || estimated ? 0 : null,
        source: entry?.viaBuff ? "Manual · Buff" : entry?.source ?? null,
        noCooldown,
        estimated,
      };
    }

    hasMatchingReport(actual, timer) {
      if (!actual) return false;
      if (actual.at > timer.at || (actual.at === timer.at && actual !== timer.previousReport)) return true;
      // A positive report can arrive just before the cast. A zero already
      // stored when the cast arrived still belongs to the previous use.
      return actual.readyAt > timer.at && (actual.startedAt ?? -Infinity) >= timer.at - 250;
    }
  };
})();
