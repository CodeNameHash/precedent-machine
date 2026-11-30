import '../styles/globals.css';
import '../styles/mtx-fonts.css';
import '../styles/research-brand.css';
// The process side ("Sale Process", storylines/). Its stylesheets are safe to
// load app-wide: tokens/chrome/deal-page/storylines use only .mtx-* classes
// and --mtx-* variables, brief.css only .brf*, and globals.css is scoped
// under .sale-process, the wrapper added below for /storylines routes.
import '../storylines/styles/globals.css';
import '../storylines/styles/tokens.css';
import '../storylines/styles/chrome.css';
import '../storylines/styles/deal-page.css';
import '../storylines/styles/storylines.css';
import '../storylines/styles/brief.css';
import { UserProvider } from '../lib/useUser';
import { ToastProvider } from '../lib/useToast';
import { ViewModeProvider } from '../components/ViewModeContext';
import Layout from '../components/Layout';
import TopBar from '../components/chrome/TopBar';
import GlobalMarketBridge from '../components/review-v2/GlobalMarketBridge';
import { useEffect } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';

// Every process-side page lives under this one prefix (and its API routes
// under /api/storylines). Those pages bring their own chrome, so they skip
// the agreement side's legacy Layout, and they render inside .sale-process,
// the scope their class-based styles hang off.
const SALE_PROCESS_PREFIX = '/storylines';

function CorpusApp({ Component, pageProps }) {
  const { pathname } = useRouter();
  const saleProcess = pathname === SALE_PROCESS_PREFIX || pathname.startsWith(`${SALE_PROCESS_PREFIX}/`);
  const noLayout = Component.noLayout || saleProcess;

  // Global keyboard shortcuts
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') {
        document.dispatchEvent(new CustomEvent('pm:escape'));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <UserProvider>
      <ToastProvider>
        <ViewModeProvider>
          <Head>
            <meta name="viewport" content="width=device-width, initial-scale=1" />
          </Head>
          {saleProcess ? (
            <div className="sale-process">
              <TopBar sticky={false} />
              <Component {...pageProps} />
            </div>
          ) : noLayout ? (
            <Component {...pageProps} />
          ) : (
            <Layout>
              <Component {...pageProps} />
            </Layout>
          )}
          {!pathname.startsWith('/research/') && <GlobalMarketBridge />}
        </ViewModeProvider>
      </ToastProvider>
    </UserProvider>
  );
}

export default CorpusApp;
