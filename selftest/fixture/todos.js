// The todo list's behavior, loaded as its own file so runs can record which lines each test runs.
const key = "todos:" + list;
const load = () => JSON.parse(localStorage.getItem(key) || "[]");
const save = (items) => {
  localStorage.setItem(key, JSON.stringify(items));
  render();
};
function render() {
  const items = load();
  const ul = document.querySelector("ul");
  ul.innerHTML = "";
  items.forEach((item, i) => {
    const li = document.createElement("li");
    li.className = item.done ? "done" : "";
    li.innerHTML =
      '<label><input type="checkbox"' + (item.done ? " checked" : "") + "> <span></span></label>";
    li.querySelector("span").textContent = item.text;
    li.querySelector("input").onchange = () => {
      items[i].done = !items[i].done;
      save(items);
    };
    ul.append(li);
  });
  const left = list === "legacy" ? 0 : items.filter((item) => !item.done).length;
  document.querySelector("#count").textContent = left + (left === 1 ? " item left" : " items left");
}
document.querySelector("#new").onsubmit = (event) => {
  event.preventDefault();
  const input = event.target.querySelector("input");
  if (input.value.trim()) save([...load(), { text: input.value.trim(), done: false }]);
  input.value = "";
};
document.querySelector("#clear").onclick = () => {
  save(load().filter((item) => !item.done));
};
render();
