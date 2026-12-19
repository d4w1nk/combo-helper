"use strict";

const $ = id => document.getElementById(id);
const tracker = new ComboReadyTracker();
const overlays = new ComboReadyOverlays(updatePositionButtons, () => message("Could not update the overlay. Companion will retry."));
const classes = ["Gladiator", "Templar", "Assassin", "Ranger", "Sorcerer", "Elementalist", "Cleric", "Chanter", "Fighter"];
const sounds = new Set(["chime", "pulse", "tts", "kokoro", "off"]);
const icons = new Set(Array.from($("overlay-icon").options, option => option.value));
const animations = new Set(Array.from($("overlay-animation").options, option => option.value));
const leadTimes = new Set([1, 2, 3, 5, 10]);
const DEFAULT_PHRASE = "Combo ready";
const READY_CONFIRM_MS = 160;
const COOLDOWN_KEY = "cooldown-deadlines";
const COMBOS_KEY = "combos";
const FIRST_ID = "gold-flare";
const timings = new Map();
const drafts = new Map();
const rows = new Map();
const comboRows = new Map();
let combos = [];
let skills = [];
let editor;
let nextCombo = 2;
let nextCondition = 1;
let creating = false;
let deleting = null;
let connected = false;
let saving = false;
let cooldownsDirty = false;
let writingCooldowns = false;
let cooldownRetryAfter = 0;
let moving = null;
let preview;
let run = 0;
let learning;
let learnKey;
let positionWrites = Promise.resolve();
let audioQueue = Promise.resolve();

function message(text) {
  $("message").textContent = text;
}

function validId(id) {
  return Number.isSafeInteger(id) && id > 0 && id <= 0xffffffff;
}

function validManualMs(ms) {
  return Number.isSafeInteger(ms) && ms >= 0;
}

function appearance(value) {
  return {
    sound: sounds.has(value?.sound) ? value.sound : "chime",
    voice: typeof value?.voice === "string" ? value.voice : "",
    phrase: typeof value?.phrase === "string" ? value.phrase.trim().slice(0, 100) || DEFAULT_PHRASE : DEFAULT_PHRASE,
    icon: icons.has(value?.icon) ? value.icon : "gold-flare",
    animation: animations.has(value?.animation) ? value.animation : "ring",
    ...(leadTimes.has(value?.leadSeconds) ? { leadSeconds: value.leadSeconds } : {}),
  };
}

function copyCombo(combo) {
  return { ...combo, conditions: combo.conditions.map(condition => ({ ...condition })) };
}

function makeCondition(key, kind, value = 0, manualMs = null, trigger, effectId) {
  const condition = { key, kind, value: validId(value) ? value : 0, manualMs: kind === "skill" && validManualMs(manualMs) ? manualMs : null };
  if (kind === "skill" && ComboReadyTracker.supportsSelfBuff(value)) {
    if (trigger === "self-buff") condition.trigger = trigger;
    if (validId(effectId)) condition.effectId = effectId;
  }
  return condition;
}

function loadCombos(saved, legacy) {
  const validList = Array.isArray(saved?.list) && saved.list.every(combo =>
    combo && (combo.id === FIRST_ID || /^combo-[1-9]\d{0,14}$/.test(combo.id))
    && typeof combo.name === "string" && combo.name.trim()
    && Array.isArray(combo.conditions) && combo.conditions.every(condition =>
      condition && (condition.kind === "buff" || condition.kind === "skill")
      && typeof condition.key === "string" && /^(buff|skillA|skillB|condition-[1-9]\d{0,14})$/.test(condition.key)));
  if (validList) {
    combos = saved.list.map(combo => ({
      ...appearance(combo),
      id: combo.id,
      name: combo.name,
      enabled: combo.enabled !== false,
      conditions: combo.conditions.map(({ key, kind, value, manualMs, trigger, effectId }) =>
        makeCondition(key, kind, value, manualMs, trigger, effectId)),
    }));
    for (const combo of combos) {
      if (combo.id !== FIRST_ID) nextCombo = Math.max(nextCombo, Number(combo.id.slice(6)) + 1);
      for (const { key } of combo.conditions) {
        if (key.startsWith("condition-")) nextCondition = Math.max(nextCondition, Number(key.slice(10)) + 1);
      }
    }
    if (Number.isSafeInteger(saved.nextCombo)) nextCombo = Math.max(nextCombo, saved.nextCombo);
    if (Number.isSafeInteger(saved.nextCondition)) nextCondition = Math.max(nextCondition, saved.nextCondition);
  } else {
    combos = [{
      ...appearance(legacy),
      id: FIRST_ID,
      name: "Combo 1",
      enabled: true,
      conditions: [
        makeCondition("buff", "buff", legacy?.buff),
        makeCondition("skillA", "skill", legacy?.skillA, legacy?.skillAManualMs),
        makeCondition("skillB", "skill", legacy?.skillB, legacy?.skillBManualMs),
      ],
    }];
  }
  updateSkills();
}

function updateSkills() {
  skills = combos.flatMap(combo => combo.conditions.filter(condition => condition.kind === "skill" && validId(condition.value)));
  tracker.applySettings(skills);
  captureCooldowns();
}

function captureCooldowns() {
  if (tracker.recordCooldowns(skills)) cooldownsDirty = true;
}

async function saveCooldowns(now) {
  if (!connected || !cooldownsDirty || writingCooldowns || now < cooldownRetryAfter) return;
  writingCooldowns = true;
  try {
    while (cooldownsDirty) {
      cooldownsDirty = false;
      await a2.storage.set(COOLDOWN_KEY, [...tracker.savedCooldowns.values()]);
    }
  } catch {
    cooldownsDirty = true;
    cooldownRetryAfter = Date.now() + 2000;
  } finally {
    writingCooldowns = false;
  }
}

function fillVoices(selected) {
  const select = $("voice");
  const voices = ComboReadyAlertAudio.voices().sort((a, b) => a.name.localeCompare(b.name));
  select.replaceChildren(new Option("Windows default", ""), ...voices.map(voice =>
    new Option(`${voice.name} (${voice.lang})`, voice.voiceURI)));
  if (selected && !voices.some(voice => voice.voiceURI === selected)) {
    select.append(new Option(`${selected} (unavailable)`, selected));
  }
  select.value = selected;
}

function renderAppearance() {
  $("speech-options").hidden = editor.sound !== "tts";
  $("kokoro-note").hidden = editor.sound !== "kokoro";
  $("appearance-art").dataset.icon = editor.icon;
  const icon = $("overlay-icon").selectedOptions[0]?.textContent;
  const animation = editor.animation === "off" ? "Static" : $("overlay-animation").selectedOptions[0]?.textContent;
  const sound = editor.sound === "off" ? "Muted" : $("sound").selectedOptions[0]?.textContent;
  const lead = editor.leadSeconds ? `${editor.leadSeconds} s early` : null;
  $("appearance-summary").textContent = [icon, animation, sound, lead].filter(Boolean).join(" · ");
}

function enqueueAlert(settings, stillRelevant) {
  if (settings.sound === "off") return;
  audioQueue = audioQueue.then(async () => {
    if (stillRelevant && !stillRelevant()) return;
    try {
      await ComboReadyAlertAudio.play(settings);
    } catch (error) {
      message(settings.sound === "tts" ? error.message : "Could not play the audio. Try Test alert.");
    }
  });
}

function updatePositionButtons() {
  const canMove = !saving && overlays.canMove(moving);
  for (const control of $("nudge").querySelectorAll("button")) control.disabled = !canMove;
}

function renderPosition() {
  $("position").textContent = moving ? "Lock position" : "Move icon";
  $("position").setAttribute("aria-pressed", String(Boolean(moving)));
  $("position-options").hidden = !moving;
  updatePositionButtons();
}

function nudgeIcon(x, y, step) {
  const id = moving;
  positionWrites = positionWrites.then(async () => {
    if (moving !== id || !overlays.canMove(id)) return;
    const at = await a2.widgets.where(id);
    if (moving !== id) return;
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) throw new Error("Widget position unavailable");
    await a2.widgets.place(id, { x: at.x + x * step, y: at.y + y * step });
  }).catch(() => message("Could not move the icon. Try Move icon again."));
}

function overlayEntry(id, options, animationRun, isMoving, showAnimation = true, deadline = null) {
  const leadMs = (options.leadSeconds ?? 0) * 1000;
  const progress = showAnimation && leadMs > 0;
  const countdown = progress && deadline !== null ? { deadline, leadMs } : null;
  const animation = showAnimation && !countdown ? options.animation : "off";
  return { id, moving: isMoving, icon: options.icon, animation, run: animationRun, progress, countdown,
    key: `${isMoving}|${options.icon}|${animation}|${animationRun}|${progress}|${leadMs}|${countdown?.deadline ?? ""}` };
}

function updateOverlays(entries, now) {
  if (!connected) return;
  if (preview && now >= preview.until) preview = undefined;
  const current = preview;
  const deadline = current && now < current.deadline ? current.deadline : null;
  if (current && deadline === null && !current.alerted) {
    current.alerted = true;
    enqueueAlert(current.options, () => preview === current);
  }
  if (moving) {
    const entry = overlayEntry(moving, current?.options ?? editor, current?.run ?? 0, true, Boolean(current), deadline);
    overlays.update([entry], moving);
    return;
  }
  if (current) {
    entries = entries.filter(entry => entry.id !== current.id);
    entries.unshift(overlayEntry(current.id, current.options, current.run, false, true, deadline));
  }
  overlays.update(entries, null);
}

function seconds(ms) {
  return `${Math.ceil(ms / 1000)} s`;
}

function setReading(node, text, state) {
  if (node.textContent !== text) node.textContent = text;
  if (node.dataset.state !== state) node.dataset.state = state;
}

function sameCondition(condition, saved) {
  return Boolean(saved) && condition.value === saved.value && condition.manualMs === saved.manualMs
    && condition.trigger === saved.trigger && (condition.trigger !== "self-buff" || condition.effectId === saved.effectId);
}

function renderReading(condition, saved, state, node) {
  if (!validId(condition.value)) return setReading(node, condition.kind === "buff" ? "Set Effect ID" : "Select skill", "pending");
  if (!sameCondition(condition, saved)) return setReading(node, "Unsaved", "pending");
  if (condition.kind === "buff") {
    if (state.ready) return setReading(node, `Active · ${seconds(state.ms)}`, "met");
    if (state.ms === 0) return setReading(node, "Inactive", "blocked");
    return setReading(node, "Not detected", "pending");
  }
  if (state.ms === null) return setReading(node, "No timer yet", "pending");
  if (state.estimated) return setReading(node, "Ready · Anggaran", "estimated");
  if (state.ready) return setReading(node, state.noCooldown ? "No cooldown" : "Ready", "met");
  setReading(node, `${seconds(state.ms)} · ${state.source}`, "blocked");
}

function timeToReady(conditions, buffs, now) {
  let longest = 0;
  let shortestBuff = Infinity;
  for (const condition of conditions) {
    const { ms, ready } = tracker.conditionStatus(condition, buffs, now);
    if (condition.kind === "buff") {
      if (!ready) return null;
      shortestBuff = Math.min(shortestBuff, ms);
    } else {
      if (!Number.isFinite(ms)) return null;
      longest = Math.max(longest, ms);
    }
  }
  return longest > 0 && shortestBuff <= longest + READY_CONFIRM_MS ? null : longest;
}

function refresh() {
  const now = Date.now();
  for (const application of tracker.takeApplications(now)) {
    if (tracker.selfBuff(application, skills)) captureCooldowns();
    learning?.observeApplication?.(application);
  }
  void saveCooldowns(now);
  checkLearning(now);
  const saved = combos.find(combo => combo.id === editor?.id);
  const previous = new Map(saved?.conditions.map(condition => [condition.key, condition]));
  const unsaved = !saved || previous.size !== editor.conditions.length
    || editor.conditions.some(condition => !sameCondition(condition, previous.get(condition.key)));
  const buffs = tracker.buffStatuses(now);
  const available = connected && tracker.running && tracker.character && !tracker.defeated;
  const readyEntries = [];
  const countdownEntries = [];
  for (const combo of combos) {
    const state = timings.get(combo.id) ?? { since: null, ready: false, run: 0, deadline: null };
    timings.set(combo.id, state);
    const paused = combo.id === editor?.id && (unsaved || learning);
    const configured = combo.conditions.length > 0 && combo.conditions.every(condition => validId(condition.value));
    const remaining = available && combo.enabled && !paused && configured ? timeToReady(combo.conditions, buffs, now) : null;
    const readyNow = remaining === 0;
    state.since = readyNow ? state.since ?? now : null;
    const wasReady = state.ready;
    state.ready = state.since !== null && now - state.since >= READY_CONFIRM_MS;
    const node = comboRows.get(combo.id)?.querySelector("[data-combo-status]");
    const leadMs = (combo.leadSeconds ?? 0) * 1000;
    if (leadMs && remaining > 0 && remaining <= leadMs) {
      state.deadline = now + remaining;
    } else if (leadMs && readyNow && !state.ready && state.deadline !== null) {
      // Hold the icon through the same ready confirmation used for the alert.
      state.deadline = Math.min(now, state.deadline);
    } else {
      state.deadline = null;
    }
    if (node) {
      const text = !combo.enabled ? "Disabled" : paused ? "Editing" : !configured ? "Setup needed"
        : state.ready ? "Ready" : state.deadline !== null ? "Almost ready" : available ? "Not ready" : "Waiting";
      setReading(node, text, state.ready ? "met" : combo.enabled ? "pending" : "disabled");
    }
    if (!state.ready) {
      if (state.deadline !== null) countdownEntries.push(overlayEntry(combo.id, combo, state.run, false, true, state.deadline));
      continue;
    }
    if (!wasReady) {
      const trigger = ++run;
      state.run = trigger;
      enqueueAlert(combo, () => state.ready && state.run === trigger);
    }
    readyEntries.push(overlayEntry(combo.id, combo, state.run, false));
  }
  updateOverlays([...readyEntries, ...countdownEntries], now);

  if (!editor) {
    $("status").textContent = connected ? "" : "Connecting to Companion…";
    $("status").dataset.ready = "false";
    return;
  }
  let readyCount = 0;
  for (const condition of editor.conditions) {
    const state = tracker.conditionStatus(condition, buffs, now);
    if (state.ready) readyCount++;
    renderReading(condition, previous.get(condition.key), state, rows.get(condition.key).querySelector(".condition-state"));
  }
  const summary = editor.conditions.length ? `${readyCount}/${editor.conditions.length} ready · All required` : "All required";
  if ($("condition-summary").textContent !== summary) $("condition-summary").textContent = summary;
  const ready = timings.get(editor.id)?.ready ?? false;
  let status = "Combo not ready";
  if (!connected) status = "Connecting to Companion…";
  else if (learning) status = "Learning buff";
  else if (!editor.conditions.length || editor.conditions.some(condition => !validId(condition.value))) status = "Setup needed";
  else if (unsaved) status = "Unsaved conditions";
  else if (!saved.enabled) status = "Combo disabled";
  else if (!tracker.running) status = "Waiting for AION 2";
  else if (!tracker.character) status = "Waiting for your character";
  else if (tracker.defeated) status = "Character defeated";
  else if (ready) status = "Combo ready";
  if ($("status").textContent !== status) $("status").textContent = status;
  $("status").dataset.ready = String(ready);
}

function fillBuffChoices() {
  const now = Date.now();
  const buffs = new Map();
  for (const effect of [...tracker.effects.values()].reverse()) {
    if (!buffs.has(effect.id)) buffs.set(effect.id, effect);
  }
  $("seen-buffs").replaceChildren(...[...buffs.values()].slice(0, 24).map(effect =>
    new Option(!effect.removed && effect.expires > now ? "Active now" : "Recently detected", String(effect.id))));
}

function fillSkillCatalog(select) {
  const sections = classes.map(label => Object.assign(document.createElement("optgroup"), { label }));
  const groups = [...ComboReadySkills.byGroup.values()].sort((a, b) => a.name.localeCompare(b.name) || a.group - b.group);
  for (const { group } of groups) {
    sections[Math.floor(group / 1_000_000) - 11].append(new Option(ComboReadySkills.display(group), String(group)));
  }
  select.append(...sections.filter(group => group.childElementCount));
}

function fillDetectedSkills(select, selected = Number(select.value)) {
  select.querySelector("[data-detected]")?.remove();
  const groups = new Set([
    selected,
    ...[...tracker.cooldowns.keys()].reverse()
      .filter(group => group > 1 && !ComboReadySkills.byGroup.has(group)).slice(0, 24),
  ]);
  const extra = document.createElement("optgroup");
  extra.label = "Other cooldown groups";
  extra.dataset.detected = "";
  for (const group of groups) {
    if (group && !ComboReadySkills.byGroup.has(group)) extra.append(new Option(`Group ${group}`, String(group)));
  }
  if (extra.childElementCount) select.append(extra);
  select.value = selected ? String(selected) : "";
}

function showLearning(text) {
  $("learn-status").textContent = text;
  labelRows();
}

function cancelLearning(text = "") {
  learning = undefined;
  learnKey = undefined;
  showLearning(text);
}

function checkLearning(now) {
  if (!learning) return;
  if (tracker.generation !== learning.generation || !tracker.running || !tracker.character || tracker.defeated) {
    cancelLearning("Learning stopped because the character or game state changed.");
    return;
  }
  const result = learning.result(now);
  if (!result) return;
  const condition = editor.conditions.find(entry => entry.key === learnKey);
  const row = rows.get(learnKey);
  if (condition.kind === "skill" && result.candidates) {
    const select = row.querySelector("[data-effect-choices]");
    select.replaceChildren(new Option("Select Effect ID", ""), ...result.candidates.map(candidate =>
      new Option(`${candidate.id} · ${candidate.confirmed ? "Matched skill" : "Source or skill unconfirmed"}`, String(candidate.id))));
    row.querySelector("[data-use-effect]").disabled = true;
    row.querySelector("[data-candidates]").hidden = false;
    cancelLearning("Choose the effect from your cast, then select Use effect.");
  } else if (condition.kind === "skill" && result.value) {
    applyLearnedEffect(condition, row, result.value);
  } else if (result.value) {
    condition.value = result.value;
    row.querySelector("[data-value]").value = String(result.value);
    cancelLearning(`Buff learned · ${result.value}. Save combo to apply.`);
  } else {
    cancelLearning(result.message);
  }
}

function applyLearnedEffect(condition, row, id) {
  condition.effectId = id;
  row.querySelector("[data-effect-id]").value = String(id);
  row.querySelector("[data-candidates]").hidden = true;
  cancelLearning(`Effect learned · ${id}. Save combo to apply.`);
}

function startLearning(key, skillGroup) {
  if (learning && learnKey === key) {
    cancelLearning("Learning canceled.");
    refresh();
    return;
  }
  if (!tracker.running || !tracker.character || tracker.defeated) {
    showLearning("Enter AION 2 and wait for your character before learning.");
    return;
  }
  const now = Date.now();
  learning = skillGroup ? new ComboReadyEffectLearning(now, tracker.generation, skillGroup)
    : new ComboReadyLearning(now, tracker.generation);
  learnKey = key;
  showLearning(skillGroup ? `Use ${ComboReadySkills.display(skillGroup)} once in AION 2.`
    : "Use the selected buff once in AION 2.");
  refresh();
}

function labelRows() {
  const count = { buff: 0, skill: 0 };
  for (const condition of editor.conditions) {
    const row = rows.get(condition.key);
    const buff = condition.kind === "buff";
    const type = buff ? "Buff" : "Skill";
    const label = `${type} ${++count[condition.kind]}`;
    row.querySelector("[data-label]").textContent = type;
    row.querySelector("[data-remove]").setAttribute("aria-label", `Remove ${label}`);
    row.querySelector("[data-value]").setAttribute("aria-label", buff ? `${label} Effect ID` : label);
    if (buff) {
      const button = row.querySelector("[data-learn]");
      const active = learnKey === condition.key;
      button.textContent = active ? "Cancel" : "Learn";
      button.setAttribute("aria-label", active ? `Cancel learning ${label}` : `Learn ${label}`);
    } else {
      row.querySelector("[data-manual]").setAttribute("aria-label", `${label} Manual CD`);
      const name = ComboReadySkills.display(condition.value);
      const button = row.querySelector("[data-learn-effect]");
      const active = learnKey === condition.key;
      button.textContent = active ? "Cancel" : "Learn effect";
      button.setAttribute("aria-label", active ? `Cancel learning effect for ${name}` : `Learn effect for ${name}`);
      row.querySelector("[data-trigger]").setAttribute("aria-label", `${label} cooldown trigger`);
      row.querySelector("[data-effect-id]").setAttribute("aria-label", `${label} self buff Effect ID`);
    }
  }
  $("no-conditions").hidden = editor.conditions.length > 0;
}

function attachSelfBuffOptions(row, condition, skillSelect) {
  const options = $("self-buff-options").content.firstElementChild.cloneNode(true);
  row.append(options);
  const trigger = options.querySelector("[data-trigger]");
  const effectLink = options.querySelector("[data-effect-link]");
  const effect = options.querySelector("[data-effect-id]");
  const choices = options.querySelector("[data-effect-choices]");
  const candidates = options.querySelector("[data-candidates]");
  const useEffect = options.querySelector("[data-use-effect]");
  const learn = options.querySelector("[data-learn-effect]");
  function update() {
    const supports = ComboReadyTracker.supportsSelfBuff(condition.value);
    options.hidden = !supports;
    trigger.disabled = !supports;
    trigger.value = condition.trigger ?? "auto";
    effectLink.hidden = condition.trigger !== "self-buff";
    effect.disabled = effectLink.hidden || !supports;
    effect.value = condition.effectId ?? "";
    options.querySelector("[data-trigger-summary]").textContent = effectLink.hidden ? "Auto" : "Self buff";
    candidates.hidden = true;
  }
  let selected = condition.value;
  skillSelect.addEventListener("input", () => {
    if (selected === condition.value) return;
    selected = condition.value;
    if (learnKey === condition.key) cancelLearning();
    delete condition.trigger;
    delete condition.effectId;
    options.open = false;
    update();
    labelRows();
    refresh();
  });
  trigger.addEventListener("change", () => {
    if (learnKey === condition.key) cancelLearning();
    if (trigger.value === "self-buff") condition.trigger = trigger.value;
    else delete condition.trigger;
    update();
    refresh();
  });
  effect.addEventListener("input", () => {
    if (learnKey === condition.key) cancelLearning();
    candidates.hidden = true;
    if (effect.value) condition.effectId = Number(effect.value);
    else delete condition.effectId;
    refresh();
  });
  learn.addEventListener("click", () => {
    candidates.hidden = true;
    startLearning(condition.key, condition.value);
  });
  choices.addEventListener("change", () => { useEffect.disabled = !validId(Number(choices.value)); });
  useEffect.addEventListener("click", () => {
    const id = Number(choices.value);
    if (!validId(id)) return;
    applyLearnedEffect(condition, row, id);
    effect.focus();
    refresh();
  });
  update();
}

function makeRow(condition) {
  const row = $("condition-template").content.firstElementChild.cloneNode(true);
  row.dataset.kind = condition.kind;
  row.querySelector(".condition-inputs").append($(condition.kind + "-input").content.cloneNode(true));
  rows.set(condition.key, row);
  const input = row.querySelector("[data-value]");
  input.addEventListener("input", () => { condition.value = Number(input.value); refresh(); });
  if (condition.kind === "buff") {
    input.value = condition.value || "";
    input.addEventListener("focus", fillBuffChoices);
    row.querySelector("[data-learn]").addEventListener("click", () => startLearning(condition.key));
  } else {
    fillSkillCatalog(input);
    fillDetectedSkills(input, condition.value);
    input.addEventListener("focus", () => fillDetectedSkills(input));
    const manual = row.querySelector("[data-manual]");
    manual.value = condition.manualMs === null ? "" : String(condition.manualMs / 1000);
    manual.addEventListener("input", () => {
      condition.manualMs = !manual.validity.valid ? NaN : manual.value === "" ? null : Math.round(manual.valueAsNumber * 1000);
      refresh();
    });
    attachSelfBuffOptions(row, condition, input);
  }
  row.querySelector("[data-remove]").addEventListener("click", () => {
    const nearest = row.nextElementSibling ?? row.previousElementSibling;
    editor.conditions = editor.conditions.filter(entry => entry.key !== condition.key);
    rows.delete(condition.key);
    row.remove();
    if (learnKey === condition.key) cancelLearning();
    else labelRows();
    (nearest?.querySelector("[data-remove]") ?? document.querySelector(`[data-add="${condition.kind}"]`)).focus();
    refresh();
  });
  return row;
}

function updateControls() {
  const lockList = !connected || saving || creating;
  for (const [id, row] of comboRows) {
    row.querySelector(".combo-open").disabled = lockList;
    row.querySelector("[data-delete]").disabled = lockList;
    for (const button of row.querySelectorAll(".delete-confirmation button")) button.disabled = lockList;
  }
  $("create-combo").disabled = !connected || saving || creating;
  $("save").disabled = !connected || saving || !editor;
  $("position").disabled = !connected || saving || creating || !editor;
  $("test").disabled = !connected || saving || !editor;
  $("settings").inert = !connected || saving;
  updatePositionButtons();
}

function renderComboList() {
  const entries = creating ? [...combos, { ...editor, name: "New combo" }] : combos;
  comboRows.clear();
  $("combo-list").replaceChildren(...entries.map(combo => {
    const row = $("combo-template").content.firstElementChild.cloneNode(true);
    const selected = combo.id === editor?.id;
    const isDraft = selected && creating;
    const open = row.querySelector(".combo-open");
    const remove = row.querySelector("[data-delete]");
    row.dataset.comboId = combo.id;
    row.dataset.selected = String(selected);
    open.dataset.draft = String(isDraft);
    open.setAttribute("aria-pressed", String(selected));
    row.querySelector(".overlay-art").dataset.icon = combo.icon;
    row.querySelector("[data-combo-name]").textContent = combo.name;
    const reading = row.querySelector("[data-combo-status]");
    setReading(reading, isDraft ? "Draft" : "", "pending");
    remove.hidden = isDraft;
    remove.setAttribute("aria-label", `Delete ${combo.name}`);
    remove.setAttribute("aria-expanded", String(combo.id === deleting));
    if (combo.id === deleting) {
      const confirmation = $("delete-template").content.cloneNode(true);
      confirmation.querySelector("[data-delete-label]").textContent = `Delete “${combo.name}”?`;
      row.append(confirmation);
    }
    comboRows.set(combo.id, row);
    return row;
  }));
  $("no-combos").hidden = entries.length > 0;
  updateControls();
}

function showName(show) {
  $("name-row").hidden = !show;
  $("rename-combo").setAttribute("aria-expanded", String(show));
}

function renderEditor() {
  renderComboList();
  $("settings").hidden = !editor;
  $("save").hidden = !editor;
  if (!editor) {
    rows.clear();
    $("conditions").replaceChildren();
    refresh();
    return;
  }
  $("editor-title").textContent = creating ? "New combo" : editor.name;
  $("rename-combo").hidden = creating;
  showName(creating);
  $("cancel-combo").hidden = !creating;
  $("combo-name").value = editor.name;
  $("combo-name").setCustomValidity("");
  $("combo-enabled").checked = editor.enabled;
  $("overlay-icon").value = editor.icon;
  $("overlay-animation").value = editor.animation;
  $("overlay-lead").value = String(editor.leadSeconds ?? 0);
  $("sound").value = editor.sound;
  $("phrase").value = editor.phrase;
  fillVoices(editor.voice);
  renderAppearance();
  rows.clear();
  $("conditions").replaceChildren(...editor.conditions.map(makeRow));
  labelRows();
  updateControls();
  renderPosition();
  refresh();
}

function openEditor(combo, isNew = false) {
  if (editor && !creating && combos.some(item => item.id === editor.id)) drafts.set(editor.id, editor);
  moving = null;
  preview = undefined;
  deleting = null;
  creating = isNew;
  editor = combo && (drafts.get(combo.id) ?? copyCombo(combo));
  learning = undefined;
  learnKey = undefined;
  $("learn-status").textContent = "";
  message("");
  renderEditor();
}

function receive(name, handler, trackCooldown = false) {
  a2.on("decoded:combo-" + name, (data, meta) => {
    const at = tracker.eventTime(meta, Date.now());
    if (at === null || handler(data, at) === false) return;
    if (trackCooldown) captureCooldowns();
    refresh();
  });
}

receive("effect-added", (data, at) => tracker.effect(data, at, true));
receive("effect-added-sourced", (data, at) => {
  const effect = tracker.effect(data, at, true, true);
  learning?.observeEffect?.(effect, at);
});
receive("effect-changed", (data, at) => {
  const effect = tracker.effect(data, at, false);
  learning?.observeEffect?.(effect, at);
});
receive("effect-removed-first", (data, at) => {
  if (data?.count > 0) tracker.remove([data], at);
});
for (const [event, sourced] of [["effect-removed", false], ["effect-removed-sourced", true]]) {
  receive(event, (data, at) => {
    if (data?.entries?.length && data.entries.every(entry => ((entry.kind & 7) === 7) === sourced)) tracker.remove(data.entries, at);
  });
}
function receiveCast(data, at, released = false) {
  const started = tracker.cast(data?.skill, at, skills, released);
  if (!(learning instanceof ComboReadyLearning) || (released && learning.cast?.skill === data?.skill)) return started;
  const wasWaiting = !learning.cast;
  learning.observeCast(data?.skill, at);
  if (wasWaiting && learning.cast) showLearning("Cast detected. Matching the buff…");
}
receive("skill-used", receiveCast, true);
receive("skill-released", (data, at) => receiveCast(data, at, true), true);
receive("own-hit", (data, at) => tracker.ownHit(data, at, skills), true);
receive("cooldown", (data, at) => {
  for (const { group } of tracker.cooldown(data, at)) learning?.observeCooldown?.(group, at);
}, true);
receive("map-loaded", (data, at) => {
  if (validId(data?.map)) tracker.reset(at);
});
a2.on("game", data => {
  if (typeof data?.running === "boolean") tracker.game(data.running, Date.now());
  refresh();
});
a2.on("character", character => {
  tracker.bind(character, Date.now());
  refresh();
});
a2.on("hp", data => {
  if (tracker.running && tracker.character && Number.isFinite(data?.hp)) tracker.defeated = data.hp === 0;
  refresh();
});
a2.on("second", refresh);

$("save").addEventListener("click", async () => {
  if (!connected || saving || !editor) return;
  if (!$("settings").reportValidity()) return;
  const name = editor.name.trim();
  if (!name) {
    $("combo-name").setCustomValidity("Enter a combo name.");
    $("combo-name").reportValidity();
    return;
  }
  for (const condition of editor.conditions) {
    if (condition.value !== 0 && !validId(condition.value)) return message("Enter a valid numeric effect ID.");
    if (condition.manualMs !== null && !validManualMs(condition.manualMs)) return message("Enter a valid cooldown in seconds.");
    if (condition.trigger === "self-buff") {
      const name = ComboReadySkills.display(condition.value);
      if (!(condition.manualMs > 0)) return message(`Set Manual CD for ${name}.`);
      if (!validId(condition.effectId)) return message(`Learn or enter a valid Effect ID for ${name}.`);
    }
  }

  const wasCreating = creating;
  const combo = copyCombo({ ...editor, ...appearance(editor), name });
  const list = wasCreating ? [...combos, combo] : combos.map(current => current.id === combo.id ? combo : current);
  const followingCombo = nextCombo + Number(wasCreating);
  saving = true;
  updateControls();
  try {
    await a2.storage.set(COMBOS_KEY, { list, selected: combo.id, nextCombo: followingCombo, nextCondition });
    combos = list;
    nextCombo = followingCombo;
    creating = false;
    deleting = null;
    editor = copyCombo(combo);
    drafts.delete(combo.id);
    updateSkills();
    if (!learning) $("learn-status").textContent = "";
    renderEditor();
    message(wasCreating ? "Combo created." : "Saved.");
  } catch {
    message("Could not save the combo. Try again.");
  } finally {
    saving = false;
    updateControls();
  }
});
$("settings").addEventListener("keydown", event => {
  if (event.key === "Enter" && event.target.matches('input:not([type="checkbox"])')) {
    event.preventDefault();
    $("save").click();
  }
});

async function deleteCombo(combo) {
  const index = combos.indexOf(combo);
  const list = combos.filter(item => item !== combo);
  const deletingSelected = editor?.id === combo.id;
  const replacement = list[Math.min(index, list.length - 1)];
  const selected = deletingSelected ? replacement?.id ?? null : editor?.id ?? null;
  saving = true;
  updateControls();
  try {
    await a2.storage.set(COMBOS_KEY, { list, selected, nextCombo, nextCondition });
    combos = list;
    const state = timings.get(combo.id);
    if (state) state.ready = false;
    timings.delete(combo.id);
    drafts.delete(combo.id);
    deleting = null;
    updateSkills();
    if (deletingSelected) {
      openEditor(replacement);
    } else {
      renderComboList();
      refresh();
    }
    message(`Deleted “${combo.name}”.`);
  } catch {
    message("Could not delete the combo. Try again.");
  } finally {
    saving = false;
    updateControls();
    const focus = deleting
      ? comboRows.get(combo.id)?.querySelector("[data-confirm-delete]")
      : comboRows.get(selected)?.querySelector(".combo-open");
    (focus ?? $("create-combo")).focus();
  }
}

$("combo-list").addEventListener("click", event => {
  if (!connected || saving || creating) return;
  const row = event.target.closest("[data-combo-id]");
  const combo = combos.find(item => item.id === row?.dataset.comboId);
  if (!combo) return;
  if (event.target.closest("[data-delete]")) {
    deleting = combo.id;
    renderComboList();
    refresh();
    comboRows.get(combo.id).querySelector("[data-keep]").focus();
  } else if (event.target.closest("[data-keep]")) {
    deleting = null;
    renderComboList();
    refresh();
    comboRows.get(combo.id).querySelector("[data-delete]").focus();
  } else if (event.target.closest("[data-confirm-delete]") && deleting === combo.id) {
    void deleteCombo(combo);
  } else if (event.target.closest(".combo-open")) {
    if (editor?.id !== combo.id) {
      openEditor(combo);
    } else if (deleting) {
      deleting = null;
      renderComboList();
      refresh();
    }
    comboRows.get(combo.id).querySelector(".combo-open").focus();
  }
});
$("rename-combo").addEventListener("click", () => {
  const show = $("name-row").hidden;
  showName(show);
  if (show) $("combo-name").focus();
});
$("create-combo").addEventListener("click", () => {
  $("cancel-combo").dataset.returnTo = editor?.id ?? "";
  openEditor({ ...appearance(), id: `combo-${nextCombo}`, name: "", enabled: true, conditions: [] }, true);
  $("combo-name").focus();
});
$("cancel-combo").addEventListener("click", () => {
  openEditor(combos.find(combo => combo.id === $("cancel-combo").dataset.returnTo) ?? combos[0]);
  $("create-combo").focus();
});
for (const control of document.querySelectorAll("[data-add]")) {
  control.addEventListener("click", () => {
    const kind = control.dataset.add;
    const firstSkill = kind === "buff" ? editor.conditions.findIndex(condition => condition.kind === "skill") : -1;
    const condition = makeCondition(`condition-${nextCondition++}`, kind);
    const row = makeRow(condition);
    const parent = $("conditions");
    if (firstSkill === -1) {
      editor.conditions.push(condition);
      parent.append(row);
    } else {
      parent.insertBefore(row, parent.children[firstSkill]);
      editor.conditions.splice(firstSkill, 0, condition);
    }
    labelRows();
    row.querySelector("[data-value]").focus();
    refresh();
  });
}
$("combo-name").addEventListener("input", event => {
  editor.name = event.target.value;
  event.target.setCustomValidity("");
});
$("combo-enabled").addEventListener("change", event => { editor.enabled = event.target.checked; });
for (const [id, key] of [["overlay-icon", "icon"], ["overlay-animation", "animation"], ["sound", "sound"], ["voice", "voice"], ["phrase", "phrase"]]) {
  $(id).addEventListener("input", event => {
    editor[key] = event.target.value;
    renderAppearance();
    refresh();
  });
}
$("overlay-lead").addEventListener("change", event => {
  const lead = Number(event.target.value);
  if (leadTimes.has(lead)) editor.leadSeconds = lead;
  else delete editor.leadSeconds;
  renderAppearance();
});
window.speechSynthesis?.addEventListener("voiceschanged", () => { if (editor) fillVoices(editor.voice); });

$("position").addEventListener("click", () => {
  moving = moving ? null : editor.id;
  preview = undefined;
  renderPosition();
  refresh();
});
for (const control of $("nudge").querySelectorAll("button")) {
  control.addEventListener("click", event => {
    nudgeIcon(Number(control.dataset.x), Number(control.dataset.y), event.shiftKey ? 64 : 16);
  });
}
$("test").addEventListener("click", () => {
  message("");
  const options = appearance(editor);
  const deadline = Date.now() + (options.leadSeconds ?? 0) * 1000;
  preview = { id: editor.id, options, deadline, until: deadline + 2400, run: ++run, alerted: false };
  refresh();
});

async function start() {
  const [saved, legacy, cooldowns] = await Promise.all([
    a2.storage.get(COMBOS_KEY).catch(() => null),
    a2.storage.get("settings").catch(() => null),
    a2.storage.get(COOLDOWN_KEY).catch(() => null),
  ]);
  tracker.loadCooldowns(cooldowns, Date.now());
  loadCombos(saved, legacy);
  openEditor(combos.find(combo => combo.id === saved?.selected) ?? combos[0]);
  await a2.ready();
  connected = true;
  updateControls();
  setInterval(refresh, 200);
  refresh();
}

void start().catch(() => { $("status").textContent = "Could not connect to Companion."; });
