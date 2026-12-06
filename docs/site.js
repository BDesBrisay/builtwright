const command = document.querySelector("#install-command");
const copy = document.querySelector("#copy-command");
const status = document.querySelector("#copy-status");
let resetCopy;
let copying = false;

copy.hidden = false;
copy.addEventListener("click", async () => {
  if (copying) return;
  copying = true;
  clearTimeout(resetCopy);
  status.textContent = "";
  status.classList.add("sr");
  try {
    await navigator.clipboard.writeText(command.textContent.trim());
    copy.textContent = "Copied";
    copy.classList.add("is-copied");
    status.textContent = "Install command copied.";
    resetCopy = setTimeout(() => {
      copy.textContent = "Copy";
      copy.classList.remove("is-copied");
    }, 2000);
  } catch {
    copy.textContent = "Copy";
    copy.classList.remove("is-copied");
    const selection = window.getSelection();
    status.classList.remove("sr");
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(command);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = "Command selected. Press your copy shortcut.";
    } else {
      status.textContent = "Select the install command to copy it.";
    }
  } finally {
    copying = false;
  }
});

const example = document.querySelector(".example");
if (
  "IntersectionObserver" in window &&
  window.matchMedia("(prefers-reduced-motion: no-preference)").matches
) {
  const visibleRatio = 0.67;
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.intersectionRatio < visibleRatio) return;
      example.dataset.trace = "";
      observer.disconnect();
    },
    { threshold: visibleRatio },
  );
  observer.observe(example);
}
