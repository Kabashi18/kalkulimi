import { useState, useEffect, useRef } from 'react';

const STEP = 50;
/** Shfaq 50 rreshta dhe shton të tjerë kur përdoruesi i afrohet fundit: DOM-i mbetet i vogël edhe me mijëra shpenzime. */
export const useIncrementalList = (items, resetKey) => {
  const [count, setCount] = useState(STEP);
  const sentinel = useRef(null);
  useEffect(() => setCount(STEP), [resetKey]);
  const more = count < items.length;
  useEffect(() => {
    if (!more || !sentinel.current) return undefined;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setCount((c) => c + STEP), { rootMargin: '400px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [more, count]);
  return { visible: more ? items.slice(0, count) : items, more, sentinel };
};
