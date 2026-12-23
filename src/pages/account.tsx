import { SiGithub } from '@icons-pack/react-simple-icons';
import {
  BadgeInfo,
  CreditCard,
  Download,
  DownloadCloud,
  FileDown,
  HeartHandshakeIcon,
  KeyRound,
  Languages,
  Star,
} from 'lucide-react';
import type { GetServerSideProps } from 'next';
import { signOut } from 'next-auth/react';
import { useTranslation } from 'next-i18next';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AccountButton } from '~/components/Account/AccountButton';
import { BankDetailsCard } from '~/components/Account/BankDetailsCard';
import { DownloadAppDrawer } from '~/components/Account/DownloadAppDrawer';
import { DeleteAccount } from '~/components/Account/DeleteAccount';
import { LanguagePicker } from '~/components/Account/LanguagePicker';
import { SubmitFeedback } from '~/components/Account/SubmitFeedback';
import { SubscribeNotification } from '~/components/Account/SubscribeNotification';
import { UpdateName } from '~/components/Account/UpdateDetails';
import MainLayout from '~/components/Layout/MainLayout';
import { EntityAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { env } from '~/env';
import { customServerSideTranslations } from '~/utils/i18n/server';
import { BankConnection } from '~/components/Account/BankAccount/BankConnection';
import { bigIntReplacer } from '~/utils/numbers';
import {
  isBankConnectionConfigured,
  whichBankConnectionConfigured,
} from '~/server/bankTransactionHelper';
import { api } from '~/utils/api';
import type { NextPageWithUser } from '~/types';
import { DebugInfo } from '~/components/Account/DebugInfo';
import { ApiKeys } from '~/components/Account/ApiKeys';
import { useAppStore } from '~/store/appStore';

const AccountPage: NextPageWithUser<{
  feedBackPossible: boolean;
  bankConnectionEnabled: boolean;
  bankConnection: string;
  maxUploadFileSizeMB: number;
}> = ({ feedBackPossible, bankConnectionEnabled, bankConnection, maxUploadFileSizeMB }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const userQuery = api.user.me.useQuery();
  const downloadQuery = api.user.downloadData.useMutation();
  const updateDetailsMutation = api.user.updateUserDetail.useMutation();

  // TODO: Set this globally from env var with app router later
  const { setMaxUploadFileSizeMB } = useAppStore((s) => s.actions);
  setMaxUploadFileSizeMB(maxUploadFileSizeMB);

  const [downloading, setDownloading] = useState(false);

  const downloadData = useCallback(async () => {
    setDownloading(true);
    const data = await downloadQuery.mutateAsync();
    const blob = new Blob([JSON.stringify(data, bigIntReplacer, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'splitpro_data.json';
    link.click();
    URL.revokeObjectURL(url);
    setDownloading(false);
  }, [downloadQuery]);

  const utils = api.useUtils();

  const onNameUpdate = useCallback(
    async (values: { name: string; image?: string | null; defaultCurrency?: string | null }) => {
      try {
        await updateDetailsMutation.mutateAsync(values);
        toast.success(t('account.messages.submit_success'), { duration: 1500 });
        utils.user.me.refetch().catch(console.error);
      } catch (error) {
        toast.error(t('account.messages.submit_error'));

        console.error(error);
      }
    },
    [updateDetailsMutation, utils.user.me, t],
  );

  const header = useMemo(
    () => <div className="text-3xl font-semibold">{t('account.title')}</div>,
    [t],
  );

  const onSignOut = useCallback(async () => {
    await signOut({ redirect: false });
    void router.push('/auth/signin', '/auth/signin', { locale: 'default' });
  }, [router]);

  return (
    <>
      <Head>
        <title>{t('account.title')}</title>
      </Head>
      <MainLayout title={t('account.title')} header={header}>
        <div className="liquid-surface flex items-center justify-between gap-2 rounded-2xl p-4">
          <div className="flex items-center gap-3">
            <EntityAvatar entity={userQuery.data} size={50} />
            <div>
              <div className="text-xl font-semibold text-slate-100">{userQuery.data?.name}</div>
              <div className="text-sm text-slate-400">{userQuery.data?.email}</div>
            </div>
          </div>
          {!userQuery.isPending && (
            <UpdateName
              className="size-5"
              defaultName={userQuery.data?.name ?? ''}
              defaultImage={userQuery.data?.image}
              defaultCurrency={userQuery.data?.defaultCurrency}
              onNameSubmit={onNameUpdate}
            />
          )}
        </div>

        <BankDetailsCard
          initialBankName={userQuery.data?.bankName}
          initialAccountTitle={userQuery.data?.accountTitle}
          initialAccountNumber={userQuery.data?.accountNumber}
        />

        <div className="mt-6 flex flex-col gap-4">
          <LanguagePicker>
            <AccountButton>
              <Languages className="size-5 text-green-500" />
              {t('account.change_language')}
            </AccountButton>
          </LanguagePicker>

          <BankConnection
            bankConnectionEnabled={bankConnectionEnabled}
            bankConnection={bankConnection}
          >
            <AccountButton>
              <CreditCard className="size-5 text-teal-500" />
              {userQuery.data?.obapiProviderId ? t('actions.reconnect') : t('actions.connect')}{' '}
              {t('bank_transactions.to_bank')}
            </AccountButton>
          </BankConnection>

          <AccountButton href="https://github.com/oss-apps/split-pro">
            <SiGithub className="size-5" />
            {t('account.star_on_github')}
          </AccountButton>

          <AccountButton href="https://github.com/sponsors/krokosik">
            <HeartHandshakeIcon className="size-5 text-pink-600" />
            {t('account.support_us')}
          </AccountButton>

          {feedBackPossible && <SubmitFeedback />}

          <SubscribeNotification />

          <AccountButton href="https://www.producthunt.com/products/splitpro/reviews/new">
            <Star className="size-5 text-yellow-400" />
            {t('account.write_review')}
          </AccountButton>

          <DownloadAppDrawer>
            <AccountButton>
              <Download className="size-5 text-blue-500" />
              {t('account.download_app')}
            </AccountButton>
          </DownloadAppDrawer>

          <AccountButton onClick={downloadData} disabled={downloading} loading={downloading}>
            <FileDown className="size-5 text-teal-500" />
            {t('account.download_splitpro_data')}
          </AccountButton>

          <AccountButton href="/import-splitwise">
            <DownloadCloud className="size-5 text-violet-500" />
            {t('account.import_from_splitwise')}
          </AccountButton>

          <ApiKeys>
            <AccountButton>
              <KeyRound className="size-5 text-amber-500" />
              {t('account.api_keys.title')}
            </AccountButton>
          </ApiKeys>

          <DebugInfo>
            <AccountButton>
              <BadgeInfo className="size-5 text-red-700" />
              {t('account.debug_info')}
            </AccountButton>
          </DebugInfo>
        </div>

        <div className="mt-2 flex justify-center">
          <Button
            variant="ghost"
            className="text-orange-600 hover:text-orange-600/90"
            onClick={onSignOut}
          >
            {t('account.logout')}
          </Button>
        </div>
        <div className="mt-6 flex justify-center">
          <DeleteAccount />
        </div>
      </MainLayout>
    </>
  );
};

AccountPage.auth = true;

export const getServerSideProps: GetServerSideProps = async (context) => ({
  props: {
    feedbackPossible: Boolean(env.FEEDBACK_EMAIL),
    bankConnectionEnabled: isBankConnectionConfigured(),
    bankConnection: whichBankConnectionConfigured(),
    ...(await customServerSideTranslations(context.locale, ['common', 'currencies'])),
    maxUploadFileSizeMB: env.UPLOAD_MAX_FILE_SIZE_MB,
  },
});

export default AccountPage;
