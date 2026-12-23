import i18nConfig from '@/next-i18next.config.js';
import { SerwistProvider } from '@serwist/turbopack/react';
import { clsx } from 'clsx';
import { type Session } from 'next-auth';
import { SessionProvider, useSession } from 'next-auth/react';
import { appWithTranslation, useTranslation } from 'next-i18next';
import { type AppProps } from 'next/app';
import localFont from 'next/font/local';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { LoadingSpinner } from '~/components/ui/spinner';
import { AmbientShell } from '~/components/Layout/AmbientShell';
import { ThemeProvider } from 'next-themes';
import { CurrencyHelpersProvider } from '~/contexts/CurrencyHelpersContext';
import { BalanceDateProvider } from '~/contexts/BalanceDateContext';
import { useAppStore } from '~/store/appStore';
import { api } from '~/utils/api';

import 'react-easy-crop/react-easy-crop.css';
import '~/styles/globals.css';

// Self-hosted so builds work offline (e.g. in the Nix sandbox).
const poppins = localFont({
  src: [
    {
      path: '../../node_modules/@fontsource/poppins/files/poppins-latin-200-normal.woff2',
      weight: '200',
      style: 'normal',
    },
    {
      path: '../../node_modules/@fontsource/poppins/files/poppins-latin-300-normal.woff2',
      weight: '300',
      style: 'normal',
    },
    {
      path: '../../node_modules/@fontsource/poppins/files/poppins-latin-400-normal.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../../node_modules/@fontsource/poppins/files/poppins-latin-500-normal.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: '../../node_modules/@fontsource/poppins/files/poppins-latin-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: '../../node_modules/@fontsource/poppins/files/poppins-latin-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  display: 'swap',
});
const toastOptions = { duration: 1500 };

type PageWithAuth = AppProps['Component'] & { auth?: boolean };
type AppPropsWithAuth = AppProps<{ session: Session | null }> & { Component: PageWithAuth };

const MyApp = ({ Component, pageProps: { session, ...pageProps } }: AppPropsWithAuth) => {
  const { t, ready } = useTranslation();

  if (!ready) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#07090f]">
        <LoadingSpinner className="text-primary" />
      </div>
    );
  }

  // TODO: Migrate to APP router and get it from env var
  const baseUrl = global?.window?.location?.origin;

  return (
    <main className={clsx(poppins.className, 'h-full')}>
      <Head>
        <title>{t('meta.title')}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/favicon.ico" />
        <meta name="application-name" content={t('meta.application_name')} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content={t('meta.application_name')} />
        <meta name="description" content={t('meta.description')} />
        <meta name="format-detection" content="telephone=no" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="msapplication-config" content="/icons/browserconfig.xml" />
        <meta name="msapplication-TileColor" content="#07090f" />
        <meta name="msapplication-tap-highlight" content="no" />

        <meta name="theme-color" content="#07090f" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />

        <link rel="apple-touch-icon" href="/icons/ios/144.png" />
        <link rel="apple-touch-icon" sizes="152x152" href="/icons/ios/152.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/ios/180.png" />
        <link rel="apple-touch-icon" sizes="167x167" href="/icons/ios/167.png" />

        <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16x16.png" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="mask-icon" href="/icons/safari-pinned-tab.svg" color="#38bdf8" />
        <link rel="shortcut icon" href="/favicon.ico" />

        <meta name="twitter:card" content="summary" />
        <meta name="twitter:url" content={baseUrl} />
        <meta name="twitter:title" content={t('meta.application_name')} />
        <meta name="twitter:description" content={t('meta.description')} />
        <meta name="twitter:image" content={`${baseUrl}/og_banner.png`} />
        <meta name="twitter:creator" content="@KM_Koushik_" />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={t('meta.application_name')} />
        <meta property="og:description" content={t('meta.description')} />
        <meta property="og:site_name" content={t('meta.application_name')} />
        <meta property="og:url" content={baseUrl} />
        <meta property="og:image" content={`${baseUrl}/og_banner.png`} />
      </Head>
      <SerwistProvider swUrl="/serwist/sw.js">
        <SessionProvider session={session}>
          <CurrencyHelpersProvider>
            <ThemeProvider attribute="class" defaultTheme="dark" forcedTheme="dark">
              <AmbientShell>
                <Toaster theme="dark" toastOptions={toastOptions} />
                {Component.auth ? (
                  <Auth pageProps={pageProps} Page={Component} />
                ) : (
                  <Component {...pageProps} />
                )}{' '}
              </AmbientShell>
            </ThemeProvider>
          </CurrencyHelpersProvider>
        </SessionProvider>
      </SerwistProvider>
    </main>
  );
};

const Auth: React.FC<{ Page: PageWithAuth; pageProps: AppProps['pageProps'] }> = ({
  Page,
  pageProps,
}) => {
  const { status, data, update } = useSession({ required: true });
  const [showSpinner, setShowSpinner] = useState(false);
  const updateUser = api.user.updateUserDetail.useMutation();
  const balanceSettings = api.user.getBalanceSettings.useQuery(undefined, {
    enabled: 'authenticated' === status,
  });
  const router = useRouter();

  const { setWebPushPublicKey } = useAppStore((s) => s.actions);

  const { data: webPushPublicKey } = api.user.getWebPushPublicKey.useQuery();

  useEffect(() => {
    setTimeout(() => {
      setShowSpinner(true);
    }, 300);
  }, []);

  useEffect(() => {
    if (webPushPublicKey) {
      setWebPushPublicKey(webPushPublicKey);
    }
  }, [webPushPublicKey, setWebPushPublicKey]);

  useEffect(() => {
    if ('authenticated' === status && data.user) {
      if (!data.user.preferredLanguage) {
        // If user has no preferred language, set it to the current locale
        const currentLocale = router.locale ?? 'en';

        updateUser
          .mutateAsync({
            preferredLanguage: currentLocale,
          })
          .then(() =>
            update({
              user: {
                ...data.user,
                preferredLanguage: currentLocale,
              },
            }),
          )
          .catch(console.error);
      } else if (data.user.preferredLanguage === 'pt') {
        // Fix for 'pt' preferred language to 'pt-PT'
        updateUser
          .mutateAsync({
            preferredLanguage: 'pt-PT',
          })
          .then(() =>
            update({
              user: {
                ...data.user,
                preferredLanguage: 'pt-PT',
              },
            }),
          )
          .catch(console.error);
      } else if (data.user.preferredLanguage && data.user.preferredLanguage !== router.locale) {
        // Set user's preferred language by changing the locale
        router
          .push(router.asPath, router.asPath, {
            locale: data.user.preferredLanguage,
            scroll: false,
          })
          .catch(console.error);
      }
    }
  }, [status, data?.user, router, updateUser, update]);

  if ('loading' === status) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        {showSpinner ? <LoadingSpinner className="text-primary" /> : null}
      </div>
    );
  }

  return (
    <BalanceDateProvider enabled={balanceSettings.data?.excludeFutureExpenses ?? false}>
      <Page user={data.user} {...pageProps} />
    </BalanceDateProvider>
  );
};

export default api.withTRPC(appWithTranslation(MyApp, i18nConfig));
