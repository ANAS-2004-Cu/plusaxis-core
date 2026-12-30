const $ = (id) => document.getElementById(id);
const span = (textContent) => Object.assign(document.createElement('span'), { textContent });
async function show() {
  const res = await fetch('/summary', { headers: { authorization: 'Bearer ' + sessionStorage.code } });
  if (!res.ok) return ($('note').textContent = 'الكود غلط أو المكان مش متعرّف');
  const { rows, last } = await res.json();
  $('rows').replaceChildren(...rows.map(([a, b]) => { const li = document.createElement('li'); li.append(span(a), span(b)); return li; }));
  $('note').textContent = last ? 'آخر عملية وصلت: ' + new Date(last).toLocaleString('ar-EG') : 'لسه ما وصلش حاجة من المكان';
}
$('f').onsubmit = (e) => { e.preventDefault(); sessionStorage.code = $('t').value; show(); };
if (sessionStorage.code) show();
setInterval(() => sessionStorage.code && show(), 60_000);
