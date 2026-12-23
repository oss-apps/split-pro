import React from 'react';

import { resolveAmbientPalette, useAmbientStore } from '~/store/ambientStore';

interface AmbientShellProps {
  children: React.ReactNode;
}

export const AmbientShell: React.FC<AmbientShellProps> = ({ children }) => {
  const preset = useAmbientStore((s) => s.preset);
  const customAccent = useAmbientStore((s) => s.customAccent);
  const { primary, secondary } = resolveAmbientPalette(preset, customAccent);

  return (
    <div className="relative min-h-full w-full bg-[#07090f]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#07090f]"
      >
        <div
          className="absolute -top-28 -left-24 h-[26rem] w-[26rem] rounded-full opacity-[0.22] blur-[110px] transition-colors duration-700 ease-out will-change-[background-color] sm:h-[32rem] sm:w-[32rem]"
          style={{
            backgroundColor: primary,
            transform: 'translate3d(0, 0, 0)',
          }}
        />
        <div
          className="absolute -right-24 -bottom-24 h-[24rem] w-[24rem] rounded-full opacity-[0.18] blur-[110px] transition-colors duration-700 ease-out will-change-[background-color] sm:h-[30rem] sm:w-[30rem]"
          style={{
            backgroundColor: secondary,
            transform: 'translate3d(0, 0, 0)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 0%, rgba(255, 255, 255, 0.03) 0%, rgba(7, 9, 15, 0.52) 68%, rgba(7, 9, 15, 0.88) 100%)',
          }}
        />
      </div>
      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  );
};
