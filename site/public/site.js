// The landing page's only script, served by this site (src/page.ts): it starts each scene of the
// simple interface when it comes into view, once, lets the equipment appear as it comes into view
// and moves the hero's equipment a little with the pointer and the scroll. It reads nothing,
// stores nothing and sends nothing. Without it, public/noscript.css plays the scenes at once and
// shows the equipment where it rests; under prefers-reduced-motion nothing moves.
(() => {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scenes = document.querySelectorAll("[data-scene]");
  const pops = document.querySelectorAll(".art.pop");
  if (still || !("IntersectionObserver" in window)) {
    for (const scene of scenes) scene.classList.add("play");
    for (const pop of pops) pop.classList.add("in");
  } else {
    document.documentElement.classList.add("moving");
    const appear = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("in");
          appear.unobserve(entry.target);
        }
      },
      { threshold: 0.2 },
    );
    for (const pop of pops) appear.observe(pop);
  }
  if (!still) parallax();
  if (!("IntersectionObserver" in window)) return;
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

  // Pointer and scroll parallax: one frame at most per event, through CSS custom properties.
  function parallax() {
    const root = document.documentElement;
    const fine = window.matchMedia("(pointer: fine)").matches;
    let pending = false;
    let px = 0;
    let py = 0;
    const apply = () => {
      pending = false;
      root.style.setProperty("--px", px.toFixed(3));
      root.style.setProperty("--py", py.toFixed(3));
      root.style.setProperty("--sy", String(Math.min(window.scrollY, 1200)));
    };
    const request = () => {
      if (!pending) {
        pending = true;
        requestAnimationFrame(apply);
      }
    };
    if (fine) {
      window.addEventListener("pointermove", (event) => {
        px = event.clientX / window.innerWidth - 0.5;
        py = event.clientY / window.innerHeight - 0.5;
        request();
      });
    }
    window.addEventListener("scroll", request, { passive: true });
  }
})();
