// The landing page's only script, served by this site (src/page.ts): it starts each scene of the
// simple interface when it comes into view, once. It reads nothing, stores nothing and sends
// nothing. Without it, public/noscript.css plays the scenes at once.
(() => {
  const scenes = document.querySelectorAll("[data-scene]");
  if (!("IntersectionObserver" in window)) {
    for (const scene of scenes) scene.classList.add("play");
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("play");
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.35 },
  );
  for (const scene of scenes) observer.observe(scene);
})();
