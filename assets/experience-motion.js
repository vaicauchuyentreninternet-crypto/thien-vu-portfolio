(() => {
  const experience = document.getElementById('tv-page-experience');
  if (!experience || !window.IntersectionObserver || !Element.prototype.animate) return;

  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const easing = getComputedStyle(experience).getPropertyValue('--ease').trim();
  const animations = new Set();
  const groups = [
    ['.scope-grid', '.scope'],
    ['.experience-list > li', null],
    ['.cap-grid', '.cap'],
    ['.about-copy', 'p']
  ];

  const observer = new IntersectionObserver(entries => {
    if (preference.matches || experience.hidden) return;

    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const target = entry.target;
      const childSelector = targets.get(target);
      const elements = childSelector ? target.querySelectorAll(childSelector) : [target];
      observer.unobserve(target);
      target.setAttribute('data-motion-seen', '');

      elements.forEach((element, index) => {
        const animation = element.animate([
          { opacity: .48, translate: '0 12px' },
          { opacity: 1, translate: '0 0' }
        ], { duration: 640, delay: index * 70, easing, fill: 'backwards' });
        animations.add(animation);
        const forget = () => animations.delete(animation);
        animation.addEventListener('finish', forget, { once: true });
        animation.addEventListener('cancel', forget, { once: true });
      });
    }
  }, { threshold: .25, rootMargin: '0px 0px -6% 0px' });

  const targets = new Map(groups.flatMap(([selector, children]) =>
    Array.from(experience.querySelectorAll(selector), target => [target, children])
  ));

  function updateMotionPreference() {
    observer.disconnect();
    animations.forEach(animation => animation.cancel());
    if (preference.matches) return;

    for (const target of targets.keys()) {
      if (!target.hasAttribute('data-motion-seen')) observer.observe(target);
    }
  }

  preference.addEventListener('change', updateMotionPreference);
  updateMotionPreference();
})();

(() => {
  const video = document.getElementById('portfolio-flight-video');
  if (!video) return;

  const section = video.closest('.portfolio-flight');
  const experience = section.closest('[data-view]');
  const button = section.querySelector('.portfolio-flight-button');
  const error = section.querySelector('.portfolio-flight-error');

  button.hidden = false;
  button.addEventListener('click', () => {
    error.hidden = true;
    if (video.error) video.load();
    video.currentTime = 0;
    video.play().catch(playbackError => {
      if (playbackError.name !== 'AbortError') error.hidden = false;
    });
  });
  video.addEventListener('playing', () => {
    button.textContent = 'Replay fly-over';
    error.hidden = true;
  });
  video.addEventListener('error', () => { error.hidden = false; });

  new MutationObserver(() => {
    if (experience.hidden) video.pause();
  }).observe(experience, { attributes: true, attributeFilter: ['hidden'] });
})();
