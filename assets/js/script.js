// Mobile nav toggle
const navToggle = document.getElementById('navToggle');
const navMenu = document.getElementById('navMenu');
if (navToggle && navMenu) {
  navToggle.addEventListener('click', () => {
    const isOpen = navMenu.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(isOpen));
  });
}

// Smooth scroll
document.querySelectorAll('a[href^="#"]').forEach(link => {
  link.addEventListener('click', e => {
    const id = link.getAttribute('href');
    if (!id || id === '#') return;
    const target = document.querySelector(id);
    if (target) {
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      navMenu?.classList.remove('open');
      navToggle?.setAttribute('aria-expanded', 'false');
    }
  });
});

// Demo: fake OCR by extracting basic text via canvas OCR placeholder
const fileInput = document.getElementById('fileInput');
const demoText = document.getElementById('demoText');
if (fileInput && demoText) {
  const readAsTextFallback = async (file) => {
    if (file.type === 'application/pdf') {
      demoText.textContent = 'PDF yüklendi. Demo OCR bu formatı burada işlemiyor. API ile deneyin.';
      return;
    }
    try {
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onerror = rej; r.onload = () => res(r.result); r.readAsDataURL(file);
      });
      demoText.textContent = 'Görsel yüklendi. Örnek demo metni: "NeuroSync OCR — hızlı ve doğru."\n\nGerçek çıkarım için arka uç API’sine bağlanın.';
    } catch (err) {
      demoText.textContent = 'Dosya okunamadı. Lütfen başka bir dosya deneyin.';
    }
  };

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    demoText.textContent = 'İşleniyor…';
    await readAsTextFallback(file);
  });

  const uploader = document.getElementById('uploader');
  if (uploader) {
    ['dragenter','dragover'].forEach(evt => uploader.addEventListener(evt, e => { e.preventDefault(); uploader.classList.add('drag'); }));
    ['dragleave','drop'].forEach(evt => uploader.addEventListener(evt, e => { e.preventDefault(); uploader.classList.remove('drag'); }));
    uploader.addEventListener('drop', async e => {
      const dt = e.dataTransfer; const file = dt?.files?.[0];
      if (!file) return;
      demoText.textContent = 'İşleniyor…';
      await readAsTextFallback(file);
    });
  }
}

// Footer year
const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = new Date().getFullYear();

// Try autoplaying hero video on load (muted inline)
const heroVideo = document.getElementById('heroVideo');
if (heroVideo instanceof HTMLVideoElement) {
  const attemptPlay = () => heroVideo.play().catch(() => {});
  if (heroVideo.readyState >= 2) attemptPlay(); else heroVideo.addEventListener('canplay', attemptPlay, { once: true });
}

// Contact form fake submit
const contactForm = document.getElementById('contactForm');
const formMsg = document.getElementById('formMsg');
if (contactForm && formMsg) {
  contactForm.addEventListener('submit', e => {
    e.preventDefault();
    formMsg.textContent = 'Teşekkürler! En kısa sürede sizinle iletişime geçeceğiz.';
  });
}


//hemen başla butonuna tıklayınca id'si demo olan kısıma gelmesi için gerekli olan javascript kodu.
document.getElementById("enterBtn").addEventListener("click", function() {
  document.getElementById("demo").scrollIntoView({
    behavior: "smooth"  
  });
});


