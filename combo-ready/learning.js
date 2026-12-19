"use strict";

(() => {
  const WAIT_FOR_ACTION_MS = 20_000;
  const BEFORE_CAST_MS = 250;
  const AFTER_CAST_MS = 2_400;
  const DELIVERY_GRACE_MS = 250;
  const MAX_SAMPLES = 128;
  const COMMON_COOLDOWN_GROUP = 1;
  const isId = value => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
  const family = skill => skill - skill % 10_000;
  const matchesGroup = (skill, group) => group > 1 && (skill === group || family(skill) === group);

  window.ComboReadyLearning = class ComboReadyLearning {
    constructor(start, generation) {
      this.start = start;
      this.generation = generation;
      this.cast = null;
      this.otherCast = false;
      this.samples = [];
    }

    observeCast(skill, at) {
      if (!isId(skill) || at < this.start) return;
      if (!this.cast) {
        if (at > this.start + WAIT_FOR_ACTION_MS) return;
        this.cast = { skill, at };
      } else if (at <= this.cast.at + AFTER_CAST_MS && (skill !== this.cast.skill || Math.abs(at - this.cast.at) > 90)) {
        this.otherCast = true;
      }
    }

    observeEffect(effect, at) {
      if (isId(effect?.id) && isId(effect.skill)) this.add(effect, at);
    }

    observeCooldown(group, at) {
      if (isId(group) && group !== COMMON_COOLDOWN_GROUP) this.add({ group }, at);
    }

    add(sample, at) {
      if (at < this.start || at > this.start + WAIT_FOR_ACTION_MS + AFTER_CAST_MS) return;
      if (this.cast && (at < this.cast.at - BEFORE_CAST_MS || at > this.cast.at + AFTER_CAST_MS)) return;
      this.samples.push({ ...sample, at });
      if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    }

    result(now) {
      if (this.otherCast) return { message: "More than one cast detected. Learn again and use only the intended action." };
      if (!this.cast) {
        return now > this.start + WAIT_FOR_ACTION_MS + DELIVERY_GRACE_MS
          ? { message: "No cast detected. Learn again when the buff is ready." } : null;
      }
      const { skill, at } = this.cast;
      if (now < at + AFTER_CAST_MS + DELIVERY_GRACE_MS) return null;

      const near = this.samples.filter(sample => sample.at >= at - BEFORE_CAST_MS && sample.at <= at + AFTER_CAST_MS);
      const groups = near.filter(sample => matchesGroup(skill, sample.group)).map(sample => sample.group);
      const values = near.filter(sample => isId(sample.id) && (sample.skill === skill
        || groups.some(group => matchesGroup(sample.skill, group)))).map(sample => sample.id);
      const candidates = new Set(values);
      if (candidates.size === 1) return { value: candidates.values().next().value };
      if (candidates.size > 1) {
        return { message: "Several IDs matched. Try again or choose an ID from the list." };
      }
      return { message: "No timed buff matched this cast. Let the buff expire, then try again." };
    }
  };

  window.ComboReadyEffectLearning = class ComboReadyEffectLearning {
    constructor(start, generation, group) {
      this.start = start;
      this.generation = generation;
      this.group = group;
      this.first = null;
      this.candidates = new Map();
    }

    observeApplication({ id, skill, caster, at }) {
      if (at < this.start || at > this.start + WAIT_FOR_ACTION_MS || caster === "other") return;
      if (this.first !== null && at > this.first + AFTER_CAST_MS) return;
      const group = skill && (ComboReadySkills.groupOf(skill) ?? family(skill));
      if (group && group !== this.group) return;
      this.first ??= at;
      const confirmed = caster === "self" && group === this.group;
      const previous = this.candidates.get(id);
      if ((!previous || confirmed) && (this.candidates.size < MAX_SAMPLES || previous)) {
        this.candidates.set(id, { id, confirmed });
      }
    }

    result(now) {
      if (this.first === null) {
        return now > this.start + WAIT_FOR_ACTION_MS + DELIVERY_GRACE_MS
          ? { message: "No matching self buff detected. Try again or enter the Effect ID." } : null;
      }
      if (now < this.first + AFTER_CAST_MS + DELIVERY_GRACE_MS) return null;
      const candidates = [...this.candidates.values()];
      const confirmed = candidates.filter(candidate => candidate.confirmed);
      if (confirmed.length === 1) return { value: confirmed[0].id };
      return { candidates: confirmed.length ? confirmed : candidates };
    }
  };

})();
