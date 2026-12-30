const form = document.getElementById('form');
const mail = document.getElementById('mail');
if (CONTACT.whatsapp) {
  form.hidden = false;
  form.onsubmit = (e) => {
    e.preventDefault();
    const { who, product } = Object.fromEntries(new FormData(form));
    window.open(`https://wa.me/${CONTACT.whatsapp}?text=${encodeURIComponent(`أنا ${who}، عاوز أعرف عن: ${product}`)}`, '_blank', 'noopener');
  };
}
if (CONTACT.email) {
  const a = Object.assign(document.createElement('a'), { href: 'mailto:' + CONTACT.email, textContent: CONTACT.email });
  mail.replaceChildren('أو ابعتلنا على ', a);
  mail.hidden = false;
}
document.getElementById('soon').hidden = !!(CONTACT.whatsapp || CONTACT.email);
// The button on a product carries its name into the form.
for (const link of document.querySelectorAll('[data-product]')) {
  link.addEventListener('click', () => (form.elements.product.value = link.dataset.product));
}

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const replay = (el) => { el.classList.remove('in'); void el.offsetWidth; el.classList.add('in'); };

// The opening cycles through the fields until the visitor picks one.
const chips = [...document.querySelectorAll('.chips button')];
const front = document.getElementById('front');
const word = document.getElementById('word');
let shown = 0;
function pick(i, animate = true) {
  shown = i;
  chips.forEach((c, n) => c.setAttribute('aria-pressed', n === i));
  front.src = `img/${chips[i].dataset.key}.jpg`;
  word.textContent = chips[i].dataset.word;
  if (animate) { replay(front); replay(word); }
}
pick(0, false);
let cycle = still ? 0 : setInterval(() => pick((shown + 1) % chips.length), 3200);
chips.forEach((c, i) => c.addEventListener('click', () => { clearInterval(cycle); pick(i); }));

// A small working copy of the games-lounge screen.
const [go, tea, clock, total, said, machine] = ['go', 'tea', 'clock', 'total', 'said', 'machine'].map((id) => document.getElementById(id));
let minutes = 0, extras = 0, timer = 0;
const bill = () => Math.ceil((minutes * 40) / 60) + extras;
function draw() {
  clock.textContent = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  total.textContent = bill();
}
go.addEventListener('click', () => {
  if (timer) {
    clearInterval(timer);
    timer = 0;
    said.textContent = `اتحصّل ${bill()} ج. الجهاز فاضي تاني.`;
    go.textContent = 'ابدأ من جديد';
  } else {
    minutes = extras = 0;
    timer = setInterval(() => { minutes += 1; draw(); }, 1000);
    said.textContent = 'العداد شغال';
    go.textContent = 'إنهاء وتحصيل';
    draw();
  }
  tea.disabled = !timer;
  machine.classList.toggle('on', !!timer);
});
tea.addEventListener('click', () => { extras += 15; said.textContent = `اتضاف شاي. الطلبات ${extras} ج`; draw(); });

// Sections slide in as they are reached.
if (!still && 'IntersectionObserver' in window) {
  const watch = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.replace('wait', 'seen');
    watch.unobserve(e.target);
  }), { threshold: 0.15 });
  document.querySelectorAll('.product .copy, .product figure, .machine, .run dl > div, .services li, .start li').forEach((el) => {
    el.classList.add('wait');
    watch.observe(el);
  });
}
