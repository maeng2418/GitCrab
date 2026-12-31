// Copy buttons for the install command. If the clipboard is refused, select the text instead.
for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.textContent;
  const code = button.parentElement.querySelector("code");
  let timer;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      button.textContent = button.dataset.copied;
    } catch {
      getSelection().selectAllChildren(code);
      button.textContent = button.dataset.manual;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = label;
    }, 2000);
  });
}

// The language menu closes on Escape and on a click outside it.
const menu = document.querySelector(".lang");
document.addEventListener("click", (event) => {
  if (!menu.contains(event.target)) menu.open = false;
});
menu.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !menu.open) return;
  menu.open = false;
  menu.querySelector("summary").focus();
});
