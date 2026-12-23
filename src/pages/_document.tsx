import { Head, Html, Main, NextScript } from 'next/document';

const Document = () => (
  <Html lang="en" className="dark" style={{ colorScheme: 'dark' }}>
    <Head>
      <meta name="theme-color" content="#07090f" />
      <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    </Head>
    <body className="bg-[#07090f] text-slate-100 antialiased">
      <Main />
      <NextScript />
    </body>
  </Html>
);

export default Document;
