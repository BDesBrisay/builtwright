const demo = document.querySelector(".demo");
const replay = demo.querySelector(".replay");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let timer;

function showStep(step) {
  const passed = demo.dataset.state === "passing";
  const hasTodo = step === "added" || step === "checked";
  demo.dataset.step = step;
  document.querySelector("#counter").textContent = hasTodo
    ? passed
      ? "1 item left"
      : "2 items left"
    : "0 items left";
  const verdict = document.querySelector("#verdict");
  const comparison = document.querySelector("#comparison");
  verdict.textContent = "Proofwright";
  comparison.textContent = step === "typing" ? "Adding one todo…" : "Opening list…";
  if (step === "added") comparison.textContent = "Checking count…";
  if (step === "checked") {
    verdict.textContent = passed ? "✓ Check passed" : "× Check failed";
    comparison.textContent = passed ? "Expected 1 · Got 1" : "Expected 1 · Got 2";
    document.querySelector("#demo-status").textContent = passed
      ? "Check passed. After one todo was added, the counter showed one item left."
      : "Check failed. After one todo was added, the counter showed two items left.";
  }
}

function playFlow() {
  clearTimeout(timer);
  document.querySelector("#demo-status").textContent = "";
  const steps = ["open", "typing", "added", "checked"];
  const durations = [650, 1100, 1150];
  function advance(index) {
    showStep(steps[index]);
    if (index < durations.length) timer = setTimeout(() => advance(index + 1), durations[index]);
  }
  advance(0);
}

// Start the first replay when the illustration enters view, including on phones.
const observer = new IntersectionObserver(
  ([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    if (!reducedMotion.matches) playFlow();
  },
  { threshold: 0.45 },
);
observer.observe(demo);
replay.hidden = false;
replay.addEventListener("click", () => {
  observer.disconnect();
  playFlow();
});
for (const button of demo.querySelectorAll("[data-run]")) {
  button.addEventListener("click", () => {
    observer.disconnect();
    demo.dataset.state = button.dataset.run;
    for (const option of demo.querySelectorAll("[data-run]")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    document.querySelector("#capture-link").href = `assets/${button.dataset.run}.png`;
    playFlow();
  });
}
reducedMotion.addEventListener("change", () => {
  if (!reducedMotion.matches) return;
  clearTimeout(timer);
  showStep("checked");
});

const dialog = document.querySelector("dialog");
const copy = document.querySelector("#copy");
function openInstall() {
  copy.textContent = "Copy commands";
  document.querySelector("#copy-status").textContent = "";
  dialog.showModal();
}
for (const link of document.querySelectorAll("[data-install]")) {
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openInstall();
  });
}
if (location.hash === "#install") openInstall();
copy.addEventListener("click", async () => {
  const commands = document.querySelector("#commands");
  try {
    await navigator.clipboard.writeText(commands.textContent);
    copy.textContent = "Copied";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(commands);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.querySelector("#copy-status").textContent =
      "Commands selected. Use your browser’s copy command.";
  }
});
