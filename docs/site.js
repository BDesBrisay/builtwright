const command = document.querySelector("#install-command");
const copy = document.querySelector("#copy-command");
const status = document.querySelector("#copy-status");

copy.hidden = false;
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(command.textContent.trim());
    copy.textContent = "Copied";
    status.textContent = "Install command copied.";
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(command);
    selection.removeAllRanges();
    selection.addRange(range);
    status.classList.remove("sr");
    status.textContent = "Command selected. Press your copy shortcut.";
  }
});
