const demo = document.querySelector(".demo");
for (const button of demo.querySelectorAll("[data-run]")) {
  button.addEventListener("click", () => {
    const state = button.dataset.run;
    const passed = state === "passing";
    demo.dataset.state = state;
    for (const option of demo.querySelectorAll("[data-run]")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    document.querySelector("#counter").textContent = passed ? "1 item left" : "2 items left";
    document.querySelector("#verdict").textContent = passed ? "✓ Passed" : "× Failed";
    document.querySelector("#comparison").textContent = passed ? "Expected 1 · Got 1" : "Expected 1 · Got 2";
    document.querySelector("#capture-link").href = `assets/${state}.png`;
  });
}

const dialog = document.querySelector("dialog");
const copy = document.querySelector("#copy");
function openInstall() {
  copy.textContent = "Copy commands";
  document.querySelector("#copy-status").textContent = "";
  dialog.showModal();
}
document.querySelector("#install").addEventListener("click", (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openInstall();
});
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
