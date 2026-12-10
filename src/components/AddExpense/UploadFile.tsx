import { ImagePlus, Image as ImageUploaded } from 'lucide-react';
import { type ChangeEvent, type FC } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'next-i18next';

import { useAddExpenseStore } from '~/store/addStore';
import { prepareImageForUpload, uploadImage, validateUploadSize } from '~/utils/imageUpload';

import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { useAppStore } from '~/store/appStore';

export const UploadFile: FC = () => {
  const { t } = useTranslation();
  const maxUploadFileSizeMB = useAppStore((s) => s.maxUploadFileSizeMB);
  const fileKey = useAddExpenseStore((s) => s.fileKey);
  const busy = useAddExpenseStore((s) => Boolean(s.fileUpload));
  const { startFileUpload, finishFileUpload, setFileKey } = useAddExpenseStore((s) => s.actions);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const { files } = event.target;

    let selectedFile = files?.[0];
    event.target.value = '';

    if (!selectedFile) {
      return;
    }

    const upload = startFileUpload();
    if (!upload) {
      return;
    }

    try {
      try {
        selectedFile = await prepareImageForUpload(selectedFile, maxUploadFileSizeMB);
      } catch (error) {
        if (upload.signal.aborted) {
          return;
        }
        console.error('Compression failed:', error);
        toast.error(t('errors.image_compression_failed'));
      }

      if (upload.signal.aborted) {
        return;
      }
      if (!validateUploadSize(selectedFile, maxUploadFileSizeMB)) {
        toast.error(t('errors.less_than', { size: maxUploadFileSizeMB }));
        return;
      }

      const key = await uploadImage(selectedFile, upload.signal);
      if (upload.signal.aborted) {
        return;
      }

      toast.success(t('expense_details.add_expense_details.upload_file.messages.upload_success'));
      setFileKey(key);
    } catch (error) {
      if (upload.signal.aborted) {
        return;
      }
      console.error('Upload error:', error);
      toast.error(t('errors.uploading_error'));
    } finally {
      finishFileUpload(upload);
    }
  };

  return (
    <Label htmlFor="picture" className="cursor-pointer">
      {fileKey ? (
        <ImageUploaded className="text-primary h-6 w-6" />
      ) : (
        <ImagePlus className="h-6 w-6 text-gray-300" />
      )}
      <Input
        onChange={handleFileChange}
        id="picture"
        type="file"
        accept="image/*"
        disabled={busy}
        className="hidden"
      />
    </Label>
  );
};

export default UploadFile;
