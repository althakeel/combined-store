import { Inter } from 'next/font/google';
import './globals.css';
import './theme.css';
import './product-editor.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
});

export const metadata = {
  title: 'HAM Store Hub',
  description: 'Combined Store1920 and Hamody orders and products dashboard',
};

// Browser extensions such as Bitdefender add attributes before React hydrates.
const stripExtensionAttributes = `(() => {
  const bad = (name) => name.startsWith('bis_') || name.startsWith('__processed_');
  const clean = (el) => {
    if (!el.attributes) return;
    for (const { name } of Array.from(el.attributes)) if (bad(name)) el.removeAttribute(name);
  };
  const cleanTree = (node) => {
    if (node.nodeType !== 1) return;
    clean(node);
    node.querySelectorAll('[bis_skin_checked],[bis_register]').forEach(clean);
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (bad(record.attributeName) && record.target.hasAttribute(record.attributeName)) record.target.removeAttribute(record.attributeName);
      } else record.addedNodes.forEach(cleanTree);
    }
  });
  observer.observe(document.documentElement, { attributes: true, childList: true, subtree: true });
  cleanTree(document.documentElement);
  window.addEventListener('load', () => setTimeout(() => observer.disconnect(), 5000));
})();`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      {process.env.NODE_ENV === 'development' ? (
        <head>
          <script dangerouslySetInnerHTML={{ __html: stripExtensionAttributes }} />
        </head>
      ) : null}
      <body className={inter.className} suppressHydrationWarning>{children}</body>
    </html>
  );
}
