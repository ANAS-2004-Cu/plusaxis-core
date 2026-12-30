// The public page: a restaurant menu or a clinic waiting screen.
const node = (tag, textContent) => Object.assign(document.createElement(tag), { textContent });
const line = (a, b) => { const li = document.createElement('li'); li.append(node('span', a), node('span', b)); return li; };
const list = (items) => { const ul = document.createElement('ul'); ul.append(...items); return ul; };
async function show() {
  const { name, dishes, screen } = await (await fetch('/api/public')).json();
  document.getElementById('name').textContent = name;
  const menu = document.getElementById('menu');
  if (screen) menu.replaceChildren(list(screen.map(([a, b]) => line(a, b))));
  else menu.replaceChildren(...[...new Set(dishes.map((d) => d.section))].flatMap((section) =>
    [node('h2', section), list(dishes.filter((d) => d.section === section).map((d) => line(d.name, (d.price / 100).toLocaleString('en-US') + ' ج')))]));
}
show();
setInterval(show, 10_000);
