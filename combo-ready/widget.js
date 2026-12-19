"use strict";

const icon = document.getElementById("gold-flare");
const art = icon.querySelector(".overlay-art");
const countdownText = art.querySelector(".countdown-time");
const countdownValue = art.querySelector("[data-countdown-value]");
let unlocked = false;
let moving = null;
let editing = false;
let animationRun = 0;
let countdownFrame;

function updateDrag() {
  icon.dataset.movable = String(editing || (moving ?? unlocked));
}

function showCountdown(countdown, progress) {
  clearTimeout(countdownFrame);
  countdownFrame = undefined;
  const active = Number.isFinite(countdown?.deadline) && Number.isFinite(countdown.leadMs) && countdown.leadMs > 0;
  icon.dataset.progress = String(Boolean(progress));
  icon.dataset.countdown = String(active);
  countdownText.hidden = !active;
  if (!active) {
    art.style.removeProperty("--countdown-fill");
    art.style.removeProperty("--countdown-opacity");
    return;
  }
  const { deadline, leadMs } = countdown;
  function paint() {
    const remaining = Math.max(0, deadline - Date.now());
    const fraction = 1 - Math.min(1, remaining / leadMs);
    art.style.setProperty("--countdown-fill", `${(fraction * 100).toFixed(2)}%`);
    art.style.setProperty("--countdown-opacity", String(.33 + fraction * .67));
    const value = (Math.ceil(remaining / 100) / 10).toFixed(1);
    if (countdownValue.textContent !== value) countdownValue.textContent = value;
    countdownFrame = remaining > 0 ? setTimeout(paint, 33) : undefined;
  }
  paint();
}

a2.on("locked", locked => { unlocked = !locked; updateDrag(); });
a2.on("widget", mode => {
  if (typeof mode?.moving !== "boolean") return;
  moving = mode.moving;
  icon.dataset.visible = String(mode.visible !== false);
  updateDrag();
  art.dataset.icon = mode.icon ?? "gold-flare";
  if (animationRun !== mode.run && icon.dataset.animation === mode.animation) {
    for (const animation of art.getAnimations({ subtree: true })) {
      animation.currentTime = 0;
      animation.play();
    }
  }
  animationRun = mode.run;
  icon.dataset.animation = mode.animation ?? "off";
  showCountdown(mode.countdown, mode.progress);
});
a2.on("layout", event => {
  editing = event?.editing === true;
  icon.dataset.layoutEditing = String(editing);
  updateDrag();
});
icon.addEventListener("mousedown", event => {
  if (event.button === 0 && (editing || (moving ?? unlocked))) {
    event.preventDefault();
    void a2.widget.drag().catch(() => {});
  }
});
void a2.ready().catch(() => {});
