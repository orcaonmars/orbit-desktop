import type { ComponentProps } from 'react';
import type Markdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

type Plugins = Pick<ComponentProps<typeof Markdown>, 'remarkPlugins' | 'rehypePlugins'>;

export const mathPlugins: Plugins = {
  remarkPlugins: [remarkMath],
  rehypePlugins: [[rehypeKatex, { trust: false, maxSize: 20, maxExpand: 100 }]],
};
