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
