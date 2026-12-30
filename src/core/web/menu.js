const node = (tag, textContent) => Object.assign(document.createElement(tag), { textContent });
fetch('/api/public').then((r) => r.json()).then(({ name, dishes }) => {
  document.getElementById('name').textContent = name;
  const menu = document.getElementById('menu');
  for (const section of new Set(dishes.map((d) => d.section))) {
    const list = document.createElement('ul');
    for (const d of dishes.filter((x) => x.section === section)) {
      const li = document.createElement('li');
      li.append(node('span', d.name), node('span', (d.price / 100).toLocaleString('en-US') + ' ج'));
      list.append(li);
    }
    menu.append(node('h2', section), list);
  }
});
