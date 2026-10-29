'use client';

import { useEffect } from 'react';

// Entrance for [data-reveal] blocks: hidden only once this script runs, shown as they enter the screen,
// staggered within a section. Without script or with reduced motion everything is simply visible.
export function Reveal() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    const io = new IntersectionObserver(
      entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -10% 0px' },
    );
    nodes.forEach(node => {
      const section = node.closest('section');
      const siblings = section ? Array.from(section.querySelectorAll('[data-reveal]')) : [node];
      node.style.transitionDelay = `${Math.min(siblings.indexOf(node), 5) * 80}ms`;
      io.observe(node);
    });
    document.documentElement.classList.add('reveal-ready');
    return () => io.disconnect();
  }, []);
  return null;
}
