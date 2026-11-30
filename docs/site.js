const outcomes = {
  passing: { verdict: "✓ Passed", received: "1 item left", filename: "passing" },
  regression: { verdict: "× Failed", received: "2 items left", filename: "regression" },
};

for (const button of document.querySelectorAll("[data-run]")) {
  button.addEventListener("click", () => {
    const result = outcomes[button.dataset.run];
    for (const option of document.querySelectorAll("[data-run]")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    const verdict = document.querySelector("#verdict");
    verdict.textContent = result.verdict;
    verdict.classList.toggle("failed", button.dataset.run === "regression");
    document.querySelector("#actual").textContent = result.received;
    const path = `assets/${result.filename}.png`;
    const capture = document.querySelector("#capture");
    capture.src = `assets/${result.filename}-detail.png`;
    capture.alt = `Todo fixture with Write the release notes and a count of ${result.received}`;
    document.querySelector("#capture-link").href = path;
  });
}

const copy = document.querySelector("#copy");
copy.addEventListener("click", async () => {
  const commands = document.querySelector("#commands");
  try {
    await navigator.clipboard.writeText(commands.textContent);
    copy.textContent = "Copied";
    document.querySelector("#copy-status").textContent = "Commands copied to clipboard.";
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
