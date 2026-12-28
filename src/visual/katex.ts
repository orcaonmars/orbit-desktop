import katex from 'katex';
import renderMathInElement from 'katex/contrib/auto-render';
import styles from 'katex/dist/katex.min.css?inline';

const sheet = document.createElement('style');
sheet.textContent = styles;
document.head.append(sheet);
Object.assign(globalThis, { katex, renderMathInElement });
